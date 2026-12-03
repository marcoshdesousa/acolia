'use strict';
const express = require('express');
const { db } = require('../db');
const U = require('../util');
const A = require('../auth');
const { handlePhoto, removePhoto, removeDocument } = require('../upload');
const { ownProfessional, parseGallery, GALLERY_SLOTS, parsePhotos, PHOTO_SLOTS } = require('../serialize');
const { requirePassword, validateLocation } = require('./auth');
const rt = require('../realtime');

const router = express.Router();
router.use(A.requireRole('professional'));

// Aceita "@nome", "nome" ou o link do perfil; guarda só o nome de usuário
const cleanInstagram = (v) => require('../social').clean('instagram', v);

const SESSION_MINUTES = [30, 40, 45, 50, 60, 90, 120];

function toCents(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > 100000) throw new U.HttpError(400, 'Valor inválido.');
  return Math.round(n * 100);
}

// Perfil do próprio profissional. Secretária: sem o código único e sem a chave Pix (em toda resposta)
function ownFor(req, row) {
  const me = ownProfessional(row);
  if (req.auth.secretary) { delete me.code; delete me.pix_key; me.secretary = { login: req.auth.secretary.login }; }
  return me;
}
router.get('/me', (req, res) => res.json(ownFor(req, req.auth.user)));

// ---------- Avaliações e estatísticas do perfil (versão 2.7) ----------
router.get('/reviews', (req, res) => res.json({ items: require('../reviews').forPro(req.auth.user.id), summary: require('../ratings').summary(req.auth.user.id) }));
router.post('/reviews/:id/reply', (req, res) => {
  if (req.auth.secretary) throw new U.HttpError(403, 'Só o profissional responde as avaliações.');
  res.json(require('../reviews').reply(req.auth.user.id, req.params.id, req.body.reply));
});
router.post('/reviews/:id/report', (req, res) => res.json(require('../reviews').report(req.auth.user.id, req.params.id)));
router.get('/stats', (req, res) => res.json(require('../stats').summary(req.auth.user.id, req.query.days)));

// ---------- Secretárias (versão 3.1): convite por link, várias, permissões e registro ----------
const SEC = require('../secretary');
router.get('/secretaries', (req, res) => res.json(SEC.listFor(req.auth.user.id)));
router.post('/secretaries/invites', (req, res) => {
  const token = SEC.createInvite(req.auth.user.id, { name: req.body.name, perms: req.body.perms });
  const url = `${req.get('x-forwarded-proto') || req.protocol}://${req.get('host')}/secretaria/${token}`;
  const text = `Olá${req.body.name ? `, ${U.cleanText(req.body.name, 60).split(' ')[0]}` : ''}! Quero que você seja minha secretária na Acolia. Toque no link para criar a sua conta (vale por 7 dias): ${url}`;
  res.status(201).json({ token, url, whatsapp: `https://wa.me/?text=${encodeURIComponent(text)}`, text, ...SEC.listFor(req.auth.user.id) });
});
router.delete('/secretaries/invites/:token', (req, res) => { SEC.dropInvite(req.auth.user.id, req.params.token); res.json(SEC.listFor(req.auth.user.id)); });
router.put('/secretaries/:id', (req, res) => { SEC.setPerms(req.auth.user.id, req.params.id, req.body.perms); res.json(SEC.listFor(req.auth.user.id)); });
router.delete('/secretaries/:id', (req, res) => { SEC.unlink(req.auth.user.id, req.params.id); res.json(SEC.listFor(req.auth.user.id)); });
router.get('/clinics', (req, res) => res.json({ items: require('../clinicTeam').clinicsOfPro(req.auth.user.id) }));
router.delete('/clinics/:id', (req, res) => {
  if (req.auth.secretary) throw new U.HttpError(403, 'Só o profissional sai da clínica.');
  require('../clinicTeam').leave(req.params.id, req.auth.user.id);
  res.json({ items: require('../clinicTeam').clinicsOfPro(req.auth.user.id) });
});
router.get('/secretaries/log', (req, res) => res.json({ items: SEC.logFor(req.auth.user.id, req.query.limit) }));
// A rota antiga (uma secretária com login gerado) saiu: agora é por convite.
// (SECRETARY_SIGNUP=1: só nos testes automáticos antigos)
const legacyOn = () => process.env.SECRETARY_SIGNUP === '1';
const gone = () => new U.HttpError(410, 'Agora a secretária entra por convite: em Configurações → Secretárias, toque em "Convidar secretária".');
router.get('/secretary', (req, res) => { if (!legacyOn()) throw gone(); res.json({ secretary: SEC.legacyOf(req.auth.user.id) }); });
router.post('/secretary', (req, res) => {
  if (!legacyOn()) throw gone();
  const creds = SEC.legacyCreate(req.auth.user.id);
  res.status(201).json({ secretary: SEC.legacyOf(req.auth.user.id), ...creds });
});
router.post('/secretary/password', (req, res) => { if (!legacyOn()) throw gone(); res.json({ secretary: SEC.legacyOf(req.auth.user.id), ...SEC.legacyReset(req.auth.user.id) }); });
router.delete('/secretary', (req, res) => { if (!legacyOn()) throw gone(); SEC.remove(req.auth.user.id); res.json({ secretary: null }); });

// ---------- Mensagens prontas (até 10): no chat, o "+" ao lado do campo de digitar coloca a mensagem inteira ----------
const QUICK_MAX = 10;
const QUICK_LEN = 1000;
function quickOf(pro) {
  try { const l = JSON.parse(pro.quick_replies || '[]'); return Array.isArray(l) ? l.filter((x) => typeof x === 'string') : []; } catch { return []; }
}
router.get('/quick-replies', (req, res) => res.json({ items: quickOf(req.auth.user), max: QUICK_MAX }));
router.put('/quick-replies', (req, res) => {
  if (!Array.isArray(req.body.items)) throw new U.HttpError(400, 'Envie a lista de mensagens.');
  const items = req.body.items.map((t) => String(t ?? '').replace(/\r\n/g, '\n').trim()).filter(Boolean);
  if (items.length > QUICK_MAX) throw new U.HttpError(400, `Você pode deixar até ${QUICK_MAX} mensagens prontas.`);
  if (items.some((t) => t.length > QUICK_LEN)) throw new U.HttpError(400, `Cada mensagem pronta pode ter até ${QUICK_LEN} letras.`);
  db.prepare('UPDATE professionals SET quick_replies = ? WHERE id = ?').run(JSON.stringify(items), req.auth.user.id);
  res.json({ items, max: QUICK_MAX });
});

// Plano: o profissional pode trocar (quando houver mais de um); a secretária não
router.post('/plan', (req, res) => {
  if (req.auth.secretary) throw new U.HttpError(403, 'Só o profissional troca o plano.');
  const { PLANS } = require('./auth');
  if (!PLANS[req.body.plan]) throw new U.HttpError(400, 'Selecione um plano.');
  db.prepare('UPDATE professionals SET plan = ? WHERE id = ?').run(req.body.plan, req.auth.user.id);
  res.json({ ok: true, plan: req.body.plan });
});

// "Aceitar mensagens e agendamentos" (Meu perfil): desligado, o perfil continua aparecendo e ele publica
// normalmente, mas os pacientes não mandam mensagem nova nem marcam consulta. A agenda (horários, valor,
// online/presencial) fica guardada e volta como estava quando ele liga de novo.
router.post('/accepts-messages', (req, res) => {
  if (req.auth.secretary) throw new U.HttpError(403, 'Só o profissional muda esta opção.');
  const on = req.body.on === true || req.body.on === 1 || req.body.on === '1' || req.body.on === 'true';
  db.prepare('UPDATE professionals SET accepts_messages = ? WHERE id = ?').run(on ? 1 : 0, req.auth.user.id);
  require('../agenda').touch();
  res.json({ ok: true, accepts_messages: on });
});

// Conta antiga sem CPF: o profissional informa uma vez (depois não muda) e a plataforma é liberada
router.post('/cpf', (req, res) => {
  if (req.auth.secretary) throw new U.HttpError(403, 'Só o profissional pode informar o CPF.');
  const me = db.prepare('SELECT * FROM professionals WHERE id = ?').get(req.auth.user.id);
  if (me.cpf) throw new U.HttpError(400, 'O CPF já foi informado e não pode ser alterado.');
  const cpf = U.onlyDigits(req.body.cpf);
  if (!U.isValidCpf(cpf)) throw new U.HttpError(400, 'CPF inválido. Confira os números digitados.');
  if (db.prepare("SELECT 1 FROM professionals WHERE cpf = ? AND status <> 'excluido' AND id <> ?").get(cpf, me.id)) {
    throw new U.HttpError(409, 'Este CPF já está em outro cadastro de profissional. Fale com o nosso atendimento no WhatsApp.');
  }
  db.prepare('UPDATE professionals SET cpf = ? WHERE id = ?').run(cpf, me.id);
  // CPF de um profissional bloqueado antes: esta conta também fica bloqueada
  if (require('../blocklist').isBlocked('professional', { cpf })) {
    db.prepare("UPDATE professionals SET status = 'bloqueado' WHERE id = ?").run(me.id);
    require('../blocklist').block('professional', { ...me, cpf });
  }
  res.json({ ok: true });
});

router.put('/profile', async (req, res) => {
  let b = req.body;
  // Secretária (versão 1.1.3): muda só redes sociais, plano de saúde, localização e clínica.
  // Nome, WhatsApp, e-mail, especialidades, "Sobre você" e valor continuam os do profissional.
  if (req.auth.secretary) {
    const u = req.auth.user;
    // A chave Pix também é só do profissional (nem a tela da secretária manda, mas o servidor garante)
    b = { ...b, pix_key: undefined, name: u.name, phone: u.phone, email: u.email, bio: u.bio, specialties: u.specialties,
      price: u.price_cents != null ? (u.price_cents / 100).toFixed(2).replace('.', ',') : '',
      presencial_price: u.price_presencial_cents != null ? 'diff' : 'same',
      price_presencial: u.price_presencial_cents != null ? (u.price_presencial_cents / 100).toFixed(2).replace('.', ',') : '' };
  }
  const name = U.cleanText(b.name, 120);
  if (!U.isFullName(name)) throw new U.HttpError(400, 'Informe nome e sobrenome.');
  // Nome no perfil: escolhido entre as palavras do nome completo, na mesma ordem (os documentos usam o nome completo)
  const fullName = req.auth.user.legal_name || req.auth.user.name;
  if (!U.isNameFrom(name, fullName)) {
    throw new U.HttpError(400, `Escolha pelo menos 2 palavras do seu nome completo (${fullName}), na mesma ordem.`);
  }
  // Profissão, registro (carteirinha) e código só a administração altera. WhatsApp e e-mail ele muda.
  const { profession, registry } = req.auth.user;
  const phone = U.onlyDigits(b.phone);
  if (phone.length < 10 || phone.length > 13) throw new U.HttpError(400, 'Informe o WhatsApp com DDD.');
  let email = req.auth.user.email; // guardado com "#portal" nos portais Nutri e Fisio (ver server/portals.js)
  if (b.email !== undefined) {
    const plain = U.cleanText(b.email, 160).toLowerCase();
    if (!U.isValidEmail(plain)) throw new U.HttpError(400, 'E-mail inválido.');
    email = require('../portals').emailKey(plain, req.auth.user.portal || 'psi');
    if (db.prepare('SELECT 1 FROM professionals WHERE email = ? AND id <> ?').get(email, req.auth.user.id)) throw new U.HttpError(409, 'Este e-mail já está em uso em outra conta.');
  }
  const { state, city } = validateLocation(b.state, b.city);
  const price = toCents(b.price);
  // Especialidades: pode acrescentar e tirar à vontade, mas fica pelo menos uma
  const specialties = require('../specialties').parse(b.specialties, req.auth.user.specialties);

  const packages = []; // pacotes saíram: a consulta pela agenda é avulsa (pacote se combina pelo chat)

  const hasClinic = b.has_clinic ? 1 : 0;
  const clinicName = hasClinic ? U.cleanText(b.clinic_name, 120) : '';
  const clinicAddress = hasClinic ? U.cleanText(b.clinic_address, 250) : '';
  // Consultório presencial: nome, endereço e link do Google Maps são obrigatórios (ou desmarque a opção)
  if (hasClinic && clinicName.length < 2) throw new U.HttpError(400, 'Informe o nome da clínica (ou desmarque "Tenho consultório/clínica presencial").');
  if (hasClinic && clinicAddress.length < 5) throw new U.HttpError(400, 'Informe o endereço completo da clínica (ou desmarque "Tenho consultório/clínica presencial").');
  if (hasClinic && !String(b.maps_url || '').trim()) throw new U.HttpError(400, 'Cole o link do Google Maps da clínica (no Google Maps: Compartilhar → Copiar link), ou desmarque "Tenho consultório/clínica presencial".');
  // Valor da presencial: o mesmo da online ou um valor diferente (obrigatório escolher quando atende presencial)
  let pricePres = null;
  if (hasClinic && b.presencial_price === 'diff') {
    pricePres = toCents(b.price_presencial);
    if (!(pricePres > 0)) throw new U.HttpError(400, 'Informe o valor da consulta presencial (ou marque "Mesmo valor da online").');
  }
  const maps = require('../maps');
  let mapsUrl = hasClinic ? maps.cleanMapsUrl(b.maps_url) : '';
  let mapsQuery = '';
  if (mapsUrl) {
    // Só consulta o link curto de novo se ele mudou
    const prev = req.auth.user;
    mapsQuery = prev.maps_url === mapsUrl && prev.maps_query ? prev.maps_query : maps.mapQuery(await maps.resolveShort(mapsUrl));
  }

  // Duração e chave Pix agora ficam em Consultas (a tela do perfil não manda mais; mantém o que já tem)
  const minutes = b.session_minutes === undefined ? req.auth.user.session_minutes : (b.session_minutes ? Number(b.session_minutes) : null);
  if (minutes !== null && !SESSION_MINUTES.includes(minutes)) throw new U.HttpError(400, 'Escolha a duração da sessão.');
  const pixKey = b.pix_key === undefined ? req.auth.user.pix_key : U.cleanText(b.pix_key, 140);
  // Redes sociais: cada uma só aceita o @ ou o link da própria rede
  const social = require('../social').fromBody(b, req.auth.user);

  db.prepare(`UPDATE professionals SET name=?, profession=?, registry=?, phone=?, bio=?, specialties=?, price_cents=?, packages=?,
      state=?, city=?, city_norm=?, has_clinic=?, clinic_name=?, clinic_address=?, pix_key=?, session_minutes=?, instagram=?, maps_url=?, maps_query=? WHERE id=?`)
    .run(name, profession, registry, phone, U.cleanText(b.bio, 2000), require('../specialties').store(specialties), price, JSON.stringify(packages),
      state, city, U.norm(city), hasClinic, clinicName, clinicAddress, pixKey, minutes, social.instagram, mapsUrl, mapsQuery, req.auth.user.id);
  db.prepare('UPDATE professionals SET tiktok = ?, x_handle = ?, youtube = ?, price_presencial_cents = ? WHERE id = ?').run(social.tiktok, social.x_handle, social.youtube, pricePres, req.auth.user.id);
  // Plano de saúde: o profissional escolhe (vale para online e presencial; detalhes ele combina pelo chat)
  db.prepare('UPDATE professionals SET email = ?, accepts_insurance = ? WHERE id = ?').run(email, b.accepts_insurance ? 1 : 0, req.auth.user.id);
  // Versão 2.5: gênero, planos aceitos, serviços com preço e currículo (campo que não veio fica como está)
  {
    const X = require('../profileExtras');
    const u = req.auth.user;
    const keep = (k, fn, cur) => (b[k] === undefined ? cur : fn(b[k]));
    const gender = keep('gender', X.gender, u.gender || '');
    const plans = keep('insurance_plans', (v) => JSON.stringify(X.plans(v)), u.insurance_plans || '[]');
    const services = keep('services', (v) => JSON.stringify(X.services(v)), u.services || '[]');
    const curriculum = keep('curriculum', X.curriculum, u.curriculum || '');
    if (b.accepts_insurance && b.insurance_plans !== undefined && !X.plans(b.insurance_plans).length) {
      throw new U.HttpError(400, 'Escolha pelo menos um plano de saúde que você aceita (ou desmarque "Aceito plano de saúde").');
    }
    db.prepare('UPDATE professionals SET gender = ?, insurance_plans = ?, services = ?, curriculum = ? WHERE id = ?').run(gender, plans, services, curriculum, u.id);
    // Versão 2.6: outros endereços de atendimento presencial (até 4, além do principal)
    if (b.extra_addresses !== undefined) {
      const extra = hasClinic ? await require('../booking').cleanExtra(b.extra_addresses, u) : [];
      db.prepare('UPDATE professionals SET extra_addresses = ? WHERE id = ?').run(JSON.stringify(extra), u.id);
    }
  }
  res.json(ownFor(req, db.prepare('SELECT * FROM professionals WHERE id = ?').get(req.auth.user.id)));
});

router.post('/photo', async (req, res) => {
  const url = await handlePhoto(req, res);
  removePhoto(req.auth.user.photo);
  db.prepare('UPDATE professionals SET photo = ? WHERE id = ?').run(url, req.auth.user.id);
  for (const c of db.prepare('SELECT id, patient_id FROM conversations WHERE professional_id = ?').all(req.auth.user.id)) {
    rt.emit(`patient:${c.patient_id}`, 'conversation:peer', { conversation_id: c.id });
  }
  res.json(ownFor(req, db.prepare('SELECT * FROM professionals WHERE id = ?').get(req.auth.user.id)));
});

// Galeria: Foto 1 a Foto 6 (cada posição pode ser trocada ou removida)
function gallerySlot(req) {
  const slot = Number(req.params.slot);
  if (!Number.isInteger(slot) || slot < 1 || slot > GALLERY_SLOTS) throw new U.HttpError(400, 'Foto inválida.');
  return slot - 1;
}

router.post('/gallery/:slot', async (req, res) => {
  const i = gallerySlot(req);
  const url = await handlePhoto(req, res);
  const me = db.prepare('SELECT * FROM professionals WHERE id = ?').get(req.auth.user.id);
  const g = parseGallery(me.gallery);
  removePhoto(g[i]);
  g[i] = url;
  db.prepare('UPDATE professionals SET gallery = ? WHERE id = ?').run(JSON.stringify(g), me.id);
  res.json(ownFor(req, db.prepare('SELECT * FROM professionals WHERE id = ?').get(me.id)));
});

router.delete('/gallery/:slot', (req, res) => {
  const i = gallerySlot(req);
  const me = db.prepare('SELECT * FROM professionals WHERE id = ?').get(req.auth.user.id);
  const g = parseGallery(me.gallery);
  removePhoto(g[i]);
  g[i] = null;
  db.prepare('UPDATE professionals SET gallery = ? WHERE id = ?').run(JSON.stringify(g), me.id);
  res.json(ownFor(req, db.prepare('SELECT * FROM professionals WHERE id = ?').get(me.id)));
});

// Fotos do perfil (até 4): adicionar no fim e tirar uma (a foto só sai do disco se não for de uma publicação antiga)
router.post('/photos', async (req, res) => {
  if (req.auth.secretary) throw new U.HttpError(403, 'Só o profissional muda as fotos do perfil.');
  const me = db.prepare('SELECT * FROM professionals WHERE id = ?').get(req.auth.user.id);
  if (parsePhotos(me.profile_photos).length >= PHOTO_SLOTS) throw new U.HttpError(400, `Você já tem ${PHOTO_SLOTS} fotos. Tire uma para colocar outra.`);
  const url = await handlePhoto(req, res);
  const cur = parsePhotos(db.prepare('SELECT profile_photos FROM professionals WHERE id = ?').get(me.id).profile_photos);
  if (cur.length >= PHOTO_SLOTS) { removePhoto(url); throw new U.HttpError(400, `Você já tem ${PHOTO_SLOTS} fotos.`); }
  db.prepare('UPDATE professionals SET profile_photos = ? WHERE id = ?').run(JSON.stringify([...cur, url]), me.id);
  res.json(ownFor(req, db.prepare('SELECT * FROM professionals WHERE id = ?').get(me.id)));
});
router.delete('/photos/:i', (req, res) => {
  if (req.auth.secretary) throw new U.HttpError(403, 'Só o profissional muda as fotos do perfil.');
  const me = db.prepare('SELECT * FROM professionals WHERE id = ?').get(req.auth.user.id);
  const cur = parsePhotos(me.profile_photos);
  const i = Number(req.params.i);
  if (!Number.isInteger(i) || i < 0 || i >= cur.length) throw new U.HttpError(404, 'Foto não encontrada.');
  const [gone] = cur.splice(i, 1);
  db.prepare('UPDATE professionals SET profile_photos = ? WHERE id = ?').run(JSON.stringify(cur), me.id);
  const inPost = db.prepare('SELECT 1 FROM posts WHERE image = ? OR thumb = ? LIMIT 1').get(gone, gone) || db.prepare('SELECT 1 FROM post_images WHERE image = ? LIMIT 1').get(gone);
  if (!inPost) removePhoto(gone);
  res.json(ownFor(req, db.prepare('SELECT * FROM professionals WHERE id = ?').get(me.id)));
});

// O profissional exclui a própria conta: sai da vitrine, os dados pessoais são apagados
// e as conversas continuam para os pacientes com o nome "Profissional removido".
router.post('/delete', (req, res) => {
  const me = req.auth.user;
  // Confirmação: o código de acesso da conta (ou a senha)
  const byCode = req.body.code !== undefined;
  const ok = byCode ? String(req.body.code).trim().toUpperCase() === String(me.code).toUpperCase() : U.verifyPassword(req.body.password || '', me.password_hash);
  if (!ok) throw new U.HttpError(400, byCode ? 'Código não confere com o da sua conta.' : 'Senha incorreta.');
  wipeProfessional(me);
  A.destroySession(req, res);
  res.json({ ok: true });
});

// Apaga os dados pessoais (usado pelo próprio profissional e, nas contas de teste, pelo admin)
function wipeProfessional(me) {
  const active = db.prepare("SELECT * FROM calls WHERE professional_id = ? AND status = 'ativo'").get(me.id);
  if (active) require('./calls').endCall(active);
  removePhoto(me.photo);
  parseGallery(me.gallery).forEach(removePhoto);
  parsePhotos(me.profile_photos).forEach(removePhoto);
  removeDocument(me.document_file);
  require('./plans').purge('professional', me.id);
  // Apaga tudo: publicações, reels, stories, curtidas, comentários, seguidores e o conteúdo das
  // mensagens que ele mandou. E-mail, registro, código e link ficam livres para um cadastro novo.
  require('./social').purgeUserSocial('professional', me.id);
  require('./support').purge('professional', me.id);
  require('../secretary').remove(me.id);
  require('../agenda').onAccountGone('professional', me.id);
  // Agenda e pagamento automático saem junto (inclusive o Asaas simulado da conta de teste)
  db.prepare('DELETE FROM pro_payment WHERE professional_id = ?').run(me.id);
  db.prepare('DELETE FROM agenda_hours WHERE professional_id = ?').run(me.id);
  db.prepare('DELETE FROM agenda_blocks WHERE professional_id = ?').run(me.id);
  require('./chat').eraseMessagesOf('professional', me.id);
  db.prepare(`UPDATE professionals SET status = 'excluido', name = 'Profissional removido', legal_name = NULL, cpf = NULL, registry = ?, email = ?,
    phone = '', bio = '', specialties = '', photo = NULL, document_file = NULL, pix_key = '', clinic_name = '', clinic_address = '',
    has_clinic = 0, instagram = '', tiktok = '', x_handle = '', youtube = '', quick_replies = '[]', gallery = '[]', maps_url = '', maps_query = '', password_hash = '!', code = ?, slug = NULL,
    packages = '[]', price_cents = NULL, session_minutes = NULL, admin_note = '', city = '', city_norm = '', state = '' WHERE id = ?`)
    .run(`excluido-${me.id}`, `excluido-${me.id}@removido.acolia`, `excluido-${me.id}`, me.id);
  db.prepare('DELETE FROM favorites WHERE professional_id = ?').run(me.id);
  db.prepare("DELETE FROM calls WHERE professional_id = ? AND status <> 'ativo'").run(me.id); // histórico de atendimentos some junto
  db.prepare('DELETE FROM pro_manual_patients WHERE professional_id = ?').run(me.id); // "Meus pacientes" adicionados à mão
  try { db.prepare('DELETE FROM pro_finance_manual WHERE professional_id = ?').run(me.id); db.prepare('DELETE FROM pro_finance_hidden WHERE professional_id = ?').run(me.id); } catch { /* tabela ainda não criada */ }
  db.prepare('DELETE FROM pro_patient_hidden WHERE professional_id = ?').run(me.id);
  for (const c of db.prepare('SELECT id, patient_id FROM conversations WHERE professional_id = ?').all(me.id)) {
    rt.emit(`patient:${c.patient_id}`, 'conversation:peer', { conversation_id: c.id });
  }
  A.destroyUserSessions('professional', me.id);
  require('../push').removeUser('professional', me.id);
}

router.post('/slug', (req, res) => {
  const slug = require('../slug').validateSlug(req.body.slug);
  const taken = require('../slug').slugTaken(db, slug, { proId: req.auth.user.id });
  if (taken) throw new U.HttpError(409, 'Este link já está em uso por outro profissional. Tente outro.');
  db.prepare('UPDATE professionals SET slug = ? WHERE id = ?').run(slug, req.auth.user.id);
  res.json(ownFor(req, db.prepare('SELECT * FROM professionals WHERE id = ?').get(req.auth.user.id)));
});

// Trocar a senha: senha atual + nova + repetir a nova
router.post('/password', (req, res) => {
  if (!U.verifyPassword(req.body.current || '', req.auth.user.password_hash)) throw new U.HttpError(400, 'Senha atual incorreta.');
  requirePassword(req.body.password);
  if (req.body.confirm !== undefined && req.body.confirm !== req.body.password) throw new U.HttpError(400, 'A nova senha e a repetição não são iguais.');
  if (U.verifyPassword(req.body.password, req.auth.user.password_hash)) throw new U.HttpError(400, 'A nova senha precisa ser diferente da atual.');
  db.prepare('UPDATE professionals SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(U.hashPassword(req.body.password), req.auth.user.id);
  res.json({ ok: true });
});
// 1º acesso com a senha de acesso único (enviada pela equipe Acolia): cria a própria senha
router.post('/first-password', (req, res) => {
  const u = req.auth.user;
  if (!u.must_change_password) throw new U.HttpError(400, 'A sua senha já foi criada. Para trocar, use Configurações → Trocar senha.');
  requirePassword(req.body.password);
  if (req.body.confirm !== req.body.password) throw new U.HttpError(400, 'A nova senha e a repetição não são iguais.');
  if (U.verifyPassword(req.body.password, u.password_hash)) throw new U.HttpError(400, 'Crie uma senha diferente da senha de acesso único.');
  db.prepare('UPDATE professionals SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(U.hashPassword(req.body.password), u.id);
  res.json({ ok: true });
});

// ---------- Meus pacientes ----------
// 1) Automáticos: quem teve consulta (chamada) com este profissional pela Acolia. Vêm completos do cadastro
//    (nome, CPF, nascimento, município) e são sempre "online".
// 2) Adicionados por ele: pacientes presenciais ou online atendidos fora da Acolia (preenche tudo à mão).
// A lixeira tira da lista: o adicionado é apagado; o da Acolia fica escondido até uma nova consulta
// (serve para as consultas de teste). Filtros: nome/CPF, online/presencial e período. Baixar só em PDF.
// As datas das chamadas ficam em UTC; o Brasil (Brasília) está 3 h atrás.
db.exec(`
CREATE TABLE IF NOT EXISTS pro_manual_patients (
  id INTEGER PRIMARY KEY,
  professional_id INTEGER NOT NULL REFERENCES professionals(id),
  name TEXT NOT NULL,
  cpf TEXT NOT NULL,
  birth_date TEXT,
  city TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '',
  modality TEXT NOT NULL DEFAULT 'presencial',   -- presencial | online
  consultas INTEGER NOT NULL DEFAULT 1,
  last_date TEXT NOT NULL,                         -- AAAA-MM-DD (data da última consulta)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_manual_patients_pro ON pro_manual_patients(professional_id);
CREATE TABLE IF NOT EXISTS pro_patient_hidden (
  professional_id INTEGER NOT NULL,
  patient_id INTEGER NOT NULL,
  hidden_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (professional_id, patient_id)
);
`);
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
const brDate = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
function myPatients(proId, { q = '', from = '', to = '', modality = '' } = {}) {
  const f = isDate(from) ? from : null;
  const t = isDate(to) ? to : null;
  const mod = modality === 'online' || modality === 'presencial' ? modality : '';
  let rows = [];
  if (mod !== 'presencial') {
    // Só as consultas online que ACONTECERAM (depois do horário de "apagar", se ele apagou):
    // - chamada de consulta marcada: a consulta ficou "concluída" (o profissional finalizou a chamada);
    //   profissional ou paciente que não entrou (reembolso ou sem reembolso) NÃO conta
    // - chamada criada à mão: os dois entraram (started_at) e ela foi finalizada
    rows = db.prepare(`
      WITH att AS (
        SELECT COALESCE(ca.conversation_id,
          (SELECT m.conversation_id FROM messages m WHERE m.kind = 'call' AND m.body = ca.patient_code LIMIT 1)) AS conv,
          COALESCE(ca.started_at, ca.host_joined_at, ca.guest_joined_at, ca.created_at) AS ts
        FROM calls ca WHERE ca.professional_id = ?
          AND CASE WHEN ca.appointment_id IS NOT NULL
            THEN EXISTS (SELECT 1 FROM appointments ap WHERE ap.id = ca.appointment_id AND ap.status = 'concluida')
            ELSE ca.status = 'finalizado' AND ca.started_at IS NOT NULL END)
      SELECT pa.id, pa.name, pa.cpf, pa.birth_date, pa.city, pa.state, COUNT(*) AS consultas,
        MIN(date(att.ts, '-3 hours')) AS primeira, MAX(date(att.ts, '-3 hours')) AS ultima
      FROM att JOIN conversations c ON c.id = att.conv AND c.professional_id = ?
      JOIN patients pa ON pa.id = c.patient_id AND pa.status <> 'excluido'
      LEFT JOIN pro_patient_hidden h ON h.professional_id = ? AND h.patient_id = pa.id
      WHERE (h.patient_id IS NULL OR att.ts > h.hidden_at)
        AND (? IS NULL OR att.ts >= datetime(? || ' 00:00:00', '+3 hours'))
        AND (? IS NULL OR att.ts <= datetime(? || ' 23:59:59', '+3 hours'))
      GROUP BY pa.id`).all(proId, proId, proId, f, f, t, t)
      .map((r) => ({ ...r, kind: 'acolia', modality: 'online' }));
  }
  if (mod !== 'online') {
    // Consultas presenciais marcadas pela Acolia (versão 1.2.1): entram quando acontecem
    rows = rows.concat(db.prepare(`
      SELECT pa.id, pa.name, pa.cpf, pa.birth_date, pa.city, pa.state, COUNT(*) AS consultas,
        MIN(date(datetime(a.start_at), '-3 hours')) AS primeira, MAX(date(datetime(a.start_at), '-3 hours')) AS ultima
      FROM appointments a JOIN patients pa ON pa.id = a.patient_id AND pa.status <> 'excluido'
      LEFT JOIN pro_patient_hidden h ON h.professional_id = a.professional_id AND h.patient_id = pa.id
      WHERE a.professional_id = ? AND a.modality = 'presencial' AND a.status = 'concluida' AND datetime(a.start_at) <= datetime(?)
        AND (h.patient_id IS NULL OR datetime(a.start_at) > h.hidden_at)
        AND (? IS NULL OR datetime(a.start_at) >= datetime(? || ' 00:00:00', '+3 hours'))
        AND (? IS NULL OR datetime(a.start_at) <= datetime(? || ' 23:59:59', '+3 hours'))
      GROUP BY pa.id`).all(proId, require('../agenda').iso(require('../agenda').now()), f, f, t, t).map((r) => ({ ...r, kind: 'acolia', modality: 'presencial' })));
  }
  const manual = db.prepare(`SELECT * FROM pro_manual_patients WHERE professional_id = ?
      AND (? = '' OR modality = ?) AND (? IS NULL OR last_date >= ?) AND (? IS NULL OR last_date <= ?)`)
    .all(proId, mod, mod, f, f, t, t)
    .map((r) => ({ ...r, kind: 'manual', primeira: null, ultima: r.last_date }));
  rows = rows.concat(manual).sort((x, y) => String(y.ultima).localeCompare(String(x.ultima)));
  const text = U.norm(q || '').trim();
  const digits = U.onlyDigits(q || '');
  const list = !text ? rows : rows.filter((r) => U.norm(r.name).includes(text) || (digits.length >= 3 && r.cpf.includes(digits)));
  return list.map((r) => ({
    key: `${r.kind === 'manual' ? 'm' : r.modality === 'presencial' ? 'p' : 'a'}${r.id}`, id: r.id, kind: r.kind, modality: r.modality,
    name: r.name, cpf: U.formatCpf(r.cpf), birth_date: brDate(r.birth_date), place: [r.city, r.state].filter(Boolean).join(' - '),
    consultas: r.consultas, primeira: brDate(r.primeira), ultima: brDate(r.ultima),
    modalidade: r.modality === 'online' ? 'Online' : 'Presencial', origem: r.kind === 'manual' ? 'Adicionado' : 'Acolia',
    raw: r.kind === 'manual' ? { name: r.name, cpf: U.formatCpf(r.cpf), birth_date: r.birth_date || '', city: r.city, state: r.state, modality: r.modality, consultas: r.consultas, last_date: r.last_date } : undefined,
  }));
}
const filtersOf = (query) => ({ q: query.q, from: query.from, to: query.to, modality: query.modality });
function periodText({ from, to }) {
  if (isDate(from) && isDate(to)) return `de ${brDate(from)} a ${brDate(to)}`;
  if (isDate(from)) return `a partir de ${brDate(from)}`;
  if (isDate(to)) return `até ${brDate(to)}`;
  return 'todo o período';
}
const modalityText = (m) => (m === 'online' ? 'só online' : m === 'presencial' ? 'só presencial' : 'online e presencial');
const totalsOf = (rows) => ({ patients: rows.length, consultations: rows.reduce((a, r) => a + r.consultas, 0) });

const PATIENT_COLS = [['Nome completo', 'name', 27], ['CPF', 'cpf', 13], ['Nascimento', 'birth_date', 10], ['Município', 'place', 18], ['Modalidade', 'modalidade', 10], ['Consultas', 'consultas', 8], ['Última', 'ultima', 10]];

// Já viu o aviso "Você é verificado!" (aparece uma vez, depois que a equipe dá o selo)
router.post('/verified-seen', (req, res) => {
  db.prepare('UPDATE professionals SET verified_seen = 1 WHERE id = ?').run(req.auth.user.id);
  res.json({ ok: true });
});

// "Ver dados do paciente": termo de sigilo (aceito uma vez) e os dados dos pacientes do profissional
router.get('/patient-data/terms', (req, res) => {
  const D = require('../patientData');
  res.json({ ...D.publicTerms(req.auth.user.portal || 'psi'), accepted: D.accepted(req.auth.user.id), full_name: req.auth.user.legal_name || req.auth.user.name });
});
router.post('/patient-data/terms', (req, res) => res.json({ ok: true, accepted: require('../patientData').accept(req.auth.user, req.body || {}, req) }));
router.get('/patient-data/:patientId', (req, res) => res.json(require('../patientData').dataFor(req.auth.user, req.params.patientId, req)));

router.get('/patients', (req, res) => {
  const counts = require('../records').counts(req.auth.user.id);
  const items = myPatients(req.auth.user.id, filtersOf(req.query)).map((p) => {
    // Prontuário (versão 2.8): o paciente da Acolia tem um só, seja online ou presencial
    const record_key = p.kind === 'manual' ? `m${p.id}` : `a${p.id}`;
    return { ...p, record_key, records: counts.get(record_key)?.n || 0 };
  });
  res.json({ items, totals: totalsOf(items), period: periodText(req.query) });
});
// Adicionar / editar paciente atendido fora da Acolia (presencial ou online)
function manualBody(body) {
  const name = U.cleanText(body.name, 120);
  if (name.length < 3) throw new U.HttpError(400, 'Informe o nome completo do paciente.');
  const cpf = U.onlyDigits(body.cpf);
  if (!U.isValidCpf(cpf)) throw new U.HttpError(400, 'CPF inválido. Confira os números.');
  const birth = isDate(body.birth_date) ? body.birth_date : null;
  if (!birth || birth > new Date().toISOString().slice(0, 10)) throw new U.HttpError(400, 'Informe a data de nascimento.');
  const state = String(body.state || '').toUpperCase();
  if (!U.isUf(state)) throw new U.HttpError(400, 'Escolha o estado (UF).');
  const city = U.cleanText(body.city, 80);
  if (city.length < 2) throw new U.HttpError(400, 'Informe o município.');
  const modality = body.modality === 'online' ? 'online' : body.modality === 'presencial' ? 'presencial' : null;
  if (!modality) throw new U.HttpError(400, 'Escolha se o atendimento foi presencial ou online.');
  const consultas = Math.round(Number(body.consultas));
  if (!(consultas >= 1 && consultas <= 9999)) throw new U.HttpError(400, 'Informe quantas consultas foram feitas (pelo menos 1).');
  const last = isDate(body.last_date) ? body.last_date : null;
  if (!last) throw new U.HttpError(400, 'Informe a data da última consulta.');
  return { name, cpf, birth, state, city, modality, consultas, last };
}
router.post('/patients', (req, res) => {
  const v = manualBody(req.body);
  const info = db.prepare(`INSERT INTO pro_manual_patients (professional_id, name, cpf, birth_date, city, state, modality, consultas, last_date)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(req.auth.user.id, v.name, v.cpf, v.birth, v.city, v.state, v.modality, v.consultas, v.last);
  res.status(201).json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.put('/patients/manual/:id', (req, res) => {
  const v = manualBody(req.body);
  const r = db.prepare(`UPDATE pro_manual_patients SET name = ?, cpf = ?, birth_date = ?, city = ?, state = ?, modality = ?, consultas = ?, last_date = ?
    WHERE id = ? AND professional_id = ?`).run(v.name, v.cpf, v.birth, v.city, v.state, v.modality, v.consultas, v.last, Number(req.params.id), req.auth.user.id);
  if (!r.changes) throw new U.HttpError(404, 'Paciente não encontrado.');
  res.json({ ok: true });
});
router.delete('/patients/manual/:id', (req, res) => {
  db.prepare('DELETE FROM pro_manual_patients WHERE id = ? AND professional_id = ?').run(Number(req.params.id), req.auth.user.id);
  res.json({ ok: true });
});
// Paciente da Acolia: sai da lista (ex.: consulta de teste). Volta sozinho se houver uma nova consulta.
router.post('/patients/:patientId/hide', (req, res) => {
  const pid = Number(req.params.patientId);
  const mine = db.prepare('SELECT 1 FROM conversations WHERE professional_id = ? AND patient_id = ?').get(req.auth.user.id, pid);
  if (!mine) throw new U.HttpError(404, 'Paciente não encontrado.');
  db.prepare(`INSERT INTO pro_patient_hidden (professional_id, patient_id) VALUES (?, ?)
    ON CONFLICT(professional_id, patient_id) DO UPDATE SET hidden_at = datetime('now')`).run(req.auth.user.id, pid);
  res.json({ ok: true });
});
// PDF montado na hora e enviado direto (não fica salvo no servidor); sem limite de páginas
router.get('/patients.pdf', (req, res) => {
  const me = req.auth.user;
  const rows = myPatients(me.id, filtersOf(req.query));
  const tot = totalsOf(rows);
  const now = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
  const pdf = require('../pdfTable').makeTablePdf({
    title: 'Meus pacientes',
    subtitle: `${me.legal_name || me.name} · ${me.profession}${me.registry ? ` · ${me.registry}` : ''} · Período: ${periodText(req.query)} · ${modalityText(req.query.modality)} · ${tot.patients} paciente${tot.patients === 1 ? '' : 's'} · ${tot.consultations} consulta${tot.consultations === 1 ? '' : 's'}${req.query.q ? ` · busca: "${String(req.query.q).slice(0, 40)}"` : ''}`,
    columns: PATIENT_COLS.map(([label, key, width]) => ({ label, key, width })),
    rows,
    footer: `Gerado pela plataforma Acolia em ${now}. Documento confidencial: contém dados pessoais de pacientes (LGPD).`,
    summary: `Total: ${tot.patients} paciente${tot.patients === 1 ? '' : 's'} · ${tot.consultations} consulta${tot.consultations === 1 ? '' : 's'} · Período: ${periodText(req.query)} · ${modalityText(req.query.modality)}`,
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'attachment; filename="meus-pacientes.pdf"');
  res.send(pdf);
});

module.exports = { router, wipeProfessional, cleanInstagram };
