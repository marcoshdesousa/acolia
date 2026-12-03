'use strict';
// Versão 2.7: estatísticas do perfil do profissional.
//  view    — alguém abriu o perfil (cada pessoa conta uma vez por dia; o próprio profissional não conta)
//  search  — o perfil apareceu numa busca (uma vez por dia por pessoa)
//  msg     — tocou em "Enviar mensagem"
//  book    — tocou em "Agendar consulta"
//  maps    — abriu o endereço no Google Maps
// Agendamentos vêm das próprias consultas (marcadas no período).
const { db } = require('./db');

db.exec(`CREATE TABLE IF NOT EXISTS profile_stats (
  professional_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (professional_id, day, kind)
)`);

const KINDS = ['view', 'search', 'msg', 'book', 'maps', 'qa']; // qa: viram as suas respostas (perguntas e respostas)
const today = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10); // dia de Brasília
// Quem já contou hoje (em memória; zera sozinho na virada do dia)
let seenDay = today();
let seen = new Set();
function once(key) {
  const d = today();
  if (d !== seenDay) { seenDay = d; seen = new Set(); }
  if (seen.has(key)) return false;
  if (seen.size > 200000) seen = new Set(); // não cresce sem limite
  seen.add(key);
  return true;
}
// Quem está olhando: a conta (se tiver) ou o endereço do aparelho
function viewerKey(req) {
  if (req.auth?.user) return `${req.auth.role}:${req.auth.user.id}`;
  return `ip:${req.ip || req.socket?.remoteAddress || '?'}:${String(req.headers['user-agent'] || '').slice(0, 60)}`;
}
const isSelf = (req, proId) => req.auth?.role === 'professional' && req.auth.user?.id === Number(proId);
const isBot = (req) => /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp/i.test(String(req.headers['user-agent'] || ''));

const upsert = db.prepare(`INSERT INTO profile_stats (professional_id, day, kind, n) VALUES (?, ?, ?, 1)
  ON CONFLICT(professional_id, day, kind) DO UPDATE SET n = n + 1`);

function bump(req, proId, kind) {
  if (!KINDS.includes(kind) || !proId || isSelf(req, proId) || isBot(req)) return false;
  if (!once(`${viewerKey(req)}|${proId}|${kind}`)) return false;
  upsert.run(Number(proId), today(), kind);
  return true;
}
// Busca: conta cada profissional que apareceu (uma vez por dia por pessoa)
function searched(req, ids) {
  if (isBot(req) || !ids.length) return;
  const vk = viewerKey(req);
  const d = today();
  db.exec('BEGIN');
  try {
    for (const id of ids.slice(0, 200)) {
      if (isSelf(req, id) || !once(`${vk}|${id}|search`)) continue;
      upsert.run(id, d, 'search');
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// Resumo para o painel: totais do período, o período anterior (para comparar) e a série por dia
function summary(proId, days = 30) {
  const n = [7, 30, 90].includes(Number(days)) ? Number(days) : 30;
  const end = today();
  const dayAdd = (d, k) => new Date(Date.parse(`${d}T12:00:00Z`) + k * 864e5).toISOString().slice(0, 10);
  const from = dayAdd(end, -(n - 1));
  const prevFrom = dayAdd(from, -n);
  const totals = (a, b) => {
    const out = Object.fromEntries(KINDS.map((k) => [k, 0]));
    for (const r of db.prepare('SELECT kind, SUM(n) n FROM profile_stats WHERE professional_id = ? AND day >= ? AND day <= ? GROUP BY kind').all(proId, a, b)) out[r.kind] = r.n;
    // Consultas marcadas no período (pelo dia em que foram marcadas; contam as confirmadas e as que aconteceram)
    out.appointments = db.prepare(`SELECT COUNT(*) n FROM appointments WHERE professional_id = ? AND status IN ('confirmada', 'concluida', 'aguardando_paciente')
      AND date(created_at, '-3 hours') >= ? AND date(created_at, '-3 hours') <= ?`).get(proId, a, b).n;
    out.conversations = db.prepare("SELECT COUNT(*) n FROM conversations WHERE professional_id = ? AND date(created_at, '-3 hours') >= ? AND date(created_at, '-3 hours') <= ?").get(proId, a, b).n;
    return out;
  };
  const cur = totals(from, end);
  const prev = totals(prevFrom, dayAdd(from, -1));
  const rows = db.prepare("SELECT day, kind, n FROM profile_stats WHERE professional_id = ? AND day >= ? AND kind IN ('view', 'search') ").all(proId, from);
  const series = [];
  for (let d = from; d <= end; d = dayAdd(d, 1)) {
    series.push({ day: d, view: rows.find((r) => r.day === d && r.kind === 'view')?.n || 0, search: rows.find((r) => r.day === d && r.kind === 'search')?.n || 0 });
  }
  const rating = require('./ratings').summary(proId);
  return { days: n, from, to: end, totals: cur, previous: prev, series, rating };
}

module.exports = { KINDS, bump, searched, summary };
