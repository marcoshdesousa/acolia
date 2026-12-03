'use strict';
// Versão 2.8: prontuário eletrônico (todos os profissionais).
// Cada paciente do profissional tem o seu prontuário: anotações por sessão (evolução, anamnese, observação),
// histórico em ordem de data, ligação com a consulta marcada e anexos (fotos e PDF, como exames e laudos).
// Só o próprio profissional vê. Antes da primeira vez, ele aceita o Termo de Sigilo (o mesmo de "Ver dados
// do paciente"). Cada abertura fica registrada. Editar guarda a versão anterior; apagar esconde a anotação
// (fica guardada para a auditoria, como manda a regra dos prontuários). Dá para baixar tudo em PDF.
//
// Paciente: "a123" (paciente da Acolia, que é dele) ou "m45" (paciente que ele adicionou em Meus pacientes).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');
const { db, DATA_DIR } = require('./db');
const U = require('./util');

const DIR = path.join(DATA_DIR, 'records'); // pasta PRIVADA (não é servida publicamente)
fs.mkdirSync(DIR, { recursive: true });

db.exec(`
CREATE TABLE IF NOT EXISTS records (
  id INTEGER PRIMARY KEY,
  professional_id INTEGER NOT NULL,
  patient_key TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'sessao',
  entry_date TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  appointment_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_records_pat ON records(professional_id, patient_key, entry_date);
CREATE TABLE IF NOT EXISTS record_versions (
  id INTEGER PRIMARY KEY,
  record_id INTEGER NOT NULL,
  kind TEXT, entry_date TEXT, title TEXT, body TEXT,
  saved_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE TABLE IF NOT EXISTS record_files (
  id INTEGER PRIMARY KEY,
  record_id INTEGER NOT NULL,
  professional_id INTEGER NOT NULL,
  filename TEXT NOT NULL,
  original_name TEXT NOT NULL DEFAULT '',
  mime TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_record_files ON record_files(record_id);
CREATE TABLE IF NOT EXISTS record_access (
  id INTEGER PRIMARY KEY,
  professional_id INTEGER NOT NULL,
  patient_key TEXT NOT NULL,
  action TEXT NOT NULL,
  ip TEXT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
`);

const KINDS = { sessao: 'Sessão', anamnese: 'Anamnese', evolucao: 'Evolução', avaliacao: 'Avaliação', observacao: 'Observação', exame: 'Exame / laudo' };
const MAX_BODY = 20000;
const MAX_FILES = 10; // por anotação
const MIME = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'application/pdf': '.pdf' };

const upload = multer({
  storage: multer.diskStorage({
    destination: DIR,
    filename: (_req, file, cb) => cb(null, crypto.randomBytes(18).toString('hex') + MIME[file.mimetype]),
  }),
  limits: { fileSize: 15 * 1024 * 1024, files: MAX_FILES, fields: 20 },
  fileFilter: (_req, file, cb) => (MIME[file.mimetype] ? cb(null, true) : cb(new U.HttpError(400, 'Anexe fotos (JPG, PNG, WEBP) ou PDF.'))),
}).array('files', MAX_FILES);
const readForm = (req, res) => new Promise((ok, fail) => upload(req, res, (err) => {
  if (!err) return ok();
  if (err.code === 'LIMIT_FILE_SIZE') return fail(new U.HttpError(400, 'Cada anexo pode ter até 15 MB.'));
  if (err.code === 'LIMIT_FILE_COUNT') return fail(new U.HttpError(400, `Até ${MAX_FILES} anexos por anotação.`));
  fail(err.status ? err : new U.HttpError(400, 'Não foi possível enviar o anexo.'));
}));

// ---------- Quem é o paciente ----------
function patientOf(pro, key) {
  const m = /^([am])(\d+)$/.exec(String(key || ''));
  if (!m) throw new U.HttpError(400, 'Paciente inválido.');
  const id = Number(m[2]);
  if (m[1] === 'a') {
    const pt = db.prepare("SELECT * FROM patients WHERE id = ? AND status <> 'excluido'").get(id);
    if (!pt || !require('./patientData').isMine(pro.id, pt.id)) throw new U.HttpError(404, 'Você só abre o prontuário dos seus pacientes.');
    return { key: `a${id}`, kind: 'acolia', id, name: pt.name, cpf: U.formatCpf(pt.cpf), birth_date: pt.birth_date || '', place: [pt.city, pt.state].filter(Boolean).join(' - ') };
  }
  const mp = db.prepare('SELECT * FROM pro_manual_patients WHERE id = ? AND professional_id = ?').get(id, pro.id);
  if (!mp) throw new U.HttpError(404, 'Paciente não encontrado.');
  return { key: `m${id}`, kind: 'manual', id, name: mp.name, cpf: U.formatCpf(mp.cpf), birth_date: mp.birth_date || '', place: [mp.city, mp.state].filter(Boolean).join(' - ') };
}
function assertTerms(pro) {
  if (!require('./patientData').accepted(pro.id)) throw Object.assign(new U.HttpError(428, 'Aceite o termo de sigilo para abrir o prontuário.'), { extra: { needs_terms: true } });
}
const log = (pro, key, action, req) => db.prepare('INSERT INTO record_access (professional_id, patient_key, action, ip) VALUES (?, ?, ?, ?)').run(pro.id, key, action, req?.ip || '');

// Consultas com este paciente (para ligar a anotação à sessão e mostrar o histórico de atendimentos)
function appointmentsOf(pro, pt) {
  if (pt.kind !== 'acolia') return [];
  const G = require('./agenda');
  return db.prepare(`SELECT * FROM appointments WHERE professional_id = ? AND patient_id = ? AND status IN ('confirmada', 'concluida', 'aguardando_paciente')
    ORDER BY start_at DESC LIMIT 200`).all(pro.id, pt.id).map((a) => ({ id: a.id, when: G.fmtWhen(G.ms(a.start_at)), date: G.localDate(G.ms(a.start_at)),
    modality: a.modality || 'online', status: a.status }));
}

function entryView(r) {
  const files = db.prepare('SELECT * FROM record_files WHERE record_id = ? AND deleted_at IS NULL ORDER BY id').all(r.id)
    .map((f) => ({ id: f.id, name: f.original_name || `anexo${path.extname(f.filename)}`, mime: f.mime, size: f.size, url: `/api/professional/records/file/${f.id}` }));
  const versions = db.prepare('SELECT COUNT(*) n FROM record_versions WHERE record_id = ?').get(r.id).n;
  return { id: r.id, kind: r.kind, kind_label: KINDS[r.kind] || 'Anotação', entry_date: r.entry_date, title: r.title, body: r.body,
    appointment_id: r.appointment_id, created_at: r.created_at, updated_at: r.updated_at, edited: versions > 0, files };
}

function cleanEntry(pro, pt, b, prev = null) {
  const kind = KINDS[b.kind] ? b.kind : prev?.kind || 'sessao';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.entry_date || '')) ? b.entry_date : prev?.entry_date || require('./agenda').localDate(Date.now());
  const title = U.cleanText(b.title ?? prev?.title ?? '', 140);
  const body = String(b.body ?? prev?.body ?? '').replace(/\r/g, '').slice(0, MAX_BODY).trim();
  let appt = b.appointment_id === undefined ? prev?.appointment_id ?? null : Number(b.appointment_id) || null;
  if (appt && !db.prepare('SELECT 1 FROM appointments WHERE id = ? AND professional_id = ? AND patient_id = ?').get(appt, pro.id, pt.kind === 'acolia' ? pt.id : -1)) appt = null;
  return { kind, date, title, body, appt };
}

const getEntry = (pro, id) => {
  const r = db.prepare('SELECT * FROM records WHERE id = ? AND professional_id = ? AND deleted_at IS NULL').get(Number(id), pro.id);
  if (!r) throw new U.HttpError(404, 'Anotação não encontrada.');
  return r;
};
function saveFiles(pro, recordId, files = []) {
  const have = db.prepare('SELECT COUNT(*) n FROM record_files WHERE record_id = ? AND deleted_at IS NULL').get(recordId).n;
  if (have + files.length > MAX_FILES) {
    files.forEach((f) => fs.promises.unlink(f.path).catch(() => {}));
    throw new U.HttpError(400, `Até ${MAX_FILES} anexos por anotação.`);
  }
  for (const f of files) {
    db.prepare('INSERT INTO record_files (record_id, professional_id, filename, original_name, mime, size) VALUES (?, ?, ?, ?, ?, ?)')
      .run(recordId, pro.id, f.filename, U.cleanText(Buffer.from(f.originalname || '', 'latin1').toString('utf8'), 120), f.mimetype, f.size);
    require('./cloud').uploadFile('records', f.path);
  }
}

// ---------- Rotas (/api/professional/records) ----------
const router = express.Router();
router.use((req, res, next) => {
  if (req.auth?.role !== 'professional') return next(new U.HttpError(403, 'Só para profissionais.'));
  if (req.auth.secretary) return next(new U.HttpError(403, 'O prontuário é só do profissional.'));
  next();
});

router.get('/file/:id', async (req, res) => {
  const pro = req.auth.user;
  assertTerms(pro);
  const f = db.prepare('SELECT * FROM record_files WHERE id = ? AND professional_id = ? AND deleted_at IS NULL').get(Number(req.params.id), pro.id);
  if (!f) throw new U.HttpError(404, 'Anexo não encontrado.');
  const file = path.join(DIR, path.basename(f.filename));
  if (!(await require('./cloud').ensureLocalFile('records', file))) throw new U.HttpError(404, 'Anexo não encontrado.');
  res.set('Cache-Control', 'private, no-store');
  res.set('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.original_name || path.basename(f.filename))}`);
  res.type(f.mime).sendFile(file);
});
router.delete('/file/:id', (req, res) => {
  const pro = req.auth.user;
  const f = db.prepare('SELECT * FROM record_files WHERE id = ? AND professional_id = ? AND deleted_at IS NULL').get(Number(req.params.id), pro.id);
  if (!f) throw new U.HttpError(404, 'Anexo não encontrado.');
  db.prepare("UPDATE record_files SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(f.id);
  res.json(entryView(getEntry(pro, f.record_id)));
});

router.put('/entry/:id', (req, res) => {
  const pro = req.auth.user;
  assertTerms(pro);
  const r = getEntry(pro, req.params.id);
  const pt = patientOf(pro, r.patient_key);
  const e = cleanEntry(pro, pt, req.body || {}, r);
  if (!e.body && !e.title) throw new U.HttpError(400, 'Escreva a anotação.');
  db.prepare('INSERT INTO record_versions (record_id, kind, entry_date, title, body) VALUES (?, ?, ?, ?, ?)').run(r.id, r.kind, r.entry_date, r.title, r.body);
  db.prepare("UPDATE records SET kind = ?, entry_date = ?, title = ?, body = ?, appointment_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?")
    .run(e.kind, e.date, e.title, e.body, e.appt, r.id);
  log(pro, r.patient_key, 'editou', req);
  res.json(entryView(getEntry(pro, r.id)));
});
router.delete('/entry/:id', (req, res) => {
  const pro = req.auth.user;
  const r = getEntry(pro, req.params.id);
  db.prepare("UPDATE records SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(r.id);
  log(pro, r.patient_key, 'apagou', req);
  res.json({ ok: true });
});
router.post('/entry/:id/files', async (req, res) => {
  const pro = req.auth.user;
  assertTerms(pro);
  const r = getEntry(pro, req.params.id);
  await readForm(req, res);
  if (!req.files?.length) throw new U.HttpError(400, 'Escolha o arquivo.');
  saveFiles(pro, r.id, req.files);
  res.json(entryView(r));
});

router.get('/:key', (req, res) => {
  const pro = req.auth.user;
  assertTerms(pro);
  const pt = patientOf(pro, req.params.key);
  log(pro, pt.key, 'abriu', req);
  const entries = db.prepare('SELECT * FROM records WHERE professional_id = ? AND patient_key = ? AND deleted_at IS NULL ORDER BY entry_date DESC, id DESC').all(pro.id, pt.key).map(entryView);
  res.json({ patient: pt, entries, appointments: appointmentsOf(pro, pt), kinds: Object.entries(KINDS).map(([key, label]) => ({ key, label })) });
});
router.post('/:key', async (req, res) => {
  const pro = req.auth.user;
  assertTerms(pro);
  if (String(req.headers['content-type'] || '').startsWith('multipart/')) await readForm(req, res);
  const pt = patientOf(pro, req.params.key);
  const e = cleanEntry(pro, pt, req.body || {});
  if (!e.body && !e.title && !req.files?.length) throw new U.HttpError(400, 'Escreva a anotação (ou anexe um arquivo).');
  const info = db.prepare('INSERT INTO records (professional_id, patient_key, kind, entry_date, title, body, appointment_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(pro.id, pt.key, e.kind, e.date, e.title, e.body, e.appt);
  const id = Number(info.lastInsertRowid);
  if (req.files?.length) saveFiles(pro, id, req.files);
  log(pro, pt.key, 'escreveu', req);
  require('./cloud').scheduleBackup();
  res.status(201).json(entryView(getEntry(pro, id)));
});

// Baixar o prontuário em PDF (todas as anotações, da mais antiga para a mais nova)
router.get('/:key/pdf', (req, res) => {
  const pro = req.auth.user;
  assertTerms(pro);
  const pt = patientOf(pro, req.params.key);
  log(pro, pt.key, 'baixou PDF', req);
  const rows = db.prepare('SELECT * FROM records WHERE professional_id = ? AND patient_key = ? AND deleted_at IS NULL ORDER BY entry_date, id').all(pro.id, pt.key).map(entryView);
  const br = (d) => (d ? d.split('-').reverse().join('/') : '');
  const pdf = require('./pdfText').makeTextPdf({
    title: 'Prontuário',
    subtitle: `${pt.name}${pt.cpf ? ` · CPF ${pt.cpf}` : ''}${pt.birth_date ? ` · nascimento ${br(pt.birth_date)}` : ''}`,
    meta: `Profissional: ${pro.legal_name || pro.name} · ${pro.profession}${pro.registry ? ` · ${pro.registry}` : ''} · gerado em ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`,
    sections: rows.map((r) => ({
      heading: `${br(r.entry_date)} · ${r.kind_label}${r.title ? ` · ${r.title}` : ''}`,
      body: r.body || '',
      note: [r.files.length ? `Anexos: ${r.files.map((f) => f.name).join(', ')}` : '', r.edited ? 'Anotação editada (a versão anterior fica guardada).' : ''].filter(Boolean).join(' '),
    })),
    empty: 'Nenhuma anotação no prontuário.',
    footer: 'Documento confidencial. Dados de saúde protegidos pela LGPD (Lei 13.709/2018) e pelo sigilo profissional.',
  });
  res.set('Content-Type', 'application/pdf');
  res.set('Cache-Control', 'private, no-store');
  res.set('Content-Disposition', `attachment; filename="prontuario-${U.norm(pt.name).replace(/[^a-z0-9]+/g, '-')}.pdf"`);
  res.send(pdf);
});

// Quantas anotações cada paciente tem (para a lista "Meus pacientes")
function counts(proId) {
  return new Map(db.prepare('SELECT patient_key k, COUNT(*) n, MAX(entry_date) last FROM records WHERE professional_id = ? AND deleted_at IS NULL GROUP BY patient_key').all(proId).map((r) => [r.k, { n: r.n, last: r.last }]));
}

module.exports = { router, KINDS, counts, DIR };
