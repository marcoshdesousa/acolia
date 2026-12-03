'use strict';
// /api/clinica — o profissional abre o convite da clínica e aceita (versão 3.2)
const express = require('express');
const U = require('../util');
const T = require('../clinicTeam');

const router = express.Router();
router.get('/convite/:token', (req, res) => {
  const i = T.proInviteInfo(req.params.token);
  if (!i) throw new U.HttpError(404, 'Convite não encontrado. Peça um link novo à clínica.');
  const { row, ...out } = i;
  const logged = req.auth?.role === 'professional' && !req.auth.secretary ? { name: req.auth.user.name } : null;
  res.json({ ...out, expires_at: row.expires_at, me: logged });
});
router.post('/convite/:token', (req, res) => {
  if (req.auth?.role !== 'professional' || req.auth.secretary) throw new U.HttpError(401, 'Entre com a sua conta de profissional para aceitar.');
  const c = T.acceptProInvite(req.params.token, req.auth.user);
  res.json({ ok: true, clinic: { id: c.id, name: c.name, slug: c.slug } });
});
module.exports = { router };
