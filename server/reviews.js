'use strict';
// Versão 2.7: avaliações com comentário.
// O paciente dá de 1 a 5 estrelas e pode escrever um comentário (opcional). Por padrão a avaliação é
// anônima ("Paciente da Acolia"); se ele quiser, aparece o primeiro nome e a inicial do sobrenome.
// O perfil mostra a média (ex.: 4,7), a quantidade, quantas de cada estrela e os comentários mais
// recentes, com "Ver mais". O profissional pode responder cada comentário (uma resposta, pública).
// A equipe da Acolia pode esconder um comentário ofensivo ou com dados pessoais (a nota continua valendo).
const { db } = require('./db');
const U = require('./util');
require('./ratings'); // cria a tabela appointment_ratings

const addColumn = (col, def) => { try { db.exec(`ALTER TABLE appointment_ratings ADD COLUMN ${col} ${def}`); } catch { /* já existe */ } };
addColumn('comment', "TEXT NOT NULL DEFAULT ''");
addColumn('show_name', 'INTEGER NOT NULL DEFAULT 0');
addColumn('reply', "TEXT NOT NULL DEFAULT ''");
addColumn('reply_at', 'TEXT');
addColumn('hidden', 'INTEGER NOT NULL DEFAULT 0'); // escondido pela equipe
addColumn('reported', 'INTEGER NOT NULL DEFAULT 0'); // o profissional pediu para a equipe olhar

const MAX_COMMENT = 800;
// "Ana L." (ou "Paciente da Acolia" quando anônimo)
function shortName(full) {
  const parts = String(full || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'Paciente da Acolia';
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0];
}
const monthYear = (iso) => {
  const d = new Date(String(iso).replace(' ', 'T') + (String(iso).endsWith('Z') ? '' : 'Z'));
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'America/Sao_Paulo' });
};

// Comentário: tira e-mails e telefones (privacidade) e limita o tamanho
function cleanComment(v) {
  return U.cleanText(String(v || '').replace(/\r/g, ''), MAX_COMMENT)
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[e-mail removido]')
    .replace(/(\+?55\s?)?\(?\d{2}\)?\s?9?\d{4}[-\s]?\d{4}/g, '[telefone removido]');
}

function rate(patientId, appointmentId, { stars, comment = '', show_name = false } = {}) {
  const R = require('./ratings');
  const out = R.rate(patientId, appointmentId, stars);
  const text = cleanComment(comment);
  db.prepare('UPDATE appointment_ratings SET comment = ?, show_name = ? WHERE appointment_id = ?').run(text, show_name ? 1 : 0, Number(appointmentId));
  return { ...out, comment: text };
}

function view(r, { forPro = false, forAdmin = false } = {}) {
  const hiddenText = r.hidden && !forAdmin;
  return {
    id: r.appointment_id,
    stars: r.stars,
    comment: hiddenText ? '' : r.comment,
    hidden: !!r.hidden,
    name: r.show_name ? shortName(r.patient_name) : 'Paciente da Acolia',
    date: monthYear(r.created_at),
    created_at: r.created_at,
    modality: r.modality || 'online',
    reply: r.reply || '',
    reply_at: r.reply_at || null,
    ...(forPro ? { reported: !!r.reported } : {}),
    ...(forAdmin ? { patient_name: r.patient_name, professional_name: r.pro_name, professional_id: r.professional_id, reported: !!r.reported } : {}),
  };
}

const BASE = `SELECT r.*, pa.name AS patient_name, a.modality, p.name AS pro_name FROM appointment_ratings r
  LEFT JOIN patients pa ON pa.id = r.patient_id LEFT JOIN appointments a ON a.id = r.appointment_id
  LEFT JOIN professionals p ON p.id = r.professional_id`;

// Perfil: média, quantidade, quantas de cada estrela e os comentários (os mais recentes primeiro)
function forProfile(proId, { offset = 0, limit = 3 } = {}) {
  const R = require('./ratings');
  const summary = R.summary(proId);
  const dist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const r of db.prepare('SELECT stars, COUNT(*) n FROM appointment_ratings WHERE professional_id = ? GROUP BY stars').all(proId)) dist[r.stars] = r.n;
  const withText = db.prepare("SELECT COUNT(*) n FROM appointment_ratings WHERE professional_id = ? AND hidden = 0 AND comment <> ''").get(proId).n;
  const items = db.prepare(`${BASE} WHERE r.professional_id = ? AND r.hidden = 0 AND r.comment <> '' ORDER BY r.created_at DESC, r.appointment_id DESC LIMIT ? OFFSET ?`)
    .all(proId, Math.min(50, Math.max(1, Number(limit) || 3)), Math.max(0, Number(offset) || 0)).map((r) => view(r));
  return { summary, distribution: dist, total_comments: withText, items };
}

// Painel do profissional: todas as avaliações dele (para responder)
function forPro(proId) {
  return db.prepare(`${BASE} WHERE r.professional_id = ? ORDER BY r.created_at DESC LIMIT 200`).all(proId).map((r) => view(r, { forPro: true }));
}
function reply(proId, appointmentId, text) {
  const r = db.prepare('SELECT * FROM appointment_ratings WHERE appointment_id = ? AND professional_id = ?').get(Number(appointmentId), proId);
  if (!r) throw new U.HttpError(404, 'Avaliação não encontrada.');
  if (!r.comment) throw new U.HttpError(400, 'Só dá para responder avaliações com comentário.');
  const t = cleanComment(text);
  db.prepare('UPDATE appointment_ratings SET reply = ?, reply_at = ? WHERE appointment_id = ?').run(t, t ? new Date().toISOString() : null, r.appointment_id);
  return view({ ...db.prepare(`${BASE} WHERE r.appointment_id = ?`).get(r.appointment_id) }, { forPro: true });
}
function report(proId, appointmentId) {
  const r = db.prepare('SELECT 1 FROM appointment_ratings WHERE appointment_id = ? AND professional_id = ?').get(Number(appointmentId), proId);
  if (!r) throw new U.HttpError(404, 'Avaliação não encontrada.');
  db.prepare('UPDATE appointment_ratings SET reported = 1 WHERE appointment_id = ?').run(Number(appointmentId));
  return { ok: true };
}

// Equipe: comentários (os denunciados primeiro) e esconder/mostrar
function forAdmin() {
  return db.prepare(`${BASE} WHERE r.comment <> '' ORDER BY r.reported DESC, r.created_at DESC LIMIT 300`).all().map((r) => view(r, { forAdmin: true }));
}
function setHidden(appointmentId, hidden) {
  const r = db.prepare('SELECT 1 FROM appointment_ratings WHERE appointment_id = ?').get(Number(appointmentId));
  if (!r) throw new U.HttpError(404, 'Avaliação não encontrada.');
  db.prepare('UPDATE appointment_ratings SET hidden = ?, reported = 0 WHERE appointment_id = ?').run(hidden ? 1 : 0, Number(appointmentId));
  return { ok: true };
}

module.exports = { MAX_COMMENT, shortName, cleanComment, rate, forProfile, forPro, reply, report, forAdmin, setHidden };
