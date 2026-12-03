'use strict';
// Versão 2.8: Google Agenda (e Apple, Outlook): um link de assinatura secreto (formato iCalendar).
// O profissional (ou o paciente) cola o link no Google Agenda, em "Outras agendas → Do URL", e as consultas
// marcadas, remarcadas e canceladas aparecem lá sozinhas. O Google atualiza a agenda de tempos em tempos
// (pode levar algumas horas). Quem tiver o link vê as consultas: dá para gerar um link novo (o antigo para).
// Privacidade: no evento vai só o primeiro nome do paciente e a inicial do sobrenome.
const crypto = require('node:crypto');
const express = require('express');
const { db } = require('./db');
const U = require('./util');

db.exec(`CREATE TABLE IF NOT EXISTS calendar_tokens (
  role TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  token TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_fetch_at TEXT,
  PRIMARY KEY (role, user_id)
)`);

const newToken = () => crypto.randomBytes(24).toString('base64url');
function tokenFor(role, userId, { reset = false } = {}) {
  const row = db.prepare('SELECT token FROM calendar_tokens WHERE role = ? AND user_id = ?').get(role, userId);
  if (row && !reset) return row.token;
  const t = newToken();
  db.prepare(`INSERT INTO calendar_tokens (role, user_id, token) VALUES (?, ?, ?)
    ON CONFLICT(role, user_id) DO UPDATE SET token = excluded.token, created_at = datetime('now'), last_fetch_at = NULL`).run(role, userId, t);
  return t;
}
function info(req, role, userId, opts) {
  const token = tokenFor(role, userId, opts);
  const host = req.get('host');
  const https = `${req.get('x-forwarded-proto') || req.protocol}://${host}/agenda/${token}.ics`;
  const row = db.prepare('SELECT last_fetch_at FROM calendar_tokens WHERE token = ?').get(token);
  return {
    url: https,
    webcal: `webcal://${host}/agenda/${token}.ics`,
    google: `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(`webcal://${host}/agenda/${token}.ics`)}`,
    last_fetch_at: row?.last_fetch_at || null,
  };
}

const text = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
const stamp = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
// Linhas do iCalendar com no máximo 75 caracteres (as seguintes começam com espaço)
function fold(line) {
  const out = [];
  let rest = line;
  while (Buffer.byteLength(rest, 'utf8') > 74) {
    let k = 74;
    while (Buffer.byteLength(rest.slice(0, k), 'utf8') > 74) k--;
    out.push(rest.slice(0, k));
    rest = ` ${rest.slice(k)}`;
  }
  out.push(rest);
  return out.join('\r\n');
}
const shortName = (n) => { const p = String(n || '').trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0] || 'Paciente'; };

function feed(role, userId, host) {
  const G = require('./agenda');
  const B = require('./booking');
  const since = new Date(Date.now() - 60 * 864e5).toISOString();
  const col = role === 'professional' ? 'professional_id' : 'patient_id';
  const rows = db.prepare(`SELECT a.*, pa.name AS pat_name, p.name AS pro_name, p.profession FROM appointments a
    JOIN patients pa ON pa.id = a.patient_id JOIN professionals p ON p.id = a.professional_id
    WHERE a.${col} = ? AND a.start_at >= ? AND a.status IN ('confirmada', 'concluida', 'aguardando_paciente', 'cancelada', 'reembolsada', 'reembolso_pendente')
    ORDER BY a.start_at LIMIT 1000`).all(userId, since);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Acolia//Agenda//PT-BR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${role === 'professional' ? 'Consultas na Acolia' : 'Minhas consultas (Acolia)'}`, 'X-WR-TIMEZONE:America/Sao_Paulo',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  for (const a of rows) {
    const pro = G.getPro(a.professional_id);
    const loc = a.modality === 'presencial' ? B.addressAt(pro, a.address_idx || 0) : null;
    const cancelled = !['confirmada', 'concluida', 'aguardando_paciente'].includes(a.status);
    const who = role === 'professional' ? shortName(a.pat_name) : a.pro_name;
    const summary = `${cancelled ? 'CANCELADA: ' : ''}Consulta ${a.modality === 'presencial' ? 'presencial' : 'online'} · ${who}`;
    const desc = [
      role === 'professional' ? `Paciente: ${shortName(a.pat_name)}` : `${a.pro_name} (${a.profession})`,
      `Pagamento: ${B.billingLabel(a)}`,
      a.modality === 'presencial' ? '' : 'Online: a chamada de vídeo abre na conversa da Acolia 5 minutos antes.',
      role === 'professional' ? `Abrir: https://${host}/painel#atendimento` : `Abrir: https://${host}/app#chat/${a.conversation_id || ''}`,
    ].filter(Boolean).join('\n');
    lines.push('BEGIN:VEVENT', `UID:consulta-${a.id}@acolia`, `DTSTAMP:${stamp(a.updated_at || a.created_at || new Date().toISOString())}`,
      `DTSTART:${stamp(a.start_at)}`, `DTEND:${stamp(a.end_at)}`, fold(`SUMMARY:${text(summary)}`), fold(`DESCRIPTION:${text(desc)}`),
      fold(`LOCATION:${text(loc ? [loc.name, loc.address, loc.place].filter(Boolean).join(', ') : 'Online (Acolia)')}`),
      `STATUS:${cancelled ? 'CANCELLED' : 'CONFIRMED'}`, 'TRANSP:OPAQUE');
    if (!cancelled) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Consulta em 1 hora', 'TRIGGER:-PT1H', 'END:VALARM');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

// Público (sem login): o Google busca por aqui. O token é o segredo.
const publicRouter = express.Router();
publicRouter.get('/agenda/:token.ics', (req, res) => {
  const row = db.prepare('SELECT * FROM calendar_tokens WHERE token = ?').get(String(req.params.token || ''));
  if (!row) return res.status(404).type('text/plain').send('Agenda não encontrada. Gere um link novo na Acolia.');
  db.prepare("UPDATE calendar_tokens SET last_fetch_at = datetime('now') WHERE token = ?").run(row.token);
  res.set('Cache-Control', 'private, max-age=300');
  res.set('X-Robots-Tag', 'noindex');
  res.type('text/calendar; charset=utf-8').send(feed(row.role, row.user_id, req.get('host')));
});

// Com login: ver o link e gerar um novo
const router = express.Router();
router.use((req, res, next) => {
  const r = req.auth?.role;
  if (r !== 'professional' && r !== 'patient') return next(new U.HttpError(401, 'Entre na sua conta.'));
  if (req.auth.secretary) return next(new U.HttpError(403, 'Só o profissional liga a agenda.'));
  next();
});
router.get('/', (req, res) => res.json(info(req, req.auth.role, req.auth.user.id)));
router.post('/reset', (req, res) => res.json(info(req, req.auth.role, req.auth.user.id, { reset: true })));

module.exports = { router, publicRouter, feed, tokenFor };
