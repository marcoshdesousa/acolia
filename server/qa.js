'use strict';
// Versão 3.0: Perguntas e respostas.
// • Todo mundo (até sem conta) vê e pesquisa as perguntas e as respostas.
// • O paciente pergunta: a pergunta é ANÔNIMA (ninguém vê quem perguntou; só a equipe da Acolia).
// • Os profissionais respondem: a resposta aparece com nome, foto e profissão, e leva ao perfil (agendar).
// • "Esta resposta me ajudou": a mais útil sobe.
// • Cuidado: pergunta com sinal de crise (risco de vida) não é publicada — a pessoa recebe o CVV 188 e o
//   SAMU 192 na hora. Telefone e e-mail são tirados do texto. A equipe pode esconder pergunta ou resposta.
// • Regras dos conselhos: a resposta não fala de preço nem promoção (o resto o aviso lembra).
// • Cada pergunta é uma página para o Google: /perguntas/<assunto>-<número>.
const express = require('express');
const { db } = require('./db');
const U = require('./util');
const rt = require('./realtime');

db.exec(`
CREATE TABLE IF NOT EXISTS qa_questions (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL,
  portal TEXT NOT NULL DEFAULT 'psi',
  specialty TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  slug TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'publicada',  -- publicada | oculta
  views INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_qa_q_portal ON qa_questions(status, portal, id);
CREATE TABLE IF NOT EXISTS qa_answers (
  id INTEGER PRIMARY KEY,
  question_id INTEGER NOT NULL,
  professional_id INTEGER NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'publicada',
  helpful INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT,
  UNIQUE (question_id, professional_id)
);
CREATE INDEX IF NOT EXISTS idx_qa_a_q ON qa_answers(question_id);
CREATE INDEX IF NOT EXISTS idx_qa_a_pro ON qa_answers(professional_id);
CREATE TABLE IF NOT EXISTS qa_votes (
  answer_id INTEGER NOT NULL,
  voter TEXT NOT NULL,
  PRIMARY KEY (answer_id, voter)
);
CREATE TABLE IF NOT EXISTS qa_blocked (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
`);
try { db.exec('ALTER TABLE notifications ADD COLUMN question_id INTEGER'); } catch { /* já existe */ }

const slugify = (s) => U.norm(String(s || '')).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70).replace(/-+$/, '');
const clean = (s, n) => require('./reviews').cleanComment(String(s || '').slice(0, n * 2)).slice(0, n);
// Sinais de crise: não publica e mostra ajuda imediata
// Versão 3.9: por que a pergunta não foi publicada (crise, emergência, consulta, ofensiva…) e o motivo
try { db.exec('ALTER TABLE qa_blocked ADD COLUMN category TEXT'); } catch { /* já existe */ }
try { db.exec('ALTER TABLE qa_blocked ADD COLUMN reason TEXT'); } catch { /* já existe */ }
try { db.exec("ALTER TABLE qa_questions ADD COLUMN ai_checked INTEGER NOT NULL DEFAULT 0"); } catch { /* já existe */ }
// Regra fixa (vale sempre, com ou sem a inteligência): links não são publicados (telefone e e-mail já saem sozinhos)
const LINK = /https?:\/\/|www\.|\b[\w-]+\.(com|net|org|br|io|app|link|ly)(\b|\/)/i;
const CRISIS = /suic[ií]d|me matar|tirar (a )?minha (pr[oó]pria )?vida|quero morrer|vontade de morrer|acabar com (a )?minha vida|n[aã]o quero mais viver|me cortar|automutila|auto-?les[aã]o|overdose/i;
const CRISIS_MSG = 'Sentimos muito que você esteja passando por isso. A sua pergunta não foi publicada para você ter ajuda agora: ligue para o CVV 188 (24 horas, grátis, ou cvv.org.br) ou, em risco de vida, para o SAMU 192. Você também pode mandar mensagem para um profissional da Acolia.';
// Resposta: sem preço nem promoção (regra dos conselhos profissionais)
const PRICE = /r\$\s?\d|\b\d+\s?reais\b|gr[aá]tis|desconto|promo[cç][aã]o|primeira consulta (gr[aá]tis|sem custo)/i;

function portalsLabel(key) { return (require('./portals').PORTALS[key] || {}).area || ''; }
function proCard(p) {
  return { id: p.id, name: p.name, photo: p.photo, profession: p.profession, registry: p.registry || '', slug: p.slug, verified: !!p.verified,
    rating: require('./ratings').summary(p.id), city: p.city, state: p.state };
}
const VISIBLE_PRO = require('./serialize').isVisible;

function questionOut(q, { withAnswers = false, viewer = null } = {}) {
  const out = {
    id: q.id, slug: `${q.slug || 'pergunta'}-${q.id}`, title: q.title, body: q.body, portal: q.portal, area: portalsLabel(q.portal), specialty: q.specialty,
    created_at: q.created_at, views: q.views, hidden: q.status !== 'publicada',
    mine: !!(viewer && viewer.role === 'patient' && viewer.id === q.patient_id),
  };
  const answers = db.prepare("SELECT a.*, p.* , a.id AS aid, a.created_at AS a_created, a.status AS a_status FROM qa_answers a JOIN professionals p ON p.id = a.professional_id WHERE a.question_id = ? AND a.status = 'publicada' ORDER BY a.helpful DESC, a.id").all(q.id)
    .filter((r) => VISIBLE_PRO(r));
  out.answers_count = answers.length;
  out.answerers = answers.slice(0, 3).map((r) => ({ name: r.name, photo: r.photo }));
  if (withAnswers) {
    const voted = viewer ? new Set(db.prepare('SELECT answer_id FROM qa_votes WHERE voter = ?').all(viewer.key).map((r) => r.answer_id)) : new Set();
    out.answers = answers.map((r) => ({ id: r.aid, body: r.body, helpful: r.helpful, created_at: r.a_created, voted: voted.has(r.aid), professional: proCard(r),
      mine: !!(viewer && viewer.role === 'professional' && viewer.id === r.professional_id) }));
  }
  return out;
}
const getQ = (key) => {
  const m = /(\d+)$/.exec(String(key || ''));
  return m ? db.prepare('SELECT * FROM qa_questions WHERE id = ?').get(Number(m[1])) : null;
};
const viewerOf = (req) => {
  const r = req.auth?.role;
  if (r === 'patient' || r === 'professional') return { role: r, id: req.auth.user.id, key: `${r}:${req.auth.user.id}` };
  return { role: null, id: null, key: `ip:${req.ip || ''}:${String(req.headers['user-agent'] || '').slice(0, 40)}` };
};

// Lista e busca (todas as palavras precisam aparecer no título ou no texto)
function list({ q = '', portal = '', specialty = '', offset = 0, limit = 20, patientId = null, unansweredFor = null, viewer = null } = {}) {
  const where = ["q.status = 'publicada'"];
  const args = [];
  if (require('./portals').valid(portal)) { where.push('q.portal = ?'); args.push(portal); }
  if (specialty) { where.push('q.specialty = ?'); args.push(U.cleanText(specialty, 80)); }
  if (patientId) { where[0] = "q.status <> 'apagada'"; where.push('q.patient_id = ?'); args.push(patientId); }
  if (unansweredFor) { where.push('NOT EXISTS (SELECT 1 FROM qa_answers a WHERE a.question_id = q.id AND a.professional_id = ?)'); args.push(unansweredFor); }
  let rows = db.prepare(`SELECT q.* FROM qa_questions q WHERE ${where.join(' AND ')} ORDER BY q.id DESC LIMIT 2000`).all(...args);
  const words = U.norm(q).split(/\s+/).filter((w) => w.length > 1);
  if (words.length) {
    rows = rows.map((r) => {
      const hay = U.norm(`${r.title} ${r.body} ${r.specialty}`);
      const hits = words.filter((w) => hay.includes(w)).length;
      return { r, hits, title: words.filter((w) => U.norm(r.title).includes(w)).length };
    }).filter((x) => x.hits >= Math.max(1, Math.ceil(words.length * 0.6))).sort((a, b) => b.hits - a.hits || b.title - a.title || b.r.id - a.r.id).map((x) => x.r);
  }
  const total = rows.length;
  const o = Math.max(0, Number(offset) || 0);
  const l = Math.min(50, Math.max(1, Number(limit) || 20));
  return { total, items: rows.slice(o, o + l).map((r) => questionOut(r, { viewer })) };
}

// Avisa os profissionais da área (no sininho; no celular, no máximo um aviso a cada 6 horas)
const lastPush = new Map();
function notifyPros(q) {
  const pros = db.prepare(`SELECT p.* FROM professionals p WHERE ${require('./serialize').VISIBLE_SQL} AND COALESCE(p.portal, 'psi') = ?`).all(q.portal);
  const sp = U.norm(q.specialty);
  const target = sp ? pros.filter((p) => U.norm(p.specialties).includes(sp)) : pros;
  for (const p of (target.length ? target : pros).slice(0, 500)) {
    const info = db.prepare("INSERT INTO notifications (recipient_role, recipient_id, type, actor_role, actor_id, question_id) VALUES ('professional', ?, 'qa_question', NULL, NULL, ?)").run(p.id, q.id);
    rt.emit(`professional:${p.id}`, 'social:notification', { id: Number(info.lastInsertRowid), type: 'qa_question' });
    if (Date.now() - (lastPush.get(p.id) || 0) > 6 * 3600e3) {
      lastPush.set(p.id, Date.now());
      require('./push').notify('professional', p.id, { title: 'Nova pergunta de paciente', body: q.title.slice(0, 120), url: '/painel#perfil/perguntas/abrir', tag: 'qa-nova' });
    }
  }
}
function notifyAnswer(q, pro) {
  const info = db.prepare("INSERT INTO notifications (recipient_role, recipient_id, type, actor_role, actor_id, question_id) VALUES ('patient', ?, 'qa_answer', 'professional', ?, ?)").run(q.patient_id, pro.id, q.id);
  rt.emit(`patient:${q.patient_id}`, 'social:notification', { id: Number(info.lastInsertRowid), type: 'qa_answer' });
  require('./push').notify('patient', q.patient_id, { title: 'Sua pergunta foi respondida', body: `${pro.name} respondeu: ${q.title.slice(0, 100)}`, url: `/app#perguntas/${q.id}`, tag: `qa-${q.id}` });
}

// ---------- Rotas (/api/qa) ----------
const router = express.Router();

router.get('/', (req, res) => {
  const v = viewerOf(req);
  res.json(list({ q: req.query.q, portal: req.query.portal, specialty: req.query.specialty, offset: req.query.offset, limit: req.query.limit,
    patientId: req.query.mine === '1' && v.role === 'patient' ? v.id : null, viewer: v }));
});
// Profissional: perguntas da área dele que ele ainda não respondeu
router.get('/for-pro', (req, res) => {
  if (req.auth?.role !== 'professional') throw new U.HttpError(403, 'Só para profissionais.');
  const me = req.auth.user;
  const out = list({ portal: me.portal || 'psi', unansweredFor: me.id, limit: req.query.limit || 30, offset: req.query.offset, q: req.query.q, viewer: viewerOf(req) });
  const mine = db.prepare("SELECT COUNT(*) n FROM qa_answers WHERE professional_id = ? AND status = 'publicada'").get(me.id).n;
  res.json({ ...out, answered: mine });
});
// Respostas de um profissional (perfil)
router.get('/by-pro/:id', (req, res) => {
  const rows = db.prepare(`SELECT a.id, a.body, a.helpful, a.created_at, q.id AS qid, q.slug, q.title FROM qa_answers a JOIN qa_questions q ON q.id = a.question_id
    WHERE a.professional_id = ? AND a.status = 'publicada' AND q.status = 'publicada' ORDER BY a.helpful DESC, a.id DESC LIMIT ? OFFSET ?`)
    .all(Number(req.params.id), Math.min(30, Number(req.query.limit) || 3), Math.max(0, Number(req.query.offset) || 0));
  const total = db.prepare("SELECT COUNT(*) n FROM qa_answers a JOIN qa_questions q ON q.id = a.question_id WHERE a.professional_id = ? AND a.status = 'publicada' AND q.status = 'publicada'").get(Number(req.params.id)).n;
  res.json({ total, items: rows.map((r) => ({ id: r.id, body: r.body, helpful: r.helpful, created_at: r.created_at, question: { id: r.qid, slug: `${r.slug || 'pergunta'}-${r.qid}`, title: r.title } })) });
});
router.get('/:key', (req, res) => {
  const q = getQ(req.params.key);
  const v = viewerOf(req);
  if (!q || q.status === 'apagada' || (q.status !== 'publicada' && !(v.role === 'patient' && v.id === q.patient_id))) throw new U.HttpError(404, 'Pergunta não encontrada.');
  if (require('./stats') && v.role !== 'professional') db.prepare('UPDATE qa_questions SET views = views + 1 WHERE id = ?').run(q.id);
  // Estatística de quem respondeu: "Pessoas que viram suas respostas"
  for (const a of db.prepare("SELECT professional_id FROM qa_answers WHERE question_id = ? AND status = 'publicada'").all(q.id)) require('./stats').bump(req, a.professional_id, 'qa');
  res.json(questionOut(q, { withAnswers: true, viewer: v }));
});

// Paciente pergunta (anônimo)
router.post('/', async (req, res) => {
  if (req.auth?.role !== 'patient') throw new U.HttpError(req.auth ? 403 : 401, 'Crie sua conta grátis (ou entre) para fazer uma pergunta.');
  const me = req.auth.user;
  const title = clean(req.body.title, 160).replace(/\s+/g, ' ').trim();
  const body = clean(req.body.body, 2000).trim();
  if (title.length < 10) throw new U.HttpError(400, 'Escreva a sua pergunta (pelo menos 10 letras).');
  const AI = require('./qaAI');
  const block = (category, reason, message) => {
    db.prepare('INSERT INTO qa_blocked (patient_id, text, category, reason) VALUES (?, ?, ?, ?)').run(me.id, `${title}\n${body}`, category, reason || '');
    throw Object.assign(new U.HttpError(422, message), { extra: { crisis: category === 'crise', emergency: category === 'emergencia', category } });
  };
  if (CRISIS.test(`${title} ${body}`)) block('crise', 'Regra fixa: palavras de crise', CRISIS_MSG);
  if (LINK.test(`${title} ${body}`)) block('propaganda', 'Regra fixa: link', AI.MESSAGES.propaganda);
  const portal = require('./portals').valid(req.body.portal) ? req.body.portal : 'psi';
  // Versão 3.9: inteligência (Gemini), se o administrador ligou: publicar, crise, emergência ou recusar com orientação
  const ai = await AI.classify({ title, body, area: require('./portals').PORTALS[portal]?.area });
  if (ai && ai.decisao !== 'publicar') block(ai.categoria, `Inteligência: ${ai.motivo}`, ai.categoria === 'crise' ? CRISIS_MSG : ai.message);
  const specialty = U.cleanText(req.body.specialty, 80);
  const today = db.prepare("SELECT COUNT(*) n FROM qa_questions WHERE patient_id = ? AND created_at >= ?").get(me.id, new Date(Date.now() - 864e5).toISOString()).n;
  if (today >= 5) throw new U.HttpError(429, 'Você já fez 5 perguntas hoje. Tente de novo amanhã.');
  const info = db.prepare('INSERT INTO qa_questions (patient_id, portal, specialty, title, body, slug) VALUES (?, ?, ?, ?, ?, ?)').run(me.id, portal, specialty, title, body, slugify(title));
  if (ai) db.prepare('UPDATE qa_questions SET ai_checked = 1 WHERE id = ?').run(Number(info.lastInsertRowid));
  const q = db.prepare('SELECT * FROM qa_questions WHERE id = ?').get(Number(info.lastInsertRowid));
  try { notifyPros(q); } catch (e) { console.warn('[perguntas] aviso', e.message); }
  require('./cloud').scheduleBackup();
  res.status(201).json(questionOut(q, { withAnswers: true, viewer: viewerOf(req) }));
});
// Paciente apaga a própria pergunta
router.delete('/:key', (req, res) => {
  const q = getQ(req.params.key);
  if (!q || req.auth?.role !== 'patient' || q.patient_id !== req.auth.user.id) throw new U.HttpError(404, 'Pergunta não encontrada.');
  db.prepare("UPDATE qa_questions SET status = 'apagada' WHERE id = ?").run(q.id);
  res.json({ ok: true });
});

// Profissional responde (uma resposta por pergunta; dá para editar e apagar)
function checkAnswer(text) {
  const body = clean(text, 4000).trim();
  if (body.length < 30) throw new U.HttpError(400, 'Escreva uma resposta um pouco mais completa (pelo menos 30 letras).');
  if (PRICE.test(body)) throw new U.HttpError(400, 'Pelas regras dos conselhos profissionais, a resposta não pode falar de valor, desconto ou promoção. Tire essa parte e envie de novo.');
  return body;
}
router.post('/:key/answers', (req, res) => {
  if (req.auth?.role !== 'professional') throw new U.HttpError(403, 'Só profissionais respondem as perguntas.');
  if (req.auth.secretary) throw new U.HttpError(403, 'Só o profissional responde.');
  const me = req.auth.user;
  if (!VISIBLE_PRO(me)) throw new U.HttpError(403, 'Seu perfil precisa estar ativo na vitrine para responder.');
  const q = getQ(req.params.key);
  if (!q || q.status !== 'publicada') throw new U.HttpError(404, 'Pergunta não encontrada.');
  const body = checkAnswer(req.body.body);
  const had = db.prepare('SELECT id FROM qa_answers WHERE question_id = ? AND professional_id = ?').get(q.id, me.id);
  if (had) db.prepare("UPDATE qa_answers SET body = ?, status = 'publicada', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(body, had.id);
  else {
    db.prepare('INSERT INTO qa_answers (question_id, professional_id, body) VALUES (?, ?, ?)').run(q.id, me.id, body);
    try { notifyAnswer(q, me); } catch (e) { console.warn('[perguntas] aviso', e.message); }
  }
  require('./cloud').scheduleBackup();
  res.status(had ? 200 : 201).json(questionOut(q, { withAnswers: true, viewer: viewerOf(req) }));
});
router.delete('/answers/:id', (req, res) => {
  const a = db.prepare('SELECT * FROM qa_answers WHERE id = ?').get(Number(req.params.id));
  if (!a || req.auth?.role !== 'professional' || a.professional_id !== req.auth.user.id) throw new U.HttpError(404, 'Resposta não encontrada.');
  db.prepare('DELETE FROM qa_answers WHERE id = ?').run(a.id);
  db.prepare('DELETE FROM qa_votes WHERE answer_id = ?').run(a.id);
  res.json({ ok: true });
});
// "Esta resposta me ajudou" (uma vez por pessoa; tocar de novo desfaz)
router.post('/answers/:id/helpful', (req, res) => {
  const a = db.prepare("SELECT * FROM qa_answers WHERE id = ? AND status = 'publicada'").get(Number(req.params.id));
  if (!a) throw new U.HttpError(404, 'Resposta não encontrada.');
  const v = viewerOf(req);
  if (v.role === 'professional' && v.id === a.professional_id) throw new U.HttpError(400, 'Você não pode marcar a sua própria resposta.');
  const had = db.prepare('SELECT 1 FROM qa_votes WHERE answer_id = ? AND voter = ?').get(a.id, v.key);
  if (had) db.prepare('DELETE FROM qa_votes WHERE answer_id = ? AND voter = ?').run(a.id, v.key);
  else db.prepare('INSERT INTO qa_votes (answer_id, voter) VALUES (?, ?)').run(a.id, v.key);
  const n = db.prepare('SELECT COUNT(*) n FROM qa_votes WHERE answer_id = ?').get(a.id).n;
  db.prepare('UPDATE qa_answers SET helpful = ? WHERE id = ?').run(n, a.id);
  res.json({ helpful: n, voted: !had });
});

// ---------- Equipe da Acolia (admin) ----------
function adminList() {
  return db.prepare("SELECT q.*, pa.name AS patient_name FROM qa_questions q LEFT JOIN patients pa ON pa.id = q.patient_id WHERE q.status <> 'apagada' ORDER BY q.id DESC LIMIT 300").all().map((q) => ({
    ...questionOut(q, { withAnswers: false }), patient_name: q.patient_name,
    answers: db.prepare('SELECT a.id, a.body, a.status, p.name AS pro_name, p.profession FROM qa_answers a JOIN professionals p ON p.id = a.professional_id WHERE a.question_id = ? ORDER BY a.id').all(q.id),
  }));
}
const setQuestionHidden = (id, hidden) => db.prepare('UPDATE qa_questions SET status = ? WHERE id = ?').run(hidden ? 'oculta' : 'publicada', Number(id));
const setAnswerHidden = (id, hidden) => db.prepare('UPDATE qa_answers SET status = ? WHERE id = ?').run(hidden ? 'oculta' : 'publicada', Number(id));

// Para o Google: perguntas publicadas com resposta
function forSitemap() {
  return db.prepare("SELECT q.id, q.slug, q.created_at FROM qa_questions q WHERE q.status = 'publicada' AND EXISTS (SELECT 1 FROM qa_answers a WHERE a.question_id = q.id AND a.status = 'publicada') ORDER BY q.id DESC LIMIT 5000").all();
}

// Administração: as perguntas que não foram publicadas (com o motivo)
const blockedList = () => db.prepare('SELECT b.*, p.name AS patient_name FROM qa_blocked b LEFT JOIN patients p ON p.id = b.patient_id ORDER BY b.id DESC LIMIT 60').all()
  .map((b) => ({ id: b.id, text: b.text, category: b.category || 'crise', reason: b.reason || 'Regra fixa: palavras de crise', patient_name: b.patient_name || '', created_at: b.created_at }));

module.exports = { blockedList, router, list, getQ, questionOut, adminList, setQuestionHidden, setAnswerHidden, forSitemap, slugify, CRISIS_MSG };
