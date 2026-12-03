'use strict';
// /api/secretaria — convite (página aberta) e troca de profissional (secretária que ajuda vários)
const express = require('express');
const { db } = require('../db');
const U = require('../util');
const A = require('../auth');
const SEC = require('../secretary');

const router = express.Router();

// Ver o convite (quem convidou e o que ela vai poder fazer)
router.get('/convite/:token', (req, res) => {
  // Recepção da clínica (versão 3.2)
  const st = require('../clinicTeam').staffInviteInfo(req.params.token);
  if (st) { const { row, ...o } = st; return res.json({ ...o, kind: 'clinic', expires_at: row.expires_at }); }
  const i = SEC.inviteInfo(req.params.token);
  if (!i) throw new U.HttpError(404, 'Convite não encontrado. Peça um link novo ao profissional.');
  const { row, ...out } = i;
  res.json({ ...out, expires_at: row.expires_at });
});
// Aceitar: cria a conta (ou entra com a que já tem) e já entra no painel do profissional
router.post('/convite/:token', (req, res) => {
  const key = `sec-invite:${req.ip}`;
  A.checkLoginRate(key);
  let r;
  try {
    const T = require('../clinicTeam');
    if (T.staffInviteInfo(req.params.token)) {
      // Recepção da clínica: liga à agenda de todos os profissionais da clínica
      const st = T.acceptStaffInvite(req.params.token, req.body || {});
      A.clearLoginFailures(key);
      if (!st.firstPro) return res.json({ ok: true, waiting: true });
      db.prepare("UPDATE sec_people SET last_login_at = datetime('now') WHERE id = ?").run(st.person.id);
      SEC.touch(st.person.id, st.firstPro);
      A.createSession(res, 'professional', st.firstPro, st.person.id);
      return res.json({ ok: true });
    }
    r = SEC.accept(req.params.token, req.body || {});
  } catch (e) { if (e.status === 401) A.registerLoginFailure(key); throw e; }
  A.clearLoginFailures(key);
  db.prepare("UPDATE sec_people SET last_login_at = datetime('now') WHERE id = ?").run(r.person.id);
  SEC.touch(r.person.id, r.professionalId);
  A.createSession(res, 'professional', r.professionalId, r.person.id);
  res.json({ ok: true });
});

// Trocar de profissional (sem sair)
router.post('/trocar', (req, res) => {
  const sec = req.auth?.secretary;
  if (!sec) throw new U.HttpError(403, 'Só para secretárias.');
  const proId = Number(req.body.professional_id);
  if (!SEC.sessionSecretary(sec.id, proId)) throw new U.HttpError(404, 'Você não ajuda este profissional.');
  A.destroySession(req, res);
  SEC.touch(sec.id, proId);
  A.createSession(res, 'professional', proId, sec.id);
  res.json({ ok: true });
});
// A secretária muda a própria senha
router.post('/senha', (req, res) => {
  const sec = req.auth?.secretary;
  if (!sec) throw new U.HttpError(403, 'Só para secretárias.');
  const p = db.prepare('SELECT * FROM sec_people WHERE id = ?').get(sec.id);
  if (!U.verifyPassword(String(req.body.current || ''), p.password_hash)) throw new U.HttpError(400, 'A senha atual não confere.');
  if (String(req.body.password || '').length < 6) throw new U.HttpError(400, 'A senha nova precisa ter pelo menos 6 caracteres.');
  db.prepare('UPDATE sec_people SET password_hash = ? WHERE id = ?').run(U.hashPassword(req.body.password), sec.id);
  res.json({ ok: true });
});

module.exports = { router };
