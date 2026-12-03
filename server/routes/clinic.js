'use strict';
// Painel da clínica: dados do perfil, logo, link, senha e excluir a conta.
// O nome e o CPF/CNPJ do responsável só a administração muda (como o CPF do profissional).
const express = require('express');
const { db } = require('../db');
const U = require('../util');
const A = require('../auth');
const C = require('../clinics');

const router = express.Router();
router.use(A.requireRole('clinic'));
const me = (req) => db.prepare('SELECT * FROM clinics WHERE id = ?').get(req.auth.user.id);

router.get('/me', (req, res) => res.json(C.ownClinic(me(req))));

// ---------- Versão 3.2: profissionais, recepção, agenda e financeiro da clínica ----------
const T = require('../clinicTeam');
const SEC = require('../secretary');
const origin = (req) => `${req.get('x-forwarded-proto') || req.protocol}://${req.get('host')}`;
const visibleOrThrow = (req) => {
  const c = me(req);
  if (c.status !== 'aprovado') throw new U.HttpError(403, 'A clínica precisa estar liberada para convidar.');
  return c;
};
function team(req) {
  const cid = req.auth.user.id;
  const members = T.activeMembers(cid).map((p) => ({ id: p.id, name: p.name, photo: p.photo, profession: p.profession, registry: p.registry, slug: p.slug,
    rating: require('../ratings').summary(p.id), visible: require('../serialize').isVisible(p) }));
  const invites = db.prepare("SELECT token, name, created_at, expires_at FROM clinic_invites WHERE clinic_id = ? AND used_at IS NULL AND expires_at > datetime('now') ORDER BY created_at DESC").all(cid);
  const staff = T.activeStaff(cid).map((s) => ({ id: s.secretary_id, name: s.name, login: s.login, phone: s.phone, last_login_at: s.last_login_at, perms: SEC.cleanPerms(s.perms) }));
  const staffInvites = db.prepare("SELECT token, name, created_at, expires_at FROM sec_invites WHERE clinic_id = ? AND used_at IS NULL AND expires_at > datetime('now') ORDER BY created_at DESC").all(cid);
  return { billing: T.billing(cid), members, invites, staff, staff_invites: staffInvites, perms: Object.entries(SEC.PERMS).map(([key, [label, help]]) => ({ key, label, help })), rating: T.clinicRating(cid) };
}
router.get('/team', (req, res) => res.json(team(req)));
router.post('/invites', (req, res) => {
  const c = visibleOrThrow(req);
  const token = T.createProInvite(c.id, req.body.name);
  const url = `${origin(req)}/clinica/convite/${token}`;
  const text = `Olá${req.body.name ? `, ${U.cleanText(req.body.name, 60).split(' ')[0]}` : ''}! A ${c.name} convida você para fazer parte da clínica na Acolia. Toque no link, entre com a sua conta de profissional e aceite (vale por 14 dias): ${url}`;
  res.status(201).json({ token, url, whatsapp: `https://wa.me/?text=${encodeURIComponent(text)}`, ...team(req) });
});
router.delete('/invites/:token', (req, res) => { db.prepare('DELETE FROM clinic_invites WHERE token = ? AND clinic_id = ? AND used_at IS NULL').run(req.params.token, req.auth.user.id); res.json(team(req)); });
router.delete('/members/:proId', (req, res) => { T.leave(req.auth.user.id, req.params.proId); res.json(team(req)); });
router.post('/staff/invites', (req, res) => {
  const c = visibleOrThrow(req);
  const token = T.createStaffInvite(c.id, { name: req.body.name, perms: req.body.perms });
  const url = `${origin(req)}/secretaria/${token}`;
  const text = `Olá${req.body.name ? `, ${U.cleanText(req.body.name, 60).split(' ')[0]}` : ''}! Quero que você faça parte da recepção da ${c.name} na Acolia. Toque no link para criar a sua conta (vale por 7 dias): ${url}`;
  res.status(201).json({ token, url, whatsapp: `https://wa.me/?text=${encodeURIComponent(text)}`, ...team(req) });
});
router.delete('/staff/invites/:token', (req, res) => { db.prepare('DELETE FROM sec_invites WHERE token = ? AND clinic_id = ? AND used_at IS NULL').run(req.params.token, req.auth.user.id); res.json(team(req)); });
router.put('/staff/:id', (req, res) => { T.setStaffPerms(req.auth.user.id, req.params.id, req.body.perms); res.json(team(req)); });
router.delete('/staff/:id', (req, res) => { T.removeStaff(req.auth.user.id, req.params.id); res.json(team(req)); });
router.get('/agenda', (req, res) => {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : require('../agenda').localDate(Date.now());
  const days = [1, 7].includes(Number(req.query.days)) ? Number(req.query.days) : 1;
  res.json(T.agenda(req.auth.user.id, from, days));
});
router.get('/finance', (req, res) => {
  const ym = /^\d{4}-\d{2}$/.test(req.query.ym || '') ? req.query.ym : require('../agenda').localDate(Date.now()).slice(0, 7);
  res.json(T.finance(req.auth.user.id, ym));
});

router.put('/profile', async (req, res) => {
  const cur = me(req);
  const b = req.body || {};
  const { validateLocation } = require('./auth');
  const email = U.cleanText(b.email ?? cur.email, 160).toLowerCase();
  if (!U.isValidEmail(email)) throw new U.HttpError(400, 'E-mail inválido.');
  if (db.prepare("SELECT 1 FROM clinics WHERE email = ? AND id <> ? AND status <> 'excluido'").get(email, cur.id)) throw new U.HttpError(409, 'Este e-mail já está em uso em outra clínica.');
  const phone = U.onlyDigits(b.phone ?? cur.phone);
  if (phone.length < 10 || phone.length > 13) throw new U.HttpError(400, 'Informe o WhatsApp com DDD.');
  const { state, city } = validateLocation(b.state ?? cur.state, b.city ?? cur.city);
  const address = U.cleanText(b.address ?? cur.address, 250);
  if (address.length < 5) throw new U.HttpError(400, 'Informe o endereço completo da clínica.');
  const maps = require('../maps');
  const mapsUrl = maps.cleanMapsUrl(b.maps_url ?? cur.maps_url);
  // Link do Maps é opcional: sem ele, o mapa usa o endereço
  const fallback = `${address}, ${city} - ${state}`;
  const mapsQuery = mapsUrl && mapsUrl === cur.maps_url && cur.maps_query && address === cur.address ? cur.maps_query : maps.mapQuery(mapsUrl ? await maps.resolveShort(mapsUrl) : '', fallback);
  const hasDoctors = b.has_doctors === undefined ? cur.has_doctors : (b.has_doctors === true || b.has_doctors === '1' || b.has_doctors === 1 ? 1 : 0);
  const doctors = hasDoctors ? C.parseDoctors(b.doctors ?? cur.doctors) : [];
  if (hasDoctors && !doctors.length) throw new U.HttpError(400, 'Escolha quais médicos atendem na clínica (ou marque que não tem).');
  const social = require('../social').fromBody(b, cur);
  // Versão 3.4: áreas e tipos de profissional (o painel muda quando quiser)
  if (b.areas !== undefined) {
    const areas = C.parseAreas(b.areas, null);
    const types = C.parseProTypes(b.pro_types ?? cur.pro_types, areas);
    db.prepare('UPDATE clinics SET areas = ?, pro_types = ?, portal = ? WHERE id = ?').run(areas.join(','), JSON.stringify(types), areas[0], cur.id);
  }
  db.prepare(`UPDATE clinics SET email = ?, phone = ?, state = ?, city = ?, city_norm = ?, address = ?, maps_url = ?, maps_query = ?, has_doctors = ?, doctors = ?,
      bio = ?, instagram = ?, tiktok = ?, x_handle = ?, youtube = ? WHERE id = ?`)
    .run(email, phone, state, city, U.norm(city), address, mapsUrl, mapsQuery, hasDoctors, JSON.stringify(doctors), U.cleanText(b.bio ?? cur.bio, 1500),
      social.instagram, social.tiktok, social.x_handle, social.youtube, cur.id);
  res.json(C.ownClinic(me(req)));
});

router.post('/logo', async (req, res) => {
  const { handlePhoto, removePhoto } = require('../upload');
  const url = await handlePhoto(req, res);
  const old = me(req).logo;
  db.prepare('UPDATE clinics SET logo = ? WHERE id = ?').run(url, req.auth.user.id);
  if (old) removePhoto(old);
  res.json(C.ownClinic(me(req)));
});

router.post('/slug', (req, res) => {
  const S = require('../slug');
  const slug = S.validateSlug(req.body.slug);
  if (S.slugTaken(db, slug, { clinicId: req.auth.user.id })) throw new U.HttpError(409, 'Este link já está em uso. Tente outro.');
  db.prepare('UPDATE clinics SET slug = ? WHERE id = ?').run(slug, req.auth.user.id);
  res.json(C.ownClinic(me(req)));
});

router.post('/password', (req, res) => {
  const cur = me(req);
  if (!U.verifyPassword(req.body.current || '', cur.password_hash)) throw new U.HttpError(400, 'A senha atual está incorreta.');
  require('./auth').requirePassword(req.body.password);
  if (req.body.confirm !== undefined && req.body.confirm !== req.body.password) throw new U.HttpError(400, 'A nova senha e a repetição não são iguais.');
  if (U.verifyPassword(req.body.password, cur.password_hash)) throw new U.HttpError(400, 'A nova senha precisa ser diferente da atual.');
  db.prepare('UPDATE clinics SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(U.hashPassword(req.body.password), cur.id);
  res.json({ ok: true });
});
// 1º acesso com a senha de acesso único (enviada pela equipe Acolia): cria a própria senha
router.post('/first-password', (req, res) => {
  const cur = me(req);
  if (!cur.must_change_password) throw new U.HttpError(400, 'A senha já foi criada. Para trocar, use Conta → Trocar senha.');
  require('./auth').requirePassword(req.body.password);
  if (req.body.confirm !== req.body.password) throw new U.HttpError(400, 'A nova senha e a repetição não são iguais.');
  if (U.verifyPassword(req.body.password, cur.password_hash)) throw new U.HttpError(400, 'Crie uma senha diferente da senha de acesso único.');
  db.prepare('UPDATE clinics SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(U.hashPassword(req.body.password), cur.id);
  res.json({ ok: true });
});

// A própria clínica apaga a conta (confirma com o código de acesso). O CPF/CNPJ fica livre.
function wipeClinic(c) {
  require('../upload').removePhoto(c.logo);
  // Some tudo do feed: publicações, stories, seguidores, curtidas e comentários da clínica; e os vínculos com profissionais
  require('./social').purgeUserSocial('clinic', c.id);
  db.prepare('DELETE FROM clinic_members WHERE clinic_id = ?').run(c.id);
  db.prepare(`UPDATE clinics SET status = 'excluido', name = 'Clínica removida', doc = NULL, responsible = '', email = ?, phone = '', logo = NULL, bio = '',
    address = '', maps_url = '', maps_query = '', doctors = '[]', slug = NULL, password_hash = '!', code = ?, instagram = '', tiktok = '', x_handle = '', youtube = '' WHERE id = ?`)
    .run(`excluido-${c.id}@removido.acolia`, `excluido-c${c.id}`, c.id);
  A.destroyUserSessions('clinic', c.id);
}
router.post('/delete', (req, res) => {
  const cur = me(req);
  if (String(req.body.code || '').trim().toUpperCase() !== cur.code) throw new U.HttpError(400, 'O código de acesso não confere.');
  wipeClinic(cur);
  res.json({ ok: true });
});

module.exports = { router, wipeClinic };
