'use strict';
// Rotas da agenda e das consultas (ver server/agenda.js para as regras)
const express = require('express');
const { db, tx } = require('../db');
const U = require('../util');
const A = require('../auth');
const G = require('../agenda');
const { VISIBLE_SQL } = require('../serialize');

const router = express.Router();
const MIN = 60e3;

const visiblePro = (id) => db.prepare(`SELECT * FROM professionals p WHERE id = ? AND ${VISIBLE_SQL}`).get(Number(id));
const isPatient = (req) => req.auth?.role === 'patient';
// Contas de teste só marcam entre si (Paciente Teste com Profissional Teste)
const sameKind = (pro, patient) => !!pro?.is_test === !!patient?.is_test;
const TEST_MSG = 'Conta de teste: as consultas de teste são só entre o Profissional Teste e o Paciente Teste.';
const isPro = (req) => req.auth?.role === 'professional';
const PK = require('../packages');

// ---------- Público: próximo dia disponível (aparece até para quem não tem conta) ----------
router.get('/pro/:id/next', (req, res) => {
  const pro = visiblePro(req.params.id);
  if (!pro) throw new U.HttpError(404, 'Profissional não encontrado.');
  res.json({ next: sameKind(pro, req.auth?.user) ? G.nextAvailableFor(pro, isPatient(req) ? req.auth.user.id : null) : null });
});

// ---------- Calendário (paciente escolhe; profissional usa para propor no chat) ----------
function bookablePro(req, id) {
  if (req.auth && !['patient', 'professional'].includes(req.auth.role)) throw new U.HttpError(403, 'Só pacientes e profissionais usam a agenda.');
  const pro = isPro(req) && Number(id) === req.auth.user.id ? req.auth.user : visiblePro(id);
  if (!pro) throw new U.HttpError(404, 'Profissional não encontrado.');
  return pro;
}

router.get('/pro/:id/month', (req, res) => {
  const pro = bookablePro(req, req.params.id);
  const ym = /^\d{4}-\d{2}$/.test(req.query.ym || '') ? req.query.ym : G.localDate(G.now()).slice(0, 7);
  const patientId = isPatient(req) ? req.auth.user.id : (isPro(req) && req.query.patient_id ? Number(req.query.patient_id) : null);
  const pat = patientId ? db.prepare('SELECT is_test FROM patients WHERE id = ?').get(patientId) : null;
  const viewer = pat || (isPatient(req) ? req.auth.user : req.auth ? pro : {}); // visitor: conta comum (não de teste)
  const same = sameKind(pro, viewer);
  const ready = same ? G.readiness(pro) : { ok: false, mode: 'manual', missing: ['teste'] };
  const BK = require('../booking');
  const bk = same ? BK.bookable(pro) : { online: false, presencial: false, any: false, auto: false, local: false, insurance: false, plans: [] };
  // Versão 2.6: o profissional marca para o paciente sem recebimento automático (pagamento direto, plano
  // de saúde ou Pix pelo app) — só precisa da agenda aberta com horários
  const agendaOk = ready.ok || (isPro(req) && ready.missing.every((m) => ['valor', 'pix'].includes(m)) && sameKind(pro, pat || pro));
  let patient = null;
  if (isPro(req) && patientId) {
    const p = db.prepare('SELECT name, cpf, birth_date, city, state FROM patients WHERE id = ?').get(patientId);
    const mine = db.prepare('SELECT 1 FROM conversations WHERE professional_id = ? AND patient_id = ?').get(pro.id, patientId);
    // CPF e nascimento: só o profissional (não a secretária) que aceitou o termo de sigilo, e só dos pacientes dele
    const D = require('../patientData');
    const full = !req.auth.secretary && D.accepted(pro.id) && D.isMine(pro.id, patientId);
    if (p && mine) patient = full ? { name: p.name, cpf: U.formatCpf(p.cpf), birth_date: p.birth_date ? p.birth_date.split('-').reverse().join('/') : '', place: [p.city, p.state].filter(Boolean).join(' - ') }
      : { name: p.name, cpf: '', birth_date: '', place: '' };
  }
  res.json({
    ym, today: G.localDate(G.now()), max_date: G.maxDate(pro),
    // ready: o paciente consegue marcar alguma consulta pelo app (online com pagamento ou presencial)
    ready: ready.ok || bk.any, agenda_ok: agendaOk, mode: ready.mode, needs_payment: !ready.ok && !bk.any && ready.missing.every((m) => m === 'pix'),
    online_bookable: bk.online, presencial_bookable: bk.presencial, pay_options: { online: BK.payOptions(pro, 'online'), presencial: BK.payOptions(pro, 'presencial') },
    auto: bk.auto, plans: bk.plans, addresses: G.clinicOf(pro) ? BK.addresses(pro) : [],
    pay_ready: ready.ok, // Pix pelo app (automático ou o manual antigo dos testes)
    // pro_free_ok: o profissional pode marcar em Outro horário
    pro_free_ok: isPro(req) && pro.accepts_messages !== 0,
    price_cents: pro.price_cents, price_presencial_cents: G.clinicOf(pro) ? G.priceFor(pro, 'presencial') : null, minutes: G.duration(pro),
    paused: pro.accepts_messages === 0,
    presencial: G.clinicOf(pro), presencial_open: G.presencialOpen(pro), online: !!pro.agenda_on, insurance: !!pro.accepts_insurance, patient,
    days: agendaOk || bk.any || isPro(req) ? G.monthDays(pro, ym, { patientId }) : [],
    // Pacote mensal (se o profissional criou): os pacotes à venda e, para o paciente, os que ele tem valendo
    package_offers: PK.allowed(pro) ? PK.offers(pro.id) : [],
    my_packages: isPatient(req) && PK.allowed(pro) ? PK.forCalendar(req.auth.user.id, pro.id) : [],
  });
});

router.get('/pro/:id/day', (req, res) => {
  const pro = bookablePro(req, req.params.id);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : null;
  if (!date) throw new U.HttpError(400, 'Escolha um dia.');
  const patientId = isPatient(req) ? req.auth.user.id : (isPro(req) && req.query.patient_id ? Number(req.query.patient_id) : null);
  const pat = patientId ? db.prepare('SELECT is_test FROM patients WHERE id = ?').get(patientId) : null;
  const exclude = Number(req.query.exclude) || 0;
  const rd = G.readiness(pro);
  const ok = (rd.ok || require('../booking').bookable(pro).any || (isPro(req) && rd.missing.every((m) => ['valor', 'pix'].includes(m)))) && sameKind(pro, pat || (isPatient(req) ? req.auth.user : req.auth ? pro : {}));
  const slots = ok ? G.slotsForDay(pro, date, { patientId, exclude }) : [];
  // O paciente não fica sabendo se o horário é em grupo (só o profissional vê as vagas)
  res.json({ date, label: G.dayLabel(date), slots: isPro(req) ? slots : slots.map(({ start, label }) => ({ start, label })) });
});

// Pacotes mensais à venda (aparece no perfil até para quem não tem conta)
router.get('/pro/:id/packages', (req, res) => {
  const pro = visiblePro(req.params.id);
  if (!pro || !PK.allowed(pro)) return res.json({ items: [], mine: [] });
  res.json({ items: PK.offers(pro.id), mine: isPatient(req) ? PK.current(req.auth.user.id, pro.id).map((pp) => PK.view(pp)) : [] });
});

// Daqui para baixo, só com conta (o calendário acima também abre para o visitante que veio pelo link do
// profissional: ele escolhe o dia e o horário e cria a conta na hora de pagar)
router.use(A.requireRole('patient', 'professional'));
// Secretária (versão 1.1.3): não vê a chave Pix do profissional
router.use((req, res, next) => {
  if (!req.auth.secretary) return next();
  const send = res.json.bind(res);
  res.json = (b) => send(b && typeof b === 'object' && 'pix_key' in b ? { ...b, pix_key: '' } : b);
  next();
});

// ---------- Avaliação (1 a 5 estrelas) depois da consulta ----------
router.get('/to-rate', (req, res) => {
  if (!isPatient(req)) return res.json({ items: [], labels: require('../ratings').LABELS });
  res.json({ items: require('../ratings').pending(req.auth.user.id), labels: require('../ratings').LABELS });
});
router.post('/appointments/:id/rate', (req, res) => {
  if (!isPatient(req)) throw new U.HttpError(403, 'Só o paciente avalia a consulta.');
  // Versão 2.7: com comentário (opcional) e a escolha de mostrar o primeiro nome
  res.json(require('../reviews').rate(req.auth.user.id, req.params.id, { stars: req.body.stars, comment: req.body.comment, show_name: !!req.body.show_name }));
});

// ---------- Paciente marca ----------
router.post('/book', async (req, res) => {
  if (!isPatient(req)) throw new U.HttpError(403, 'Só pacientes marcam consultas por aqui.');
  if (!req.body.accept) throw new U.HttpError(400, 'Leia e aceite a política de agendamento para continuar.');
  const pro = visiblePro(req.body.professional_id);
  if (!pro) throw new U.HttpError(404, 'Profissional não encontrado.');
  const me = req.auth.user;
  if (!sameKind(pro, me)) throw new U.HttpError(403, TEST_MSG);
  const ready = G.readiness(pro);
  if (pro.accepts_messages === 0) throw new U.HttpError(409, 'Este profissional não está fazendo agendamentos no momento.');
  // Sessão do pacote mensal: já está paga (só precisa dos horários)
  const usePackage = !!req.body.use_package && PK.allowed(pro);
  const BK = require('../booking');
  const bk = BK.bookable(pro);
  const modality = req.body.modality === 'presencial' ? 'presencial' : 'online';
  // Forma de pagamento: pix (pelo app), local (no consultório) ou convenio (plano de saúde).
  // Sem escolha: o que já era antes (pelo app).
  // Tipo de consulta fechado na agenda: avisa antes de olhar o pagamento
  if (modality === 'presencial' && !G.presencialOpen(pro) && (ready.ok || bk.any)) throw new U.HttpError(400, 'Este profissional não está com a agenda presencial aberta. Marque uma consulta online.');
  if (modality === 'online' && !pro.agenda_on && (ready.ok || bk.any)) throw new U.HttpError(400, 'Este profissional não está com a agenda online aberta no momento.');
  const options = BK.payOptions(pro, modality);
  let billing = ['local', 'convenio', 'pix'].includes(req.body.billing) ? req.body.billing : (options.includes('pix') ? 'pix' : options[0] || 'pix');
  if (!ready.ok && !(usePackage && ready.missing.every((m) => ['valor', 'pix'].includes(m))) && !(bk.any && options.length)) {
    if (modality === 'online' && bk.presencial) throw new U.HttpError(409, 'A consulta online com este profissional é combinada pela conversa. Mande uma mensagem, ou marque uma consulta presencial.');
    throw new U.HttpError(409, ready.missing.every((m) => m === 'pix') ? 'Este profissional ainda não marca consultas pelo app. Mande uma mensagem para combinar o horário.' : 'Este profissional ainda não abriu a agenda.');
  }
  if (!usePackage && !options.includes(billing)) {
    if (billing === 'local') throw new U.HttpError(400, modality === 'presencial' ? 'Este profissional pede o pagamento pelo app.' : 'Na consulta online o pagamento é pelo app.');
    if (billing === 'convenio') throw new U.HttpError(400, 'Este profissional não atende por plano de saúde.');
    if (!options.length) throw new U.HttpError(409, 'A consulta online com este profissional é combinada pela conversa. Mande uma mensagem para combinar o horário.');
    billing = options[0];
  }
  const planName = billing === 'convenio' ? BK.checkPlan(pro, req.body.plan_name) : '';
  const addrIdx = modality === 'presencial' ? Number(req.body.address_idx) || 0 : 0;
  if (modality === 'presencial' && !G.clinicOf(pro, addrIdx)) throw new U.HttpError(400, 'Escolha o endereço da consulta.');
  if (modality === 'presencial' && !G.presencialOpen(pro)) throw new U.HttpError(400, 'Este profissional não está com a agenda presencial aberta. Marque uma consulta online.');
  if (modality === 'online' && !pro.agenda_on) throw new U.HttpError(400, 'Este profissional não está com a agenda online aberta no momento.');
  if (modality === 'presencial' && !req.body.confirm_place) throw new U.HttpError(400, `Confirme que você consegue ir até ${G.clinicOf(pro, addrIdx).place} para a consulta presencial.`);
  // Sem pagamento pelo app (no consultório ou pelo plano): a consulta já fica agendada
  if (!usePackage && (billing === 'local' || billing === 'convenio')) {
    const la = tx(() => {
      const slot = G.assertFree(pro, req.body.start, { patientId: me.id });
      const c = G.ensureConversation(me.id, pro.id);
      const info = db.prepare(`INSERT INTO appointments (professional_id, patient_id, conversation_id, start_at, end_at, price_cents, mode, origin, status, accepted_policy_at, modality, billing, group_slot, address_idx, plan_name)
        VALUES (?, ?, ?, ?, ?, ?, 'manual', 'paciente', 'confirmada', ?, ?, ?, ?, ?, ?)`).run(pro.id, me.id, c.id, G.iso(slot.start), G.iso(slot.end),
        billing === 'local' ? G.priceFor(pro, modality) : null, G.iso(G.now()), modality, billing, slot.group, addrIdx, planName);
      return G.getAppt(Number(info.lastInsertRowid));
    });
    G.announceConfirmed(la);
    G.notifyBoth(la);
    return res.status(201).json(G.view(la, 'patient'));
  }
  if (usePackage) {
    const pa = tx(() => {
      const slot = G.assertFree(pro, req.body.start, { patientId: me.id });
      const pp = PK.assertUsable(me.id, pro, slot.start);
      const c = G.ensureConversation(me.id, pro.id);
      const info = db.prepare(`INSERT INTO appointments (professional_id, patient_id, conversation_id, start_at, end_at, price_cents, mode, origin, status, accepted_policy_at, modality, billing, package_id, group_slot, address_idx)
        VALUES (?, ?, ?, ?, ?, NULL, 'manual', 'paciente', 'confirmada', ?, ?, 'pacote', ?, ?, ?)`).run(pro.id, me.id, c.id, G.iso(slot.start), G.iso(slot.end), G.iso(G.now()), modality, pp.id, slot.group, addrIdx);
      return G.getAppt(Number(info.lastInsertRowid));
    });
    G.announceConfirmed(pa);
    G.notifyBoth(pa);
    return res.status(201).json(G.view(pa, 'patient'));
  }
  const a = tx(() => {
    const slot = G.assertFree(pro, req.body.start, { patientId: me.id });
    const c = G.ensureConversation(me.id, pro.id);
    const t = G.now();
    const auto = ready.mode === 'auto';
    const info = db.prepare(`INSERT INTO appointments (professional_id, patient_id, conversation_id, start_at, end_at, price_cents, mode, origin, status, hold_until, accepted_policy_at, modality)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'paciente', ?, ?, ?, ?)`).run(pro.id, me.id, c.id, G.iso(slot.start), G.iso(slot.end), G.priceFor(pro, modality), ready.mode,
      auto ? 'aguardando_pagamento' : 'aguardando_pix', G.iso(auto ? t + G.RULES.PAY_MIN * MIN : G.pixDeadline(t, slot.start)), G.iso(t), modality);
    db.prepare('UPDATE appointments SET group_slot = ?, address_idx = ? WHERE id = ?').run(slot.group, addrIdx, Number(info.lastInsertRowid));
    return G.getAppt(Number(info.lastInsertRowid));
  });
  let out = a;
  if (a.mode === 'auto') {
    try { out = await G.createCharge(a); } catch (e) {
      G.setStatus(a.id, { status: 'cancelada', hold_until: null });
      G.touch();
      throw e;
    }
  } else {
    G.post(a, 'patient', 'pedido');
  }
  G.notifyBoth(out);
  res.status(201).json(G.view(out, 'patient'));
});

// ---------- Profissional propõe uma consulta pelo chat ----------
router.post('/propose', async (req, res) => {
  if (!isPro(req)) throw new U.HttpError(403, 'Só o profissional propõe consultas.');
  const pro = req.auth.user;
  const c = require('./chat').loadConversation(req, req.body.conversation_id);
  require('./chat').assertCanSend('professional', c);
  if (G.refundLock(c.id)) throw new U.HttpError(403, 'Faça o reembolso pendente deste paciente antes de marcar outra consulta.');
  const pat = db.prepare("SELECT * FROM patients WHERE id = ? AND status = 'ativo'").get(c.patient_id);
  if (!pat) throw new U.HttpError(403, 'Esta conta não está mais ativa na plataforma.');
  if (!sameKind(pro, pat)) throw new U.HttpError(403, TEST_MSG);
  const ready = G.readiness(pro);
  const BK = require('../booking');
  const modality = req.body.modality === 'presencial' ? 'presencial' : 'online';
  // Versão 2.6: pix (o paciente paga pelo app), local (paga direto ao profissional) ou convenio (plano de saúde)
  const billing = ['convenio', 'local'].includes(req.body.billing) ? req.body.billing : 'pix';
  const addrIdx = modality === 'presencial' ? Number(req.body.address_idx) || 0 : 0;
  const note = U.cleanText(req.body.note, 300);
  if (modality === 'presencial' && G.clinicOf(pro) && !G.clinicOf(pro, addrIdx)) throw new U.HttpError(400, 'Escolha o endereço da consulta.');
  // "Outro horário": o profissional escolhe qualquer horário (fora da agenda), desde que não bata com nada
  const pickSlot = () => (req.body.free_time ? BK.assertManualFree(pro, req.body.start, { patientId: pat.id, minutes: req.body.minutes }) : G.assertFree(pro, req.body.start, { patientId: pat.id, who: 'pro' }));
  if (billing === 'local') {
    if (!ready.missing.every((m) => ['valor', 'pix'].includes(m)) && !req.body.free_time) throw new U.HttpError(409, 'Abra a sua agenda primeiro (horários de atendimento), ou use "Outro horário".');
    if (modality === 'presencial' && !G.clinicOf(pro)) throw new U.HttpError(400, 'Para marcar consulta presencial, cadastre o endereço do consultório em Meu perfil.');
    const price = req.body.price !== undefined && String(req.body.price).trim() !== '' ? Math.round(Number(String(req.body.price).replace(/\./g, '').replace(',', '.')) * 100) : G.priceFor(pro, modality);
    if (price != null && !(price >= 0 && price < 10000000)) throw new U.HttpError(400, 'Confira o valor da consulta.');
    const la = tx(() => {
      const slot = pickSlot();
      const info = db.prepare(`INSERT INTO appointments (professional_id, patient_id, conversation_id, start_at, end_at, price_cents, mode, origin, status, modality, billing, group_slot, address_idx, note)
        VALUES (?, ?, ?, ?, ?, ?, 'manual', 'profissional', 'confirmada', ?, 'local', ?, ?, ?)`).run(pro.id, pat.id, c.id, G.iso(slot.start), G.iso(slot.end), price ?? null, modality, slot.group, addrIdx, note);
      return G.getAppt(Number(info.lastInsertRowid));
    });
    G.announceConfirmed(la);
    G.notifyBoth(la);
    return res.status(201).json(G.view(la, role(req)));
  }
  if (modality === 'presencial' && !G.clinicOf(pro)) throw new U.HttpError(400, 'Para marcar consulta presencial, cadastre o endereço do consultório em Meu perfil ("Atendo presencialmente").');
  if (modality === 'presencial' && !G.presencialOpen(pro) && !req.body.free_time) throw new U.HttpError(400, 'Ligue "Disponível para atendimento presencial" em Consultas → Minha agenda.');
  if (modality === 'online' && !pro.agenda_on && !req.body.free_time) throw new U.HttpError(400, 'Ligue "Disponível para atendimento online" em Consultas → Minha agenda.');
  if (billing === 'convenio') {
    if (!pro.accepts_insurance) throw new U.HttpError(400, 'Para marcar pelo convênio, marque "Aceito plano de saúde" em Meu perfil.');
    if (!ready.missing.every((m) => ['valor', 'pix'].includes(m)) && !req.body.free_time) throw new U.HttpError(409, 'Abra a sua agenda primeiro (horários de atendimento).');
    const plan = req.body.plan_name ? require('../profileExtras').canonPlan(req.body.plan_name) : '';
    // Convênio: sem Pix. A consulta já fica agendada (o paciente acerta com o plano)
    const conv = tx(() => {
      const slot = pickSlot();
      const info = db.prepare(`INSERT INTO appointments (professional_id, patient_id, conversation_id, start_at, end_at, price_cents, mode, origin, status, modality, billing, paid_at)
        VALUES (?, ?, ?, ?, ?, NULL, 'manual', 'profissional', 'confirmada', ?, 'convenio', NULL)`).run(pro.id, pat.id, c.id, G.iso(slot.start), G.iso(slot.end), modality);
      db.prepare('UPDATE appointments SET group_slot = ?, address_idx = ?, plan_name = ?, note = ? WHERE id = ?').run(slot.group, addrIdx, plan, note, Number(info.lastInsertRowid));
      return G.getAppt(Number(info.lastInsertRowid));
    });
    G.announceConfirmed(conv);
    G.notifyBoth(conv);
    return res.status(201).json(G.view(conv, role(req)));
  }
  if (!ready.ok) throw new U.HttpError(409, ready.missing.every((m) => m === 'pix')
    ? 'Para marcar e receber pelo app, conecte o recebimento automático (Asaas, Mercado Pago ou PagBank) em Consultas. Sem ele, combine o horário com o paciente pela conversa.'
    : 'Abra a sua agenda primeiro (horários, valor da consulta e forma de receber).');
  const a = tx(() => {
    const slot = pickSlot();
    const t = G.now();
    const info = db.prepare(`INSERT INTO appointments (professional_id, patient_id, conversation_id, start_at, end_at, price_cents, mode, origin, status, hold_until, pix_payload, modality)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'profissional', 'aguardando_pagamento', ?, ?, ?)`).run(pro.id, pat.id, c.id, G.iso(slot.start), G.iso(slot.end), G.priceFor(pro, modality),
      ready.mode, G.iso(t + G.RULES.PAY_MIN * MIN), ready.mode === 'manual' ? pro.pix_key : null, modality);
    db.prepare('UPDATE appointments SET group_slot = ?, address_idx = ?, note = ? WHERE id = ?').run(slot.group, addrIdx, note, Number(info.lastInsertRowid));
    return G.getAppt(Number(info.lastInsertRowid));
  });
  let out = a;
  if (a.mode === 'auto') {
    try { out = await G.createCharge(a); } catch (e) {
      G.setStatus(a.id, { status: 'cancelada', hold_until: null });
      G.touch();
      throw e;
    }
  }
  G.post(out, 'professional', 'proposta');
  G.notifyBoth(out);
  res.status(201).json(G.view(out, role(req)));
});

// ---------- Consultas ----------
function loadMine(req, id) {
  const a = G.getAppt(id);
  const mine = a && (isPatient(req) ? a.patient_id === req.auth.user.id : a.professional_id === req.auth.user.id);
  if (!mine) throw new U.HttpError(404, 'Consulta não encontrada.');
  return a;
}
const role = (req) => (req.auth.secretary ? 'secretary' : req.auth.role);

// Consulta para a agenda do celular (iPhone, Android, computador): arquivo de calendário (.ics) com
// alarmes 1 dia e 1 hora antes. O mesmo UID: remarcou e adicionou de novo, a agenda atualiza o evento.
const icsText = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
const icsDate = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
function calendarEvent(a) {
  const pro = G.getPro(a.professional_id);
  const site = (process.env.SITE_URL || 'https://acolia.onrender.com').replace(/\/+$/, '');
  const loc = a.modality === 'presencial' ? G.clinicOf(pro) : null;
  return {
    title: `Consulta com ${pro.name} (Acolia)`,
    location: loc ? [loc.name, loc.address, loc.place].filter(Boolean).join(', ') : 'Online pela Acolia',
    details: `${a.modality === 'presencial' ? 'Consulta presencial' : 'Consulta online: o link da chamada aparece na conversa da Acolia 5 minutos antes'}.\nAbrir a Acolia: ${site}/app#conversas`,
    start: a.start_at, end: a.end_at,
  };
}
router.get('/appointments/:id/calendar.ics', (req, res) => {
  const a = loadMine(req, Number(req.params.id));
  const ev = calendarEvent(a);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Acolia//Consultas//PT-BR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:acolia-consulta-${a.id}@acolia`, `SEQUENCE:${a.reschedules || 0}`, `DTSTAMP:${icsDate(new Date().toISOString())}`,
    `DTSTART:${icsDate(ev.start)}`, `DTEND:${icsDate(ev.end)}`, `SUMMARY:${icsText(ev.title)}`, `LOCATION:${icsText(ev.location)}`, `DESCRIPTION:${icsText(ev.details)}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(`Amanhã: ${ev.title}`)}`, 'TRIGGER:-P1D', 'END:VALARM',
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(`Em 1 hora: ${ev.title}`)}`, 'TRIGGER:-PT1H', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'];
  res.set('Content-Type', 'text/calendar; charset=utf-8');
  res.set('Content-Disposition', `inline; filename="consulta-acolia-${a.id}.ics"`);
  res.send(lines.join('\r\n') + '\r\n');
});
// Para o link do Google Agenda (Android)
router.get('/appointments/:id/calendar', (req, res) => res.json(calendarEvent(loadMine(req, Number(req.params.id)))));

router.get('/appointments', (req, res) => {
  const col = isPatient(req) ? 'patient_id' : 'professional_id';
  const scope = req.query.scope || 'upcoming';
  let rows;
  if (scope === 'history') {
    // Versão 3.8: histórico de consultas — as que já passaram ou terminaram (concluída, cancelada, reembolsada…)
    const ph = G.ACTIVE.map(() => '?').join(', ');
    rows = db.prepare(`SELECT * FROM appointments WHERE ${col} = ? AND status <> 'expirada'
      AND (status NOT IN (${ph}) OR end_at <= ?) ORDER BY start_at DESC LIMIT 300`).all(req.auth.user.id, ...G.ACTIVE, G.iso(G.now() - 30 * MIN));
    const rated = isPatient(req) ? new Map(db.prepare('SELECT appointment_id, stars FROM appointment_ratings WHERE patient_id = ?').all(req.auth.user.id).map((r) => [r.appointment_id, r.stars])) : new Map();
    return res.json({ items: rows.map((a) => ({ ...G.view(a, role(req)),
      my_rating: rated.get(a.id) || null, can_rate: isPatient(req) && a.status === 'concluida' && !rated.has(a.id) })), rules: G.RULES });
  }
  if (scope === 'all') {
    rows = db.prepare(`SELECT * FROM appointments WHERE ${col} = ? AND status NOT IN ('expirada', 'cancelada', 'nao_realizada') ORDER BY start_at DESC LIMIT 200`).all(req.auth.user.id);
  } else {
    // Próximas: as que ainda valem (e a que está acontecendo agora)
    rows = db.prepare(`SELECT * FROM appointments WHERE ${col} = ? AND status IN (${G.ACTIVE.map(() => '?').join(', ')}) AND end_at > ? ORDER BY start_at`)
      .all(req.auth.user.id, ...G.ACTIVE, G.iso(G.now() - 30 * MIN));
    // Reembolso pendente fica aparecendo mesmo depois do horário
    const pend = db.prepare(`SELECT * FROM appointments WHERE ${col} = ? AND status = 'reembolso_pendente' AND end_at <= ?`).all(req.auth.user.id, G.iso(G.now() - 30 * MIN));
    // Presencial que já passou do horário e o profissional ainda não disse se aconteceu (só ele vê)
    const toCheck = isPatient(req) ? [] : db.prepare(`SELECT * FROM appointments WHERE professional_id = ? AND modality = 'presencial' AND status = 'confirmada' AND end_at <= ? ORDER BY start_at`)
      .all(req.auth.user.id, G.iso(G.now() - 30 * MIN));
    rows = [...rows, ...pend, ...toCheck];
  }
  res.json({ items: rows.map((a) => G.view(a, role(req))), rules: G.RULES, reasons: G.CANCEL_REASONS });
});

router.get('/appointments/:id', async (req, res) => {
  let a = loadMine(req, req.params.id);
  if (isPatient(req)) a = await G.checkPayment(a); // na tela do Pix: confere se já caiu
  res.json(G.view(a, role(req)));
});

// Conta de teste + Asaas simulado: "Simular pagamento" (o Pix de teste passa a constar como pago)
router.post('/appointments/:id/simulate-pay', async (req, res) => {
  if (!isPatient(req) || !req.auth.user.is_test) throw new U.HttpError(403, 'Só o Paciente Teste simula pagamento.');
  const a = loadMine(req, req.params.id);
  const env = db.prepare('SELECT env FROM pro_payment WHERE professional_id = ?').get(a.professional_id)?.env;
  if (env !== 'simulado' || a.mode !== 'auto' || a.status !== 'aguardando_pagamento' || !a.pay_id) throw new U.HttpError(409, 'Esta consulta não está esperando um pagamento simulado.');
  require('../asaasSim').pay(a.pay_id);
  res.json(G.view(await G.checkPayment(a, { force: true }), 'patient'));
});

// Paciente aceita a política (consulta proposta pelo profissional) e vê o Pix
router.post('/appointments/:id/accept', (req, res) => {
  if (!isPatient(req)) throw new U.HttpError(403, 'Só o paciente aceita.');
  let a = loadMine(req, req.params.id);
  if (a.status !== 'aguardando_pagamento') throw new U.HttpError(409, 'Esta proposta não está mais valendo.');
  a = G.setStatus(a.id, { accepted_policy_at: G.iso(G.now()) });
  G.notifyBoth(a);
  res.json(G.view(a, 'patient'));
});

// Paciente remarca (1 vez, até 30 minutos antes) — ou escolhe remarcar quando o profissional não pode
router.post('/appointments/:id/reschedule', (req, res) => {
  if (!isPatient(req)) throw new U.HttpError(403, 'Só o paciente remarca. Se você não puder atender, use "Não vou poder atender".');
  const a = loadMine(req, req.params.id);
  const byPro = a.status === 'aguardando_paciente';
  const c = G.canDo(a, 'patient');
  if (!byPro && !c.reschedule) {
    if (a.status === 'confirmada' && a.reschedules >= G.RULES.MAX_RESCHEDULES) throw new U.HttpError(403, 'Você já remarcou esta consulta uma vez. Não dá para remarcar de novo.');
    throw new U.HttpError(403, `Só dá para remarcar até ${G.RULES.CUTOFF_MIN} minutos antes da consulta.`);
  }
  if (byPro && !c.choose) throw new U.HttpError(403, 'O horário desta consulta já passou.');
  const pro = G.getPro(a.professional_id);
  const old = a.start_at;
  // Pode remarcar trocando também o tipo (online ↔ presencial), se a outra opção estiver aberta e com o mesmo valor
  const to = req.body.modality === 'presencial' || req.body.modality === 'online' ? req.body.modality : a.modality;
  const changed = to !== a.modality;
  if (changed) {
    const chk = G.modalityChange(a, to);
    if (!chk.ok) throw new U.HttpError(409, chk.why);
    if (to === 'presencial' && !req.body.confirm_place) throw new U.HttpError(400, `Confirme que você consegue ir até ${pro.city} - ${pro.state} para a consulta presencial.`);
  }
  G.closeCall(a);
  const upd = tx(() => {
    const slot = G.assertFree(pro, req.body.start, { patientId: a.patient_id, exclude: a.id });
    // Sessão do pacote: o novo dia precisa estar dentro do pacote e com sessão livre na semana
    const pp = a.billing === 'pacote' ? PK.assertUsable(a.patient_id, pro, slot.start, a.id) : null;
    if (pp) db.prepare('UPDATE appointments SET package_id = ? WHERE id = ?').run(pp.id, a.id);
    return G.setStatus(a.id, {
      start_at: G.iso(slot.start), end_at: G.iso(slot.end), status: 'confirmada', group_slot: slot.group,
      reschedules: byPro ? a.reschedules : a.reschedules + 1, call_id: null, modality: to,
    });
  });
  // extra: horário antigo e, se trocou, o tipo antigo ("2026-10-01T12:00:00.000Z;online")
  G.post(upd, 'patient', 'remarcada', changed ? `${old};${a.modality}` : old);
  if (changed && to === 'presencial') G.sendLocation(db.prepare('SELECT * FROM conversations WHERE id = ?').get(upd.conversation_id), pro);
  G.notifyBoth(upd);
  res.json(G.view(upd, 'patient'));
});

// Paciente troca o tipo da consulta (online ↔ presencial) no mesmo dia e horário, até 15 minutos antes.
// O profissional não troca (ele usa "Não vou poder atender": o paciente escolhe reembolso ou remarcar).
router.post('/appointments/:id/modality', (req, res) => {
  if (!isPatient(req)) throw new U.HttpError(403, 'Só o paciente troca o tipo da consulta.');
  const a = loadMine(req, req.params.id);
  const to = req.body.modality;
  if (a.status !== 'confirmada') throw new U.HttpError(409, 'Só dá para trocar o tipo de uma consulta marcada.');
  if (G.now() >= G.ms(a.start_at) - G.RULES.SWITCH_MIN * MIN) throw new U.HttpError(403, `Só dá para trocar o tipo até ${G.RULES.SWITCH_MIN} minutos antes da consulta.`);
  if (to === a.modality) throw new U.HttpError(400, `Esta consulta já é ${to}.`);
  const chk = G.modalityChange(a, to);
  if (!chk.ok) throw new U.HttpError(409, chk.why);
  const pro = G.getPro(a.professional_id);
  if (to === 'presencial' && !req.body.confirm_place) throw new U.HttpError(400, `Confirme que você consegue ir até ${pro.city} - ${pro.state} para a consulta presencial.`);
  G.closeCall(a);
  const upd = G.setStatus(a.id, { modality: to, call_id: null });
  G.post(upd, 'patient', 'tipo_trocado', a.modality);
  if (to === 'presencial') G.sendLocation(db.prepare('SELECT * FROM conversations WHERE id = ?').get(upd.conversation_id), pro, upd.address_idx || 0);
  G.notifyBoth(upd);
  res.json(G.view(upd, 'patient'));
});

// Paciente cancela: com motivo; paga → reembolso. Antes de pagar → só desiste.
router.post('/appointments/:id/cancel', async (req, res) => {
  if (!isPatient(req)) throw new U.HttpError(403, 'Só o paciente cancela por aqui.');
  const a = loadMine(req, req.params.id);
  const c = G.canDo(a, 'patient');
  if (c.give_up) {
    if (a.mode === 'auto' && a.pay_id) {
      const pay = G.autoPayment(a.professional_id);
      // Se o Pix já caiu, confirma em vez de desistir (e aí dá para cancelar com reembolso)
      const cur = await G.checkPayment(a, { force: true });
      if (cur.status === 'confirmada') throw new U.HttpError(409, 'O seu Pix já foi recebido e a consulta está marcada. Para desmarcar, use "Cancelar consulta".');
      if (pay) require('../payGateway').cancel(pay, a.pay_id);
    }
    const upd = G.setStatus(a.id, { status: 'cancelada', hold_until: null, cancel_reason: 'desistiu' });
    G.post(upd, 'patient', 'cancelada', 'antes_pagar');
    G.notifyBoth(upd);
    return res.json(G.view(upd, 'patient'));
  }
  const choosing = a.status === 'aguardando_paciente';
  if (!c.cancel && !(choosing && c.choose)) {
    throw new U.HttpError(403, `Só dá para cancelar com reembolso até ${G.RULES.CUTOFF_MIN} minutos antes da consulta.`);
  }
  const reason = choosing ? 'profissional_cancelou' : String(req.body.reason || '');
  const detail = U.cleanText(req.body.detail, 500);
  if (!choosing) {
    if (!G.CANCEL_REASONS[reason]) throw new U.HttpError(400, 'Escolha o motivo do cancelamento.');
    if (reason === 'outros' && detail.length < 3) throw new U.HttpError(400, 'Conte rapidinho o motivo do cancelamento.');
  }
  G.closeCall(a);
  if (!require('../booking').offApp(a)) G.post(a, 'patient', 'reembolso_pedido', reason);
  const upd = await G.refund(a, reason, detail);
  res.json(G.view(G.getAppt(upd.id), 'patient'));
});

// Paciente responde "quer tentar pagar de novo?" (manual, depois de "pagamento não aprovado")
router.post('/appointments/:id/retry', (req, res) => {
  if (!isPatient(req)) throw new U.HttpError(403, 'Só o paciente responde.');
  const a = loadMine(req, req.params.id);
  if (!G.canDo(a, 'patient').retry) throw new U.HttpError(409, 'Esta consulta não está mais esperando resposta.');
  let upd;
  const key = String(G.getPro(a.professional_id).pix_key || '').trim();
  if (req.body.yes && key) {
    // Tenta de novo direto: a chave e o valor voltam no cartão e o profissional confirma quando o Pix cair
    upd = G.setStatus(a.id, { status: 'aguardando_pagamento', hold_until: G.iso(G.now() + G.RULES.PAY_MIN * MIN), pix_payload: key });
    G.post(upd, 'patient', 'tentar', 'direto');
  } else if (req.body.yes) {
    upd = G.setStatus(a.id, { status: 'aguardando_pix', hold_until: G.iso(G.pixDeadline(G.now(), G.ms(a.start_at))), pix_payload: null });
    G.post(upd, 'patient', 'tentar');
  } else {
    upd = G.setStatus(a.id, { status: 'cancelada', hold_until: null, cancel_reason: 'desistiu' });
    G.post(upd, 'patient', 'cancelada', 'antes_pagar');
  }
  G.notifyBoth(upd);
  res.json(G.view(upd, 'patient'));
});

// Paciente confirma se recebeu o reembolso manual
router.post('/appointments/:id/refund-received', (req, res) => {
  if (!isPatient(req)) throw new U.HttpError(403, 'Só o paciente confirma.');
  const a = loadMine(req, req.params.id);
  if (!G.canDo(a, 'patient').refund_received) throw new U.HttpError(409, 'Não há reembolso esperando confirmação.');
  let upd;
  if (req.body.yes) {
    upd = G.setStatus(a.id, { status: 'reembolsada', refund_status: 'confirmado' });
    G.post(upd, 'patient', 'reembolsada', 'manual');
  } else {
    upd = G.setStatus(a.id, { refund_status: 'pedido' });
    G.post(upd, 'patient', 'reembolso_nao');
  }
  G.notifyBoth(upd);
  res.json(G.view(upd, 'patient'));
});

// ---------- Profissional ----------
// Versão 3.7: tocou em "Enviar lembrete no WhatsApp" (profissional ou secretária): guarda que foi enviado
router.post('/appointments/:id/reminded', (req, res) => {
  if (!isPro(req)) throw new U.HttpError(403, 'Só o profissional (ou a secretária) envia o lembrete.');
  const a = loadMine(req, req.params.id);
  db.prepare("UPDATE appointments SET wa_reminded_at = datetime('now') WHERE id = ?").run(a.id);
  res.json(G.view(G.getAppt(a.id), role(req)));
});
router.post('/appointments/:id/send-pix', (req, res) => {
  if (!isPro(req)) throw new U.HttpError(403, 'Só o profissional envia a chave Pix.');
  const a = loadMine(req, req.params.id);
  if (!G.canDo(a, 'professional').send_pix) throw new U.HttpError(409, 'Este pedido não está mais esperando a chave Pix.');
  const key = String(req.auth.user.pix_key || '').trim();
  if (!key) throw new U.HttpError(400, 'Cadastre a sua chave Pix em Meu perfil primeiro.');
  const upd = G.setStatus(a.id, { status: 'aguardando_pagamento', hold_until: G.iso(G.now() + G.RULES.PAY_MIN * MIN), pix_payload: key });
  const c = db.prepare('SELECT * FROM conversations WHERE id = ?').get(a.conversation_id);
  require('./chat').sendMessage(c, 'professional', req.auth.user.name, 'pix', key);
  G.notifyBoth(upd);
  res.json(G.view(upd, role(req)));
});

router.post('/appointments/:id/manual-result', (req, res) => {
  if (!isPro(req)) throw new U.HttpError(403, 'Só o profissional confirma o pagamento.');
  const a = loadMine(req, req.params.id);
  if (!G.canDo(a, 'professional').approve) throw new U.HttpError(409, 'Esta consulta não está esperando a confirmação do pagamento.');
  if (req.body.approved) {
    const upd = G.confirmPaid(a);
    if (upd.status !== 'confirmada') throw new U.HttpError(409, 'Esse horário já foi ocupado por outra pessoa. Devolva o Pix ao paciente e combine outro horário pelo chat.');
    return res.json(G.view(upd, role(req)));
  }
  const upd = G.setStatus(a.id, { status: 'pagamento_recusado', hold_until: G.iso(G.now() + G.RULES.ANSWER_MIN * MIN) });
  G.post(upd, 'professional', 'recusado');
  G.notifyBoth(upd);
  res.json(G.view(upd, role(req)));
});

// Cancelar agendamento antes do pagamento (profissional ou secretária): o horário fica livre
router.post('/appointments/:id/withdraw', async (req, res) => {
  if (!isPro(req)) throw new U.HttpError(403, 'Só o profissional usa esta opção.');
  const a = loadMine(req, req.params.id);
  if (!G.canDo(a, 'professional').withdraw) throw new U.HttpError(409, 'Esta consulta já foi paga. Se não puder atender, use "Não vou poder atender".');
  if (a.mode === 'auto' && a.pay_id) {
    const cur = await G.checkPayment(a, { force: true });
    if (cur.status === 'confirmada') throw new U.HttpError(409, 'O Pix do paciente acabou de cair: a consulta está marcada. Se não puder atender, use "Não vou poder atender".');
    const pay = G.autoPayment(a.professional_id);
    if (pay) require('../payGateway').cancel(pay, a.pay_id);
  }
  const upd = G.setStatus(a.id, { status: 'cancelada', hold_until: null, cancel_reason: 'profissional_desistiu' });
  G.post(upd, 'professional', 'cancelada', 'pro_antes_pagar');
  G.notifyBoth(upd);
  res.json(G.view(upd, role(req)));
});

// Não vou poder atender (até 30 min antes na presencial, 15 na online, com motivo): o paciente escolhe entre reembolso e remarcar
router.post('/appointments/:id/pro-cancel', (req, res) => {
  if (!isPro(req)) throw new U.HttpError(403, 'Só o profissional usa esta opção.');
  const a = loadMine(req, req.params.id);
  if (!G.canDo(a, 'professional').pro_cancel) throw new U.HttpError(403, `Só dá para avisar que não vai atender até ${G.proCancelMin(a)} minutos antes da consulta ${a.modality === 'presencial' ? 'presencial' : 'online'}.`);
  const detail = U.cleanText(req.body.detail, 500);
  if (detail.length < 5) throw new U.HttpError(400, 'Escreva o motivo do cancelamento para o paciente.');
  const upd = G.setStatus(a.id, { status: 'aguardando_paciente', cancel_detail: detail });
  G.post(upd, 'professional', 'pro_cancelou');
  G.notifyBoth(upd);
  res.json(G.view(upd, role(req)));
});

// Presencial: a consulta aconteceu? Sim → concluída (entra em Meus pacientes). Não → some (sem justificativa)
router.post('/appointments/:id/presencial-result', (req, res) => {
  if (!isPro(req)) throw new U.HttpError(403, 'Só o profissional confirma.');
  const a = loadMine(req, req.params.id);
  if (!G.canDo(a, 'professional').presence_check) throw new U.HttpError(409, 'Esta consulta presencial ainda não chegou no horário (ou já foi respondida).');
  const upd = req.body.done ? G.setStatus(a.id, { status: 'concluida' }) : G.setStatus(a.id, { status: 'nao_realizada' });
  if (req.body.done) G.post(upd, 'professional', 'concluida');
  G.notifyBoth(upd);
  res.json(G.view(upd, role(req)));
});

router.post('/appointments/:id/refund-done', (req, res) => {
  if (!isPro(req)) throw new U.HttpError(403, 'Só o profissional informa o reembolso.');
  const a = loadMine(req, req.params.id);
  if (!G.canDo(a, 'professional').refund_done) throw new U.HttpError(409, 'Não há reembolso pendente nesta consulta.');
  // Reembolso manual: o profissional informa e manda a foto do comprovante na conversa (sem esperar o paciente)
  const upd = G.setStatus(a.id, { status: 'reembolsada', refund_status: 'feito' });
  G.post(upd, 'professional', 'reembolso_feito');
  G.notifyBoth(upd);
  res.json(G.view(upd, role(req)));
});

// ---------- Configurações da agenda (profissional) ----------
function settingsOf(pro) {
  const pay = db.prepare('SELECT provider, env, account_name, enabled, connected_at, key_enc FROM pro_payment WHERE professional_id = ?').get(pro.id);
  const ready = G.readiness(pro);
  return {
    online: !!pro.agenda_on,
    presencial_on: pro.presencial_on !== 0,
    has_clinic: !!G.clinicOf(pro),
    addresses: require('../booking').addresses(pro),
    pay_local_on: pro.pay_local_on !== 0,
    bookable: require('../booking').bookable(pro),
    starts: G.weekStarts(pro), // início de cada consulta, por dia da semana
    group_allowed: G.groupAllowed(pro), // Acolia Fisio: horários em grupo (até 10 pacientes)
    group_starts: G.groupAllowed(pro) ? G.groupStarts(pro) : {},
    group_max: G.groupMax(pro), // vagas de cada horário em grupo (o profissional escolhe)
    group_limit: G.RULES.GROUP_MAX,
    hours: db.prepare('SELECT dow, start_min, end_min FROM agenda_hours WHERE professional_id = ? ORDER BY dow, start_min').all(pro.id)
      .map((h) => ({ dow: h.dow, start: G.hhmm(h.start_min), end: G.hhmm(h.end_min) })),
    blocks: db.prepare('SELECT id, start_at, end_at, note FROM agenda_blocks WHERE professional_id = ? AND end_at > ? ORDER BY start_at').all(pro.id, G.iso(G.now()))
      .map((b) => ({ ...b, date: G.localDate(G.ms(b.start_at)), from: G.hhmm(G.localMin(G.ms(b.start_at))), to: G.hhmm(G.localMin(G.ms(b.end_at))) || '24:00' })),
    session_minutes: G.duration(pro),
    break_minutes: pro.break_minutes || 0,
    price_cents: pro.price_cents,
    has_pix_key: !!String(pro.pix_key || '').trim(),
    pix_key: pro.pix_key || '',
    payment: pay ? { connected: true, provider: pay.provider || 'asaas', provider_label: require('../payGateway').label(pay.provider || 'asaas'), env: pay.env, account_name: pay.account_name, enabled: !!pay.enabled, connected_at: pay.connected_at, key_ok: !!require('../secretBox').open(pay.key_enc) } : { connected: false },
    ready: ready.ok, missing: ready.missing, mode: ready.mode,
    next: G.nextAvailable(pro),
    rules: G.RULES,
    is_test: !!pro.is_test,
  };
}

router.get('/settings', (req, res) => {
  if (!isPro(req)) throw new U.HttpError(403, 'Só para profissionais.');
  res.json(settingsOf(req.auth.user));
});

// Salvar a agenda. Formato novo: starts = { 1: ['08:00', '09:00'], ... } — cada horário é o INÍCIO de
// uma consulta; o fim é início + duração. O próximo não pode começar antes do fim do anterior + descanso.
// (Formato antigo, hours = [{ dow, start, end }], continua aceito: faixas divididas em consultas.)
// online: liga/desliga "Disponível para atendimento online".
const DOW_NAME = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
router.put('/settings', (req, res) => {
  if (!isPro(req)) throw new U.HttpError(403, 'Só para profissionais.');
  const pro = req.auth.user;
  const minutes = req.body.session_minutes ? Number(req.body.session_minutes) : null;
  if (minutes !== null && ![30, 40, 45, 50, 60, 90, 120].includes(minutes)) throw new U.HttpError(400, 'Escolha a duração da sessão.');
  const pause = req.body.break_minutes === undefined ? null : Number(req.body.break_minutes);
  if (pause !== null && ![0, 5, 10, 15, 20, 30].includes(pause)) throw new U.HttpError(400, 'Escolha o descanso entre as consultas.');
  const dur = minutes || G.duration(pro);
  const brk = pause !== null ? pause : (pro.break_minutes || 0);
  let rows = null; // { dow, s, e, single, grp }
  // Horários em grupo (só Acolia Fisio): { 1: ['18:00'], ... } — precisam estar entre os horários do dia
  const grpSet = new Set();
  if (G.groupAllowed(pro) && req.body.group_starts && typeof req.body.group_starts === 'object') {
    for (const [k, list] of Object.entries(req.body.group_starts)) {
      if (Array.isArray(list)) for (const t of list.slice(0, 40)) { const m = G.parseHHMM(t); if (m !== null) grpSet.add(`${Number(k)}:${m}`); }
    }
  }
  if (req.body.starts && typeof req.body.starts === 'object') {
    rows = [];
    for (const [k, list] of Object.entries(req.body.starts)) {
      const dow = Number(k);
      if (!(dow >= 0 && dow <= 6) || !Array.isArray(list)) throw new U.HttpError(400, 'Confira os horários.');
      const mins = list.slice(0, 40).map((t) => {
        const m = G.parseHHMM(t);
        if (m === null || m >= 1440) throw new U.HttpError(400, `Confira os horários de ${DOW_NAME[dow]} (formato 08:00).`);
        return m;
      }).sort((a, b) => a - b);
      for (let n = 0; n < mins.length; n++) {
        if (mins[n] + dur > 1440) throw new U.HttpError(400, `Em ${DOW_NAME[dow]}, a consulta das ${G.hhmm(mins[n])} terminaria depois da meia-noite.`);
        if (n && mins[n] < mins[n - 1] + dur + brk) {
          throw new U.HttpError(400, `Em ${DOW_NAME[dow]}, o horário das ${G.hhmm(mins[n])} não pode começar antes das ${G.hhmm(mins[n - 1] + dur + brk)} (fim da consulta anterior + descanso).`);
        }
        rows.push({ dow, s: mins[n], e: mins[n] + dur, single: 1, grp: grpSet.has(`${dow}:${mins[n]}`) ? 1 : 0 });
      }
    }
  } else if (Array.isArray(req.body.hours)) {
    rows = req.body.hours.slice(0, 70).map((h) => {
      const dow = Number(h.dow);
      const s0 = G.parseHHMM(h.start);
      const e0 = G.parseHHMM(h.end);
      if (!(dow >= 0 && dow <= 6) || s0 === null || e0 === null) throw new U.HttpError(400, 'Confira os horários (formato 08:00).');
      if (e0 <= s0) throw new U.HttpError(400, `Em ${DOW_NAME[dow]}, o horário final precisa ser depois do inicial.`);
      return { dow, s: s0, e: e0, single: 0, grp: 0 };
    });
    for (const d of [0, 1, 2, 3, 4, 5, 6]) {
      const list = rows.filter((h) => h.dow === d).sort((a, b) => a.s - b.s);
      for (let n = 1; n < list.length; n++) if (list[n].s < list[n - 1].e) throw new U.HttpError(400, 'Há horários que se sobrepõem no mesmo dia.');
    }
  }
  tx(() => {
    if (rows) {
      db.prepare('DELETE FROM agenda_hours WHERE professional_id = ?').run(pro.id);
      const ins = db.prepare('INSERT INTO agenda_hours (professional_id, dow, start_min, end_min, single, grp) VALUES (?, ?, ?, ?, ?, ?)');
      for (const h of rows) ins.run(pro.id, h.dow, h.s, h.e, h.single, h.grp);
    } else if (req.body.group_starts && G.groupAllowed(pro)) {
      // Só mudou quais horários são em grupo
      db.prepare('UPDATE agenda_hours SET grp = 0 WHERE professional_id = ?').run(pro.id);
      const up = db.prepare('UPDATE agenda_hours SET grp = 1 WHERE professional_id = ? AND dow = ? AND start_min = ? AND single = 1');
      for (const k of grpSet) { const [d, m] = k.split(':').map(Number); up.run(pro.id, d, m); }
    }
    if (minutes) db.prepare('UPDATE professionals SET session_minutes = ? WHERE id = ?').run(minutes, pro.id);
    if (pause !== null) db.prepare('UPDATE professionals SET break_minutes = ? WHERE id = ?').run(pause, pro.id);
    if (req.body.group_size !== undefined && G.groupAllowed(pro)) {
      const n = Number(req.body.group_size);
      if (!(Number.isInteger(n) && n >= 2 && n <= G.RULES.GROUP_MAX)) throw new U.HttpError(400, `Escolha de 2 a ${G.RULES.GROUP_MAX} pacientes por horário em grupo.`);
      db.prepare('UPDATE professionals SET group_size = ? WHERE id = ?').run(n, pro.id);
    }
    if (req.body.online !== undefined) db.prepare('UPDATE professionals SET agenda_on = ? WHERE id = ?').run(req.body.online ? 1 : 0, pro.id);
    if (req.body.presencial !== undefined) db.prepare('UPDATE professionals SET presencial_on = ? WHERE id = ?').run(req.body.presencial ? 1 : 0, pro.id);
    // Com o recebimento automático: aceitar também o pagamento no consultório (sem ele, é sempre no consultório)
    if (req.body.pay_local_on !== undefined) db.prepare('UPDATE professionals SET pay_local_on = ? WHERE id = ?').run(req.body.pay_local_on ? 1 : 0, pro.id);
    // Chave Pix do pagamento manual (fica em Consultas, abaixo do Asaas)
    if (req.body.pix_key !== undefined) db.prepare('UPDATE professionals SET pix_key = ? WHERE id = ?').run(U.cleanText(req.body.pix_key, 140), pro.id);
  });
  G.touch();
  res.json(settingsOf(G.getPro(pro.id)));
});

// Fechar um horário (ex.: consulta presencial). Consulta já paga continua valendo.
router.post('/blocks', (req, res) => {
  if (!isPro(req)) throw new U.HttpError(403, 'Só para profissionais.');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.body.date || '') ? req.body.date : null;
  if (!date) throw new U.HttpError(400, 'Escolha o dia.');
  const s = req.body.all_day ? 0 : G.parseHHMM(req.body.from);
  const e = req.body.all_day ? 1440 : G.parseHHMM(req.body.to);
  if (s === null || e === null || e <= s) throw new U.HttpError(400, 'Confira o horário (o final precisa ser depois do inicial).');
  if (G.fromLocal(date, e) <= G.now()) throw new U.HttpError(400, 'Esse horário já passou.');
  const pro = req.auth.user;
  db.prepare('INSERT INTO agenda_blocks (professional_id, start_at, end_at, note) VALUES (?, ?, ?, ?)')
    .run(pro.id, G.iso(G.fromLocal(date, s)), G.iso(G.fromLocal(date, e)), U.cleanText(req.body.note, 120));
  G.touch();
  const clash = db.prepare(`SELECT COUNT(*) n FROM appointments WHERE professional_id = ? AND status IN ('confirmada', 'aguardando_paciente') AND start_at < ? AND end_at > ?`)
    .get(pro.id, G.iso(G.fromLocal(date, e)), G.iso(G.fromLocal(date, s))).n;
  res.status(201).json({ ...settingsOf(pro), clash });
});

router.delete('/blocks/:id', (req, res) => {
  if (!isPro(req)) throw new U.HttpError(403, 'Só para profissionais.');
  db.prepare('DELETE FROM agenda_blocks WHERE id = ? AND professional_id = ?').run(Number(req.params.id), req.auth.user.id);
  G.touch();
  res.json(settingsOf(req.auth.user));
});

// ---------- Pagamento automático (Asaas, Mercado Pago ou PagBank: o profissional escolhe um) ----------
// /asaas continua valendo (é o Asaas); /payment recebe { provider, key }
const connectPayment = async (req, res) => {
  if (!isPro(req) || req.auth.secretary) throw new U.HttpError(403, 'Só o profissional conecta a forma de receber.');
  const provider = req.path === '/asaas' ? 'asaas' : String(req.body.provider || '');
  const PG = require('../payGateway');
  const r = await PG.check(provider, req.body.key);
  // Trocar de empresa com consultas pagas pela anterior em andamento: elas ficariam sem reembolso automático
  const cur = db.prepare('SELECT provider FROM pro_payment WHERE professional_id = ?').get(req.auth.user.id);
  if (cur && (cur.provider || 'asaas') !== provider) {
    const pending = db.prepare("SELECT COUNT(*) n FROM appointments WHERE professional_id = ? AND mode = 'auto' AND status IN ('aguardando_pagamento', 'confirmada', 'aguardando_paciente', 'reembolso_pendente')").get(req.auth.user.id).n;
    if (pending) throw new U.HttpError(409, `Você tem ${pending} consulta(s) paga(s) pelo ${PG.label(cur.provider || 'asaas')} em andamento. Troque de empresa depois que elas terminarem.`);
  }
  db.prepare(`INSERT INTO pro_payment (professional_id, provider, key_enc, env, account_name, enabled, connected_at) VALUES (?, ?, ?, ?, ?, 1, datetime('now'))
    ON CONFLICT(professional_id) DO UPDATE SET provider = excluded.provider, key_enc = excluded.key_enc, env = excluded.env, account_name = excluded.account_name, enabled = 1, connected_at = excluded.connected_at`)
    .run(req.auth.user.id, provider, require('../secretBox').seal(r.key), r.env, U.cleanText(r.name, 120));
  G.touch();
  require('../cloud').scheduleBackup();
  res.json(settingsOf(req.auth.user));
};
router.post('/asaas', connectPayment);
router.post('/payment', connectPayment);

router.put(['/asaas', '/payment'], (req, res) => {
  if (!isPro(req)) throw new U.HttpError(403, 'Só para profissionais.');
  db.prepare('UPDATE pro_payment SET enabled = ? WHERE professional_id = ?').run(req.body.enabled ? 1 : 0, req.auth.user.id);
  G.touch();
  res.json(settingsOf(req.auth.user));
});

router.delete(['/asaas', '/payment'], (req, res) => {
  if (!isPro(req)) throw new U.HttpError(403, 'Só para profissionais.');
  const pending = db.prepare("SELECT COUNT(*) n FROM appointments WHERE professional_id = ? AND mode = 'auto' AND status IN ('aguardando_pagamento', 'confirmada', 'aguardando_paciente', 'reembolso_pendente')").get(req.auth.user.id).n;
  if (pending) throw new U.HttpError(409, `Você tem ${pending} consulta(s) paga(s) pelo pagamento automático em andamento. Desligue o pagamento automático (as novas vão pelo Pix manual) e desconecte depois que elas terminarem.`);
  db.prepare('DELETE FROM pro_payment WHERE professional_id = ?').run(req.auth.user.id);
  G.touch();
  res.json(settingsOf(req.auth.user));
});

// ---------- Pacote mensal (qualquer profissional que quiser) ----------
// Profissional: os pacotes que ele vende e os dos pacientes (esperando confirmar o Pix, valendo)
router.get('/packages', (req, res) => {
  if (!isPro(req)) throw new U.HttpError(403, 'Só para profissionais.');
  const pro = req.auth.user;
  if (!PK.allowed(pro)) return res.json({ allowed: false, items: [], patients: [] });
  const today = G.localDate(G.now());
  const patients = db.prepare(`SELECT * FROM patient_packages WHERE professional_id = ? AND (status = 'aguardando_pagamento' OR (status = 'ativo' AND ends_on >= ?))
    ORDER BY CASE status WHEN 'aguardando_pagamento' THEN 0 ELSE 1 END, ends_on`).all(pro.id, today).map((pp) => PK.view(pp, 'professional'))
    .map((v) => (req.auth.secretary ? { ...v, pix_payload: null } : v)); // a secretária não vê a chave Pix
  res.json({ allowed: true, items: PK.offers(pro.id), patients, secretary: !!req.auth.secretary });
});
router.post('/packages', (req, res) => {
  if (!isPro(req) || req.auth.secretary) throw new U.HttpError(403, 'Só o profissional cria pacotes.');
  const pro = req.auth.user;
  const n = Number(req.body.per_week);
  if (!(Number.isInteger(n) && n >= 1 && n <= 7)) throw new U.HttpError(400, 'Escolha de 1 a 7 sessões por semana.');
  const cents = Math.round(Number(String(req.body.price ?? '').replace(/\./g, '').replace(',', '.')) * 100);
  if (!(cents >= 100 && cents <= 10000000)) throw new U.HttpError(400, 'Informe o valor do mês.');
  if (db.prepare('SELECT COUNT(*) AS n FROM pro_packages WHERE professional_id = ? AND active = 1').get(pro.id).n >= 10) throw new U.HttpError(400, 'Você pode ter até 10 pacotes.');
  db.prepare('INSERT INTO pro_packages (professional_id, per_week, price_cents) VALUES (?, ?, ?)').run(pro.id, n, cents);
  res.status(201).json({ items: PK.offers(pro.id) });
});
// Tirar um pacote da venda (quem já comprou continua com o seu até o fim)
router.delete('/packages/:id', (req, res) => {
  if (!isPro(req) || req.auth.secretary) throw new U.HttpError(403, 'Só o profissional muda os pacotes.');
  db.prepare('UPDATE pro_packages SET active = 0 WHERE id = ? AND professional_id = ?').run(Number(req.params.id), req.auth.user.id);
  res.json({ items: PK.offers(req.auth.user.id) });
});
// Paciente compra
router.post('/packages/:id/buy', async (req, res) => {
  if (!isPatient(req)) throw new U.HttpError(403, 'Só pacientes compram pacotes.');
  if (!req.body.accept) throw new U.HttpError(400, 'Leia e aceite como funciona o pacote para continuar.');
  const pp = await PK.buy(req.auth.user, req.params.id);
  res.status(201).json(PK.view(pp));
});
function loadPackage(req) {
  const pp = PK.get(req.params.id);
  const mine = pp && (isPatient(req) ? pp.patient_id === req.auth.user.id : pp.professional_id === req.auth.user.id);
  if (!mine) throw new U.HttpError(404, 'Pacote não encontrado.');
  return pp;
}
// Situação (o paciente fica conferindo enquanto paga o Pix automático)
router.get('/my-packages/:id', async (req, res) => {
  const pp = await PK.check(loadPackage(req));
  res.json(PK.view(pp, isPatient(req) ? 'patient' : 'professional'));
});
// Pix manual: o profissional confirma que recebeu (ou que não recebeu)
router.post('/my-packages/:id/confirm', (req, res) => {
  if (!isPro(req) || req.auth.secretary) throw new U.HttpError(403, 'Só o profissional confirma o pagamento.');
  const pp = loadPackage(req);
  if (pp.status !== 'aguardando_pagamento') throw new U.HttpError(409, 'Este pacote não está esperando pagamento.');
  if (!req.body.received) {
    db.prepare("UPDATE patient_packages SET status = 'cancelado', hold_until = NULL WHERE id = ?").run(pp.id);
    const c = pp.conversation_id && db.prepare('SELECT * FROM conversations WHERE id = ?').get(pp.conversation_id);
    if (c) require('./chat').sendMessage(c, 'professional', req.auth.user.name, 'text', 'Não recebi o pagamento do pacote mensal, então ele não foi ativado. Se você já pagou, me mande o comprovante aqui.');
    return res.json(PK.view(PK.get(pp.id), 'professional'));
  }
  res.json(PK.view(PK.activate(pp), 'professional'));
});

module.exports = { router };
