'use strict';
// Secretária — versão 3.1 (no esquema da Doctoralia, e melhor).
//
//  • O profissional CONVIDA a secretária por um link (manda pelo WhatsApp). Ela abre o link, cria a própria
//    conta (nome, e-mail, WhatsApp e senha) — ou entra com a conta que já tem — e passa a ajudar.
//  • Várias secretárias por profissional. A 1ª é grátis; cada uma a mais custa R$ 9,90 por mês, somado à
//    mensalidade do profissional (ex.: plano de R$ 29,90 + 1 secretária a mais = R$ 39,80), tudo no Pix.
//  • Uma secretária pode ajudar VÁRIOS profissionais (quem divide consultório): ela troca de profissional
//    no painel, sem sair.
//  • Permissões por caixinha (o profissional liga e desliga): conversas, agenda e consultas, pacientes,
//    financeiro e perfil. Nunca: prontuário, chamadas de vídeo, documentos (levam a assinatura dele), dados
//    sigilosos (CPF e nascimento), pagamento/chave Pix, senha e conta, e a própria lista de secretárias.
//  • Tudo o que ela faz fica registrado ("Ana remarcou uma consulta") e o profissional vê.
//  • Ela entra no painel DO profissional (sessão de profissional marcada com secretary_id), então as telas
//    são as mesmas — só aparece o que ela pode usar.
const { AsyncLocalStorage } = require('node:async_hooks');
const crypto = require('node:crypto');
const { db } = require('./db');
const U = require('./util');

db.exec(`
CREATE TABLE IF NOT EXISTS secretaries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  professional_id INTEGER NOT NULL UNIQUE REFERENCES professionals(id) ON DELETE CASCADE,
  login TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS sec_people (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  login TEXT NOT NULL UNIQUE,         -- e-mail (ou o login antigo "secretaria.xxxxxx")
  phone TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ativo',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS sec_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  secretary_id INTEGER NOT NULL,
  professional_id INTEGER NOT NULL,
  perms TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'ativo',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at TEXT,
  UNIQUE (secretary_id, professional_id)
);
CREATE TABLE IF NOT EXISTS sec_invites (
  token TEXT PRIMARY KEY,
  professional_id INTEGER NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  perms TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  used_by INTEGER
);
CREATE TABLE IF NOT EXISTS sec_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  professional_id INTEGER NOT NULL,
  secretary_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_sec_log_pro ON sec_log(professional_id, id);
`);

// Permissões (o que cada caixinha libera). Padrão do convite: tudo, menos o financeiro.
const PERMS = {
  chat: ['Conversas', 'Ler e responder as mensagens dos pacientes (o paciente vê como mensagem sua; você vê o selo "Secretária").'],
  agenda: ['Agenda e consultas', 'Marcar, remarcar e cancelar consultas, fechar horários, mudar os horários da agenda e confirmar a presença.'],
  pacientes: ['Pacientes', 'Ver e organizar "Meus pacientes" (sem CPF e sem o prontuário).'],
  perfil: ['Perfil', 'Mudar fotos, serviços, planos de saúde, endereços e redes sociais do seu perfil.'],
  financeiro: ['Financeiro', 'Ver quanto entrou, o que falta confirmar e os reembolsos.'],
};
const DEFAULT_PERMS = { chat: true, agenda: true, pacientes: true, perfil: true, financeiro: false };
function cleanPerms(v) {
  let o = v;
  if (typeof v === 'string') { try { o = JSON.parse(v); } catch { o = {}; } }
  const out = {};
  for (const k of Object.keys(PERMS)) out[k] = o && o[k] !== undefined ? !!o[k] : DEFAULT_PERMS[k];
  return out;
}

const EXTRA_CENTS = 990; // cada secretária a mais (a 1ª é grátis)
const FREE = 1;

// Secretárias antigas (uma por profissional, login gerado): viram contas novas, com tudo liberado
(function migrateOnce() {
  db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'sec_v31_migrated'").get()) return;
  for (const s of db.prepare('SELECT * FROM secretaries').all()) {
    if (db.prepare('SELECT 1 FROM sec_people WHERE login = ?').get(s.login)) continue;
    const info = db.prepare('INSERT INTO sec_people (name, login, password_hash, created_at, last_login_at) VALUES (?, ?, ?, ?, ?)').run('Secretária', s.login, s.password_hash, s.created_at, s.last_login_at);
    db.prepare('INSERT OR IGNORE INTO sec_links (secretary_id, professional_id, perms) VALUES (?, ?, ?)').run(Number(info.lastInsertRowid), s.professional_id, JSON.stringify({ ...DEFAULT_PERMS, financeiro: false }));
  }
  // As sessões antigas de secretária saem (ela entra de novo com o mesmo login e senha)
  db.prepare('DELETE FROM sessions WHERE secretary_id IS NOT NULL').run();
  db.prepare("INSERT INTO settings (key, value) VALUES ('sec_v31_migrated', datetime('now'))").run();
}());

// Quem está fazendo o pedido (para marcar as mensagens da secretária sem mudar cada rota)
const ctx = new AsyncLocalStorage();
const current = () => ctx.getStore()?.secretaryId || null;

const personByLogin = (login) => db.prepare('SELECT * FROM sec_people WHERE login = ?').get(String(login || '').trim().toLowerCase()) || null;
// Sessão: a secretária só vale enquanto o vínculo com aquele profissional estiver ativo
function sessionSecretary(secretaryId, proId) {
  const r = db.prepare(`SELECT p.id, p.name, p.login, p.phone, l.perms FROM sec_people p JOIN sec_links l ON l.secretary_id = p.id
    WHERE p.id = ? AND l.professional_id = ? AND l.status = 'ativo' AND p.status = 'ativo'`).get(secretaryId, proId);
  return r ? { id: r.id, name: r.name, login: r.login, perms: cleanPerms(r.perms) } : null;
}
// Os profissionais que ela ajuda (para trocar no painel)
function prosOf(secretaryId) {
  return db.prepare(`SELECT pr.id, pr.name, pr.photo, pr.profession, l.last_used_at FROM sec_links l JOIN professionals pr ON pr.id = l.professional_id
    WHERE l.secretary_id = ? AND l.status = 'ativo' AND pr.status IN ('aprovado', 'restrito', 'bloqueado') ORDER BY COALESCE(l.last_used_at, l.created_at) DESC`).all(secretaryId);
}
const touch = (secretaryId, proId) => db.prepare("UPDATE sec_links SET last_used_at = datetime('now') WHERE secretary_id = ? AND professional_id = ?").run(secretaryId, proId);

// ---------- Do profissional ----------
function listFor(proId) {
  const cc = hasClinicCol();
  const items = db.prepare(`SELECT p.id, p.name, p.login, p.phone, p.last_login_at, l.perms, l.created_at, l.last_used_at${cc ? ', l.clinic_id, c.name AS clinic_name' : ''}
    FROM sec_links l JOIN sec_people p ON p.id = l.secretary_id ${cc ? 'LEFT JOIN clinics c ON c.id = l.clinic_id' : ''}
    WHERE l.professional_id = ? AND l.status = 'ativo' ORDER BY ${cc ? 'l.clinic_id IS NOT NULL, ' : ''}l.id`).all(proId)
    .map((r) => ({ ...r, login: r.login.includes('@') ? r.login : '', perms: cleanPerms(r.perms), clinic: r.clinic_id ? r.clinic_name : null }));
  const invites = db.prepare("SELECT token, name, perms, created_at, expires_at FROM sec_invites WHERE professional_id = ? AND used_at IS NULL AND expires_at > datetime('now') ORDER BY created_at DESC").all(proId)
    .map((i) => ({ ...i, perms: cleanPerms(i.perms) }));
  return { items, invites, billing: billing(proId), perms: Object.entries(PERMS).map(([key, [label, help]]) => ({ key, label, help })) };
}
const hasClinicCol = () => { try { db.prepare('SELECT clinic_id FROM sec_links LIMIT 0').all(); return true; } catch { return false; } };
// Só as secretárias do profissional (a recepção da clínica entra no plano da clínica, sem custo para ele)
const activeCount = (proId) => db.prepare(`SELECT COUNT(*) n FROM sec_links WHERE professional_id = ? AND status = 'ativo'${hasClinicCol() ? ' AND clinic_id IS NULL' : ''}`).get(proId).n;
// Quanto as secretárias somam na mensalidade
function billing(proId) {
  const n = activeCount(proId);
  const extras = Math.max(0, n - FREE);
  return { count: n, free: FREE, extras, extra_cents: EXTRA_CENTS, total_extra_cents: extras * EXTRA_CENTS };
}
function createInvite(proId, { name = '', perms } = {}) {
  const open = db.prepare("SELECT COUNT(*) n FROM sec_invites WHERE professional_id = ? AND used_at IS NULL AND expires_at > datetime('now')").get(proId).n;
  if (open >= 10) throw new U.HttpError(400, 'Você já tem 10 convites esperando. Apague algum antes de criar outro.');
  if (activeCount(proId) >= 20) throw new U.HttpError(400, 'Você pode ter até 20 secretárias.');
  const token = crypto.randomBytes(18).toString('base64url');
  db.prepare("INSERT INTO sec_invites (token, professional_id, name, perms, expires_at) VALUES (?, ?, ?, ?, datetime('now', '+7 days'))")
    .run(token, proId, U.cleanText(name, 80), JSON.stringify(cleanPerms(perms)));
  return token;
}
const dropInvite = (proId, token) => db.prepare('DELETE FROM sec_invites WHERE token = ? AND professional_id = ? AND used_at IS NULL').run(String(token), proId);
function setPerms(proId, secId, perms) {
  const ok = db.prepare("UPDATE sec_links SET perms = ? WHERE professional_id = ? AND secretary_id = ? AND status = 'ativo'").run(JSON.stringify(cleanPerms(perms)), proId, Number(secId)).changes;
  if (!ok) throw new U.HttpError(404, 'Secretária não encontrada.');
}
function unlink(proId, secId) {
  db.prepare("UPDATE sec_links SET status = 'removido' WHERE professional_id = ? AND secretary_id = ?").run(proId, Number(secId));
  db.prepare("DELETE FROM sessions WHERE role = 'professional' AND user_id = ? AND secretary_id = ?").run(proId, Number(secId)); // sai na hora
}
function logFor(proId, limit = 100) {
  return db.prepare(`SELECT l.action, l.at, p.name FROM sec_log l LEFT JOIN sec_people p ON p.id = l.secretary_id WHERE l.professional_id = ? ORDER BY l.id DESC LIMIT ?`).all(proId, Math.min(300, Number(limit) || 100));
}

// ---------- Convite (página aberta) ----------
function inviteInfo(token) {
  const i = db.prepare("SELECT * FROM sec_invites WHERE token = ?").get(String(token || ''));
  if (!i) return null;
  const pro = db.prepare('SELECT id, name, photo, profession, status FROM professionals WHERE id = ?').get(i.professional_id);
  const valid = !i.used_at && i.expires_at > new Date().toISOString().replace('T', ' ').slice(0, 19) && pro && ['aprovado', 'restrito', 'bloqueado'].includes(pro.status);
  return { valid, used: !!i.used_at, name: i.name, professional: pro ? { name: pro.name, photo: pro.photo, profession: pro.profession } : null,
    perms: Object.entries(cleanPerms(i.perms)).filter(([, v]) => v).map(([k]) => PERMS[k][0]), row: i };
}
// Aceitar: com conta nova (nome, e-mail, WhatsApp, senha) ou com a conta que já tem (e-mail e senha)
function accept(token, b) {
  const info = inviteInfo(token);
  if (!info) throw new U.HttpError(404, 'Convite não encontrado. Peça um link novo ao profissional.');
  if (info.used) throw new U.HttpError(409, 'Este convite já foi usado. Peça um link novo ao profissional.');
  if (!info.valid) throw new U.HttpError(410, 'Este convite venceu (vale 7 dias). Peça um link novo ao profissional.');
  const person = findOrCreatePerson(b);
  const i = info.row;
  db.prepare(`INSERT INTO sec_links (secretary_id, professional_id, perms) VALUES (?, ?, ?)
    ON CONFLICT(secretary_id, professional_id) DO UPDATE SET status = 'ativo', perms = excluded.perms, clinic_id = NULL`).run(person.id, i.professional_id, i.perms);
  db.prepare("UPDATE sec_invites SET used_at = datetime('now'), used_by = ? WHERE token = ?").run(person.id, i.token);
  log(i.professional_id, person.id, 'Aceitou o convite e começou a ajudar');
  return { person, professionalId: i.professional_id };
}
// Conta da secretária: entra com a que já tem (e-mail e senha) ou cria (nome, e-mail, WhatsApp e senha)
function findOrCreatePerson(b) {
  const login = U.cleanText(b.login, 160).toLowerCase();
  let person = personByLogin(login);
  if (b.mode === 'existing' || (person && !b.name)) {
    if (!person || !U.verifyPassword(String(b.password || ''), person.password_hash)) throw new U.HttpError(401, 'E-mail ou senha incorretos.');
  } else {
    if (person) throw new U.HttpError(409, 'Já existe uma conta de secretária com este e-mail. Toque em "Já tenho conta" e entre com a sua senha.');
    const name = U.cleanText(b.name, 120);
    if (!U.isFullName(name)) throw new U.HttpError(400, 'Informe o seu nome e sobrenome.');
    if (!U.isValidEmail(login)) throw new U.HttpError(400, 'Informe um e-mail válido (você vai entrar com ele).');
    const others = require('./portals').KEYS.filter((k) => k !== 'psi').map((k) => `${login}#${k}`);
    if (db.prepare(`SELECT 1 FROM professionals WHERE email = ? OR email IN (${others.map(() => '?').join(', ')})`).get(login, ...others)) {
      throw new U.HttpError(409, 'Este e-mail já é de uma conta de profissional. Use outro e-mail para a conta de secretária.');
    }
    const phone = U.onlyDigits(b.phone);
    if (phone.length < 10 || phone.length > 13) throw new U.HttpError(400, 'Informe o seu WhatsApp com DDD.');
    if (String(b.password || '').length < 6) throw new U.HttpError(400, 'A senha precisa ter pelo menos 6 caracteres.');
    const r = db.prepare('INSERT INTO sec_people (name, login, phone, password_hash) VALUES (?, ?, ?, ?)').run(name, login, phone, U.hashPassword(b.password));
    person = db.prepare('SELECT * FROM sec_people WHERE id = ?').get(Number(r.lastInsertRowid));
  }
  return person;
}

// ---------- Registro do que ela faz ----------
function log(proId, secId, action) {
  db.prepare('INSERT INTO sec_log (professional_id, secretary_id, action) VALUES (?, ?, ?)').run(proId, secId, action);
}
const ACTIONS = [
  ['POST', /^\/api\/chat\/conversations\/\d+\/messages/, 'Respondeu uma conversa'],
  ['POST', /^\/api\/chat\/conversations\/\d+\/(photo|audio|location)/, 'Mandou um arquivo numa conversa'],
  ['POST', /^\/api\/agenda\/propose$/, 'Marcou uma consulta'],
  ['POST', /^\/api\/agenda\/appointments\/\d+\/reschedule$/, 'Remarcou uma consulta'],
  ['POST', /^\/api\/agenda\/appointments\/\d+\/(pro-cancel|withdraw)$/, 'Cancelou uma consulta'],
  ['POST', /^\/api\/agenda\/appointments\/\d+\/presencial-result$/, 'Confirmou a presença numa consulta'],
  ['POST', /^\/api\/agenda\/appointments\/\d+\/(manual-result|send-pix|refund-done)$/, 'Atualizou o pagamento de uma consulta'],
  ['PUT', /^\/api\/agenda\/settings$/, 'Mudou a agenda'],
  ['POST', /^\/api\/agenda\/blocks$/, 'Fechou um horário'],
  ['DELETE', /^\/api\/agenda\/blocks\/\d+$/, 'Liberou um horário'],
  ['PUT', /^\/api\/professional\/profile$/, 'Editou o perfil'],
  [null, /^\/api\/professional\/photos/, 'Mudou as fotos do perfil'],
  [null, /^\/api\/professional\/patients/, 'Atualizou Meus pacientes'],
  ['POST', /^\/api\/professional\/accepts-messages$/, 'Ligou/desligou mensagens e agendamentos'],
];
function logger(req, res, next) {
  const sec = req.auth?.secretary;
  if (!sec || req.method === 'GET') return next();
  const p = req.originalUrl.split('?')[0];
  const hit = ACTIONS.find(([m, re]) => (!m || m === req.method) && re.test(p));
  if (hit) res.on('finish', () => { if (res.statusCode < 400) try { log(req.auth.user.id, sec.id, hit[2]); } catch { /* ignora */ } });
  next();
}

// ---------- O que a secretária NÃO pode (conferido no servidor) ----------
const DENY = [
  ['POST', /^\/api\/professional\/(photo|gallery\/[^/]+|slug|password|delete|first-password|cpf|plan)$/, 'mudar a foto principal, o link, a senha, o plano ou a conta'],
  ['DELETE', /^\/api\/professional\/gallery\/[^/]+$/, 'mudar o perfil'],
  [null, /^\/api\/professional\/secretar(y|ies)(\/.*)?$/, 'mexer nas secretárias'],
  [null, /^\/api\/professional\/patient-data(\/.*)?$/, 'ver os dados dos pacientes (CPF e nascimento): só o profissional, que assinou o termo de sigilo'],
  [null, /^\/api\/professional\/records(\/.*)?$/, 'abrir o prontuário: é sigiloso, só o profissional'],
  [null, /^\/api\/agenda\/(asaas|payment)$/, 'mexer no recebimento automático pelo Pix'],
  [null, /^\/api\/plataforma\/pagamento\/renovar(\/.*)?$/, 'pagar a mensalidade da plataforma'],
  ['POST', /^\/api\/docs\/?$/, 'enviar documentos (atestado, receita ou encaminhamento): eles levam a assinatura do profissional'],
  ['GET', /^\/api\/docs\/options\/[^/]+$/, 'enviar documentos (atestado, receita ou encaminhamento): eles levam a assinatura do profissional'],
  [null, /^\/api\/plans(\/.*)?$/, 'ver ou montar planos do paciente: só o profissional'],
  ['POST', /^\/api\/calls(\/(?!resolve$).*)?$/, 'entrar nas chamadas de vídeo'],
  ['POST', /^\/api\/qa\/[^/]+\/answers$/, 'responder as perguntas públicas: a resposta leva o nome do profissional'],
  ['POST', /^\/api\/professional\/reviews\/\d+\/reply$/, 'responder as avaliações: só o profissional'],
];
// Caixinhas desligadas
const BY_PERM = [
  ['chat', null, /^\/api\/chat(\/.*)?$/, 'as conversas'],
  ['chat', null, /^\/api\/support(\/.*)?$/, 'as conversas'],
  ['agenda', 'WRITE', /^\/api\/agenda(\/.*)?$/, 'a agenda e as consultas'],
  ['pacientes', null, /^\/api\/professional\/patients(\/.*)?$/, 'os pacientes'],
  ['financeiro', null, /^\/api\/professional\/finance(\/.*)?$/, 'o financeiro'],
  ['perfil', 'WRITE', /^\/api\/professional\/(profile|photos(\/.*)?|accepts-messages|quick-replies)$/, 'o perfil'],
];
function guard(req, _res, next) {
  const sec = req.auth?.secretary;
  if (!sec) return next();
  const path = req.originalUrl.split('?')[0];
  for (const [method, re, what] of DENY) {
    if ((!method || method === req.method) && re.test(path)) return next(new U.HttpError(403, `A secretária não pode ${what}. Só o profissional.`));
  }
  for (const [perm, kind, re, what] of BY_PERM) {
    if (sec.perms[perm]) continue;
    if (kind === 'WRITE' && req.method === 'GET') continue;
    if (re.test(path)) return next(new U.HttpError(403, `O profissional não liberou ${what} para você. Peça para ele ligar em Configurações → Secretárias.`));
  }
  if (req.method === 'PUT' && path === '/api/agenda/settings' && req.body && req.body.pix_key !== undefined) {
    return next(new U.HttpError(403, 'A secretária não pode mudar a chave Pix. Só o profissional.'));
  }
  next();
}

// Compatibilidade (o login antigo "secretaria.xxxxxx" continua entrando)
const byLogin = personByLogin;

// Profissional apagou a conta: as secretárias deixam de ajudar (as contas delas continuam, para outros profissionais)
function remove(proId) {
  for (const l of db.prepare("SELECT secretary_id FROM sec_links WHERE professional_id = ? AND status = 'ativo'").all(proId)) unlink(proId, l.secretary_id);
  db.prepare('DELETE FROM sec_invites WHERE professional_id = ?').run(proId);
}

// ---------- Modo antigo (só para os testes automáticos antigos, SECRETARY_SIGNUP=1) ----------
// Uma secretária com login e senha gerados pelo sistema, usando as tabelas novas.
function newLegacyLogin() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  for (;;) {
    const b = crypto.randomBytes(6);
    let s = 'secretaria.';
    for (let i = 0; i < 6; i++) s += abc[b[i] % abc.length];
    if (!personByLogin(s)) return s;
  }
}
const legacyOf = (proId) => db.prepare(`SELECT p.id, p.login, p.created_at, p.last_login_at FROM sec_links l JOIN sec_people p ON p.id = l.secretary_id
  WHERE l.professional_id = ? AND l.status = 'ativo' ORDER BY l.id LIMIT 1`).get(proId) || null;
function legacyCreate(proId) {
  if (legacyOf(proId)) throw new U.HttpError(409, 'Você já tem uma secretária. Para trocar, apague a atual primeiro.');
  const login = newLegacyLogin();
  const password = U.randomPassword(10);
  const r = db.prepare('INSERT INTO sec_people (name, login, password_hash) VALUES (?, ?, ?)').run('Secretária', login, U.hashPassword(password));
  db.prepare('INSERT INTO sec_links (secretary_id, professional_id, perms) VALUES (?, ?, ?)').run(Number(r.lastInsertRowid), proId, JSON.stringify(DEFAULT_PERMS));
  return { login, password };
}
function legacyReset(proId) {
  const s = legacyOf(proId);
  if (!s) throw new U.HttpError(404, 'Você ainda não tem secretária.');
  const password = U.randomPassword(10);
  db.prepare('UPDATE sec_people SET password_hash = ? WHERE id = ?').run(U.hashPassword(password), s.id);
  db.prepare('DELETE FROM sessions WHERE secretary_id = ?').run(s.id);
  return { login: s.login, password };
}

module.exports = { ctx, current, PERMS, DEFAULT_PERMS, cleanPerms, EXTRA_CENTS, FREE, personByLogin, byLogin, sessionSecretary, prosOf, touch,
  listFor, billing, activeCount, createInvite, dropInvite, setPerms, unlink, logFor, inviteInfo, accept, log, logger, guard,
  remove, legacyOf, legacyCreate, legacyReset, findOrCreatePerson };
