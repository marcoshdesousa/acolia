'use strict';
const express = require('express');
const { db } = require('../db');
const U = require('../util');
const { VISIBLE_SQL, publicProfessional, isVisible } = require('../serialize');
const { PROFESSIONS, PLANS } = require('./auth');

const router = express.Router();

router.get('/config', (_req, res) => {
  let iceServers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (process.env.ICE_SERVERS) {
    try { iceServers = JSON.parse(process.env.ICE_SERVERS); } catch { console.error('ICE_SERVERS inválido (JSON)'); }
  }
  const PO = require('../portals');
  const R = require('../registry');
  res.json({ iceServers, professions: PROFESSIONS,
    // Portais (versão 2.0): lista, profissões, conselhos e especialidades de cada um
    portals_enabled: PO.enabled(), portals: PO.publicList(), councils: R.COUNCIL_BY_PROFESSION, council_examples: R.COUNCIL_EXAMPLE,
    specialties_by_portal: require('../specialties').BY_PORTAL,
    plans: Object.entries(PLANS).map(([key, label]) => ({ key, label })), specialties: require('../specialties').GROUPS, ufs: U.UFS, support: require('../accountState').SUPPORT_WHATSAPP, platform_pix: require('../platformPay').configured(), clinics_soon: process.env.CLINIC_SIGNUP === '0',
    health_plans: require('../profileExtras').allPlans(), genders: Object.entries(require('../profileExtras').GENDERS).map(([key, label]) => ({ key, label })) });
});

// Vitrine de profissionais.
// - Todos podem buscar e filtrar (tipo, estado, município, localidade, preço).
// - Visitante sem conta: vê os profissionais em destaque, mas sem valores/localização
//   e sem favoritar ou mandar mensagem.
// - Paciente logado: por padrão vê os do seu estado, com os do seu município primeiro;
//   para ver outros estados, usa o filtro ("state=todos" mostra o Brasil todo).
function popularity() {
  // Destaque = atendimentos realizados + conversas iniciadas (o número não é exibido)
  const rows = db.prepare(`SELECT p.id,
      (SELECT COUNT(*) FROM calls c WHERE c.professional_id = p.id AND c.started_at IS NOT NULL) AS atend,
      (SELECT COUNT(*) FROM conversations v WHERE v.professional_id = p.id) AS conv
    FROM professionals p`).all();
  return new Map(rows.map((r) => [r.id, r.atend * 3 + r.conv]));
}

// ---------- Clínicas (versão 1.3): "clínicas perto de você" (ícone de hospital) e o perfil da clínica ----------
router.get('/clinics', (req, res) => {
  const C = require('../clinics');
  const logged = !!req.auth && ['patient', 'professional', 'clinic'].includes(req.auth.role);
  const me = req.auth?.user;
  // Filtro só por lugar: estado (começa no da pessoa) e município (quando escolhido)
  const all = req.query.state === 'todos';
  const state = all ? '' : U.isUf(req.query.state) ? req.query.state.toUpperCase() : (me?.state || '');
  const city = U.norm(req.query.city || '').trim();
  const myCity = me?.city ? U.norm(me.city) : '';
  // A aba Clínicas mostra as clínicas dos três portais (cada uma com a etiqueta do seu portal)
  let rows = db.prepare(`SELECT * FROM clinics c WHERE ${C.VISIBLE_SQL}`).all();
  if (state) rows = rows.filter((c) => c.state === state);
  if (city) rows = rows.filter((c) => (c.city_norm || '').includes(city));
  // Versão 3.11: filtro por área (a clínica pode atender várias)
  const area = require('../portals').valid(req.query.area) ? req.query.area : '';
  if (area) rows = rows.filter((c) => C.areasOf(c).includes(area));
  // O município da pessoa aparece primeiro
  const near = (c) => !!myCity && c.city_norm === myCity && (!me.state || c.state === me.state);
  rows.sort((a, b) => Number(near(b)) - Number(near(a)) || a.name.localeCompare(b.name, 'pt-BR'));
  const T = require('../clinicTeam');
  res.json({ items: rows.slice(0, 200).map((c) => ({ ...C.publicClinic(c, { loggedIn: logged }), near: near(c),
    members: C.membersOf(c.id).length, rating: T.clinicRating(c.id) })), state });
});
router.get('/clinics/:key', (req, res) => {
  const C = require('../clinics');
  const key = String(req.params.key);
  const c = /^\d+$/.test(key) ? db.prepare(`SELECT * FROM clinics c WHERE id = ? AND ${C.VISIBLE_SQL}`).get(Number(key))
    : db.prepare(`SELECT * FROM clinics c WHERE slug = ? AND ${C.VISIBLE_SQL}`).get(key.toLowerCase());
  const own = req.auth?.role === 'clinic' && c && req.auth.user.id === c.id;
  const cc = c || (req.auth?.role === 'clinic' && (/^\d+$/.test(key) ? Number(key) === req.auth.user.id : req.auth.user.slug === key.toLowerCase()) ? db.prepare('SELECT * FROM clinics WHERE id = ?').get(req.auth.user.id) : null);
  if (!cc) throw new U.HttpError(404, 'Clínica não encontrada.');
  const logged = !!req.auth && ['patient', 'professional', 'clinic'].includes(req.auth.role);
  res.json({ ...C.publicClinic(cc, { loggedIn: logged, full: true, viewer: logged ? { role: req.auth.role, id: req.auth.user.id } : null }), is_self: own || (req.auth?.role === 'clinic' && req.auth.user.id === cc.id), viewer_role: req.auth?.role || null });
});

router.get('/professionals', (req, res) => {
  const isPatient = req.auth?.role === 'patient';
  const viewerIsPro = req.auth?.role === 'professional'; // profissional vê a vitrine completa (sem filtro automático)
  const me = isPatient ? req.auth.user : null;
  // Portal único (versão 2.2): a vitrine mostra os profissionais das três áreas juntos. "Filtrar por portal"
  // (?portal=psi|nutri|fisio) mostra só os daquela área.
  const where = [VISIBLE_SQL];
  const params = [];
  const PO = require('../portals');
  // Portal único (versão 2.2): sem filtro, todos juntos. Portais desligados pelo admin: o site é só o Psi
  const portalQ = !PO.enabled() ? 'psi' : PO.valid(req.query.portal) ? req.query.portal : '';
  if (portalQ) { where.push("COALESCE(p.portal, 'psi') = ?"); params.push(portalQ); }
  const profession = U.cleanText(req.query.profession, 60);
  if (profession) { where.push('p.profession = ?'); params.push(profession); }
  let rows = db.prepare(`SELECT p.* FROM professionals p WHERE ${where.join(' AND ')}`).all(...params);

  const q = U.norm(req.query.q);
  if (q) rows = rows.filter((p) => U.norm(`${p.name} ${p.specialties} ${p.profession}`).includes(q));
  // Filtro de especialidades: mostra quem tem todas as escolhidas (vêm separadas por "|")
  const wanted = String(req.query.specialties || '').split('|').map(U.norm).filter(Boolean).slice(0, 30);
  if (wanted.length) {
    const { toList } = require('../specialties');
    rows = rows.filter((p) => { const mine = new Set(toList(p.specialties).map(U.norm)); return wanted.every((w) => mine.has(w)); });
  }

  // Estado: paciente logado começa no próprio estado; "todos" libera o Brasil inteiro
  let state = U.isUf(req.query.state) ? req.query.state.toUpperCase() : '';
  let widened = null;
  if (!state && me && req.query.state === undefined && !q) {
    state = me.state;
    // Plataforma nova: se ainda não há ninguém no estado do paciente, mostra o Brasil todo
    // (todos atendem online), para ele não dar de cara com a vitrine vazia
    if (!rows.some((p) => p.state === state)) { state = ''; widened = 'brasil'; }
  }
  let city = U.norm(req.query.city);
  let cityLabel = U.cleanText(req.query.city, 80);
  // Filtro automático do paciente: o estado dele e, se houver profissionais no município dele, só eles
  if (me && req.query.auto === '1' && !q && req.query.state === undefined && !city) {
    if (rows.some((p) => p.state === me.state && p.city_norm === me.city_norm)) { city = me.city_norm; cityLabel = me.city; }
  }
  // Visitante sem conta não filtra por localização nem por valor (essas informações são só com conta)
  if (!me && !viewerIsPro) { state = ''; city = ''; }
  const place = me || viewerIsPro ? U.norm(req.query.place) : '';
  if (state) rows = rows.filter((p) => p.state === state);
  if (city) rows = rows.filter((p) => p.city_norm === city);
  if (place) rows = rows.filter((p) => U.norm(`${p.city} ${p.state} ${p.clinic_address} ${p.extra_addresses}`).includes(place));

  // Gênero do profissional ("todos" = sem filtro)
  const X = require('../profileExtras');
  const g = X.gender(req.query.gender);
  if (g) rows = rows.filter((p) => p.gender === g);
  // Versão 3.5: presencial (tem consultório e a presencial ligada) ou teleconsulta (não desligou o online)
  const modo = String(req.query.modo || '');
  if (modo === 'presencial' || modo === 'online') {
    const G = require('../agenda');
    rows = rows.filter((p) => (modo === 'presencial' ? G.presencialOpen(p) : !(p.agenda_on === 0 && G.presencialOpen(p))));
  }
  // Particular ou plano de saúde (com o plano escolhido)
  if (req.query.pay === 'plano') {
    rows = rows.filter((p) => p.accepts_insurance);
    const plan = X.canonPlan(req.query.plan || '');
    if (plan) rows = rows.filter((p) => X.plans(p.insurance_plans).some((x) => X.keyOf(x) === X.keyOf(plan)));
  }

  const maxPrice = me || viewerIsPro ? Number(req.query.max_price) : 0;
  if (maxPrice > 0) rows = rows.filter((p) => p.price_cents != null && p.price_cents <= maxPrice * 100);

  // Disponível para consulta: hoje, até amanhã, em até 3 ou 7 dias (pelo próximo dia livre da agenda)
  const within = { hoje: 0, amanha: 1, '3': 3, '7': 7 }[String(req.query.disp || '')];
  if (within !== undefined) {
    const G = require('../agenda');
    const limit = G.addDays(G.localDate(G.now()), within);
    const viewerTest = !!req.auth?.user?.is_test;
    rows = rows.filter((p) => {
      if (!!p.is_test !== viewerTest) return false;
      const nx = G.nextAvailableFor(p, me ? me.id : null);
      return nx && nx.date <= limit;
    });
  }

  let favSet = new Set();
  if (me) {
    favSet = new Set(db.prepare('SELECT professional_id FROM favorites WHERE patient_id = ?').all(me.id).map((r) => r.professional_id));
    if (req.query.favorites === '1') rows = rows.filter((p) => favSet.has(p.id));
  }

  const pop = popularity();
  const near = (p) => (me ? (p.city_norm === me.city_norm && p.state === me.state ? 0 : p.state === me.state ? 1 : 2) : 0);
  const byPop = (a, b) => (pop.get(b.id) || 0) - (pop.get(a.id) || 0);
  // Mais bem avaliados primeiro (média das estrelas, puxada para o meio enquanto há poucas avaliações)
  const R = require('../ratings');
  const rat = R.allSummaries();
  const byRating = (a, b) => R.score(rat.get(b.id)) - R.score(rat.get(a.id));
  const byName = (a, b) => a.name.localeCompare(b.name, 'pt-BR');
  const price = (p, dir) => (p.price_cents == null ? Infinity : dir * p.price_cents); // sem valor vai para o fim
  // Ordenar por valor só com conta; "mais bem avaliados" vale para todos
  const sort = me || viewerIsPro || req.query.sort === 'avaliacao' ? req.query.sort : '';
  if (sort === 'preco_menor') rows.sort((a, b) => price(a, 1) - price(b, 1) || byPop(a, b) || byName(a, b));
  else if (sort === 'avaliacao') rows.sort((a, b) => byRating(a, b) || byPop(a, b) || byName(a, b));
  else if (sort === 'preco_maior') rows.sort((a, b) => price(a, -1) - price(b, -1) || byPop(a, b) || byName(a, b));
  else {
    // Ordem aleatória (as três áreas misturadas); o paciente vê primeiro quem é da cidade dele
    const rnd = new Map(rows.map((p) => [p.id, Math.random()]));
    // Versão 3.5: com presencial ou teleconsulta escolhido, primeiro quem trabalha SÓ daquele jeito (só online /
    // só presencial) e tem horário livre; sem horário livre (agenda cheia ou sem agenda), os outros vêm antes.
    // O paciente escolhe quem quiser: é só a ordem.
    const G = require('../agenda');
    const rank = new Map();
    if (modo === 'presencial' || modo === 'online') {
      for (const p of rows) {
        const dedicated = modo === 'online' ? !G.presencialOpen(p) : p.agenda_on === 0;
        let free = false;
        try { free = !!G.nextAvailableFor(p, me ? me.id : null); } catch { free = false; }
        rank.set(p.id, free ? (dedicated ? 0 : 1) : (dedicated ? 2 : 3));
      }
    }
    const byMode = (a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0);
    // Versão 3.4: com o selo de verificado (a equipe conferiu os dados), aparece antes
    const byVerified = (a, b) => (b.verified ? 1 : 0) - (a.verified ? 1 : 0);
    // Teleconsulta: a cidade importa menos (atende de qualquer lugar); presencial: perto primeiro
    if (modo === 'online') rows.sort((a, b) => byMode(a, b) || near(a) - near(b) || byVerified(a, b) || rnd.get(a.id) - rnd.get(b.id));
    else rows.sort((a, b) => near(a) - near(b) || byMode(a, b) || byVerified(a, b) || rnd.get(a.id) - rnd.get(b.id));
  }

  try { require('../stats').searched(req, rows.map((p) => p.id)); } catch (e) { console.warn('[estatísticas]', e.message); }
  res.json({
    loggedIn: !!me,
    state: state || null,
    city: city ? cityLabel : null,
    widened,
    my_state: me ? me.state : null,
    my_city: me ? me.city : null,
    items: rows.map((p) => (me
      ? { ...publicProfessional(p, { loggedIn: true, favorite: favSet.has(p.id), viewerTest: !!me.is_test, viewerPatientId: me.id }), near: near(p) === 0 }
      : publicProfessional(p, { loggedIn: viewerIsPro, viewerTest: !!req.auth?.user?.is_test }))),
  });
});

router.get('/professionals/:id', (req, res) => {
  const p = /^\d+$/.test(req.params.id)
    ? db.prepare('SELECT * FROM professionals WHERE id = ?').get(Number(req.params.id))
    : db.prepare('SELECT * FROM professionals WHERE slug = ?').get(String(req.params.id).toLowerCase());
  const role = req.auth?.role;
  // Perfil oficial da Acolia Brasil: só nome, Instagram, seguidores e as publicações
  if (p && p.status === 'oficial') {
    const logged = role === 'patient' || role === 'professional';
    return res.json({ ...require('../official').publicOfficial({ loggedIn: logged }), viewer_role: logged ? role : undefined });
  }
  if (!p || !isVisible(p)) throw new U.HttpError(404, 'Profissional não encontrado.');
  const isPatient = role === 'patient';
  const logged = isPatient || role === 'professional'; // profissionais também veem o perfil completo
  const favorite = isPatient && !!db.prepare('SELECT 1 FROM favorites WHERE patient_id = ? AND professional_id = ?').get(req.auth.user.id, p.id);
  const out = publicProfessional(p, { loggedIn: logged, favorite, viewerTest: !!(logged && req.auth.user.is_test), viewerPatientId: isPatient ? req.auth.user.id : null });
  if (logged) {
    out.following = !!db.prepare('SELECT 1 FROM follows WHERE follower_role = ? AND follower_id = ? AND professional_id = ?').get(role, req.auth.user.id, p.id);
    out.is_self = role === 'professional' && req.auth.user.id === p.id;
    out.viewer_role = role;
  }
  require('../stats').bump(req, p.id, 'view'); // estatísticas do perfil (versão 2.7)
  res.json(out);
});

// Avaliações com comentário (versão 2.7): média, quantas de cada estrela e os comentários, com "Ver mais"
router.get('/professionals/:id/reviews', (req, res) => {
  const p = db.prepare('SELECT * FROM professionals WHERE id = ?').get(Number(req.params.id));
  if (!p || !isVisible(p)) throw new U.HttpError(404, 'Profissional não encontrado.');
  res.json(require('../reviews').forProfile(p.id, { offset: req.query.offset, limit: req.query.limit }));
});

// Toques em "Enviar mensagem", "Agendar consulta" e "Abrir no Google Maps" (estatísticas do perfil)
router.post('/stats/click', (req, res) => {
  const kind = String(req.body?.kind || '');
  if (!['msg', 'book', 'maps'].includes(kind)) throw new U.HttpError(400, 'Tipo inválido.');
  const p = db.prepare('SELECT id FROM professionals WHERE id = ?').get(Number(req.body?.pro_id));
  if (p) require('../stats').bump(req, p.id, kind);
  res.json({ ok: true });
});

module.exports = { router };
