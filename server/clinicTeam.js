'use strict';
// Clínicas — versão 3.2 (no esquema da Doctoralia, e melhor).
//  • A clínica CONVIDA os profissionais por link (manda pelo WhatsApp). O profissional abre, entra com a conta
//    dele e aceita: passa a aparecer na página da clínica, e continua com o perfil, a agenda e as avaliações dele.
//  • RECEPÇÃO: a clínica convida recepcionistas (mesmo sistema da secretária). Cada recepcionista cuida da
//    agenda, das conversas e dos pacientes de TODOS os profissionais da clínica (troca de profissional no
//    painel). Recepcionistas da clínica não custam nada a mais para o profissional (entram no plano da clínica).
//  • Agenda da clínica: todas as consultas dos profissionais numa tela só (por dia ou semana).
//  • Financeiro da clínica: consultas e valores de cada profissional no mês.
//  • O profissional pode sair da clínica quando quiser (a recepção da clínica deixa de ver a agenda dele).
//  • Plano da clínica: R$ 39,90 a cada 30 dias, no Pix (+ R$ 9,90 por recepcionista a mais).
const crypto = require('node:crypto');
const { db } = require('./db');
const U = require('./util');
require('./clinics'); // tabelas clinics e clinic_members
const SEC = require('./secretary');

const addColumn = (table, col, def) => { try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`); } catch { /* já existe */ } };
addColumn('sec_invites', 'clinic_id', 'INTEGER');
addColumn('sec_links', 'clinic_id', 'INTEGER'); // vínculo criado pela recepção da clínica
db.exec(`
CREATE TABLE IF NOT EXISTS clinic_invites (
  token TEXT PRIMARY KEY,
  clinic_id INTEGER NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  used_by INTEGER
);
CREATE TABLE IF NOT EXISTS clinic_staff (
  clinic_id INTEGER NOT NULL,
  secretary_id INTEGER NOT NULL,
  perms TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'ativo',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (clinic_id, secretary_id)
);
`);

const getClinic = (id) => db.prepare('SELECT * FROM clinics WHERE id = ?').get(Number(id));
const activeMembers = (clinicId) => db.prepare(`SELECT p.* FROM clinic_members m JOIN professionals p ON p.id = m.professional_id
  WHERE m.clinic_id = ? AND m.status = 'ativo' AND p.status IN ('aprovado', 'restrito', 'bloqueado') ORDER BY p.name`).all(Number(clinicId));
const activeStaff = (clinicId) => db.prepare(`SELECT s.*, p.name, p.login, p.phone, p.last_login_at FROM clinic_staff s JOIN sec_people p ON p.id = s.secretary_id
  WHERE s.clinic_id = ? AND s.status = 'ativo' AND p.status = 'ativo' ORDER BY p.name`).all(Number(clinicId));

// Liga (ou desliga) a recepção da clínica na agenda de um profissional
function linkStaffToPro(clinicId, staff, proId) {
  db.prepare(`INSERT INTO sec_links (secretary_id, professional_id, perms, clinic_id) VALUES (?, ?, ?, ?)
    ON CONFLICT(secretary_id, professional_id) DO UPDATE SET status = 'ativo', clinic_id = COALESCE(sec_links.clinic_id, excluded.clinic_id),
      perms = CASE WHEN sec_links.status = 'ativo' AND sec_links.clinic_id IS NULL THEN sec_links.perms ELSE excluded.perms END`).run(staff.secretary_id, proId, staff.perms, clinicId);
}
function unlinkClinicFromPro(clinicId, proId) {
  for (const l of db.prepare("SELECT secretary_id FROM sec_links WHERE professional_id = ? AND clinic_id = ? AND status = 'ativo'").all(proId, clinicId)) SEC.unlink(proId, l.secretary_id);
}

// ---------- Convite de profissional ----------
function createProInvite(clinicId, name = '') {
  const open = db.prepare("SELECT COUNT(*) n FROM clinic_invites WHERE clinic_id = ? AND used_at IS NULL AND expires_at > datetime('now')").get(clinicId).n;
  if (open >= 30) throw new U.HttpError(400, 'Você já tem 30 convites esperando. Cancele algum antes de criar outro.');
  const token = crypto.randomBytes(18).toString('base64url');
  db.prepare("INSERT INTO clinic_invites (token, clinic_id, name, expires_at) VALUES (?, ?, ?, datetime('now', '+14 days'))").run(token, clinicId, U.cleanText(name, 80));
  return token;
}
function proInviteInfo(token) {
  const i = db.prepare('SELECT * FROM clinic_invites WHERE token = ?').get(String(token || ''));
  if (!i) return null;
  const c = getClinic(i.clinic_id);
  const valid = !i.used_at && i.expires_at > new Date().toISOString().replace('T', ' ').slice(0, 19) && c && c.status === 'aprovado';
  return { valid, used: !!i.used_at, name: i.name, clinic: c ? { id: c.id, name: c.name, logo: c.logo, city: c.city, state: c.state, address: c.address, slug: c.slug } : null,
    staff: c ? activeStaff(c.id).length : 0, row: i };
}
function acceptProInvite(token, pro) {
  const info = proInviteInfo(token);
  if (!info) throw new U.HttpError(404, 'Convite não encontrado. Peça um link novo à clínica.');
  if (info.used) throw new U.HttpError(409, 'Este convite já foi usado. Peça um link novo à clínica.');
  if (!info.valid) throw new U.HttpError(410, 'Este convite venceu (vale 14 dias). Peça um link novo à clínica.');
  const cid = info.row.clinic_id;
  db.prepare(`INSERT INTO clinic_members (clinic_id, professional_id, status) VALUES (?, ?, 'ativo')
    ON CONFLICT(clinic_id, professional_id) DO UPDATE SET status = 'ativo'`).run(cid, pro.id);
  db.prepare("UPDATE clinic_invites SET used_at = datetime('now'), used_by = ? WHERE token = ?").run(pro.id, info.row.token);
  for (const st of activeStaff(cid)) linkStaffToPro(cid, st, pro.id);
  return getClinic(cid);
}
function leave(clinicId, proId) {
  db.prepare("UPDATE clinic_members SET status = 'saiu' WHERE clinic_id = ? AND professional_id = ?").run(Number(clinicId), Number(proId));
  unlinkClinicFromPro(Number(clinicId), Number(proId));
}
const clinicsOfPro = (proId) => db.prepare(`SELECT c.id, c.name, c.logo, c.slug, c.city, c.state FROM clinic_members m JOIN clinics c ON c.id = m.clinic_id
  WHERE m.professional_id = ? AND m.status = 'ativo' AND c.status = 'aprovado'`).all(Number(proId));

// ---------- Recepção (recepcionistas da clínica) ----------
function createStaffInvite(clinicId, { name = '', perms } = {}) {
  const token = crypto.randomBytes(18).toString('base64url');
  db.prepare("INSERT INTO sec_invites (token, professional_id, clinic_id, name, perms, expires_at) VALUES (?, 0, ?, ?, ?, datetime('now', '+7 days'))")
    .run(token, clinicId, U.cleanText(name, 80), JSON.stringify(SEC.cleanPerms({ financeiro: false, ...(perms || {}) })));
  return token;
}
function staffInviteInfo(token) {
  const i = db.prepare('SELECT * FROM sec_invites WHERE token = ? AND clinic_id IS NOT NULL').get(String(token || ''));
  if (!i) return null;
  const c = getClinic(i.clinic_id);
  const valid = !i.used_at && i.expires_at > new Date().toISOString().replace('T', ' ').slice(0, 19) && c && c.status === 'aprovado';
  return { valid, used: !!i.used_at, name: i.name, clinic: c ? { name: c.name, logo: c.logo } : null, members: c ? activeMembers(c.id).length : 0,
    perms: Object.entries(SEC.cleanPerms(i.perms)).filter(([, v]) => v).map(([k]) => SEC.PERMS[k][0]), row: i };
}
// Aceite: cria a conta (ou usa a que já tem) e liga à agenda de todos os profissionais da clínica
function acceptStaffInvite(token, b) {
  const info = staffInviteInfo(token);
  if (!info) throw new U.HttpError(404, 'Convite não encontrado. Peça um link novo à clínica.');
  if (info.used) throw new U.HttpError(409, 'Este convite já foi usado. Peça um link novo à clínica.');
  if (!info.valid) throw new U.HttpError(410, 'Este convite venceu (vale 7 dias). Peça um link novo à clínica.');
  const person = SEC.findOrCreatePerson(b);
  const cid = info.row.clinic_id;
  db.prepare(`INSERT INTO clinic_staff (clinic_id, secretary_id, perms) VALUES (?, ?, ?)
    ON CONFLICT(clinic_id, secretary_id) DO UPDATE SET status = 'ativo', perms = excluded.perms`).run(cid, person.id, info.row.perms);
  db.prepare("UPDATE sec_invites SET used_at = datetime('now'), used_by = ? WHERE token = ?").run(person.id, info.row.token);
  const staff = db.prepare('SELECT * FROM clinic_staff WHERE clinic_id = ? AND secretary_id = ?').get(cid, person.id);
  const members = activeMembers(cid);
  for (const p of members) linkStaffToPro(cid, staff, p.id);
  return { person, firstPro: members[0]?.id || null };
}
function setStaffPerms(clinicId, secId, perms) {
  const clean = JSON.stringify(SEC.cleanPerms(perms));
  if (!db.prepare("UPDATE clinic_staff SET perms = ? WHERE clinic_id = ? AND secretary_id = ? AND status = 'ativo'").run(clean, clinicId, Number(secId)).changes) throw new U.HttpError(404, 'Recepcionista não encontrada.');
  db.prepare("UPDATE sec_links SET perms = ? WHERE secretary_id = ? AND clinic_id = ? AND status = 'ativo'").run(clean, Number(secId), clinicId);
}
function removeStaff(clinicId, secId) {
  db.prepare("UPDATE clinic_staff SET status = 'removido' WHERE clinic_id = ? AND secretary_id = ?").run(clinicId, Number(secId));
  for (const l of db.prepare("SELECT professional_id FROM sec_links WHERE secretary_id = ? AND clinic_id = ? AND status = 'ativo'").all(Number(secId), clinicId)) SEC.unlink(l.professional_id, Number(secId));
}

// ---------- Agenda e financeiro da clínica ----------
function agenda(clinicId, from, days = 7) {
  const G = require('./agenda');
  const B = require('./booking');
  const members = activeMembers(clinicId);
  if (!members.length) return { from, days, items: [], members: [] };
  const start = G.fromLocal(from, 0);
  const end = start + days * 864e5;
  const ids = members.map((m) => m.id);
  const rows = db.prepare(`SELECT a.*, pa.name AS patient_name FROM appointments a JOIN patients pa ON pa.id = a.patient_id
    WHERE a.professional_id IN (${ids.map(() => '?').join(',')}) AND a.status IN ('confirmada', 'concluida', 'aguardando_paciente', 'aguardando_pagamento', 'aguardando_pix')
      AND a.start_at >= ? AND a.start_at < ? ORDER BY a.start_at`).all(...ids, G.iso(start), G.iso(end));
  const pro = new Map(members.map((m) => [m.id, m]));
  return {
    from, days,
    members: members.map((m) => ({ id: m.id, name: m.name, photo: m.photo, profession: m.profession })),
    items: rows.map((a) => {
      const p = pro.get(a.professional_id);
      const loc = a.modality === 'presencial' ? B.addressAt(p, a.address_idx || 0) : null;
      return { id: a.id, date: G.localDate(G.ms(a.start_at)), time: G.hhmm(G.localMin(G.ms(a.start_at))), end: G.hhmm(G.localMin(G.ms(a.end_at))),
        professional: { id: p.id, name: p.name, photo: p.photo }, patient: a.patient_name, modality: a.modality || 'online', status: a.status,
        billing: B.billingLabel(a), price_cents: a.price_cents, place: loc ? (loc.name || loc.address) : '' };
    }),
  };
}
function finance(clinicId, ym) {
  const members = activeMembers(clinicId);
  const [y, m] = ym.split('-').map(Number);
  const G = require('./agenda');
  const start = G.iso(G.fromLocal(`${ym}-01`, 0));
  const end = G.iso(G.fromLocal(new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10), 0));
  const per = members.map((p) => {
    const rows = db.prepare('SELECT status, billing, price_cents, modality FROM appointments WHERE professional_id = ? AND start_at >= ? AND start_at < ?').all(p.id, start, end);
    const done = rows.filter((r) => r.status === 'concluida');
    const upcoming = rows.filter((r) => ['confirmada', 'aguardando_paciente'].includes(r.status));
    const sum = (list) => list.filter((r) => r.billing !== 'convenio' && r.billing !== 'pacote').reduce((s, r) => s + (r.price_cents || 0), 0);
    return { id: p.id, name: p.name, photo: p.photo, profession: p.profession, realizadas: done.length, marcadas: upcoming.length,
      convenio: rows.filter((r) => r.billing === 'convenio' && ['concluida', 'confirmada'].includes(r.status)).length,
      presenciais: done.filter((r) => r.modality === 'presencial').length, recebido_cents: sum(done), a_receber_cents: sum(upcoming),
      rating: require('./ratings').summary(p.id) };
  });
  const tot = (k) => per.reduce((s, x) => s + x[k], 0);
  return { ym, items: per, totals: { realizadas: tot('realizadas'), marcadas: tot('marcadas'), convenio: tot('convenio'), recebido_cents: tot('recebido_cents'), a_receber_cents: tot('a_receber_cents') } };
}
// Nota da clínica: a média das avaliações dos profissionais dela
function clinicRating(clinicId) {
  const ids = activeMembers(clinicId).map((m) => m.id);
  if (!ids.length) return null;
  const r = db.prepare(`SELECT COUNT(*) n, AVG(stars) avg FROM appointment_ratings WHERE professional_id IN (${ids.map(() => '?').join(',')})`).get(...ids);
  return r.n ? { avg: Math.round(r.avg * 10) / 10, count: r.n } : null;
}

// Versão 3.4: a 1ª recepcionista é grátis; cada uma a mais soma R$ 9,90 na mensalidade da clínica (igual ao profissional)
function billing(clinicId) {
  const SEC = require('./secretary');
  const n = activeStaff(clinicId).length;
  const extras = Math.max(0, n - SEC.FREE);
  return { count: n, free: SEC.FREE, extras, extra_cents: SEC.EXTRA_CENTS, total_extra_cents: extras * SEC.EXTRA_CENTS };
}

module.exports = { billing, activeMembers, activeStaff, createProInvite, proInviteInfo, acceptProInvite, leave, clinicsOfPro,
  createStaffInvite, staffInviteInfo, acceptStaffInvite, setStaffPerms, removeStaff, agenda, finance, clinicRating };
