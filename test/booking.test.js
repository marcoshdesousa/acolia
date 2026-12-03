'use strict';
// Versão 2.5/2.6: formas de marcar e pagar a consulta, vários endereços, plano de saúde,
// marcação pelo profissional ("Outro horário"), gênero e filtro por plano.
// (Sem ALLOW_MANUAL_PIX: é o comportamento do site.)
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acolia-booking-'));
process.env.DATA_DIR = tmp;
process.env.ADMIN_USER = 'admin';
process.env.ADMIN_PASSWORD = 'senha-admin-123';
process.env.FIRST_PASSWORD = 'off';
process.env.FREE_TRIAL = 'off';
process.env.TEST_ACCOUNTS = '0';
process.env.SKIP_OWNER_TEST = '1';
delete process.env.ALLOW_MANUAL_PIX;

const { start } = require('../server');
const G = require('../server/agenda');
let server;
let base;
let AUTO_CPF = 500;
function nextCpf() {
  const d = String(300000000 + (++AUTO_CPF));
  const dv = (x) => { let t = 0; for (let i = 0; i < x.length; i++) t += +x[i] * (x.length + 1 - i); const r = (t * 10) % 11; return r === 10 ? 0 : r; };
  const a = d + dv(d);
  return a + dv(a);
}
function client() {
  let cookie = '';
  const call = async (method, url, body) => {
    if (method === 'POST' && url === '/api/auth/patient/register' && body && !('phone' in body)) body = { ...body, phone: '11988887777' };
    if (method === 'POST' && url === '/api/admin/professionals' && body && !('cpf' in body)) body = { ...body, cpf: nextCpf() };
    const res = await fetch(base + url, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  return { get: (u) => call('GET', u), post: (u, b = {}) => call('POST', u, b), put: (u, b = {}) => call('PUT', u, b), get cookie() { return cookie; } };
}

// Segunda-feira, 07/01/2030, 09:00 em Brasília
let clock = Date.parse('2030-01-07T12:00:00.000Z');
const at = (date, hm) => new Date(Date.parse(`${date}T${hm}:00.000Z`) + 3 * 3600e3).toISOString();

before(async () => {
  const origLog = console.log;
  console.log = () => {};
  server = await start(0);
  console.log = origLog;
  base = `http://localhost:${server.address().port}`;
  G._setNow(() => clock);
});
after(() => {
  server.closeAllConnections?.();
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const admin = client();
const MAPS = 'https://www.google.com/maps/place/Av.+Paulista,+1000/@-23.5649,-46.6519,17z';
async function mkPro(name, email, phone, crp, extra = {}) {
  const r = await admin.post('/api/admin/professionals', { name, profession: 'Psicólogo(a)', registry: crp, email, phone, state: 'SP', city: 'Campinas', specialties: ['Ansiedade'] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const cl = client();
  await cl.post('/api/auth/professional/login', { login: r.data.code, password: r.data.password });
  const prof = await cl.put('/api/professional/profile', { name, phone, state: 'SP', city: 'Campinas', bio: '', price: '150', specialties: ['Ansiedade'], ...extra });
  assert.equal(prof.status, 200, JSON.stringify(prof.data));
  return { cl, id: r.data.id, me: prof.data };
}
async function mkPatient(name, cpf) {
  const cl = client();
  const r = await cl.post('/api/auth/patient/register', { name, cpf, state: 'SP', city: 'Campinas', birth_date: '1990-01-01', password: 'senha123', gender: 'feminino' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return cl;
}
const STARTS = { 1: ['08:00', '09:00', '10:00', '14:00'], 2: ['08:00', '09:00', '10:00', '14:00'], 3: ['08:00', '09:00', '10:00', '14:00'] };

let C; // profissional com consultório (2 endereços), sem recebimento automático, aceita Unimed
let ana;
let bia;

test('perfil: gênero, planos de saúde, serviços, currículo e outros endereços', async () => {
  await admin.post('/api/auth/admin/login', { username: 'admin', password: 'senha-admin-123' });
  C = await mkPro('Clara Consultorio Reis', 'clara.cons@example.com', '11933334444', 'CRP 06/61001', {
    gender: 'feminino', has_clinic: true, clinic_name: 'Clínica Centro', clinic_address: 'Rua das Flores, 100, Centro', maps_url: MAPS, presencial_price: 'same',
    accepts_insurance: true, insurance_plans: ['Unimed', 'AMS', 'Plano Regional Campinas'],
    services: [{ name: 'Primeira consulta', price: '200,00' }, { name: 'Retorno', price: '150' }],
    curriculum: 'Psicologia — PUC-Campinas (2012)\nEspecialização em TCC (2015)',
    extra_addresses: [{ name: 'Consultório Cambuí', address: 'Rua Coronel Quirino, 500, Cambuí', state: 'SP', city: 'Campinas' }],
  });
  const me = C.me;
  assert.equal(me.gender, 'feminino');
  assert.deepEqual(me.insurance_plans, ['Unimed', 'Saúde Petrobras (AMS)', 'Plano Regional Campinas'], 'apelido vira o nome da lista; plano digitado fica');
  assert.deepEqual(me.services, [{ name: 'Primeira consulta', price_cents: 20000 }, { name: 'Retorno', price_cents: 15000 }]);
  assert.equal(me.extra_addresses.length, 1);
  // Aceito plano de saúde sem nenhum plano marcado: pede para escolher
  const bad = await C.cl.put('/api/professional/profile', { name: 'Clara Consultorio Reis', phone: '11933334444', state: 'SP', city: 'Campinas', price: '150', specialties: ['Ansiedade'], has_clinic: true,
    clinic_name: 'Clínica Centro', clinic_address: 'Rua das Flores, 100, Centro', maps_url: MAPS, accepts_insurance: true, insurance_plans: [] });
  assert.equal(bad.status, 400);
  // Gênero antigo vira "outro"
  const X = require('../server/profileExtras');
  assert.equal(X.gender('nao_binario'), 'outro');
  assert.equal(X.gender('qualquer'), '');
  // O plano digitado aparece na lista do filtro
  const cfg = await client().get('/api/config');
  assert.ok(cfg.data.health_plans.includes('Plano Regional Campinas'));
  assert.deepEqual(cfg.data.genders.map((g) => g.key), ['masculino', 'feminino', 'outro']);
  ana = await mkPatient('Ana Lima Castro', '529.982.247-25');
  bia = await mkPatient('Bia Rocha Nunes', '111.444.777-35');
  // Visitante: serviços sem valor; com conta: com valor
  const vis = await client().get(`/api/professionals/${C.id}`);
  assert.deepEqual(vis.data.services, [{ name: 'Primeira consulta' }, { name: 'Retorno' }]);
  const logged = await ana.get(`/api/professionals/${C.id}`);
  assert.equal(logged.data.services[0].price_cents, 20000);
  assert.equal(logged.data.addresses.length, 2);
  assert.match(logged.data.curriculum, /PUC-Campinas/);
});

test('filtro: gênero e plano de saúde', async () => {
  const pub = client();
  let r = await pub.get('/api/professionals?gender=feminino');
  assert.ok(r.data.items.some((p) => p.id === C.id));
  r = await pub.get('/api/professionals?gender=masculino');
  assert.ok(!r.data.items.some((p) => p.id === C.id));
  r = await pub.get(`/api/professionals?pay=plano&plan=${encodeURIComponent('Unimed')}`);
  assert.ok(r.data.items.some((p) => p.id === C.id));
  r = await pub.get(`/api/professionals?pay=plano&plan=${encodeURIComponent('Saúde Petrobras (AMS)')}`);
  assert.ok(r.data.items.some((p) => p.id === C.id));
  r = await pub.get(`/api/professionals?pay=plano&plan=${encodeURIComponent('Omint')}`);
  assert.ok(!r.data.items.some((p) => p.id === C.id), 'ninguém pelo Omint');
});

test('presencial sem recebimento automático: marca e paga no consultório; online é pela conversa', async () => {
  let r = await C.cl.put('/api/agenda/settings', { starts: STARTS, session_minutes: 50, online: true, presencial: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.bookable.online, false, 'online sem recebimento automático: pela conversa');
  assert.equal(r.data.bookable.presencial, true);
  assert.equal(r.data.addresses.length, 2);
  r = await ana.get(`/api/agenda/pro/${C.id}/month?ym=2030-01`);
  assert.equal(r.data.ready, true);
  assert.equal(r.data.online_bookable, false);
  assert.equal(r.data.presencial_bookable, true);
  assert.deepEqual(r.data.pay_options.presencial, ['local', 'convenio']);
  assert.deepEqual(r.data.pay_options.online, []);
  // Perfil: dá para marcar a presencial pelo app
  const prof = await ana.get(`/api/professionals/${C.id}`);
  assert.equal(prof.data.books_presencial, true);
  assert.equal(prof.data.books_online, false);
  // Online: manda mensagem
  r = await ana.post('/api/agenda/book', { professional_id: C.id, start: at('2030-01-08', '09:00'), accept: true, modality: 'online' });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /conversa/);
  // Presencial no 2º endereço, pagamento no consultório: já fica agendada
  r = await ana.post('/api/agenda/book', { professional_id: C.id, start: at('2030-01-08', '09:00'), accept: true, modality: 'presencial', confirm_place: true, billing: 'local', address_idx: 1 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.status, 'confirmada');
  assert.equal(r.data.billing, 'local');
  assert.equal(r.data.billing_label, 'Pagamento no consultório');
  assert.equal(r.data.price_cents, 15000);
  assert.equal(r.data.location.name, 'Consultório Cambuí');
  const id = r.data.id;
  // Pagar pelo app não existe para este profissional
  r = await bia.post('/api/agenda/book', { professional_id: C.id, start: at('2030-01-08', '10:00'), accept: true, modality: 'presencial', confirm_place: true, billing: 'pix' });
  assert.equal(r.status, 201, 'sem pagamento pelo app: vai para o consultório');
  assert.equal(r.data.billing, 'local');
  // Cancelar: nada foi cobrado pela Acolia, só cancela (sem reembolso)
  r = await ana.post(`/api/agenda/appointments/${id}/cancel`, { reason: 'horario' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.status, 'cancelada');
  assert.equal(r.data.refund_status, null);
});

test('plano de saúde: o paciente escolhe um plano que o profissional aceita', async () => {
  let r = await ana.post('/api/agenda/book', { professional_id: C.id, start: at('2030-01-09', '09:00'), accept: true, modality: 'presencial', confirm_place: true, billing: 'convenio', plan_name: 'Amil' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /Amil/);
  r = await ana.post('/api/agenda/book', { professional_id: C.id, start: at('2030-01-09', '09:00'), accept: true, modality: 'presencial', confirm_place: true, billing: 'convenio', plan_name: 'unimed' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.billing, 'convenio');
  assert.equal(r.data.plan_name, 'Unimed');
  assert.equal(r.data.price_cents, null);
  assert.equal(r.data.location.name, 'Clínica Centro');
});

test('profissional marca para o paciente sem recebimento automático (e em "Outro horário")', async () => {
  const convs = (await C.cl.get('/api/chat/conversations')).data.items;
  const conv = convs.find((c) => /Bia/.test(c.peer.name));
  assert.ok(conv, 'conversa com a Bia');
  // Pix pelo app: não dá (sem recebimento automático)
  let r = await C.cl.post('/api/agenda/propose', { conversation_id: conv.id, start: at('2030-01-09', '14:00'), modality: 'online' });
  assert.equal(r.status, 409);
  // Pagamento direto, horário da agenda
  r = await C.cl.post('/api/agenda/propose', { conversation_id: conv.id, start: at('2030-01-09', '14:00'), modality: 'online', billing: 'local', note: 'Retorno' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.status, 'confirmada');
  assert.equal(r.data.note, 'Retorno');
  assert.equal(r.data.billing_label, 'Pagamento direto com o profissional');
  // Outro horário (fora da agenda: 19:30), com valor e duração escolhidos
  r = await C.cl.post('/api/agenda/propose', { conversation_id: conv.id, start: at('2030-01-10', '19:30'), modality: 'presencial', billing: 'local', free_time: true, minutes: 60, price: '180,00', address_idx: 1 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.minutes, 60);
  assert.equal(r.data.price_cents, 18000);
  assert.equal(r.data.location.name, 'Consultório Cambuí');
  // Não pode bater com outra consulta (do profissional) nem dar 2 no mesmo dia para o paciente
  const ana2 = (await C.cl.get('/api/chat/conversations')).data.items.find((c) => /Ana/.test(c.peer.name));
  r = await C.cl.post('/api/agenda/propose', { conversation_id: ana2.id, start: at('2030-01-10', '20:00'), modality: 'online', billing: 'local', free_time: true, minutes: 50 });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /19:30/);
  r = await C.cl.post('/api/agenda/propose', { conversation_id: conv.id, start: at('2030-01-10', '08:00'), modality: 'online', billing: 'local', free_time: true });
  assert.equal(r.status, 409, 'uma consulta por dia');
  // No passado: não
  r = await C.cl.post('/api/agenda/propose', { conversation_id: ana2.id, start: at('2030-01-07', '08:00'), modality: 'online', billing: 'local', free_time: true });
  assert.equal(r.status, 400);
});

test('secretária: ninguém cria mais', async () => {
  const r = await C.cl.post('/api/professional/secretary', {});
  assert.equal(r.status, 410);
});

test('avaliação com comentário: média, comentários, resposta do profissional e moderação', async () => {
  const { db } = require('../server/db');
  // A consulta pelo plano (dia 09) aconteceu
  const a = db.prepare("SELECT id FROM appointments WHERE professional_id = ? AND billing = 'convenio' ORDER BY id DESC").get(C.id);
  db.prepare("UPDATE appointments SET status = 'concluida' WHERE id = ?").run(a.id);
  clock = Date.parse('2030-01-09T15:00:00.000Z');
  let r = await ana.get('/api/agenda/to-rate');
  assert.ok(r.data.items.some((x) => x.id === a.id));
  r = await ana.post(`/api/agenda/appointments/${a.id}/rate`, { stars: 5, comment: 'Me senti muito acolhida. Meu zap é (11) 98888-7777', show_name: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.comment, /\[telefone removido\]/, 'tira telefone do comentário');
  r = await client().get(`/api/professionals/${C.id}/reviews`);
  assert.equal(r.data.summary.avg, 5);
  assert.equal(r.data.summary.count, 1);
  assert.equal(r.data.distribution[5], 1);
  assert.equal(r.data.items[0].name, 'Ana C.');
  // Profissional responde
  r = await C.cl.get('/api/professional/reviews');
  assert.equal(r.data.items.length, 1);
  r = await C.cl.post(`/api/professional/reviews/${a.id}/reply`, { reply: 'Obrigada, Ana!' });
  assert.equal(r.status, 200);
  r = await client().get(`/api/professionals/${C.id}/reviews`);
  assert.equal(r.data.items[0].reply, 'Obrigada, Ana!');
  // Pede para a equipe olhar; a equipe esconde o texto (a nota continua)
  assert.equal((await C.cl.post(`/api/professional/reviews/${a.id}/report`, {})).status, 200);
  r = await admin.get('/api/admin/reviews');
  assert.equal(r.data.items[0].reported, true);
  assert.equal((await admin.post(`/api/admin/reviews/${a.id}/hidden`, { hidden: true })).status, 200);
  r = await client().get(`/api/professionals/${C.id}/reviews`);
  assert.equal(r.data.items.length, 0);
  assert.equal(r.data.summary.count, 1);
  // Não avalia duas vezes
  assert.equal((await ana.post(`/api/agenda/appointments/${a.id}/rate`, { stars: 1 })).status, 409);
});

test('estatísticas do perfil: visitas, busca, toques e consultas', async () => {
  const bob = client();
  await bob.get(`/api/professionals/${C.id}`);
  await bob.get(`/api/professionals/${C.id}`); // a mesma pessoa conta uma vez por dia
  await ana.get(`/api/professionals/${C.id}`);
  await ana.get('/api/professionals?state=todos');
  await ana.post('/api/stats/click', { pro_id: C.id, kind: 'book' });
  await C.cl.get(`/api/professionals/${C.id}`); // o próprio profissional não conta
  assert.equal((await ana.post('/api/stats/click', { pro_id: C.id, kind: 'hack' })).status, 400);
  const r = await C.cl.get('/api/professional/stats?days=7');
  assert.equal(r.status, 200);
  assert.ok(r.data.totals.view >= 2, JSON.stringify(r.data.totals));
  assert.ok(r.data.totals.search >= 1);
  assert.equal(r.data.totals.book, 1);
  assert.equal(r.data.series.length, 7);
  // Próximos horários no cartão da busca
  const list = await ana.get('/api/professionals?state=todos');
  const me = list.data.items.find((p) => p.id === C.id);
  assert.ok(Array.isArray(me.next_available.times) && me.next_available.times.length >= 1);
});

test('prontuário: termo, anotação com anexo, editar (guarda a versão), apagar e PDF', async () => {
  const key = `a${(await C.cl.get('/api/chat/conversations')).data.items.find((c) => /Ana/.test(c.peer.name)).peer.id}`;
  let r = await C.cl.get(`/api/professional/records/${key}`);
  assert.equal(r.status, 428, 'pede o termo de sigilo antes');
  const t = await C.cl.get('/api/professional/patient-data/terms');
  r = await C.cl.post('/api/professional/patient-data/terms', { accept: true, version: t.data.version, name: t.data.full_name });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await C.cl.get(`/api/professional/records/${key}`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.patient.name, 'Ana Lima Castro');
  assert.ok(r.data.appointments.length >= 1, 'consultas com a paciente');
  // Nova anotação com anexo (multipart)
  const fd = new FormData();
  fd.append('kind', 'sessao'); fd.append('entry_date', '2030-01-09'); fd.append('title', 'Sessão 1');
  fd.append('body', 'Paciente relata ansiedade no trabalho.\nCombinamos exercícios de respiração.');
  fd.append('files', new Blob([Buffer.from('%PDF-1.4 teste')], { type: 'application/pdf' }), 'exame.pdf');
  const res = await fetch(`${base}/api/professional/records/${key}`, { method: 'POST', body: fd, headers: { Cookie: C.cl.cookie } });
  const entry = await res.json();
  assert.equal(res.status, 201, JSON.stringify(entry));
  assert.equal(entry.files.length, 1);
  assert.equal(entry.files[0].name, 'exame.pdf');
  // O anexo só abre para o profissional
  const file = await fetch(base + entry.files[0].url, { headers: { Cookie: C.cl.cookie } });
  assert.equal(file.status, 200);
  assert.ok([401, 403].includes((await fetch(base + entry.files[0].url)).status));
  assert.equal((await ana.get(entry.files[0].url)).status, 403);
  // Editar guarda a versão
  r = await C.cl.put(`/api/professional/records/entry/${entry.id}`, { body: 'Texto revisado.' });
  assert.equal(r.status, 200);
  assert.equal(r.data.edited, true);
  // Outro profissional não abre
  const O = await mkPro('Otavio Outro Lima', 'otavio.outro@example.com', '11955556666', 'CRP 06/61009');
  assert.equal((await O.cl.get(`/api/professional/records/${key}`)).status, 428);
  // PDF
  const pdf = await fetch(`${base}/api/professional/records/${key}/pdf`, { headers: { Cookie: C.cl.cookie } });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.ok((await pdf.arrayBuffer()).byteLength > 1000);
  // Apagar
  assert.equal((await fetch(`${base}/api/professional/records/entry/${entry.id}`, { method: 'DELETE', headers: { Cookie: C.cl.cookie } })).status, 200);
  r = await C.cl.get(`/api/professional/records/${key}`);
  assert.equal(r.data.entries.length, 0);
});

test('Google Agenda: link secreto com as consultas (e link novo)', async () => {
  let r = await C.cl.get('/api/calendar-feed');
  assert.equal(r.status, 200);
  assert.match(r.data.url, /\/agenda\/[\w-]+\.ics$/);
  assert.match(r.data.google, /calendar\.google\.com/);
  const path1 = new URL(r.data.url).pathname;
  let ics = await fetch(base + path1);
  assert.equal(ics.status, 200);
  assert.match(ics.headers.get('content-type'), /text\/calendar/);
  const body = await ics.text();
  assert.match(body, /BEGIN:VCALENDAR/);
  assert.match(body, /UID:consulta-\d+@acolia/);
  assert.match(body, /Bia N\./, 'só o primeiro nome e a inicial');
  assert.doesNotMatch(body, /Rocha Nunes/);
  // Paciente também tem o seu
  r = await bia.get('/api/calendar-feed');
  ics = await fetch(base + new URL(r.data.url).pathname);
  assert.match(await ics.text(), /Clara Consultorio Reis/);
  // Link novo: o antigo para
  r = await C.cl.post('/api/calendar-feed/reset', {});
  assert.notEqual(new URL(r.data.url).pathname, path1);
  assert.equal((await fetch(base + path1)).status, 404);
  assert.equal((await client().get('/api/calendar-feed')).status, 401);
});

test('Google (SEO): robots, mapa do site, páginas de busca e perfil com dados estruturados', async () => {
  const get = async (u) => { const r = await fetch(base + u); return { status: r.status, text: await r.text(), type: r.headers.get('content-type') }; };
  let r = await get('/robots.txt');
  assert.match(r.text, /Disallow: \/api\//);
  assert.match(r.text, /Sitemap: .*\/sitemap\.xml/);
  r = await get('/sitemap.xml');
  assert.match(r.type, /xml/);
  assert.match(r.text, /\/profissionais\/psicologo<\/loc>/);
  assert.match(r.text, /\/profissionais\/psicologo\/campinas-sp<\/loc>/);
  assert.match(r.text, /\/profissionais\/psicologo\/plano\/unimed<\/loc>/);
  r = await get('/profissionais/psicologo/campinas-sp');
  assert.equal(r.status, 200);
  assert.match(r.text, /<h1 class="seo-h1">Psicólogos em Campinas - SP<\/h1>/);
  assert.match(r.text, /Clara Consultorio Reis/);
  assert.match(r.text, /"@type":"FAQPage"/);
  assert.doesNotMatch(r.text, /noindex/);
  r = await get('/profissionais/nutricionista');
  assert.equal(r.status, 200);
  assert.match(r.text, /noindex/, 'página sem ninguém fica fora do Google');
  assert.equal((await get('/profissionais/nao-existe')).status, 404);
  r = await get('/profissionais');
  assert.match(r.text, /Psicólogos/);
  // Perfil: conteúdo no servidor e dados estruturados (nota só com avaliação de verdade)
  const slug = (await client().get(`/api/professionals/${C.id}`)).data.slug;
  r = await get(`/${slug}`);
  assert.match(r.text, /application\/ld\+json/);
  assert.match(r.text, /"aggregateRating"/);
  assert.match(r.text, /data-ssr/);
  assert.match(r.text, /rel="canonical"/);
});

test('perguntas e respostas: anônima, resposta do profissional, me ajudou, crise, regras e páginas do Google', async () => {
  // Paciente pergunta (anônimo)
  let r = await ana.post('/api/qa', { title: 'Ansiedade tem cura? Meu email é ana@teste.com', body: 'Sinto o coração acelerado no trabalho.', portal: 'psi', specialty: 'Ansiedade' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const qid = r.data.id;
  assert.match(r.data.title, /\[e-mail removido\]/, 'tira o e-mail');
  // Todos veem, sem saber quem perguntou
  const anon = client();
  r = await anon.get(`/api/qa/${qid}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.mine, false);
  assert.equal(JSON.stringify(r.data).includes('Ana Lima'), false, 'o nome de quem perguntou não aparece');
  r = await anon.get('/api/qa?q=ansiedade cura');
  assert.ok(r.data.items.some((x) => x.id === qid), 'busca encontra');
  // Sem conta não pergunta
  assert.equal((await anon.post('/api/qa', { title: 'Pergunta sem conta nenhuma aqui' })).status, 401);
  // Crise: não publica e mostra ajuda
  r = await bia.post('/api/qa', { title: 'Estou pensando em me matar, o que faço?' });
  assert.equal(r.status, 422);
  assert.equal(r.data.crisis, true);
  assert.match(r.data.error, /CVV 188/);
  // Profissional vê na lista dele e responde
  r = await C.cl.get('/api/qa/for-pro');
  assert.ok(r.data.items.some((x) => x.id === qid));
  r = await C.cl.post(`/api/qa/${qid}/answers`, { body: 'Curta demais' });
  assert.equal(r.status, 400);
  r = await C.cl.post(`/api/qa/${qid}/answers`, { body: 'A ansiedade tem tratamento e muita gente melhora bastante. Primeira consulta grátis, R$ 0!' });
  assert.equal(r.status, 400, 'sem preço ou promoção');
  r = await C.cl.post(`/api/qa/${qid}/answers`, { body: 'A ansiedade tem tratamento e muita gente melhora bastante com psicoterapia. Procure um profissional para uma avaliação individual.' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const aid = r.data.answers[0].id;
  assert.equal(r.data.answers[0].professional.name, 'Clara Consultorio Reis', 'a resposta mostra quem respondeu');
  assert.ok(r.data.answers[0].professional.slug);
  // Me ajudou (tocar de novo desfaz); o próprio profissional não marca
  r = await anon.post(`/api/qa/answers/${aid}/helpful`, {});
  assert.equal(r.data.helpful, 1);
  r = await anon.post(`/api/qa/answers/${aid}/helpful`, {});
  assert.equal(r.data.helpful, 0);
  assert.equal((await C.cl.post(`/api/qa/answers/${aid}/helpful`, {})).status, 400);
  // Paciente vê nas "minhas perguntas"
  r = await ana.get('/api/qa?mine=1');
  assert.ok(r.data.items.some((x) => x.id === qid && x.mine));
  // Perfil: respostas do profissional
  r = await anon.get(`/api/qa/by-pro/${C.id}`);
  assert.equal(r.data.total, 1);
  // Páginas para o Google
  const slug = (await anon.get(`/api/qa/${qid}`)).data.slug;
  let page = await fetch(`${base}/perguntas/${slug}`);
  let html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /"@type":"QAPage"/);
  assert.match(html, /Clara Consultorio Reis/);
  assert.doesNotMatch(html, /Ana Lima/);
  page = await fetch(`${base}/perguntas`);
  assert.match(await page.text(), /Ansiedade tem cura/);
  html = await (await fetch(`${base}/sitemap.xml`)).text();
  assert.match(html, new RegExp(`/perguntas/${slug}<`));
  // Equipe esconde
  r = await admin.get('/api/admin/qa');
  assert.ok(r.data.items.some((x) => x.id === qid && x.patient_name === 'Ana Lima Castro'), 'a equipe vê quem perguntou');
  assert.equal(r.data.blocked, 1);
  await admin.post(`/api/admin/qa/${qid}/hidden`, { hidden: true });
  assert.equal((await anon.get(`/api/qa/${qid}`)).status, 404);
  assert.equal((await ana.get(`/api/qa/${qid}`)).status, 200, 'quem perguntou ainda vê');
  assert.equal((await fetch(`${base}/perguntas/${slug}`)).status, 404);
});

test('secretária: convite por link, várias, permissões, troca de profissional, registro e mensalidade', async () => {
  const SEC = require('../server/secretary');
  // Profissional convida (1ª grátis)
  let r = await C.cl.post('/api/professional/secretaries/invites', { name: 'Ana Paula', perms: { chat: true, agenda: true, pacientes: false, perfil: false, financeiro: false } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.match(r.data.url, /\/secretaria\/[\w-]+$/);
  assert.match(r.data.whatsapp, /^https:\/\/wa\.me\/\?text=/);
  const token = r.data.token;
  // A página do convite abre
  const page = await fetch(`${base}/secretaria/${token}`);
  assert.equal(page.status, 200);
  const sec = client();
  r = await sec.get(`/api/secretaria/convite/${token}`);
  assert.equal(r.data.valid, true);
  assert.equal(r.data.professional.name, 'Clara Consultorio Reis');
  assert.deepEqual(r.data.perms, ['Conversas', 'Agenda e consultas']);
  // Cria a conta e já entra no painel do profissional
  r = await sec.post(`/api/secretaria/convite/${token}`, { mode: 'new', name: 'Ana Paula Souza', login: 'ana.sec@example.com', phone: '11977776666', password: 'senha123' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let me = (await sec.get('/api/auth/me')).data;
  assert.equal(me.user.id, C.id);
  assert.equal(me.secretary.name, 'Ana Paula Souza');
  assert.equal(me.secretary.perms.pacientes, false);
  assert.equal(me.user.code, undefined, 'não vê o código único');
  // Convite usado não serve de novo
  assert.equal((await client().post(`/api/secretaria/convite/${token}`, { mode: 'new', name: 'Outra Pessoa', login: 'x@example.com', phone: '11977776666', password: 'senha123' })).status, 409);
  // Permissões: pacientes desligado; prontuário e chamadas nunca
  assert.equal((await sec.get('/api/professional/patients')).status, 403);
  assert.equal((await sec.get('/api/professional/records/a1')).status, 403);
  assert.equal((await sec.get('/api/professional/secretaries')).status, 403);
  assert.equal((await sec.get('/api/agenda/settings')).status, 200, 'agenda liberada');
  // Faz algo na agenda → fica registrado
  r = await sec.post('/api/agenda/blocks', { date: '2030-01-14', all_day: true });
  assert.ok([200, 201].includes(r.status), JSON.stringify(r.data));
  r = await C.cl.get('/api/professional/secretaries/log');
  assert.ok(r.data.items.some((l) => /Fechou um horário/.test(l.action) && l.name === 'Ana Paula Souza'));
  // O profissional liga "pacientes": vale na hora
  r = await C.cl.get('/api/professional/secretaries');
  const sid = r.data.items[0].id;
  await C.cl.put(`/api/professional/secretaries/${sid}`, { perms: { chat: true, agenda: true, pacientes: true, perfil: false, financeiro: false } });
  assert.equal((await sec.get('/api/professional/patients')).status, 200);
  // Mensalidade: 1 secretária = grátis; 2 = + R$ 9,90
  assert.equal(SEC.billing(C.id).total_extra_cents, 0);
  r = await C.cl.post('/api/professional/secretaries/invites', { name: 'Bruno' });
  const sec2 = client();
  await sec2.post(`/api/secretaria/convite/${r.data.token}`, { mode: 'new', name: 'Bruno Lima Costa', login: 'bruno.sec@example.com', phone: '11966665555', password: 'senha123' });
  assert.equal(SEC.billing(C.id).extras, 1);
  assert.equal(SEC.billing(C.id).total_extra_cents, 990);
  // A mesma secretária ajuda outro profissional (aceita com a conta que já tem) e troca no painel
  const O = await mkPro('Olga Outra Dias', 'olga.outra@example.com', '11955554444', 'CRP 06/61010');
  r = await O.cl.post('/api/professional/secretaries/invites', {});
  r = await client().post(`/api/secretaria/convite/${r.data.token}`, { mode: 'existing', login: 'ana.sec@example.com', password: 'senha123' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  me = (await sec.get('/api/auth/me')).data;
  assert.equal(me.secretary.pros.length, 2);
  r = await sec.post('/api/secretaria/trocar', { professional_id: O.id });
  assert.equal(r.status, 200);
  assert.equal((await sec.get('/api/auth/me')).data.user.id, O.id);
  // Login com o e-mail dela
  const again = client();
  r = await again.post('/api/auth/professional/login', { login: 'ana.sec@example.com', password: 'senha123' });
  assert.equal(r.data.secretary, true);
  // Profissional tira a secretária: ela sai na hora
  r = await fetch(`${base}/api/professional/secretaries/${sid}`, { method: 'DELETE', headers: { Cookie: C.cl.cookie } });
  assert.equal(r.status, 200);
  const sec3 = client();
  await sec3.post('/api/auth/professional/login', { login: 'ana.sec@example.com', password: 'senha123' });
  me = (await sec3.get('/api/auth/me')).data;
  assert.equal(me.user.id, O.id, 'continua só com a outra profissional');
});

test('clínicas (3.2): convida profissional e recepção pelo link, agenda e financeiro da clínica, sair da clínica', async () => {
  const { db } = require('../server/db');
  const U = require('../server/util');
  const del = (cl, url) => fetch(base + url, { method: 'DELETE', headers: { Cookie: cl.cookie } }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));
  db.prepare(`INSERT INTO clinics (code, password_hash, status, name, doc_type, doc, email, phone, state, city, city_norm, address, slug, subscription_until)
    VALUES ('CTESTE32', ?, 'aprovado', 'Clínica Equipe', 'cnpj', '11222333000181', 'equipe@example.com', '1133334444', 'SP', 'Campinas', 'campinas', 'Rua Equipe, 1', 'clinica-equipe', '2099-01-01')`).run(U.hashPassword('senha123'));
  const cli = client();
  let r = await cli.post('/api/auth/clinic/login', { login: 'CTESTE32', password: 'senha123' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  // Recepção convidada antes de ter profissionais: conta criada, espera
  r = await cli.post('/api/clinic/staff/invites', { name: 'Rita', perms: { chat: true, agenda: true, pacientes: true, perfil: false, financeiro: false } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.match(r.data.url, /\/secretaria\/[\w-]+$/);
  assert.match(r.data.whatsapp, /^https:\/\/wa\.me\/\?text=/);
  const rec = client();
  const inv = await rec.get(`/api/secretaria/convite/${r.data.token}`);
  assert.equal(inv.data.kind, 'clinic');
  assert.equal(inv.data.clinic.name, 'Clínica Equipe');
  r = await rec.post(`/api/secretaria/convite/${r.data.token}`, { mode: 'new', name: 'Rita Recepção Lima', login: 'rita.rec@example.com', phone: '11977771111', password: 'senha123' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.waiting, true);
  // Profissional aceita o convite da clínica
  const P = await mkPro('Paulo Clinica Reis', 'paulo.clinica@example.com', '11933335555', 'CRP 06/61050');
  r = await cli.post('/api/clinic/invites', { name: 'Paulo' });
  assert.equal(r.status, 201);
  assert.match(r.data.url, /\/clinica\/convite\/[\w-]+$/);
  const tok = r.data.token;
  assert.equal((await fetch(`${base}/clinica/convite/${tok}`)).status, 200, 'página do convite');
  assert.equal((await client().post(`/api/clinica/convite/${tok}`)).status, 401, 'precisa entrar');
  assert.equal((await P.cl.get(`/api/clinica/convite/${tok}`)).data.me.name, 'Paulo Clinica Reis');
  r = await P.cl.post(`/api/clinica/convite/${tok}`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await P.cl.post(`/api/clinica/convite/${tok}`)).status >= 400, true, 'convite só uma vez');
  r = await cli.get('/api/clinic/team');
  assert.equal(r.data.members.length, 1);
  assert.equal(r.data.staff.length, 1);
  // Versão 3.4: a 1ª recepcionista é grátis; a mensalidade da clínica é R$ 39,90
  assert.equal(r.data.billing.count, 1);
  assert.equal(r.data.billing.total_extra_cents, 0);
  assert.equal((await cli.get('/api/auth/me')).data.account.monthly_cents, 3990);
  // Uma 2ª recepcionista soma R$ 9,90
  const inv2 = await cli.post('/api/clinic/staff/invites', { name: 'Bia' });
  const rec2 = client();
  assert.equal((await rec2.post(`/api/secretaria/convite/${inv2.data.token}`, { mode: 'new', name: 'Bia Recepção Souza', login: 'bia.rec@example.com', phone: '11977772222', password: 'senha123' })).status, 200);
  assert.equal((await cli.get('/api/clinic/team')).data.billing.total_extra_cents, 990);
  assert.equal((await cli.get('/api/auth/me')).data.account.monthly_cents, 3990 + 990);
  const bid = (await cli.get('/api/clinic/team')).data.staff.find((x) => x.name.startsWith('Bia')).id;
  await fetch(`${base}/api/clinic/staff/${bid}`, { method: 'DELETE', headers: { Cookie: cli.cookie } });
  // A recepção agora está na agenda do Paulo (sem custo para ele)
  r = await P.cl.get('/api/professional/secretaries');
  const it = r.data.items.find((x) => x.clinic === 'Clínica Equipe');
  assert.ok(it, JSON.stringify(r.data.items));
  assert.equal(r.data.billing.total_extra_cents, 0, 'recepção da clínica não entra na mensalidade');
  assert.equal(r.data.billing.count, 0);
  r = await rec.post('/api/auth/professional/login', { login: 'rita.rec@example.com', password: 'senha123' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let me = (await rec.get('/api/auth/me')).data;
  assert.equal(me.user.id, P.id);
  assert.equal(me.secretary.name, 'Rita Recepção Lima');
  // Perfil e página da clínica
  assert.deepEqual((await client().get(`/api/professionals/${P.id}`)).data.clinics?.map((c) => c.name), ['Clínica Equipe']);
  r = await client().get('/api/clinics/clinica-equipe');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.professionals.map((p) => p.id), [P.id]);
  assert.equal((await P.cl.get('/api/professional/clinics')).data.items[0].name, 'Clínica Equipe');
  // Agenda e financeiro da clínica
  r = await cli.get('/api/clinic/agenda?from=2030-01-07&days=7');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(Array.isArray(r.data.items));
  assert.equal(r.data.members[0].id, P.id);
  r = await cli.get('/api/clinic/finance?ym=2030-01');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.items[0].id, P.id);
  assert.ok('recebido_cents' in r.data.totals);
  // Permissões da recepção mudam pela clínica
  const sid = (await cli.get('/api/clinic/team')).data.staff[0].id;
  r = await cli.put(`/api/clinic/staff/${sid}`, { perms: { chat: false, agenda: true, pacientes: false, perfil: false, financeiro: false } });
  assert.equal(r.status, 200);
  me = (await rec.get('/api/auth/me')).data;
  assert.equal(me.secretary.perms.chat, false);
  // Outra clínica não mexe nesta; profissional e paciente não entram no painel da clínica
  assert.ok([401, 403].includes((await P.cl.get('/api/clinic/team')).status));
  // Paulo sai da clínica: some da página e a recepção perde o acesso
  r = await del(P.cl, `/api/professional/clinics/${db.prepare("SELECT id FROM clinics WHERE code = 'CTESTE32'").get().id}`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await client().get('/api/clinics/clinica-equipe')).data.professionals.length, 0);
  assert.equal((await P.cl.get('/api/professional/secretaries')).data.items.some((x) => x.clinic), false);
  r = await rec.get('/api/auth/me');
  assert.notEqual(r.data?.user?.id, P.id, 'recepção sem acesso');
  // Clínica tira a recepcionista
  r = await del(cli, `/api/clinic/staff/${sid}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.staff.length, 0);
});

test('busca (3.5): presencial só quem tem consultório; teleconsulta quem atende online', async () => {
  const S = await mkPro('Sonia Sem Consultorio', 'sonia.online@example.com', '11933336666', 'CRP 06/61060');
  const ids = async (q) => (await client().get(`/api/professionals?${q}`)).data.items.map((p) => p.id);
  const pres = await ids('modo=presencial&state=todos');
  assert.ok(pres.includes(C.me.id || C.id), 'quem tem consultório aparece no presencial');
  assert.ok(!pres.includes(S.id), 'sem consultório não aparece no presencial');
  const online = await ids('modo=online&state=todos');
  assert.ok(online.includes(S.id));
  // Ordem na teleconsulta: quem tem horário livre vem antes de quem não tem agenda (só online e sem agenda: depois)
  const G = require('../server/agenda');
  const { db } = require('../server/db');
  const cid = C.me.id || C.id;
  const cFree = !!G.nextAvailableFor(db.prepare('SELECT * FROM professionals WHERE id = ?').get(cid), null);
  const sFree = !!G.nextAvailableFor(db.prepare('SELECT * FROM professionals WHERE id = ?').get(S.id), null);
  if (cFree && !sFree) assert.ok(online.indexOf(cid) < online.indexOf(S.id), JSON.stringify({ online, cid, sid: S.id }));
});

test('lembrete pelo WhatsApp (3.7): link com a mensagem pronta para o profissional; o paciente não vê; marca como enviado', async () => {
  const { db } = require('../server/db');
  const cid = C.me.id || C.id;
  const a = db.prepare("SELECT * FROM appointments WHERE professional_id = ? AND status = 'confirmada' AND start_at > ? ORDER BY start_at LIMIT 1").get(cid, G.iso(clock));
  assert.ok(a, 'precisa de uma consulta marcada para testar');
  db.prepare("UPDATE patients SET phone = '11988887777' WHERE id = ?").run(a.patient_id);
  let r = await C.cl.get(`/api/agenda/appointments/${a.id}`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const w = r.data.wa_reminder;
  assert.ok(w, 'o profissional vê o lembrete');
  assert.match(w.url, /^https:\/\/wa\.me\/5511988887777\?text=/);
  assert.match(w.text, /^Olá, \w+! Passando para lembrar da sua consulta (online|presencial) com /);
  assert.match(w.text, /Veja os detalhes da sua consulta na Acolia: https?:\/\/\S+\/app/);
  assert.equal(w.sent_at, null);
  r = await C.cl.post(`/api/agenda/appointments/${a.id}/reminded`);
  assert.equal(r.status, 200);
  assert.ok(r.data.wa_reminder.sent_at, 'fica marcado como enviado');
  // O paciente não recebe o link do lembrete (é do profissional)
  const pv = require('../server/agenda').view(db.prepare('SELECT * FROM appointments WHERE id = ?').get(a.id), 'patient');
  assert.equal(pv.wa_reminder, null);
});

test('histórico de consultas do paciente (3.8): só as que já passaram ou terminaram, com avaliar e a nota', async () => {
  const { db } = require('../server/db');
  const cid = C.me.id || C.id;
  const a = db.prepare('SELECT * FROM appointments WHERE professional_id = ? ORDER BY id LIMIT 1').get(cid);
  assert.ok(a, 'precisa de uma consulta');
  const pt = client();
  const p = db.prepare('SELECT * FROM patients WHERE id = ?').get(a.patient_id);
  // entra como o paciente desta consulta (sessão direta, sem depender da senha do teste)
  const A = require('../server/auth');
  const fakeRes = { cookies: [], cookie(n, v) { this.cookies.push(`${n}=${v}`); }, setHeader(k, v) { if (/set-cookie/i.test(k)) this.cookies.push(...[].concat(v).map((x) => x.split(';')[0])); }, getHeader() { return undefined; }, append(k, v) { this.setHeader(k, v); } };
  A.createSession(fakeRes, 'patient', p.id);
  const cookie = fakeRes.cookies[0];
  const get = (u) => fetch(base + u, { headers: { Cookie: cookie } }).then(async (r) => ({ status: r.status, data: await r.json() }));
  const post = (u, b) => fetch(base + u, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, data: await r.json() }));
  // Uma consulta que já aconteceu
  db.prepare("UPDATE appointments SET status = 'concluida', start_at = ?, end_at = ? WHERE id = ?").run(G.iso(clock - 3 * 864e5), G.iso(clock - 3 * 864e5 + 50 * 60e3), a.id);
  let r = await get('/api/agenda/appointments?scope=history');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const it = r.data.items.find((x) => x.id === a.id);
  assert.ok(it, 'a consulta passada aparece no histórico');
  assert.equal(it.can_rate, true);
  assert.equal(it.my_rating, null);
  assert.ok(r.data.items.every((x) => x.status !== 'confirmada' || Date.parse(x.end_at) <= clock), 'sem consulta futura no histórico');
  assert.equal((await post(`/api/agenda/appointments/${a.id}/rate`, { stars: 5, comment: 'Ótima' })).status, 200);
  r = await get('/api/agenda/appointments?scope=history');
  const it2 = r.data.items.find((x) => x.id === a.id);
  assert.equal(it2.my_rating, 5);
  assert.equal(it2.can_rate, false);
  void pt;
});

test('perguntas com inteligência (3.9): Gemini decide publicar, crise, emergência ou recusar; regras fixas; admin com a chave', async () => {
  const AI = require('../server/qaAI');
  const adm = client();
  await adm.post('/api/auth/admin/login', { username: 'admin', password: 'senha-admin-123' });
  const put = (body) => fetch(`${base}/api/admin/qa/ai`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: adm.cookie }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, data: await r.json() }));
  // Ligar sem chave: não deixa
  assert.equal((await put({ on: true })).status, 400);
  let r = await put({ on: true, key: 'AIzaChaveDeTeste1234' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.on, true);
  assert.equal(r.data.key_hint, '••••1234');
  assert.equal(JSON.stringify(r.data).includes('AIzaChaveDeTeste1234'), false, 'a chave não volta inteira');
  const { db } = require('../server/db');
  assert.equal(db.prepare("SELECT value FROM settings WHERE key = 'qa_ai_key'").get().value.includes('AIza'), false, 'guardada criptografada');
  // Respostas simuladas do Gemini
  AI._setClassifier(async (text) => {
    if (/mg|dose|remédio/i.test(text)) return { decisao: 'recusar', categoria: 'consulta', motivo: 'pede dose de remédio' };
    if (/dor no peito agora/i.test(text)) return { decisao: 'emergencia', categoria: 'emergencia', motivo: 'urgência' };
    if (/sem saída/i.test(text)) return { decisao: 'crise', categoria: 'crise', motivo: 'risco' };
    if (/futebol/i.test(text)) return { decisao: 'recusar', categoria: 'fora_do_tema', motivo: 'não é saúde' };
    return { decisao: 'publicar', categoria: 'ok', motivo: 'dúvida comum' };
  });
  const pt = await mkPatient('Paula Pergunta Gemini', nextCpf());
  r = await pt.post('/api/qa', { title: 'Quantos mg de remédio para dormir eu tomo?', portal: 'med' });
  assert.equal(r.status, 422);
  assert.equal(r.data.category, 'consulta');
  assert.match(r.data.error, /profissional da Acolia/);
  r = await pt.post('/api/qa', { title: 'Estou com dor no peito agora, o que faço?', portal: 'med' });
  assert.equal(r.status, 422);
  assert.equal(r.data.emergency, true);
  assert.match(r.data.error, /SAMU 192/);
  r = await pt.post('/api/qa', { title: 'Me sinto sem saída e cansada de tudo', portal: 'psi' });
  assert.equal(r.data.crisis, true);
  assert.match(r.data.error, /CVV 188/);
  r = await pt.post('/api/qa', { title: 'Quem ganha o jogo de futebol hoje?', portal: 'psi' });
  assert.equal(r.data.category, 'fora_do_tema');
  // Regra fixa: link não publica (mesmo antes da inteligência)
  r = await pt.post('/api/qa', { title: 'Vejam o meu site www.vendas-remedio.com agora', portal: 'psi' });
  assert.equal(r.data.category, 'propaganda');
  // Dúvida comum: publica
  r = await pt.post('/api/qa', { title: 'Como saber se preciso de aparelho nos dentes?', portal: 'odonto' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  // Gemini fora do ar: publica só com as regras fixas
  AI._setClassifier(async () => { throw new Error('fora do ar'); });
  r = await pt.post('/api/qa', { title: 'Alongamento antes da corrida ajuda mesmo?', portal: 'fisio' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  // Admin vê as não publicadas com o motivo
  const list = (await adm.get('/api/admin/qa')).data;
  assert.ok(list.blocked_list.some((b) => b.category === 'consulta' && /dose/.test(b.reason)));
  assert.ok(list.blocked_list.some((b) => b.category === 'emergencia'));
  AI._setClassifier(null);
  await put({ on: false, remove_key: true });
});

test('LGPD (3.10): páginas legais, baixar meus dados (sem senha) e aceite dos termos no cadastro', async () => {
  for (const u of ['/termos', '/privacidade', '/reembolso']) {
    const r = await fetch(base + u);
    assert.equal(r.status, 200, u);
    const html = await r.text();
    assert.match(html, /CVV 188/);
    assert.doesNotMatch(html, /CNPJ \d|CPF \d{3}\./, 'sem dados pessoais do dono');
  }
  assert.match(await (await fetch(base + '/reembolso')).text(), /7 dias/);
  // Cadastro do paciente com a caixinha marcada: guarda o aceite
  const { db } = require('../server/db');
  const cpf = nextCpf();
  const pc = client();
  let r = await pc.post('/api/auth/patient/register', { name: 'Lia Lei Dados', cpf, state: 'SP', city: 'Campinas', birth_date: '1991-04-04', password: 'senha123', terms: 'on' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const row = db.prepare('SELECT * FROM patients WHERE cpf = ?').get(cpf);
  assert.ok(row.legal_accepted_at && /termos-privacidade/.test(row.legal_version));
  // Baixar meus dados: arquivo com o cadastro, sem senha
  const res = await fetch(base + '/api/meus-dados', { headers: { Cookie: pc.cookie } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition') || '', /attachment; filename="acolia-meus-dados-/);
  const data = await res.json();
  assert.equal(data.tipo, 'paciente');
  assert.equal(data.cadastro.name, 'Lia Lei Dados');
  assert.equal('password_hash' in data.cadastro, false);
  assert.ok(Array.isArray(data.consultas) && Array.isArray(data.conversas));
  // Profissional também baixa; sem conta, não
  const pr = await fetch(base + '/api/meus-dados', { headers: { Cookie: C.cl.cookie } }).then((x) => x.json());
  assert.equal(pr.tipo, 'profissional');
  assert.equal(JSON.stringify(pr).includes('password_hash'), false);
  assert.equal((await fetch(base + '/api/meus-dados')).status, 401);
});

test('clínicas na busca (3.11): filtro por área, nota e número de profissionais', async () => {
  const { db } = require('../server/db');
  const U = require('../server/util');
  db.prepare(`INSERT INTO clinics (code, password_hash, status, name, doc_type, doc, email, phone, state, city, city_norm, address, slug, subscription_until, areas)
    VALUES ('CBUSCA311', ?, 'aprovado', 'Clínica Sorriso e Saúde', 'cnpj', '22333444000155', 'sorriso@example.com', '1133335555', 'SP', 'Campinas', 'campinas', 'Rua B, 2', 'clinica-sorriso-e-saude', '2099-01-01', 'odonto,med')`).run(U.hashPassword('x'));
  const names = async (q) => (await client().get(`/api/clinics?state=todos${q}`)).data.items;
  let it = await names('&area=odonto');
  assert.ok(it.some((c) => c.name === 'Clínica Sorriso e Saúde'));
  const c = it.find((x) => x.name === 'Clínica Sorriso e Saúde');
  assert.deepEqual(c.areas.map((a) => a.key).sort(), ['med', 'odonto']);
  assert.equal(typeof c.members, 'number');
  it = await names('&area=nutri');
  assert.ok(!it.some((x) => x.name === 'Clínica Sorriso e Saúde'), 'outra área não mostra');
});
