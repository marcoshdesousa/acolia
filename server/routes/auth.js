'use strict';
const express = require('express');
const { db } = require('../db');
const U = require('../util');
const A = require('../auth');
const { verifyCpfName, isConfigured: cpfApiConfigured } = require('../cpf');
const { ownProfessional, ownPatient } = require('../serialize');
const { validateRegistry, verifyRegistry, isApiConfigured: registryApiConfigured } = require('../registry');
const { handleDocument, removeDocument } = require('../upload');

const router = express.Router();
const { HttpError } = U;

const PO = require('../portals');
// Profissões do Psi (a lista de antes). As dos outros portais estão em server/portals.js.
const PROFESSIONS = PO.PORTALS.psi.professions;
// Portal do cadastro: o escolhido no 1º passo (com os portais desligados, sempre Psi)
const portalFromBody = (body) => (PO.enabled() ? PO.normalize(body && body.portal) : 'psi');
// Profissional (versão 2.3): escolhe só a profissão (lista única); a área (portal) vem dela
const proPortalFromBody = (body) => (PO.enabled() ? (PO.portalOfProfession(U.cleanText(body && body.profession, 60)) || portalFromBody(body)) : 'psi');

const NO_PASSWORD = '!sem-senha'; // profissional que ainda não recebeu a primeira senha

function requirePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 6) throw new HttpError(400, 'A senha precisa ter pelo menos 6 caracteres.');
  if (pw.length > 200) throw new HttpError(400, 'Senha muito longa.');
}

// CPF já usado: a tela mostra "Entrar na sua conta" ou "Redefinir senha".
// Paciente e profissional são separados: o mesmo CPF pode ter uma conta de cada.
// Conta apagada libera o CPF; conta bloqueada continua ocupando (não dá para criar outra).
function cpfTaken(role) {
  return Object.assign(new HttpError(409, 'Já existe uma conta com este CPF.'), { extra: { cpf_exists: true, role } });
}

function validateLocation(state, city) {
  if (!U.isUf(state)) throw new HttpError(400, 'Selecione o estado (UF).');
  const c = U.cleanText(city, 80);
  if (c.length < 2) throw new HttpError(400, 'Informe o município.');
  return { state: state.toUpperCase(), city: c };
}

// ---------- Paciente ----------
router.post('/patient/register', async (req, res) => {
  const name = U.cleanText(req.body.name, 120);
  const cpf = U.onlyDigits(req.body.cpf);
  if (!U.isFullName(name)) throw new HttpError(400, 'Informe seu nome completo (nome e sobrenome), igual ao do CPF.');
  if (!U.isValidCpf(cpf)) throw new HttpError(400, 'CPF inválido. Confira os números digitados.');
  const birth = String(req.body.birth_date || '');
  if (!U.isValidBirthDate(birth)) throw new HttpError(400, 'Informe sua data de nascimento.');
  const { state, city } = validateLocation(req.body.state, req.body.city);
  // WhatsApp: para os lembretes da consulta (não aparece para ninguém)
  const phone = U.onlyDigits(req.body.phone);
  if (phone.length < 10 || phone.length > 13) throw new HttpError(400, 'Informe o seu WhatsApp com DDD.');
  requirePassword(req.body.password);
  if (db.prepare('SELECT 1 FROM patients WHERE cpf = ?').get(cpf)) throw cpfTaken('patient');
  // @ do paciente: o que ele escolheu (se estiver livre) ou um gerado pelo nome
  const H = require('../handles');
  const handle = String(req.body.handle || '').trim() ? H.assertFree(H.validate(req.body.handle)) : H.generate(name);

  let verified = 0;
  if (cpfApiConfigured()) {
    const r = await verifyCpfName(cpf, name);
    if (r.error) throw new HttpError(503, 'Não foi possível confirmar seu CPF agora. Tente novamente em alguns minutos.');
    if (!r.match) throw new HttpError(400, r.message || 'O nome informado não confere com o CPF.');
    verified = 1;
  }

  // CPF bloqueado pela administração (mesmo que tenha apagado a conta antiga): a conta nasce bloqueada
  const status = require('../blocklist').isBlocked('patient', { cpf }) ? 'bloqueado' : 'ativo';
  const info = db.prepare(`INSERT INTO patients (name, cpf, cpf_name_verified, birth_date, state, city, city_norm, password_hash, status, handle, phone)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(name, cpf, verified, birth, state, city, U.norm(city), U.hashPassword(req.body.password), status, handle, phone);
  db.prepare('UPDATE patients SET gender = ? WHERE id = ?').run(require('../profileExtras').gender(req.body.gender), Number(info.lastInsertRowid));
  if (PO.enabled() && PO.valid(req.body.portal)) db.prepare('UPDATE patients SET last_portal = ? WHERE id = ?').run(req.body.portal, Number(info.lastInsertRowid));
  require('../myData').recordAcceptance('patient', Number(info.lastInsertRowid), req.body); // Termos e Privacidade (versão 3.10)
  A.createSession(res, 'patient', Number(info.lastInsertRowid));
  // Veio pelo link de um profissional: ele recebe o aviso e pode mandar mensagem
  try {
    const R = require('../referral');
    const pro = R.resolve(req.body.ref);
    if (pro) R.notify(Number(info.lastInsertRowid), pro);
  } catch (e) { console.warn('[link do profissional]', e.message); }
  res.status(201).json({ ok: true });
});

router.post('/patient/login', (req, res) => {
  const cpf = U.onlyDigits(req.body.cpf);
  const key = `pat:${req.ip}:${cpf}`;
  A.checkLoginRate(key);
  const p = db.prepare('SELECT * FROM patients WHERE cpf = ?').get(cpf);
  if (!p || !U.verifyPassword(req.body.password || '', p.password_hash)) {
    A.registerLoginFailure(key);
    throw new HttpError(401, 'CPF ou senha incorretos.');
  }
  // Bloqueado entra, mas só vê a tela de bloqueio (falar com a administração / excluir a conta)
  if (!['ativo', 'bloqueado'].includes(p.status)) throw new HttpError(403, 'Esta conta foi excluída.');
  A.clearLoginFailures(key);
  A.createSession(res, 'patient', p.id);
  res.json({ ok: true });
});

// Esqueci a senha: confere CPF + nome completo e gera uma senha aleatória
router.post('/patient/recover', (req, res) => {
  const cpf = U.onlyDigits(req.body.cpf);
  const key = `rec:${req.ip}`;
  A.checkLoginRate(key);
  const p = db.prepare('SELECT * FROM patients WHERE cpf = ?').get(cpf);
  const birth = String(req.body.birth_date || '');
  if (!p || U.norm(p.name) !== U.norm(req.body.name) || (p.birth_date && p.birth_date !== birth)) {
    A.registerLoginFailure(key);
    throw new HttpError(400, 'Os dados não conferem. Verifique o nome completo, o CPF e a data de nascimento.');
  }
  if (!p.birth_date) throw new HttpError(400, 'Sua conta ainda não tem data de nascimento. Fale com o nosso atendimento para recuperar a senha.');
  if (p.status !== 'ativo') throw new HttpError(403, 'Sua conta está bloqueada. Fale com a administração.');
  requirePassword(req.body.password); // a pessoa escolhe a senha nova
  A.clearLoginFailures(key);
  db.prepare('UPDATE patients SET password_hash = ? WHERE id = ?').run(U.hashPassword(req.body.password), p.id);
  A.destroyUserSessions('patient', p.id);
  res.json({ ok: true });
});

// ---------- Profissional ----------
function newProfessionalCode() {
  for (;;) {
    const code = U.randomMixedCode(8);
    if (!db.prepare('SELECT 1 FROM professionals WHERE code = ?').get(code)) return code;
  }
}

function validateProfessionalInput(body, portal = 'psi') {
  const name = U.cleanText(body.name, 120);
  const profession = U.cleanText(body.profession, 60);
  const registry = U.cleanText(body.registry, 40);
  const cpf = U.onlyDigits(body.cpf);
  const email = U.cleanText(body.email, 160).toLowerCase();
  const phone = U.onlyDigits(body.phone);
  if (!U.isFullName(name)) throw new HttpError(400, 'Informe nome e sobrenome.');
  if (!PO.PORTALS[PO.normalize(portal)].professions.includes(profession)) throw new HttpError(400, 'Selecione sua profissão.');
  // CPF: obrigatório (no autocadastro e no cadastro feito pelo admin)
  if (!U.isValidCpf(cpf)) throw new HttpError(400, 'CPF inválido. Confira os números digitados.');
  // Um cadastro de profissional por CPF em cada portal (quem atua em duas áreas tem uma conta em cada)
  if (db.prepare("SELECT 1 FROM professionals WHERE cpf = ? AND status <> 'excluido' AND COALESCE(portal, 'psi') = ?").get(cpf, PO.normalize(portal))) throw cpfTaken('professional');
  // Registro/carteirinha: obrigatório só para quem tem conselho (CRP: psicólogo e neuropsicólogo; CRM: psiquiatra)
  const council = require('../registry').councilFor(profession);
  if (council && registry.length < 3) throw new HttpError(400, `Informe o número do seu registro profissional (${council}).`);
  if (!U.isValidEmail(email)) throw new HttpError(400, 'E-mail inválido.');
  if (phone.length < 10 || phone.length > 13) throw new HttpError(400, 'Informe o WhatsApp com DDD.');
  const { state, city } = validateLocation(body.state, body.city);
  // Especialidades: pelo menos uma da lista (sem máximo)
  const specialties = require('../specialties').parse(body.specialties);
  if (db.prepare('SELECT 1 FROM professionals WHERE email = ?').get(PO.emailKey(email, portal))) throw new HttpError(409, 'Este e-mail já está cadastrado.');
  return { name, profession, registry, cpf, email, phone, state, city, specialties, portal: PO.normalize(portal), gender: require('../profileExtras').gender(body.gender) };
}

function insertProfessional(d, passwordHash, status, subscriptionUntil = null) {
  const code = newProfessionalCode();
  const info = db.prepare(`INSERT INTO professionals
    (code, name, profession, registry, cpf, email, phone, password_hash, status, state, city, city_norm, subscription_until,
     document_file, registry_verified, legal_name, slug, specialties, portal)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(code, d.name, d.profession, d.registry, d.cpf || null, PO.emailKey(d.email, d.portal || 'psi'), d.phone, passwordHash, status, d.state, d.city, U.norm(d.city), subscriptionUntil,
      d.document_file || null, d.registry_verified ? 1 : 0, d.name, require('../slug').uniqueSlug(db, d.name),
      require('../specialties').store(d.specialties || []), PO.normalize(d.portal || 'psi'));
  if (d.gender) db.prepare('UPDATE professionals SET gender = ? WHERE id = ?').run(d.gender, Number(info.lastInsertRowid));
  return { id: Number(info.lastInsertRowid), code };
}

// Autocadastro: para psicólogo, neuropsicólogo (CRP) e psiquiatra (CRM) o registro precisa ser
// válido e do mesmo estado, e a foto da carteirinha é obrigatória. Psicanalista, psicoterapeuta e
// terapeuta não têm conselho: não precisam de carteirinha. (Cadastro feito pelo admin não passa por aqui.)
// Planos que o profissional escolhe no cadastro (por enquanto, um só)
const PLANS = { 'mensal-30': 'Mensal — R$ 29,90 a cada 30 dias' };

// Texto do Termo de Adesão e Responsabilidade (aparece no cadastro, antes de assinar)
router.get('/terms/professional', (req, res) => res.json(require('../terms').publicTerms(PO.enabled() ? PO.normalize(req.query.portal) : 'psi')));

router.post('/professional/register', async (req, res) => {
  const documentFile = await handleDocument(req, res);
  try {
    const d = validateProfessionalInput(req.body, proPortalFromBody(req.body));
    const birth = String(req.body.birth_date || '');
    if (!U.isValidBirthDate(birth)) throw new HttpError(400, 'Informe sua data de nascimento.');
    const plan = String(req.body.plan || 'mensal-30');
    if (!PLANS[plan]) throw new HttpError(400, 'Selecione um plano.');
    // Termo de Adesão e Responsabilidade: assinado antes de criar a conta (nome completo digitado)
    const T = require('../terms');
    const signedName = T.checkSignature(req.body, d.name, d.portal);
    // O profissional não cria senha no cadastro: a administração gera a primeira senha ao aprovar
    // e manda pelo WhatsApp. Depois de entrar, ele pode trocar em Conta.
    const needsCard = !!require('../registry').councilFor(d.profession);
    if (needsCard && !documentFile) throw new HttpError(400, 'Envie a foto da sua carteirinha profissional (frente, com nome e número legíveis).');
    const reg = validateRegistry(d.profession, req.body.registry, d.state);
    // O mesmo registro pode aparecer em mais de um cadastro (com CPFs diferentes): quem manda é o CPF
    let verified = false;
    if (reg.council && registryApiConfigured()) {
      const r = await verifyRegistry(reg, d.name);
      if (r.error) throw new HttpError(503, 'Não foi possível consultar o conselho agora. Tente novamente em alguns minutos.');
      if (!r.match) throw new HttpError(400, r.message || 'Registro não confere.');
      verified = true;
    }
    if (!needsCard && documentFile) removeDocument(documentFile); // quem não tem conselho não precisa (nem guarda) carteirinha
    // Bloqueado pela administração antes (mesmo CPF, e-mail, registro ou WhatsApp): a conta nasce bloqueada
    const blocked = require('../blocklist').isBlocked('professional', { cpf: d.cpf, email: d.email, registry: reg.registry, phone: d.phone });
    // 7 dias grátis (CPF novo de profissional): a conta já nasce liberada, na vitrine, com a senha de acesso único
    const TR = require('../trial');
    if (!blocked && TR.eligible(d.cpf, d.portal)) {
      const password = U.randomPassword(10);
      const until = U.addDaysISO(U.todayISO(), TR.TRIAL_DAYS);
      const t = insertProfessional({ ...d, registry: reg.registry, document_file: needsCard ? documentFile : null, registry_verified: verified },
        U.hashPassword(password), 'aprovado', until);
      db.prepare('UPDATE professionals SET plan = ?, birth_date = ?, trial = 1, review_pending = 1, must_change_password = 1 WHERE id = ?').run(plan, birth, t.id);
      TR.markUsed(d.cpf, d.portal);
      T.record('professional', t.id, signedName, req, d.portal);
      require('../myData').recordAcceptance('professional', t.id, req.body);
      return res.status(201).json({ ok: true, code: t.code, trial: { days: TR.TRIAL_DAYS, until }, password, support: require('../accountState').SUPPORT_WHATSAPP });
    }
    require('../trial').markUsed(d.cpf, d.portal); // já usou (ou bloqueado): paga; e o CPF fica marcado
    const { id, code } = insertProfessional({ ...d, registry: reg.registry, document_file: needsCard ? documentFile : null, registry_verified: verified },
      NO_PASSWORD, blocked ? 'bloqueado' : 'pendente');
    db.prepare('UPDATE professionals SET plan = ?, birth_date = ? WHERE id = ?').run(plan, birth, id);
    T.record('professional', id, signedName, req, d.portal);
    require('../myData').recordAcceptance('professional', id, req.body);
    // Pagamento pelo Pix (SyncPay): pago → conta liberada na hora. Sem a SyncPay configurada: finaliza no WhatsApp.
    let pay = null;
    const PP = require('../platformPay');
    if (!blocked && PP.configured()) {
      try {
        pay = await PP.create({ role: 'professional', userId: id, kind: 'cadastro', plan, withToken: true,
          payer: { name: d.name, cpf: d.cpf, email: d.email, phone: d.phone } });
      } catch (e) { console.warn('[syncpay] cadastro sem Pix:', e.message); }
    }
    res.status(201).json({ ok: true, code, blocked, support: require('../accountState').SUPPORT_WHATSAPP, pay });
  } catch (e) {
    removeDocument(documentFile);
    throw e;
  }
});

router.post('/professional/login', (req, res) => {
  const login = U.cleanText(req.body.login, 160);
  const key = `pro:${req.ip}:${login.toLowerCase()}`;
  A.checkLoginRate(key);
  // Secretária (versão 1.1.3): entra no mesmo lugar, com o login e a senha que o profissional gerou
  // Versão 3.1: a secretária entra com o e-mail dela (ou o login antigo) e cai no último profissional que ajudou
  const SEC = require('../secretary');
  const sec = SEC.personByLogin(login);
  if (sec) {
    if (!U.verifyPassword(req.body.password || '', sec.password_hash)) {
      A.registerLoginFailure(key);
      throw new HttpError(401, 'Código, CPF, e-mail ou senha incorretos.');
    }
    const pros = SEC.prosOf(sec.id);
    if (!pros.length) throw new HttpError(403, 'Você não está ajudando nenhum profissional agora. Peça um convite novo ao profissional.');
    A.clearLoginFailures(key);
    db.prepare("UPDATE sec_people SET last_login_at = datetime('now') WHERE id = ?").run(sec.id);
    SEC.touch(sec.id, pros[0].id);
    A.createSession(res, 'professional', pros[0].id, sec.id);
    return res.json({ ok: true, secretary: true });
  }
  // Pelo código: a conta certa. Pelo e-mail: a mesma pessoa pode ter uma conta em cada portal (o e-mail dos
  // outros portais fica guardado com "#portal"); vale a do portal em que ela está (ou a única que existir).
  const mail = login.toLowerCase();
  // Também pelo CPF (com ou sem pontos): 11 dígitos de um CPF válido
  const cpf = U.onlyDigits(login);
  const byCpf = !login.includes('@') && cpf.length === 11 && U.isValidCpf(cpf) ? cpf : '';
  const others = PO.KEYS.filter((k) => k !== 'psi').map((k) => `${mail}#${k}`);
  const found = db.prepare(`SELECT * FROM professionals WHERE (code = ? OR email = ? OR email IN (${others.map(() => '?').join(', ')}) OR (? <> '' AND cpf = ?)) AND status NOT IN ('oficial', 'clinica', 'excluido')
    ORDER BY id`).all(login.toUpperCase(), mail, ...others, byCpf, byCpf);
  const askedPortal = PO.valid(req.body.portal) ? req.body.portal : PO.fromReq(req);
  const p = found.length > 1 ? (found.find((x) => (x.portal || 'psi') === askedPortal) || found.find((x) => U.verifyPassword(req.body.password || '', x.password_hash)) || found[0]) : found[0];
  // Cadastro em análise: ainda não tem senha — mostra o aviso com o WhatsApp de atendimento
  if (p && p.status === 'pendente') {
    return res.status(403).json({ error: 'Seu cadastro ainda não foi confirmado. Assim que for, você recebe a sua senha de acesso único. Dúvidas? Fale com o nosso atendimento no WhatsApp.',
      pending: true, support: require('../accountState').SUPPORT_WHATSAPP, name: p.name, code: p.code });
  }
  if (p && p.password_hash === NO_PASSWORD) {
    A.registerLoginFailure(key);
    throw new HttpError(401, 'Você ainda não tem senha. Fale com o nosso atendimento no WhatsApp para receber a sua.');
  }
  if (!p || !U.verifyPassword(req.body.password || '', p.password_hash)) {
    A.registerLoginFailure(key);
    throw new HttpError(401, 'Código, CPF, e-mail ou senha incorretos.');
  }
  A.clearLoginFailures(key);
  if (p.status === 'recusado') throw new HttpError(403, 'Seu cadastro não foi aprovado. Fale com a administração.');
  if (p.status === 'excluido') throw new HttpError(401, 'Código, CPF, e-mail ou senha incorretos.');
  A.createSession(res, 'professional', p.id);
  res.json({ ok: true });
});

// ---------- Clínica (versão 1.3) ----------
// Pedido do dono (versão 2.2): clínicas "em breve" — ninguém cria conta de clínica por enquanto
const clinicSignupOn = () => process.env.CLINIC_SIGNUP !== '0'; // versão 3.2: clínicas de volta
// Pré-cadastro pelo site (com a logo): fica em análise e a administração manda a senha pelo WhatsApp
router.post('/clinic/register', async (req, res) => {
  if (!clinicSignupOn()) throw new HttpError(403, 'O cadastro de clínicas chega em breve.');
  const { handlePhoto } = require('../upload');
  const C = require('../clinics');
  const logo = await handlePhoto(req, res).catch((e) => { throw new HttpError(400, e.message === 'Selecione uma foto.' ? 'Envie a logo da clínica.' : e.message); });
  try {
    const b = req.body || {};
    const name = U.cleanText(b.name, 120);
    if (name.length < 2) throw new HttpError(400, 'Informe o nome da clínica.');
    // Cadastro simples: nome, logo, CPF/CNPJ do dono, contato e endereço. O resto (mapa, médicos, sobre) ela completa no painel.
    const responsible = U.cleanText(b.responsible, 120);
    if (responsible && !U.isFullName(responsible)) throw new HttpError(400, 'Informe o nome completo do responsável.');
    // Sem CNPJ: só o CPF do dono. Com CNPJ: o CNPJ e o CPF do proprietário. O Pix da mensalidade sai com o CPF.
    const { type, doc } = C.parseDoc(b.doc);
    // Versão 3.4: áreas (uma ou várias) e tipos de profissional; o "portal" interno é a 1ª área
    const areas = C.parseAreas(b.areas, b.areas ? null : portalFromBody(b));
    const portal = areas[0];
    const proTypes = C.parseProTypes(b.pro_types, areas);
    const ownerCpf = type === 'cpf' ? doc : U.onlyDigits(b.owner_cpf);
    if (!U.isValidCpf(ownerCpf)) throw new HttpError(400, 'Informe o CPF do proprietário da clínica.');
    if (C.docTaken(doc, 0)) throw Object.assign(new HttpError(409, 'Já existe uma clínica com este CPF/CNPJ.'), { extra: { doc_exists: true, role: 'clinic' } });
    const email = U.cleanText(b.email, 160).toLowerCase();
    if (!U.isValidEmail(email)) throw new HttpError(400, 'E-mail inválido.');
    if (db.prepare("SELECT 1 FROM clinics WHERE email = ? AND status <> 'excluido'").get(email)) throw new HttpError(409, 'Este e-mail já está cadastrado em outra clínica.');
    const phone = U.onlyDigits(b.phone);
    if (phone.length < 10 || phone.length > 13) throw new HttpError(400, 'Informe o WhatsApp da clínica com DDD.');
    const { state, city } = validateLocation(b.state, b.city);
    const address = U.cleanText(b.address, 250);
    if (address.length < 5) throw new HttpError(400, 'Informe o endereço completo da clínica.');
    const maps = require('../maps');
    const mapsUrl = maps.cleanMapsUrl(b.maps_url); // opcional: sem link, o mapa usa o endereço
    const hasDoctors = b.has_doctors === '1' || b.has_doctors === 'true' || b.has_doctors === true ? 1 : 0;
    const doctors = hasDoctors ? C.parseDoctors(b.doctors) : [];
    if (hasDoctors && !doctors.length) throw new HttpError(400, 'Escolha quais médicos atendem na clínica (ou marque que não tem).');
    const plan = String(b.plan || 'clinica-4990');
    if (!C.PLANS[plan]) throw new HttpError(400, 'Selecione um plano.');
    const mapsQuery = maps.mapQuery(mapsUrl ? await maps.resolveShort(mapsUrl) : '', `${address}, ${city} - ${state}`);
    const code = C.newCode();
    db.prepare(`INSERT INTO clinics (code, password_hash, status, name, doc_type, doc, responsible, email, phone, logo, bio, state, city, city_norm, address, maps_url, maps_query, has_doctors, doctors, slug, plan)
      VALUES (?, ?, 'pendente', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(code, C.NO_PASSWORD, name, type, doc, responsible, email, phone, logo, U.cleanText(b.bio, 1500), state, city, U.norm(city), address, mapsUrl, mapsQuery,
        hasDoctors, JSON.stringify(doctors), require('../slug').uniqueSlug(db, name, 0, { clinic: true }), plan);
    db.prepare('UPDATE clinics SET responsible_cpf = ?, portal = ?, areas = ?, pro_types = ? WHERE code = ?').run(ownerCpf, portal, areas.join(','), JSON.stringify(proTypes), code);
    const created = db.prepare('SELECT * FROM clinics WHERE code = ?').get(code);
    require('../myData').recordAcceptance('clinic', created.id, b);
    // Pagamento pelo Pix (SyncPay): pago → clínica liberada na hora. Sem a SyncPay: finaliza no WhatsApp.
    let pay = null;
    const PP = require('../platformPay');
    if (PP.configured()) {
      try {
        pay = await PP.create({ role: 'clinic', userId: created.id, kind: 'cadastro', plan, withToken: true,
          payer: PP.clinicPayer(created) });
      } catch (e) { console.warn('[syncpay] clínica sem Pix:', e.message); }
    }
    res.status(201).json({ ok: true, code, support: require('../accountState').SUPPORT_WHATSAPP, pay });
  } catch (e) {
    require('../upload').removePhoto(logo);
    throw e;
  }
});

router.post('/clinic/login', (req, res) => {
  const C = require('../clinics');
  const login = U.cleanText(req.body.login, 160);
  const key = `cli:${req.ip}:${login.toLowerCase()}`;
  A.checkLoginRate(key);
  const cs = db.prepare("SELECT * FROM clinics WHERE (code = ? OR email = ?) AND status <> 'excluido' ORDER BY id").all(login.toUpperCase(), login.toLowerCase());
  const askedPortal = PO.valid(req.body.portal) ? req.body.portal : PO.fromReq(req);
  const c = cs.length > 1 ? (cs.find((x) => (x.portal || 'psi') === askedPortal) || cs[0]) : cs[0];
  if (c && c.status === 'pendente') {
    return res.status(403).json({ error: 'Os dados da clínica estão sendo analisados pela nossa equipe. Você recebe a senha pelo WhatsApp assim que o cadastro for aprovado.',
      pending: true, support: require('../accountState').SUPPORT_WHATSAPP, name: c.name, code: c.code, clinic: true });
  }
  if (c && c.password_hash === C.NO_PASSWORD) { A.registerLoginFailure(key); throw new HttpError(401, 'A clínica ainda não tem senha. Fale com o nosso atendimento no WhatsApp para receber.'); }
  if (!c || !U.verifyPassword(req.body.password || '', c.password_hash)) { A.registerLoginFailure(key); throw new HttpError(401, 'Código/e-mail ou senha incorretos.'); }
  A.clearLoginFailures(key);
  if (c.status === 'recusado') throw new HttpError(403, 'O cadastro da clínica não foi aprovado. Fale com a administração.');
  A.createSession(res, 'clinic', c.id);
  res.json({ ok: true });
});

// ---------- Administrador ----------
router.post('/admin/login', (req, res) => {
  const username = U.cleanText(req.body.username, 60);
  const key = `adm:${req.ip}`;
  A.checkLoginRate(key);
  const a = db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
  if (!a || !U.verifyPassword(req.body.password || '', a.password_hash)) {
    A.registerLoginFailure(key);
    throw new HttpError(401, 'Usuário ou senha incorretos.');
  }
  A.clearLoginFailures(key);
  A.createSession(res, 'admin', a.id);
  res.json({ ok: true });
});

// ---------- Comum ----------
router.post('/logout', (req, res) => {
  A.destroySession(req, res);
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  if (!req.auth) return res.json({ role: null });
  const { role, user } = req.auth;
  if (role === 'admin') return res.json({ role, user: { id: user.id, username: user.username } });
  // account: bloqueio e aviso de renovação (+ WhatsApp do atendimento da Acolia)
  const account = { ...require('../accountState').stateOf(role, user), support: require('../accountState').SUPPORT_WHATSAPP };
  if (role === 'clinic') {
    // Versão 3.4: plano da clínica + R$ 9,90 por recepcionista a mais
    const PP = require('../platformPay');
    const monthly = PP.PRICES['clinica-4990'] + require('../clinicTeam').billing(user.id).total_extra_cents;
    return res.json({ role, user: require('../clinics').ownClinic(user), account: { ...account, monthly_cents: monthly } });
  }
  if (role === 'professional') {
    // Secretária: usa o painel do profissional, sem o código único (e a tela sabe que é ela)
    if (req.auth.secretary) {
      // A senha de acesso único é do profissional: a secretária não vê a tela de criar senha
      const acc = { ...require('../accountState').stateOf(role, { ...user, must_change_password: 0 }), support: account.support };
      const u = ownProfessional(user);
      delete u.code; delete u.pix_key;
      const S = req.auth.secretary;
      return res.json({ role, user: u, account: acc, secretary: { id: S.id, name: S.name, login: S.login, perms: S.perms,
        pros: require('../secretary').prosOf(S.id).map((p) => ({ id: p.id, name: p.name, photo: p.photo, profession: p.profession })) } });
    }
    // Versão 3.1: quanto é a mensalidade (plano + R$ 9,90 por secretária a mais)
    const PP = require('../platformPay');
    const monthly = (PP.PRICES[user.plan] || PP.PRICES['mensal-30']) + require('../secretary').billing(user.id).total_extra_cents;
    return res.json({ role, user: ownProfessional(user), account: { ...account, monthly_cents: monthly } });
  }
  return res.json({ role, user: ownPatient(user), account });
});

module.exports = { PLANS, NO_PASSWORD, router, PROFESSIONS, validateProfessionalInput, insertProfessional, requirePassword, validateLocation };
