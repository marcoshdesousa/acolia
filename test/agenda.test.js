'use strict';
process.env.ALLOW_MANUAL_PIX = '1'; // testes do fluxo antigo (Pix manual); o site usa só o recebimento automático
process.env.SECRETARY_SIGNUP = '1'; // a secretária saiu do site; os testes antigos ligam
// Agenda, consultas e pagamento por Pix (automático pelo Asaas do profissional ou manual pelo chat).
// O Asaas é simulado por um servidor falso e o relógio é controlado pelo teste.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acolia-agenda-'));
process.env.DATA_DIR = tmp;
process.env.ADMIN_USER = 'admin';
process.env.ADMIN_PASSWORD = 'senha-admin-123';
process.env.FIRST_PASSWORD = 'off'; // senha de acesso único: testada à parte (os outros testes entram direto)
process.env.FREE_TRIAL = 'off'; // 7 dias grátis: testado à parte (test/platformPay.test.js)
process.env.TEST_ACCOUNTS = '0';
process.env.SKIP_OWNER_TEST = '1';
delete process.env.PAYMENT_SECRET;
process.env.ALLOW_ASAAS_SANDBOX = '1'; // o Asaas falso usa chave de teste

// ---------- Asaas falso ----------
const fake = { keys: new Set(['$aact_hmlg_chave_de_teste_valida_123456']), payments: new Map(), customers: [], seq: 0, failRefund: false, calls: [] };
const asaasServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const send = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    fake.calls.push(`${req.method} ${req.url}`);
    if (!fake.keys.has(req.headers.access_token)) return send(401, { errors: [{ description: 'Chave de API inválida' }] });
    const u = new URL(req.url, 'http://x');
    const p = u.pathname;
    const json = body ? JSON.parse(body) : {};
    if (p === '/finance/balance') return send(200, { balance: 0 });
    if (p === '/myAccount/commercialInfo') return send(200, { name: 'Consultório Teste' });
    if (p === '/customers' && req.method === 'GET') return send(200, { data: fake.customers.filter((c) => c.cpfCnpj === u.searchParams.get('cpfCnpj')) });
    if (p === '/customers' && req.method === 'POST') { const c = { id: `cus_${++fake.seq}`, ...json }; fake.customers.push(c); return send(200, c); }
    if (p === '/payments' && req.method === 'POST') {
      if (json.billingType !== 'PIX') return send(400, { errors: [{ description: 'só Pix' }] });
      const pay = { id: `pay_${++fake.seq}`, status: 'PENDING', ...json };
      fake.payments.set(pay.id, pay);
      return send(200, pay);
    }
    let m = /^\/payments\/([^/]+)(\/.*)?$/.exec(p);
    if (m) {
      const pay = fake.payments.get(m[1]);
      if (!pay) return send(404, { errors: [{ description: 'não encontrada' }] });
      if (m[2] === '/pixQrCode') return send(200, { encodedImage: 'iVBORw0KGgoAAAANSUhEUg==', payload: `00020126PIX-${pay.id}`, expirationDate: '2030-12-31' });
      if (m[2] === '/refund') {
        if (fake.failRefund) return send(400, { errors: [{ description: 'Saldo insuficiente' }] });
        pay.status = 'REFUNDED';
        return send(200, pay);
      }
      if (req.method === 'DELETE') { pay.status = 'DELETED'; return send(200, { deleted: true }); }
      return send(200, pay);
    }
    return send(404, { errors: [{ description: 'rota' }] });
  });
});

const { start } = require('../server');
const G = require('../server/agenda');
let server;
let base;
// CPF válido novo para cada profissional cadastrado pelo admin
let AUTO_CPF = 0;
function nextCpf() {
  const d = String(200000000 + (++AUTO_CPF));
  const dv = (x) => { let t = 0; for (let i = 0; i < x.length; i++) t += +x[i] * (x.length + 1 - i); const r = (t * 10) % 11; return r === 10 ? 0 : r; };
  const a = d + dv(d);
  return a + dv(a);
}
function client() {
  let cookie = '';
  const call = async (method, url, body) => {
    // Cadastro de paciente pede o WhatsApp (lembretes): quando o teste não manda, vai um número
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
  return { get: (u) => call('GET', u), post: (u, b = {}) => call('POST', u, b), put: (u, b = {}) => call('PUT', u, b), del: (u) => call('DELETE', u), get cookie() { return cookie; } };
}

// Relógio: segunda-feira, 07/01/2030, 09:00 em Brasília (12:00 UTC)
let clock = Date.parse('2030-01-07T12:00:00.000Z');
const advance = (minutes) => { clock += minutes * 60e3; };
const at = (date, hm) => new Date(Date.parse(`${date}T${hm}:00.000Z`) + 3 * 3600e3).toISOString(); // horário de Brasília → ISO

before(async () => {
  await new Promise((ok) => asaasServer.listen(0, ok));
  process.env.ASAAS_BASE_URL = `http://localhost:${asaasServer.address().port}`;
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
  asaasServer.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const admin = client();
const anon = client();
let P; // profissional (manual)
let Q; // profissional (automático, Asaas)
let ana; // paciente
let bia; // paciente

async function mkPro(name, email, phone, crp, extra = {}) {
  const r = await admin.post('/api/admin/professionals', { name, profession: 'Psicólogo(a)', registry: crp, email, phone, state: 'SP', city: 'Campinas', specialties: ['Ansiedade'] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const cl = client();
  await cl.post('/api/auth/professional/login', { login: r.data.code, password: r.data.password });
  const prof = await cl.put('/api/professional/profile', { name, phone, state: 'SP', city: 'Campinas', bio: '', price: '150', specialties: ['Ansiedade'], ...extra });
  assert.equal(prof.status, 200, JSON.stringify(prof.data));
  return { cl, id: r.data.id };
}
async function mkPatient(name, cpf) {
  const cl = client();
  const r = await cl.post('/api/auth/patient/register', { name, cpf, state: 'SP', city: 'Campinas', birth_date: '1990-01-01', password: 'senha123' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return cl;
}
const HOURS = [1, 2, 3, 4, 5].flatMap((dow) => [{ dow, start: '08:00', end: '12:00' }, { dow, start: '14:00', end: '18:00' }]);
const msgs = async (cl, convId) => (await cl.get(`/api/chat/conversations/${convId}/messages`)).data.items;

test('agenda: profissional abre a agenda e aparece o próximo dia disponível (até sem conta)', async () => {
  await admin.post('/api/auth/admin/login', { username: 'admin', password: 'senha-admin-123' });
  P = await mkPro('Paula Manual Souza', 'paula.manual@example.com', '11911112222', 'CRP 06/51001', { pix_key: 'paula@pix.com', session_minutes: 50 });
  ana = await mkPatient('Ana Lima Castro', '529.982.247-25');
  bia = await mkPatient('Bia Rocha Nunes', '111.444.777-35');
  let r = await anon.get(`/api/agenda/pro/${P.id}/next`);
  assert.equal(r.data.next, null, 'sem horários: nada aparece');
  r = await P.cl.put('/api/agenda/settings', { hours: [{ dow: 1, start: '12:00', end: '08:00' }] });
  assert.equal(r.status, 400, 'fim antes do início');
  r = await P.cl.put('/api/agenda/settings', { hours: [{ dow: 1, start: '08:00', end: '12:00' }, { dow: 1, start: '11:00', end: '13:00' }] });
  assert.equal(r.status, 400, 'horários sobrepostos');
  r = await P.cl.put('/api/agenda/settings', { hours: HOURS, session_minutes: 50, online: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.ready, true);
  assert.equal(r.data.mode, 'manual');
  r = await anon.get(`/api/agenda/pro/${P.id}/next`);
  assert.equal(r.data.next.label, 'Hoje');
  assert.equal(r.data.next.first, '09:40', 'horário que já passou (ou em menos de 30 min) não aparece');
  // Visitante (link do profissional) também vê o calendário: escolhe o horário e cria a conta na hora de pagar
  let v = await anon.get(`/api/agenda/pro/${P.id}/month?ym=2030-01`);
  assert.equal(v.status, 200);
  assert.ok(v.data.days.find((x) => x.date === '2030-01-08').free >= 8);
  assert.equal(v.data.patient, null);
  v = await anon.get(`/api/agenda/pro/${P.id}/day?date=2030-01-08`);
  assert.equal(v.data.slots.length, 8);
  assert.equal((await anon.post('/api/agenda/book', { professional_id: P.id, start: v.data.slots[0].start, accept: true })).status, 401, 'marcar e pagar só com conta');
  r = await ana.get(`/api/agenda/pro/${P.id}/month?ym=2030-01`);
  const day = (d) => r.data.days.find((x) => x.date === d).free;
  assert.equal(day('2030-01-06'), 0, 'dia que passou');
  assert.equal(day('2030-01-12'), 0, 'sábado sem horário');
  assert.ok(day('2030-01-08') >= 8, 'terça cheia');
  r = await ana.get(`/api/agenda/pro/${P.id}/day?date=2030-01-08`);
  // 50 min cada: 11:20 terminaria 12:10 (depois do fim) e não aparece
  assert.deepEqual(r.data.slots.map((s) => s.label), ['08:00', '08:50', '09:40', '10:30', '14:00', '14:50', '15:40', '16:30']);
});

test('descanso entre as consultas: 1 hora de consulta + 15 minutos de descanso', async () => {
  const X = await mkPro('Xavier Pausa Lima', 'xavier.pausa@example.com', '11922223333', 'CRP 06/51003', { pix_key: 'x@pix.com' });
  let r = await X.cl.put('/api/agenda/settings', { hours: [{ dow: 2, start: '08:00', end: '12:00' }], session_minutes: 60, break_minutes: 15, online: true });
  assert.equal(r.data.break_minutes, 15);
  assert.equal((await X.cl.put('/api/agenda/settings', { hours: [], break_minutes: 7 })).status, 400);
  r = await ana.get(`/api/agenda/pro/${X.id}/day?date=2030-01-08`);
  assert.deepEqual(r.data.slots.map((s) => s.label), ['08:00', '09:15', '10:30'], '11:45 terminaria 12:45');
});

test('agenda nova: liga/desliga "Disponível para atendimento online" e cada horário é o início de uma consulta', async () => {
  const Y = await mkPro('Yara Inicio Souza', 'yara.inicio@example.com', '11944445555', 'CRP 06/51004', { pix_key: 'y@pix.com' });
  // 50 min + 10 de descanso: depois das 08:00 o próximo só pode começar às 09:00
  let r = await Y.cl.put('/api/agenda/settings', { session_minutes: 50, break_minutes: 10, starts: { 2: ['08:00', '08:55'] } });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /09:00/);
  r = await Y.cl.put('/api/agenda/settings', { session_minutes: 50, break_minutes: 10, starts: { 2: ['08:00', '09:00', '12:00', '23:30'] } });
  assert.equal(r.status, 400, 'terminaria depois da meia-noite');
  r = await Y.cl.put('/api/agenda/settings', { session_minutes: 50, break_minutes: 10, starts: { 2: ['08:00', '09:00', '12:00'], 4: ['14:00'] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.starts, { 2: ['08:00', '09:00', '12:00'], 4: ['14:00'] });
  assert.equal(r.data.ready, false, 'ainda desligada');
  assert.ok(r.data.missing.includes('online'));
  assert.equal((await anon.get(`/api/agenda/pro/${Y.id}/next`)).data.next, null);
  r = await Y.cl.put('/api/agenda/settings', { online: true });
  assert.equal(r.data.ready, true);
  r = await ana.get(`/api/agenda/pro/${Y.id}/day?date=2030-01-08`);
  assert.deepEqual(r.data.slots.map((x) => x.label), ['08:00', '09:00', '12:00'], 'almoço: pulou das 09:50 para as 12:00');
  // Chave Pix do pagamento manual agora fica em Consultas; salvar o perfil (sem os campos) não apaga nem ela nem a duração
  r = await Y.cl.put('/api/agenda/settings', { pix_key: 'yara.nova@pix.com' });
  assert.equal(r.data.pix_key, 'yara.nova@pix.com');
  const me = (await Y.cl.get('/api/professional/me')).data;
  const body = { name: me.name, phone: me.phone, email: me.email, bio: me.bio, specialties: me.specialties, state: me.state, city: me.city, price: '150,00' };
  r = await Y.cl.put('/api/professional/profile', body);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const after = (await Y.cl.get('/api/professional/me')).data;
  assert.equal(after.pix_key, 'yara.nova@pix.com');
  assert.equal(after.session_minutes, 50);
  r = await Y.cl.put('/api/agenda/settings', { online: false });
  assert.equal((await ana.get(`/api/agenda/pro/${Y.id}/day?date=2030-01-08`)).data.slots.length, 0, 'desligou: ninguém marca');
});

test('manual: paciente marca, profissional manda a chave Pix, aprova e a consulta fica marcada', async () => {
  let r = await ana.post('/api/agenda/book', { professional_id: P.id, start: at('2030-01-08', '08:00') });
  assert.equal(r.status, 400, 'precisa aceitar a política');
  r = await ana.post('/api/agenda/book', { professional_id: P.id, start: at('2030-01-08', '08:00'), accept: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const a = r.data;
  assert.equal(a.status, 'aguardando_pix');
  assert.equal((await bia.post('/api/agenda/book', { professional_id: P.id, start: at('2030-01-08', '08:00'), accept: true })).status, 409, 'horário segurado');
  // O profissional vê o pedido no chat
  const conv = (await P.cl.get('/api/chat/conversations')).data.items.find((c) => c.id === a.conversation_id);
  assert.ok(conv, 'conversa aparece para o profissional');
  let m = await msgs(P.cl, a.conversation_id);
  assert.equal(m.at(-1).kind, 'booking');
  assert.equal(m.at(-1).event, 'pedido');
  assert.equal(m.at(-1).booking.can.send_pix, true);
  r = await P.cl.post(`/api/agenda/appointments/${a.id}/send-pix`);
  assert.equal(r.data.status, 'aguardando_pagamento');
  m = await msgs(ana, a.conversation_id);
  assert.equal(m.at(-1).kind, 'pix');
  assert.equal(m.at(-1).body, 'paula@pix.com');
  r = await P.cl.post(`/api/agenda/appointments/${a.id}/manual-result`, { approved: true });
  assert.equal(r.data.status, 'confirmada');
  m = await msgs(ana, a.conversation_id);
  assert.equal(m.at(-1).event, 'agendada');
  r = await ana.get('/api/agenda/appointments');
  assert.equal(r.data.items[0].status, 'confirmada');
  assert.equal(r.data.items[0].can.reschedule, true);
  assert.equal(r.data.items[0].can.cancel, true);
  // O mesmo paciente não marca outro horário que bata com essa consulta (nem com outro profissional)
  Q = await mkPro('Quiteria Auto Melo', 'quiteria.auto@example.com', '11933334444', 'CRP 06/51002', { session_minutes: 50 });
  await Q.cl.put('/api/agenda/settings', { hours: HOURS, session_minutes: 50, online: true });
  r = await ana.post('/api/agenda/book', { professional_id: Q.id, start: at('2030-01-08', '08:00'), accept: true });
  assert.equal(r.status, 409, 'Quitéria ainda não abriu (sem forma de receber)');
});

test('versão 2.3: sem recebimento automático, a agenda aparece mas ninguém marca pelo app (combina pela conversa)', async () => {
  process.env.ALLOW_MANUAL_PIX = '0';
  try {
    const prof = (await ana.get(`/api/professionals/${P.id}`)).data;
    assert.equal(prof.books_online, false, 'sem Asaas/Mercado Pago/PagBank: não marca pelo app');
    assert.ok(prof.next_available, 'o dia livre continua aparecendo');
    const r = await ana.post('/api/agenda/book', { professional_id: P.id, start: at('2030-01-09', '08:00'), accept: true });
    assert.equal(r.status, 409);
    assert.match(r.data.error, /mensagem/);
    const mo = (await P.cl.get(`/api/agenda/pro/${P.id}/month?ym=2030-01`)).data;
    assert.equal(mo.needs_payment, true, 'o profissional vê que falta conectar o recebimento');
  } finally { process.env.ALLOW_MANUAL_PIX = '1'; }
});

test('manual: sem a chave Pix em 2 horas o pedido é cancelado e o horário volta; "não aprovado" pergunta se quer tentar de novo', async () => {
  const { db } = require('../server/db');
  let r = await bia.post('/api/agenda/book', { professional_id: P.id, start: at('2030-01-08', '09:40'), accept: true });
  const a = r.data;
  assert.equal(a.status, 'aguardando_pix');
  // O profissional tem 2 horas para mandar a chave (a consulta é amanhã)
  const hold = Date.parse(db.prepare('SELECT hold_until FROM appointments WHERE id = ?').get(a.id).hold_until);
  assert.ok(Math.abs(hold - (G.now() + 120 * 60e3)) < 5000, 'prazo de 2 horas');
  advance(6);
  await G.sweep();
  assert.equal((await bia.get(`/api/agenda/appointments/${a.id}`)).data.status, 'aguardando_pix', 'com 6 minutos ainda espera');
  // Passaram as 2 horas (sem mexer no relógio dos outros testes: o prazo é antecipado)
  db.prepare('UPDATE appointments SET hold_until = ? WHERE id = ?').run(G.iso(G.now() - 1000), a.id);
  await G.sweep();
  r = await bia.get(`/api/agenda/appointments/${a.id}`);
  assert.equal(r.data.status, 'expirada');
  let m = await msgs(bia, a.conversation_id);
  assert.equal(m.at(-1).event, 'sem_resposta');
  assert.ok((await bia.get(`/api/agenda/pro/${P.id}/day?date=2030-01-08`)).data.slots.some((s) => s.label === '09:40'), 'horário liberado');
  // De novo: agora o profissional manda a chave, mas diz que o pagamento não chegou
  r = await bia.post('/api/agenda/book', { professional_id: P.id, start: at('2030-01-08', '09:40'), accept: true });
  const b = r.data;
  await P.cl.post(`/api/agenda/appointments/${b.id}/send-pix`);
  r = await P.cl.post(`/api/agenda/appointments/${b.id}/manual-result`, { approved: false });
  assert.equal(r.data.status, 'pagamento_recusado');
  m = await msgs(bia, b.conversation_id);
  assert.equal(m.at(-1).event, 'recusado');
  assert.equal(m.at(-1).booking.can.retry, true);
  r = await bia.post(`/api/agenda/appointments/${b.id}/retry`, { yes: true });
  assert.equal(r.data.status, 'aguardando_pagamento', 'tenta de novo direto: a chave e o valor voltam no cartão');
  assert.equal(r.data.can.copy_pix, true);
  r = await P.cl.post(`/api/agenda/appointments/${b.id}/manual-result`, { approved: true });
  assert.equal(r.data.status, 'confirmada');
});

test('remarcar: só uma vez e até 30 minutos antes; cancelar pede motivo; reembolso manual sem travar o chat, com comprovante em foto', async () => {
  const list = (await ana.get('/api/agenda/appointments')).data.items;
  const a = list[0];
  let r = await ana.post(`/api/agenda/appointments/${a.id}/reschedule`, { start: at('2030-01-09', '10:30') });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.reschedules, 1);
  assert.equal(r.data.time, '10:30');
  assert.equal(r.data.can.reschedule, false);
  r = await ana.post(`/api/agenda/appointments/${a.id}/reschedule`, { start: at('2030-01-09', '14:00') });
  assert.equal(r.status, 403, 'segunda remarcação não');
  assert.match(r.data.error, /uma vez/);
  // O horário antigo voltou a ficar livre
  assert.ok((await P.cl.get(`/api/agenda/pro/${P.id}/day?date=2030-01-08`)).data.slots.some((s) => s.label === '08:00'));
  // Cancelar: precisa de motivo
  r = await ana.post(`/api/agenda/appointments/${a.id}/cancel`, {});
  assert.equal(r.status, 400);
  r = await ana.post(`/api/agenda/appointments/${a.id}/cancel`, { reason: 'outros' });
  assert.equal(r.status, 400, '"outros" pede para contar o motivo');
  r = await ana.post(`/api/agenda/appointments/${a.id}/cancel`, { reason: 'horario' });
  assert.equal(r.data.status, 'reembolso_pendente');
  // O chat NÃO trava: os dois continuam conversando
  let s = await P.cl.post(`/api/chat/conversations/${a.conversation_id}/messages`, { body: 'Tudo bem, vou devolver.' });
  assert.equal(s.status, 201, 'o profissional continua escrevendo');
  assert.equal((await ana.post(`/api/chat/conversations/${a.conversation_id}/messages`, { body: 'Obrigada' })).status, 201);
  // Enquanto não fizer o reembolso, não marca outra consulta com ela
  r = await P.cl.post('/api/agenda/propose', { conversation_id: a.conversation_id, start: at('2030-01-10', '08:00') });
  assert.equal(r.status, 403);
  assert.match(r.data.error, /reembolso/);
  // "Fiz o reembolso": termina na hora (a paciente não precisa mais confirmar) e ele manda o comprovante em foto
  r = await P.cl.post(`/api/agenda/appointments/${a.id}/refund-done`);
  assert.equal(r.data.status, 'reembolsada');
  const m = (await ana.get(`/api/chat/conversations/${a.conversation_id}/messages`)).data.items;
  assert.equal(m.at(-1).event, 'reembolso_feito');
  assert.equal(m.at(-1).booking.can.refund_received, false);
  const photo = (who, conv) => {
    const fd = new FormData();
    fd.append('photo', new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: 'image/png' }), 'comprovante.png');
    return fetch(`${base}/api/chat/conversations/${conv}/photo`, { method: 'POST', headers: { Cookie: who.cookie }, body: fd }).then(async (x) => ({ status: x.status, data: await x.json() }));
  };
  const up = await photo(P.cl, a.conversation_id);
  assert.equal(up.status, 201, JSON.stringify(up.data));
  assert.equal(up.data.kind, 'image');
  // Só quem está na conversa abre a foto (fica fora da pasta pública)
  assert.equal((await fetch(`${base}/uploads/${up.data.body}`)).status, 404);
  assert.equal((await fetch(`${base}/api/chat/photo/${up.data.body}`, { headers: { Cookie: ana.cookie } })).status, 200);
  assert.equal((await fetch(`${base}/api/chat/photo/${up.data.body}`, { headers: { Cookie: bia.cookie } })).status, 404, 'outra paciente não abre');
  // A paciente também manda foto (o print do comprovante do Pix); vídeo não
  assert.equal((await photo(ana, a.conversation_id)).status, 201);
  const fd = new FormData();
  fd.append('photo', new Blob([Buffer.from('video')], { type: 'video/mp4' }), 'v.mp4');
  const v = await fetch(`${base}/api/chat/conversations/${a.conversation_id}/photo`, { method: 'POST', headers: { Cookie: ana.cookie }, body: fd });
  assert.equal(v.status, 400);
  // Apagada para todos: o arquivo sai do disco
  assert.equal((await ana.post(`/api/chat/messages/${up.data.id}/delete`, { for: 'me' })).status, 200);
  assert.equal((await P.cl.post(`/api/chat/messages/${up.data.id}/delete`, { for: 'everyone' })).status, 200);
  assert.equal((await fetch(`${base}/api/chat/photo/${up.data.body}`, { headers: { Cookie: ana.cookie } })).status, 404);
});

test('prazo de 30 minutos e "não vou poder atender" do profissional (motivo obrigatório; até 30 min na presencial e 15 na online)', async () => {
  const b = (await bia.get('/api/agenda/appointments')).data.items.find((x) => x.status === 'confirmada'); // 08/01 09:40
  // Hoje é 07/01 ~09:06: faltam mais de 24 h → o profissional pode avisar
  assert.equal((await P.cl.post(`/api/agenda/appointments/${b.id}/pro-cancel`, {})).status, 400, 'motivo obrigatório');
  assert.equal((await P.cl.post(`/api/agenda/appointments/${b.id}/pro-cancel`, { detail: ' ' })).status, 400);
  let r = await P.cl.post(`/api/agenda/appointments/${b.id}/pro-cancel`, { detail: 'Imprevisto de saúde' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.status, 'aguardando_paciente');
  let m = await msgs(bia, b.conversation_id);
  assert.equal(m.at(-1).event, 'pro_cancelou');
  assert.equal(m.at(-1).booking.can.choose, true);
  assert.equal((await P.cl.post(`/api/agenda/appointments/${b.id}/reschedule`, { start: at('2030-01-10', '08:00') })).status, 403, 'profissional não remarca sozinho');
  // A paciente escolhe remarcar (não conta como a remarcação dela)
  r = await bia.post(`/api/agenda/appointments/${b.id}/reschedule`, { start: at('2030-01-07', '14:00') });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.status, 'confirmada');
  assert.equal(r.data.reschedules, 0);
  assert.equal(r.data.can.reschedule, true);
  // 13:31 (29 min antes): paciente não remarca nem cancela; o profissional ainda avisa (online: até 15 min)
  clock = Date.parse(at('2030-01-07', '13:31'));
  assert.equal((await P.cl.get(`/api/agenda/appointments/${b.id}`)).data.can.pro_cancel, true);
  assert.equal(G.proCancelMin({ modality: 'presencial' }), 30);
  assert.equal(G.proCancelMin({ modality: 'online' }), 15);
  r = await bia.get(`/api/agenda/appointments/${b.id}`);
  assert.equal(r.data.can.reschedule, false);
  assert.equal(r.data.can.cancel, false);
  assert.equal((await bia.post(`/api/agenda/appointments/${b.id}/cancel`, { reason: 'horario' })).status, 403);
  assert.equal((await bia.post(`/api/agenda/appointments/${b.id}/reschedule`, { start: at('2030-01-10', '08:00') })).status, 403);
  // 13:46 (14 min antes, online): o profissional não pode mais avisar
  clock = Date.parse(at('2030-01-07', '13:46'));
  assert.equal((await P.cl.get(`/api/agenda/appointments/${b.id}`)).data.can.pro_cancel, false);
  assert.equal((await P.cl.post(`/api/agenda/appointments/${b.id}/pro-cancel`, { detail: 'Imprevisto de saúde' })).status, 403);
  clock = Date.parse(at('2030-01-07', '13:31'));
});

test('chamada automática: abre 5 min antes (com aviso na conversa); profissional não entrou em 3 min → reembolso e chamada fechada', async () => {
  const b = (await bia.get('/api/agenda/appointments')).data.items.find((x) => x.status === 'confirmada'); // 07/01 14:00
  clock = Date.parse(at('2030-01-07', '13:54'));
  await G.sweep();
  let r = await bia.get(`/api/agenda/appointments/${b.id}`);
  assert.equal(r.data.call_code, null, '6 minutos antes ainda não abriu');
  clock = Date.parse(at('2030-01-07', '13:55'));
  await G.sweep();
  r = await bia.get(`/api/agenda/appointments/${b.id}`);
  assert.ok(r.data.call_code, 'chamada criada com o código');
  assert.equal(r.data.can.enter_call, true);
  let m = await msgs(bia, b.conversation_id);
  assert.equal(m.at(-1).event, 'chamada');
  clock = Date.parse(at('2030-01-07', '14:03'));
  await G.sweep();
  r = await bia.get(`/api/agenda/appointments/${b.id}`);
  assert.equal(r.data.status, 'reembolso_pendente', 'manual: o profissional precisa devolver');
  assert.equal(r.data.cancel_reason, 'profissional_ausente');
  assert.equal(r.data.call_code, null, 'chamada fechada');
  m = await msgs(bia, b.conversation_id);
  assert.ok(m.some((x) => x.event === 'ausente'));
  // Não aconteceu: no histórico não aparece como realizada e a paciente não entra em Meus pacientes por ela
  const h = (await P.cl.get('/api/calls')).data.items.find((x) => x.appointment_id === b.id);
  assert.equal(h.outcome, 'profissional_ausente');
  const pats = (await P.cl.get('/api/professional/patients')).data.items;
  assert.ok(!pats.some((x) => x.name === b.patient.name && x.modality === 'online'), 'consulta que não aconteceu não conta');
});

test('automático (Asaas): conecta a chave, paciente paga o Pix dentro da Acolia, cancela e o estorno sai sozinho', async () => {
  let r = await Q.cl.post('/api/agenda/asaas', { key: '$aact_hmlg_chave_errada_000000000000' });
  assert.equal(r.status, 400);
  r = await Q.cl.post('/api/agenda/asaas', { key: '$aact_hmlg_chave_de_teste_valida_123456' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.payment.connected, true);
  assert.equal(r.data.payment.env, 'teste');
  assert.equal(r.data.payment.account_name, 'Consultório Teste');
  assert.equal(r.data.mode, 'auto');
  const { db } = require('../server/db');
  const row = db.prepare('SELECT key_enc FROM pro_payment WHERE professional_id = ?').get(Q.id);
  assert.ok(!row.key_enc.includes('chave_de_teste'), 'chave guardada criptografada');
  clock = Date.parse(at('2030-01-14', '09:00'));
  r = await ana.post('/api/agenda/book', { professional_id: Q.id, start: at('2030-01-15', '10:30'), accept: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const a = r.data;
  assert.equal(a.status, 'aguardando_pagamento');
  assert.equal(a.mode, 'auto');
  assert.ok(a.pix_payload.startsWith('00020126'), 'copia e cola');
  assert.ok(a.pix_image, 'QR Code');
  assert.equal(a.can.pay, true);
  const pay = [...fake.payments.values()].at(-1);
  assert.equal(pay.billingType, 'PIX');
  assert.equal(pay.value, 150);
  r = await ana.get(`/api/agenda/appointments/${a.id}`);
  assert.equal(r.data.status, 'aguardando_pagamento');
  pay.status = 'RECEIVED'; // o paciente pagou no app do banco
  advance(0.1);
  r = await ana.get(`/api/agenda/appointments/${a.id}`);
  assert.equal(r.data.status, 'confirmada', 'confirmou sozinho');
  assert.equal(r.data.pix_image, null);
  const m = await msgs(Q.cl, a.conversation_id);
  assert.equal(m.at(-1).event, 'agendada');
  r = await ana.post(`/api/agenda/appointments/${a.id}/cancel`, { reason: 'nao_preciso' });
  assert.equal(r.data.status, 'reembolsada', 'estorno automático');
  assert.equal(pay.status, 'REFUNDED');
  assert.equal((await Q.cl.post(`/api/chat/conversations/${a.conversation_id}/messages`, { body: 'Tudo bem!' })).status, 201, 'automático não trava o chat');
});

test('automático: Pix não pago em 10 minutos libera o horário; estorno que falha vira pedido ao profissional', async () => {
  let r = await bia.post('/api/agenda/book', { professional_id: Q.id, start: at('2030-01-15', '09:40'), accept: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const a = r.data;
  advance(11);
  await G.sweep();
  r = await bia.get(`/api/agenda/appointments/${a.id}`);
  assert.equal(r.data.status, 'expirada');
  assert.equal([...fake.payments.values()].at(-1).status, 'DELETED', 'cobrança cancelada no Asaas');
  // Proposta do profissional pelo chat
  const conv = a.conversation_id;
  r = await Q.cl.post('/api/agenda/propose', { conversation_id: conv, start: at('2030-01-16', '08:00') });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const p = r.data;
  let m = await msgs(bia, conv);
  assert.equal(m.at(-1).event, 'proposta');
  assert.equal(m.at(-1).booking.can.accept, true);
  r = await bia.post(`/api/agenda/appointments/${p.id}/accept`);
  assert.ok(r.data.pix_payload);
  fake.payments.get([...fake.payments.keys()].at(-1)).status = 'CONFIRMED';
  advance(0.1);
  r = await bia.get(`/api/agenda/appointments/${p.id}`);
  assert.equal(r.data.status, 'confirmada');
  fake.failRefund = true;
  r = await bia.post(`/api/agenda/appointments/${p.id}/cancel`, { reason: 'financeiro' });
  assert.equal(r.data.status, 'reembolso_pendente', 'sem saldo: o profissional devolve pelo Pix');
  assert.equal(r.data.refund_status, 'pedido');
  fake.failRefund = false;
});

test('profissional entra na chamada: sem reembolso e a consulta fica concluída no fim', async () => {
  const { io: ioClient } = require('socket.io-client');
  let r = await bia.post('/api/agenda/book', { professional_id: P.id, start: at('2030-01-16', '14:00'), accept: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const a = r.data;
  await P.cl.post(`/api/agenda/appointments/${a.id}/send-pix`);
  await P.cl.post(`/api/agenda/appointments/${a.id}/manual-result`, { approved: true });
  clock = Date.parse(at('2030-01-16', '13:56'));
  await G.sweep();
  const code = (await bia.get(`/api/agenda/appointments/${a.id}`)).data.call_code;
  assert.ok(code);
  // Secretária (versão 1.1.3): vê a consulta, mas sem código e sem entrar na chamada
  const creds = (await P.cl.post('/api/professional/secretary')).data;
  const sec = client();
  assert.equal((await sec.post('/api/auth/professional/login', { login: creds.login, password: creds.password })).status, 200);
  const sv = (await sec.get(`/api/agenda/appointments/${a.id}`)).data;
  assert.equal(sv.call_code, null);
  assert.equal(sv.can.enter_call, false);
  const ss = ioClient(base, { extraHeaders: { Cookie: sec.cookie }, transports: ['websocket'] });
  const sack = await new Promise((ok) => ss.emit('call:join', { code }, ok));
  assert.match(sack.error || '', /secretária não entra/, 'nem com o código a secretária entra');
  ss.close();
  await P.cl.del('/api/professional/secretary');
  // O profissional entra pela conversa (código da consulta, logado como ele)
  const sock = ioClient(base, { extraHeaders: { Cookie: P.cl.cookie }, transports: ['websocket'] });
  const ack = await new Promise((ok) => sock.emit('call:join', { code }, ok));
  assert.equal(ack.role, 'host', JSON.stringify(ack));
  sock.close();
  // A paciente também entra (senão, depois de 3 minutos, a chamada acaba sem reembolso)
  const psock = ioClient(base, { extraHeaders: { Cookie: bia.cookie }, transports: ['websocket'] });
  const pack = await new Promise((ok) => psock.emit('call:join', { code }, ok));
  assert.equal(pack.role, 'guest', JSON.stringify(pack));
  psock.close();
  clock = Date.parse(at('2030-01-16', '14:05'));
  await G.sweep();
  assert.equal((await bia.get(`/api/agenda/appointments/${a.id}`)).data.status, 'confirmada', 'entrou a tempo: nada de reembolso');
  // O profissional finaliza: consulta concluída na hora, "Chamada finalizada" na conversa e sai das próximas
  const hsock = ioClient(base, { extraHeaders: { Cookie: P.cl.cookie }, transports: ['websocket'] });
  await new Promise((ok) => hsock.emit('call:join', { code }, ok));
  hsock.emit('call:end');
  await new Promise((ok) => setTimeout(ok, 150));
  hsock.close();
  r = await bia.get(`/api/agenda/appointments/${a.id}`);
  assert.equal(r.data.status, 'concluida');
  assert.equal(r.data.call_code, null, 'chamada fechada');
  assert.equal((await msgs(bia, a.conversation_id)).at(-1).event, 'finalizada');
  assert.ok(!(await bia.get('/api/agenda/appointments')).data.items.some((x) => x.id === a.id), 'sai do aviso / próximas');
});

test('regra dos 3 minutos vale para o paciente: não entrou → chamada encerrada, sem reembolso', async () => {
  const { io: ioClient } = require('socket.io-client');
  let r = await bia.post('/api/agenda/book', { professional_id: P.id, start: at('2030-01-23', '14:00'), accept: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const a = r.data;
  await P.cl.post(`/api/agenda/appointments/${a.id}/send-pix`);
  await P.cl.post(`/api/agenda/appointments/${a.id}/manual-result`, { approved: true });
  clock = Date.parse(at('2030-01-23', '13:56'));
  await G.sweep();
  const code = (await bia.get(`/api/agenda/appointments/${a.id}`)).data.call_code;
  assert.ok(code);
  const sock = ioClient(base, { extraHeaders: { Cookie: P.cl.cookie }, transports: ['websocket'] });
  assert.equal((await new Promise((ok) => sock.emit('call:join', { code }, ok))).role, 'host');
  // Finalizar antes de o paciente entrar não fecha a chamada (ele ainda tem os 3 minutos)
  sock.emit('call:end');
  await new Promise((ok) => setTimeout(ok, 150));
  sock.close();
  assert.ok((await bia.get(`/api/agenda/appointments/${a.id}`)).data.call_code, 'continua aberta para o paciente');
  clock = Date.parse(at('2030-01-23', '14:02'));
  await G.sweep();
  assert.equal((await bia.get(`/api/agenda/appointments/${a.id}`)).data.status, 'confirmada', 'ainda dentro dos 3 minutos');
  clock = Date.parse(at('2030-01-23', '14:03'));
  await G.sweep();
  r = await bia.get(`/api/agenda/appointments/${a.id}`);
  assert.equal(r.data.status, 'paciente_ausente');
  assert.equal(r.data.refund_status, null, 'sem reembolso');
  assert.equal(r.data.call_code, null, 'chamada encerrada');
  const m = await msgs(bia, a.conversation_id);
  assert.equal(m.at(-1).event, 'paciente_ausente');
});

test('no site de verdade só vale chave de conta real do Asaas (a de teste não recebe dinheiro)', async () => {
  delete process.env.ALLOW_ASAAS_SANDBOX;
  try {
    const r = await P.cl.post('/api/agenda/asaas', { key: '$aact_hmlg_chave_de_teste_valida_123456' });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /TESTE/);
  } finally { process.env.ALLOW_ASAAS_SANDBOX = '1'; }
});

test('contas de teste: Asaas simulado só para o Profissional Teste; teste só marca com teste', async () => {
  delete process.env.ALLOW_ASAAS_SANDBOX; // como no site de verdade
  try {
    assert.equal((await admin.post('/api/admin/test-accounts')).status, 200);
    const tp = client();
    assert.equal((await tp.post('/api/auth/professional/login', { login: '123456789', password: '123456789' })).status, 200);
    const tpt = client();
    assert.equal((await tpt.post('/api/auth/patient/login', { cpf: '000.000.000-00', password: '1234' })).status, 200);
    // Profissional de verdade não usa o simulado nem a chave de teste
    let r = await P.cl.post('/api/agenda/asaas', { key: 'SIMULADO' });
    assert.equal(r.status, 400);
    r = await P.cl.post('/api/agenda/asaas', { key: '$aact_hmlg_chave_de_teste_valida_123456' });
    assert.equal(r.status, 400);
    // Nem o Profissional Teste consegue conectar o simulado (ou chave de teste) pela tela
    assert.equal((await tp.post('/api/agenda/asaas', { key: 'SIMULADO' })).status, 400);
    assert.equal((await tp.post('/api/agenda/asaas', { key: '$aact_hmlg_chave_de_teste_valida_123456' })).status, 400);
    // O servidor deixa o Profissional Teste pronto (ativo, agenda aberta e Asaas simulado)
    const { db } = require('../server/db');
    db.prepare("UPDATE professionals SET status = 'bloqueado' WHERE code = '123456789'").run(); // estava "desativado"
    assert.equal(require('../server/testAgenda').provision(), true);
    r = await tp.get('/api/agenda/settings');
    assert.equal(r.status, 200, 'conta reativada');
    assert.equal(r.data.payment.env, 'simulado');
    assert.equal(r.data.ready, true, JSON.stringify(r.data.missing));
    assert.equal(r.data.mode, 'auto');
    const tpId = (await tp.get('/api/professional/me')).data.id;
    clock = Date.parse(at('2030-01-21', '09:00'));
    // Paciente de verdade não vê o dia disponível nem marca com a conta de teste (e vice-versa)
    assert.equal((await ana.get(`/api/professionals/${tpId}`)).data.next_available, null);
    assert.equal((await ana.post('/api/agenda/book', { professional_id: tpId, start: at('2030-01-22', '08:00'), accept: true })).status, 403);
    assert.equal((await tpt.post('/api/agenda/book', { professional_id: P.id, start: at('2030-01-22', '08:00'), accept: true })).status, 403);
    assert.ok((await tpt.get(`/api/professionals/${tpId}`)).data.next_available, 'o paciente de teste vê');
    // Paciente Teste marca, "paga" pelo simulado e a consulta é confirmada sozinha
    const first = (await tpt.get(`/api/agenda/pro/${tpId}/day?date=2030-01-22`)).data.slots[0].start;
    r = await tpt.post('/api/agenda/book', { professional_id: tpId, start: first, accept: true });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const a = r.data;
    assert.equal(a.simulated, true);
    assert.ok(a.pix_image && a.pix_payload.startsWith('SIMULADO'));
    assert.equal((await ana.post(`/api/agenda/appointments/${a.id}/simulate-pay`)).status, 403, 'outro paciente não mexe');
    r = await tpt.post(`/api/agenda/appointments/${a.id}/simulate-pay`);
    assert.equal(r.data.status, 'confirmada');
    const m = await msgs(tp, a.conversation_id);
    assert.equal(m.at(-1).event, 'agendada');
    // Cancela e o reembolso simulado sai sozinho
    r = await tpt.post(`/api/agenda/appointments/${a.id}/cancel`, { reason: 'nao_preciso' });
    assert.equal(r.data.status, 'reembolsada');
    // Apagou a conta de teste: o Asaas simulado some junto
    const tpRow = db.prepare("SELECT id FROM professionals WHERE code = '123456789'").get();
    assert.equal((await admin.post(`/api/admin/professionals/${tpRow.id}/delete-test`)).status, 200);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM pro_payment WHERE professional_id = ?').get(tpRow.id).n, 0);
  } finally { process.env.ALLOW_ASAAS_SANDBOX = '1'; }
});

test('conta apagada: consultas futuras são canceladas', async () => {
  const cl = await mkPatient('Caio Some Dias', '274.658.193-00');
  let r = await cl.post('/api/agenda/book', { professional_id: P.id, start: at('2030-01-24', '08:00'), accept: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.id;
  r = await cl.post('/api/patient/delete', { password: 'senha123' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(G.getAppt(id).status, 'cancelada');
  assert.ok((await ana.get(`/api/agenda/pro/${P.id}/day?date=2030-01-24`)).data.slots.some((s) => s.label === '08:00'), 'horário liberado');
});

test('uma consulta por dia por paciente; marcar pelo chat com "Copiar Pix"; cancelar agendamento; secretária sem documentos; filtro de disponibilidade', async () => {
  const duda = await mkPatient('Duda Regra Dias', '390.533.447-05');
  // Marca com P na segunda 28/01 e não consegue outra no mesmo dia (nem com outro profissional)
  let r = await duda.post('/api/agenda/book', { professional_id: P.id, start: at('2030-01-28', '08:00'), accept: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  r = await duda.post('/api/agenda/book', { professional_id: Q.id, start: at('2030-01-28', '14:00'), accept: true });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /uma consulta por dia/);
  assert.equal((await duda.get(`/api/agenda/pro/${Q.id}/day?date=2030-01-28`)).data.slots.length, 0, 'o dia some para ela');
  const month = (await duda.get(`/api/agenda/pro/${Q.id}/month?ym=2030-01`)).data.days;
  assert.ok(month.find((d) => d.date === '2030-01-28').taken, 'calendário mostra que já tem consulta');
  assert.ok((await duda.get(`/api/agenda/pro/${Q.id}/day?date=2030-01-29`)).data.slots.length > 0, 'no dia seguinte pode');
  // Pelo chat: o profissional marca (proposta) e o paciente vê "Copiar Pix" com o valor
  const conv = (await duda.post('/api/chat/conversations', { professional_id: P.id })).data;
  await duda.post(`/api/chat/conversations/${conv.id}/messages`, { body: 'Oi! Quero marcar.' });
  r = await P.cl.post('/api/agenda/propose', { conversation_id: conv.id, start: at('2030-01-28', '15:00') });
  assert.equal(r.status, 409, 'mesmo dia: não');
  assert.match(r.data.error, /Este paciente já tem/);
  const free30 = (await P.cl.get(`/api/agenda/pro/${P.id}/day?date=2030-01-30`)).data.slots;
  r = await P.cl.post('/api/agenda/propose', { conversation_id: conv.id, start: free30[1].start });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const prop = r.data;
  let pv = (await duda.get(`/api/agenda/appointments/${prop.id}`)).data;
  assert.equal(pv.can.copy_pix, true);
  assert.ok(pv.pix_payload && pv.price_cents > 0);
  assert.equal(prop.can.withdraw, true, 'profissional pode cancelar o agendamento antes do pagamento');
  r = await P.cl.post(`/api/agenda/appointments/${prop.id}/withdraw`);
  assert.equal(r.data.status, 'cancelada');
  const m = await msgs(duda, conv.id);
  assert.equal(m.at(-1).event, 'cancelada');
  assert.equal(m.at(-1).extra, 'pro_antes_pagar');
  // Secretária: marca pelo chat, mas não emite documentos
  const creds = (await P.cl.post('/api/professional/secretary')).data;
  const sec = client();
  await sec.post('/api/auth/professional/login', { login: creds.login, password: creds.password });
  r = await sec.post('/api/agenda/propose', { conversation_id: conv.id, start: free30[2].start });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal((await sec.post(`/api/agenda/appointments/${r.data.id}/withdraw`)).status, 200);
  assert.equal((await sec.get(`/api/docs/options/${conv.id}`)).status, 403);
  r = await sec.post('/api/docs', { conversation_id: conv.id, kind: 'encaminhamento' });
  assert.equal(r.status, 403);
  assert.match(r.data.error, /assinatura do profissional/);
  await P.cl.del('/api/professional/secretary');
  // Vitrine: filtro "consulta disponível"
  const ids = async (q) => (await anon.get(`/api/professionals${q}`)).data.items.map((p) => p.id);
  assert.ok((await ids('?disp=7')).includes(P.id));
  const Z = await mkPro('Zeca Sem Agenda', 'zeca.agenda@example.com', '11955556666', 'CRP 06/51009', { pix_key: 'z@pix.com' });
  assert.ok((await ids('')).includes(Z.id));
  assert.ok(!(await ids('?disp=7')).includes(Z.id), 'sem agenda aberta não aparece');
});

test('versão 1.2.1: consulta presencial (confirma a cidade, localização com mapa, sem chamada) e pelo convênio (sem Pix)', async () => {
  const cpfOf = (d) => { const dv = (a) => { const s = a.reduce((x, n, i) => x + n * (a.length + 1 - i), 0); const r = (s * 10) % 11; return r === 10 ? 0 : r; }; d.push(dv(d)); d.push(dv(d)); return d.join(''); };
  const K = await mkPro('Karina Consultorio Reis', 'karina.consultorio@example.com', '11966667777', 'CRP 06/51011',
    { pix_key: 'karina@pix.com', has_clinic: true, maps_url: 'https://www.google.com/maps/place/Campinas/@-22.9056,-47.0608,17z', clinic_name: 'Espaço Acolher', clinic_address: 'Rua das Flores, 100 - Centro', accepts_insurance: true });
  let r = await K.cl.put('/api/agenda/settings', { hours: HOURS, session_minutes: 50, online: true });
  assert.equal(r.data.ready, true);
  const carla = await mkPatient('Carla Presencial Reis', cpfOf([3, 1, 4, 1, 5, 9, 2, 6, 5]));
  r = await carla.get(`/api/agenda/pro/${K.id}/month?ym=2030-02`);
  assert.equal(r.data.presencial.place, 'Campinas - SP');
  assert.equal(r.data.presencial.address, 'Rua das Flores, 100 - Centro');
  assert.equal(r.data.insurance, true);
  const slots = (await carla.get(`/api/agenda/pro/${K.id}/day?date=2030-02-05`)).data.slots;
  // Presencial: precisa confirmar que consegue ir até a cidade do consultório
  r = await carla.post('/api/agenda/book', { professional_id: K.id, start: slots[0].start, accept: true, modality: 'presencial' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /Campinas - SP/);
  r = await carla.post('/api/agenda/book', { professional_id: K.id, start: slots[0].start, accept: true, modality: 'presencial', confirm_place: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.modality, 'presencial');
  assert.equal(r.data.location.name, 'Espaço Acolher');
  const a = r.data;
  // Paga (Pix manual) e o profissional confirma: "Consulta presencial agendada" + a localização
  assert.equal((await K.cl.post(`/api/agenda/appointments/${a.id}/send-pix`)).status, 200);
  r = await K.cl.post(`/api/agenda/appointments/${a.id}/manual-result`, { approved: true });
  assert.equal(r.data.status, 'confirmada');
  let m = await msgs(carla, a.conversation_id);
  const ag = m.findLast((x) => x.kind === 'booking' && x.event === 'agendada');
  const loc = m.at(-1);
  assert.ok(ag && loc.kind === 'location' && loc.id > ag.id, 'agendada e, logo depois, a localização');
  assert.equal(JSON.parse(loc.body).address, 'Rua das Flores, 100 - Centro');
  assert.equal(require('../server/agenda').pushText(`${a.id}|agendada|`).startsWith('Consulta presencial agendada'), true);
  // Não abre chamada nem aplica a regra dos 3 minutos: vira "concluída" depois do fim
  const cur = G.getAppt(a.id);
  const back = clock;
  clock = Date.parse(cur.start_at) + 10 * 60e3;
  await G.sweep();
  assert.equal(G.getAppt(a.id).status, 'confirmada');
  assert.equal(G.getAppt(a.id).call_id, null, 'presencial não tem chamada');
  clock = Date.parse(cur.end_at) + 31 * 60e3;
  await G.sweep();
  assert.equal(G.getAppt(a.id).status, 'confirmada', 'presencial não conclui sozinha: o profissional confirma');
  // Aparece na lista do profissional pedindo "aconteceu?" (o paciente não vê mais)
  let up = (await K.cl.get('/api/agenda/appointments')).data.items.find((x) => x.id === a.id);
  assert.equal(up.can.presence_check, true);
  assert.ok(!(await carla.get('/api/agenda/appointments')).data.items.some((x) => x.id === a.id));
  assert.equal((await carla.post(`/api/agenda/appointments/${a.id}/presencial-result`, { done: true })).status, 403);
  r = await K.cl.post(`/api/agenda/appointments/${a.id}/presencial-result`, { done: true });
  assert.equal(r.data.status, 'concluida');
  m = await msgs(carla, a.conversation_id);
  assert.equal(m.at(-1).event, 'concluida');
  assert.equal((await K.cl.post(`/api/agenda/appointments/${a.id}/presencial-result`, { done: false })).status, 409, 'já respondida');
  clock = back;
  // Profissional marca pelo chat: convênio (sem Pix) já fica agendada; presencial manda a localização
  const conv = a.conversation_id;
  const s2 = (await K.cl.get(`/api/agenda/pro/${K.id}/day?date=2030-02-06&patient_id=${G.getAppt(a.id).patient_id}`)).data.slots;
  r = await K.cl.post('/api/agenda/propose', { conversation_id: conv, start: s2[0].start, billing: 'convenio', modality: 'online' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.status, 'confirmada');
  assert.equal(r.data.billing, 'convenio');
  assert.equal(r.data.price_cents, null);
  // Cancelar pelo convênio: só cancela (não há reembolso)
  r = await carla.post(`/api/agenda/appointments/${r.data.id}/cancel`, { reason: 'horario' });
  assert.equal(r.data.status, 'cancelada');
  const s3 = (await K.cl.get(`/api/agenda/pro/${K.id}/day?date=2030-02-07&patient_id=${G.getAppt(a.id).patient_id}`)).data.slots;
  r = await K.cl.post('/api/agenda/propose', { conversation_id: conv, start: s3[0].start, billing: 'convenio', modality: 'presencial' });
  assert.equal(r.data.status, 'confirmada');
  // Antes do horário não dá para responder; depois, "Não aconteceu" some (e não entra em Meus pacientes)
  const naoId = r.data.id;
  assert.equal((await K.cl.post(`/api/agenda/appointments/${naoId}/presencial-result`, { done: false })).status, 409);
  const keep0 = clock;
  clock = Date.parse(G.getAppt(naoId).start_at) + 5 * 60e3;
  r = await K.cl.post(`/api/agenda/appointments/${naoId}/presencial-result`, { done: false });
  assert.equal(r.data.status, 'nao_realizada');
  assert.ok(!(await K.cl.get('/api/agenda/appointments')).data.items.some((x) => x.id === naoId));
  assert.ok(!(await K.cl.get('/api/agenda/appointments?scope=all')).data.items.some((x) => x.id === naoId));
  clock = keep0;
  m = await msgs(carla, conv);
  assert.equal(m.at(-1).kind, 'location');
  // Presencial pelo Pix: fica esperando o pagamento, como a online
  const s4 = (await K.cl.get(`/api/agenda/pro/${K.id}/day?date=2030-02-08&patient_id=${G.getAppt(a.id).patient_id}`)).data.slots;
  r = await K.cl.post('/api/agenda/propose', { conversation_id: conv, start: s4[0].start, billing: 'pix', modality: 'presencial' });
  assert.equal(r.data.status, 'aguardando_pagamento');
  assert.equal(r.data.modality, 'presencial');
  // Quem não tem consultório / não aceita plano não marca assim
  const convP = (await ana.post('/api/chat/conversations', { professional_id: P.id })).data.id;
  const sp = (await P.cl.get(`/api/agenda/pro/${P.id}/day?date=2030-02-05`)).data.slots;
  r = await P.cl.post('/api/agenda/propose', { conversation_id: convP, start: sp[0].start, modality: 'presencial' });
  assert.equal(r.status, 400);
  r = await P.cl.post('/api/agenda/propose', { conversation_id: convP, start: sp[0].start, billing: 'convenio' });
  assert.equal(r.status, 400);
  r = await ana.post('/api/agenda/book', { professional_id: P.id, start: sp[0].start, accept: true, modality: 'presencial', confirm_place: true });
  assert.equal(r.status, 400, 'paciente não marca presencial com quem não atende presencialmente');
  // Enviar localização pelo botão de funções
  r = await K.cl.post(`/api/chat/conversations/${conv}/location`);
  assert.equal(r.status, 201);
  assert.equal(r.data.kind, 'location');
  assert.equal((await P.cl.post(`/api/chat/conversations/${convP}/location`)).status, 400);
  assert.equal((await carla.post(`/api/chat/conversations/${conv}/location`)).status, 403);
  // Meus pacientes: a consulta presencial feita entra como "presencial"
  const keep = clock;
  clock = Date.parse('2030-02-10T12:00:00.000Z');
  const list = (await K.cl.get('/api/professional/patients?modality=presencial')).data.items;
  clock = keep;
  assert.ok(list.some((p) => p.name === 'Carla Presencial Reis' && p.kind === 'acolia'));
});

test('valor da presencial: o mesmo da online ou diferente; vitrine mostra o menor e o agendamento cobra o da opção', async () => {
  const base = { pix_key: 'v@pix.com', has_clinic: true, maps_url: 'https://www.google.com/maps/place/Campinas/@-22.9056,-47.0608,17z', clinic_name: 'Clínica Valor', clinic_address: 'Av. Brasil, 500', price: '120' };
  // Presencial marcada sem valor: não salva
  let r;
  const V = await mkPro('Vera Valor Dias', 'vera.valor@example.com', '11977778888', 'CRP 06/51012', base);
  r = await V.cl.put('/api/professional/profile', { name: 'Vera Valor Dias', phone: '11977778888', state: 'SP', city: 'Campinas', bio: '', specialties: ['Ansiedade'], ...base, presencial_price: 'diff', price_presencial: '' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /presencial/);
  r = await V.cl.put('/api/professional/profile', { name: 'Vera Valor Dias', phone: '11977778888', state: 'SP', city: 'Campinas', bio: '', specialties: ['Ansiedade'], ...base, presencial_price: 'diff', price_presencial: '200,00' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.price_presencial_cents, 20000);
  assert.equal(r.data.presencial_price, 'diff');
  await V.cl.put('/api/agenda/settings', { hours: HOURS, session_minutes: 50, online: true });
  // Perfil (com conta): os dois valores; vitrine: o menor
  const prof = (await ana.get(`/api/professionals/${V.id}`)).data;
  assert.equal(prof.price_cents, 12000);
  assert.equal(prof.price_presencial_cents, 20000);
  assert.equal(prof.price_min_cents, 12000);
  assert.equal(prof.price_same, false);
  // Agendamento: cobra o valor da opção escolhida
  r = await ana.get(`/api/agenda/pro/${V.id}/month?ym=2030-02`);
  assert.equal(r.data.price_presencial_cents, 20000);
  const sl = (await ana.get(`/api/agenda/pro/${V.id}/day?date=2030-02-12`)).data.slots;
  r = await ana.post('/api/agenda/book', { professional_id: V.id, start: sl[0].start, accept: true, modality: 'presencial', confirm_place: true });
  assert.equal(r.data.price_cents, 20000);
  await ana.post(`/api/agenda/appointments/${r.data.id}/cancel`, {});
  const sl2 = (await ana.get(`/api/agenda/pro/${V.id}/day?date=2030-02-13`)).data.slots;
  r = await ana.post('/api/agenda/book', { professional_id: V.id, start: sl2[0].start, accept: true, modality: 'online' });
  assert.equal(r.data.price_cents, 12000);
  await ana.post(`/api/agenda/appointments/${r.data.id}/cancel`, {});
  // "Mesmo valor": a presencial usa o da online
  r = await V.cl.put('/api/professional/profile', { name: 'Vera Valor Dias', phone: '11977778888', state: 'SP', city: 'Campinas', bio: '', specialties: ['Ansiedade'], ...base, presencial_price: 'same', price_presencial: '200,00' });
  assert.equal(r.data.price_presencial_cents, null);
  const p2 = (await ana.get(`/api/professionals/${V.id}`)).data;
  assert.equal(p2.price_presencial_cents, 12000);
  assert.equal(p2.price_same, true);
});

test('Minha agenda: "Disponível para atendimento presencial" e online, cada um liga/desliga a sua opção', async () => {
  const base = { pix_key: 'w@pix.com', has_clinic: true, maps_url: 'https://www.google.com/maps/place/Campinas/@-22.9056,-47.0608,17z', clinic_name: 'Clínica W', clinic_address: 'Rua W, 10', price: '100' };
  const W = await mkPro('Wanda Duas Opcoes', 'wanda.opcoes@example.com', '11988889999', 'CRP 06/51013', base);
  let r = await W.cl.put('/api/agenda/settings', { hours: HOURS, session_minutes: 50, online: true });
  assert.equal(r.data.presencial_on, true, 'presencial começa ligado para quem tem consultório');
  assert.equal(r.data.has_clinic, true);
  const month = async () => (await ana.get(`/api/agenda/pro/${W.id}/month?ym=2030-03`)).data;
  let m = await month();
  assert.equal(m.online, true);
  assert.ok(m.presencial);
  // Desliga a presencial: só online
  r = await W.cl.put('/api/agenda/settings', { presencial: false });
  assert.equal(r.data.presencial_on, false);
  m = await month();
  assert.ok(m.presencial, 'a opção continua aparecendo (apagada, "Sem agenda")');
  assert.equal(m.presencial_open, false);
  const sl = (await ana.get(`/api/agenda/pro/${W.id}/day?date=2030-03-05`)).data.slots;
  r = await ana.post('/api/agenda/book', { professional_id: W.id, start: sl[0].start, accept: true, modality: 'presencial', confirm_place: true });
  assert.equal(r.status, 400);
  // Só presencial: online desligado
  await W.cl.put('/api/agenda/settings', { presencial: true, online: false });
  m = await month();
  assert.equal(m.online, false);
  assert.equal(m.ready, true, 'a agenda continua aberta pelo presencial');
  assert.equal(m.presencial_open, true);
  r = await ana.post('/api/agenda/book', { professional_id: W.id, start: sl[0].start, accept: true, modality: 'online' });
  assert.equal(r.status, 400);
  // Os dois desligados: sem agenda
  r = await W.cl.put('/api/agenda/settings', { presencial: false });
  assert.equal(r.data.ready, false);
  m = await month();
  assert.equal(m.ready, false);
  assert.deepEqual(m.days, []);
});

test('paciente troca o tipo (online ↔ presencial) no mesmo horário e remarca trocando o tipo; valor diferente não troca; profissional não troca', async () => {
  const cpfOf = (d) => { const dv = (a) => { const s = a.reduce((x, n, i) => x + n * (a.length + 1 - i), 0); const r = (s * 10) % 11; return r === 10 ? 0 : r; }; d.push(dv(d)); d.push(dv(d)); return d.join(''); };
  const clinic = { pix_key: 't@pix.com', has_clinic: true, maps_url: 'https://www.google.com/maps/place/Campinas/@-22.9056,-47.0608,17z', clinic_name: 'Espaço Troca', clinic_address: 'Rua da Troca, 5' };
  const T = await mkPro('Tales Troca Lima', 'tales.troca@example.com', '11955554444', 'CRP 06/51020', clinic);
  await T.cl.put('/api/agenda/settings', { hours: HOURS, session_minutes: 50, online: true });
  const sofia = await mkPatient('Sofia Troca Alves', cpfOf([2, 7, 1, 8, 2, 8, 1, 8, 2]));
  const confirmed = async (pro, pat, date, i = 0, modality = 'online') => {
    const sl = (await pat.get(`/api/agenda/pro/${pro.id}/day?date=${date}`)).data.slots;
    const b = await pat.post('/api/agenda/book', { professional_id: pro.id, start: sl[i].start, accept: true, modality, confirm_place: true });
    assert.equal(b.status, 201, JSON.stringify(b.data));
    await pro.cl.post(`/api/agenda/appointments/${b.data.id}/send-pix`);
    const r = await pro.cl.post(`/api/agenda/appointments/${b.data.id}/manual-result`, { approved: true });
    assert.equal(r.data.status, 'confirmada');
    return r.data;
  };
  const a = await confirmed(T, sofia, '2030-04-02');
  let r = await sofia.get(`/api/agenda/appointments/${a.id}`);
  assert.equal(r.data.can.switch_type, true);
  assert.equal(r.data.switch_location.name, 'Espaço Troca');
  // Profissional (e secretária) não troca o tipo
  assert.equal((await T.cl.post(`/api/agenda/appointments/${a.id}/modality`, { modality: 'presencial', confirm_place: true })).status, 403);
  // Online → presencial: confirma a cidade, mesmo dia e horário, e a localização chega na conversa
  r = await sofia.post(`/api/agenda/appointments/${a.id}/modality`, { modality: 'presencial' });
  assert.equal(r.status, 400);
  r = await sofia.post(`/api/agenda/appointments/${a.id}/modality`, { modality: 'presencial', confirm_place: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.modality, 'presencial');
  assert.equal(r.data.start_at, a.start_at, 'mesmo horário');
  assert.equal(r.data.reschedules, 0, 'trocar o tipo não gasta a remarcação');
  let m = await msgs(sofia, a.conversation_id);
  assert.equal(m.at(-1).kind, 'location');
  assert.ok(m.findLast((x) => x.kind === 'booking' && x.event === 'tipo_trocado'));
  assert.match(G.pushText(`${a.id}|tipo_trocado|online`), /^Consulta trocada para presencial/);
  assert.equal((await sofia.post(`/api/agenda/appointments/${a.id}/modality`, { modality: 'presencial', confirm_place: true })).status, 400, 'já é presencial');
  // Presencial → online
  r = await sofia.post(`/api/agenda/appointments/${a.id}/modality`, { modality: 'online' });
  assert.equal(r.status, 200);
  assert.equal(r.data.modality, 'online');
  // Remarcar para outro dia trocando para presencial
  const sl2 = (await sofia.get(`/api/agenda/pro/${T.id}/day?date=2030-04-03&exclude=${a.id}`)).data.slots;
  r = await sofia.post(`/api/agenda/appointments/${a.id}/reschedule`, { start: sl2[1].start, modality: 'presencial' });
  assert.equal(r.status, 400, 'precisa confirmar a cidade');
  r = await sofia.post(`/api/agenda/appointments/${a.id}/reschedule`, { start: sl2[1].start, modality: 'presencial', confirm_place: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.modality, 'presencial');
  assert.equal(r.data.start_at, sl2[1].start);
  assert.equal(r.data.reschedules, 1);
  m = await msgs(sofia, a.conversation_id);
  assert.equal(m.at(-1).kind, 'location');
  const rem = m.findLast((x) => x.kind === 'booking' && x.event === 'remarcada');
  assert.ok(rem && rem.extra.endsWith(';online'), 'o cartão sabe que era online');
  // Até 30 minutos antes
  const b = await confirmed(T, sofia, '2030-04-08');
  const saved = clock;
  clock = Date.parse(b.start_at) - 20 * 60e3; // faltam 20 min: troca o tipo (até 15), mas não remarca (até 30)
  r = await sofia.get(`/api/agenda/appointments/${b.id}`);
  assert.equal(r.data.can.switch_type, true);
  assert.equal(r.data.can.reschedule, false);
  clock = Date.parse(b.start_at) - 10 * 60e3; // faltam 10 min: não troca mais
  r = await sofia.get(`/api/agenda/appointments/${b.id}`);
  assert.equal(r.data.can.switch_type, false);
  assert.match(r.data.can.switch_note, /15 minutos/);
  assert.equal((await sofia.post(`/api/agenda/appointments/${b.id}/modality`, { modality: 'presencial', confirm_place: true })).status, 403);
  clock = saved;
  // Valor diferente: troca mesmo assim e continua o valor já pago (inclusive consulta marcada antes)
  const D = await mkPro('Dora Dois Valores', 'dora.valores@example.com', '11955553333', 'CRP 06/51021', { ...clinic, presencial_price: 'diff', price_presencial: '220,00' });
  await D.cl.put('/api/agenda/settings', { hours: HOURS, session_minutes: 50, online: true });
  const c = await confirmed(D, sofia, '2030-04-04');
  // O profissional muda o valor e desliga a agenda presencial depois: a consulta já marcada troca do mesmo jeito
  await D.cl.put('/api/agenda/settings', { presencial: false });
  r = await sofia.get(`/api/agenda/appointments/${c.id}`);
  assert.equal(r.data.can.switch_type, true);
  r = await sofia.post(`/api/agenda/appointments/${c.id}/modality`, { modality: 'presencial', confirm_place: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.modality, 'presencial');
  assert.equal(r.data.price_cents, c.price_cents, 'continua o valor já pago');
  const sl3 = (await sofia.get(`/api/agenda/pro/${D.id}/day?date=2030-04-05&exclude=${c.id}`)).data.slots;
  r = await sofia.post(`/api/agenda/appointments/${c.id}/reschedule`, { start: sl3[0].start, modality: 'online' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.modality, 'online');
  // Sem consultório: não vira presencial
  const N = await mkPro('Nina Sem Consultorio', 'nina.semcons@example.com', '11955551111', 'CRP 06/51023', { pix_key: 'n@pix.com' });
  await N.cl.put('/api/agenda/settings', { hours: HOURS, session_minutes: 50, online: true });
  const e = await confirmed(N, sofia, '2030-04-09');
  r = await sofia.get(`/api/agenda/appointments/${e.id}`);
  assert.equal(r.data.can.switch_type, false);
  assert.equal((await sofia.post(`/api/agenda/appointments/${e.id}/modality`, { modality: 'presencial', confirm_place: true })).status, 409);
});

test('"Aceitar mensagens e agendamentos" desligado: sem mensagem nova e sem marcar; agenda guardada; consulta em andamento continua falando', async () => {
  const Z = await mkPro('Zeca Pausa Rocha', 'zeca.pausa@example.com', '11955556666', 'CRP 06/51077', { pix_key: 'zeca@pix.com', session_minutes: 50 });
  assert.equal((await Z.cl.put('/api/agenda/settings', { hours: HOURS, session_minutes: 50, online: true })).status, 200);
  const pz = await mkPatient('Pedro Pausa Lima', nextCpf());
  const pz2 = await mkPatient('Rita Pausa Dias', nextCpf());
  const conv = (await pz.post('/api/chat/conversations', { professional_id: Z.id })).data;
  assert.equal((await pz.post(`/api/chat/conversations/${conv.id}/messages`, { body: 'Oi!' })).status, 201);
  // Desliga
  assert.equal((await Z.cl.post('/api/professional/accepts-messages', { on: false })).status, 200);
  let r = await pz.post(`/api/chat/conversations/${conv.id}/messages`, { body: 'Oi de novo' });
  assert.equal(r.status, 403);
  assert.equal(r.data.paused, true);
  assert.equal((await pz.get(`/api/chat/conversations/${conv.id}`)).data.paused, true, 'a conversa antiga continua aparecendo, sem poder escrever');
  assert.equal((await pz.get(`/api/chat/conversations/${conv.id}/messages`)).status, 200);
  r = await pz2.post('/api/chat/conversations', { professional_id: Z.id });
  assert.equal(r.status, 403, 'conversa nova não abre');
  assert.equal(r.data.paused, true);
  let pub = (await pz2.get(`/api/professionals/${Z.id}`)).data;
  assert.equal(pub.accepts_messages, false, 'o perfil continua aparecendo');
  assert.equal(pub.next_available, null);
  const month = (await pz2.get(`/api/agenda/pro/${Z.id}/month`)).data;
  assert.equal(month.paused, true);
  assert.equal(month.ready, false);
  r = await pz2.post('/api/agenda/book', { professional_id: Z.id, start: G.iso(G.now() + 2 * 86400e3), accept: true });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /não está fazendo agendamentos/);
  // O profissional continua escrevendo
  assert.equal((await Z.cl.post(`/api/chat/conversations/${conv.id}/messages`, { body: 'Estou de férias, volto logo.' })).status, 201);
  // Liga de novo: a agenda volta como estava
  assert.equal((await Z.cl.post('/api/professional/accepts-messages', { on: true })).status, 200);
  pub = (await pz2.get(`/api/professionals/${Z.id}`)).data;
  assert.equal(pub.accepts_messages, true);
  assert.ok(pub.next_available, 'agenda de volta');
  assert.equal((await pz.post(`/api/chat/conversations/${conv.id}/messages`, { body: 'Que bom!' })).status, 201);
  // Consulta em andamento (esperando a chave Pix): mesmo pausado, o paciente continua falando com ele
  const day = (await pz.get(`/api/agenda/pro/${Z.id}/day?date=${pub.next_available.date}`)).data;
  r = await pz.post('/api/agenda/book', { professional_id: Z.id, start: day.slots[0].start, accept: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.status, 'aguardando_pix');
  await Z.cl.post('/api/professional/accepts-messages', { on: false });
  assert.equal((await pz.post(`/api/chat/conversations/${conv.id}/messages`, { body: 'Pode mandar a chave?' })).status, 201);
  await Z.cl.post('/api/professional/accepts-messages', { on: true });
});

test('agenda: dá para marcar no mês atual e nos 3 seguintes; se lotar, abre o mês seguinte', async () => {
  const lastOf = (ym) => { const [y, m] = ym.split('-').map(Number); return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`; };
  const plus = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
  const ym0 = G.localDate(G.now()).slice(0, 7);
  // Um horário só por semana (segunda 09:00), para dar para lotar
  const W = await mkPro('Wanda Lotada Reis', 'wanda.lotada@example.com', '11955557777', 'CRP 06/51078', { pix_key: 'w@pix.com', session_minutes: 50 });
  assert.equal((await W.cl.put('/api/agenda/settings', { hours: [{ dow: 1, start: '09:00', end: '09:50' }], session_minutes: 50, online: true })).status, 200);
  const pw = await mkPatient('Otto Lotado Cruz', nextCpf());
  let info = (await pw.get(`/api/agenda/pro/${W.id}/month`)).data;
  assert.equal(info.max_date, lastOf(plus(ym0, 3)), 'mês atual + 3');
  // Lota todas as segundas até lá
  for (let i = 0; i < 30; i++) {
    const nx = (await pw.get(`/api/agenda/pro/${W.id}/next`)).data.next;
    if (!nx || nx.date > lastOf(plus(ym0, 3))) break;
    const d = (await pw.get(`/api/agenda/pro/${W.id}/day?date=${nx.date}`)).data;
    const b = await pw.post('/api/agenda/book', { professional_id: W.id, start: d.slots[0].start, accept: true });
    assert.equal(b.status, 201, JSON.stringify(b.data));
  }
  info = (await pw.get(`/api/agenda/pro/${W.id}/month`)).data;
  assert.equal(info.max_date, lastOf(plus(ym0, 4)), 'lotou: abre o mês seguinte');
  const nx = (await pw.get(`/api/agenda/pro/${W.id}/next`)).data.next;
  assert.ok(nx && nx.date.startsWith(plus(ym0, 4)), 'o próximo horário livre é no mês que abriu');
});

test('lembretes: 1 dia antes (se marcou antes) e 1 hora antes, para o paciente e o profissional, uma vez só', async () => {
  // Lembretes saem só pela notificação do app: guarda em vez de mandar
  const push = require('../server/push');
  const realNotify = push.notify;
  const sent = [];
  push.notify = (role, id, p) => { sent.push({ role, id, ...p }); };
  const L = await mkPro('Laura Lembra Melo', 'laura.lembra@example.com', '11955558888', 'CRP 06/51079', { pix_key: 'l@pix.com', session_minutes: 50 });
  assert.equal((await L.cl.put('/api/agenda/settings', { hours: HOURS, session_minutes: 50, online: true })).status, 200);
  const pl = await mkPatient('Lucas Lembra Rocha', nextCpf());
  // Marca com dias de antecedência
  const nx = (await pl.get(`/api/agenda/pro/${L.id}/next`)).data.next;
  let date = nx.date;
  for (let i = 0; i < 10 && (Date.parse(G.iso(G.fromLocal(date, 0))) - G.now()) < 3 * 86400e3; i++) date = G.addDays(date, 1);
  let sl = (await pl.get(`/api/agenda/pro/${L.id}/day?date=${date}`)).data.slots;
  for (let i = 0; i < 10 && !sl.length; i++) { date = G.addDays(date, 1); sl = (await pl.get(`/api/agenda/pro/${L.id}/day?date=${date}`)).data.slots; }
  const b = await pl.post('/api/agenda/book', { professional_id: L.id, start: sl[0].start, accept: true });
  assert.equal(b.status, 201, JSON.stringify(b.data));
  await L.cl.post(`/api/agenda/appointments/${b.data.id}/send-pix`);
  assert.equal((await L.cl.post(`/api/agenda/appointments/${b.data.id}/manual-result`, { approved: true })).data.status, 'confirmada');
  const start = Date.parse(sl[0].start);
  const mine = () => sent.filter((m) => /Lucas|Laura/.test(m.body) && /^(Lembrete|Envie um lembrete)/.test(m.title));
  sent.length = 0;
  // 1 dia antes
  clock = start - 24 * 60 * 60e3 + 60e3;
  await G.sweep(); await G.sweep();
  let m = mine();
  assert.equal(m.length, 2, 'paciente e profissional, uma vez só');
  assert.ok(m.some((x) => x.role === 'patient' && /^Você tem uma consulta online com Laura Lembra Melo amanhã/.test(x.body)));
  assert.ok(m.some((x) => x.role === 'professional' && x.id === L.id && /paciente Lucas Lembra Rocha amanhã/.test(x.body)));
  // Versão 3.7: o aviso do profissional chama para mandar o lembrete no WhatsApp (abre a consulta no painel)
  assert.ok(m.some((x) => x.role === 'professional' && x.title === 'Envie um lembrete para Lucas' && /WhatsApp/.test(x.body) && x.url === `/painel#agenda/lembrete/${b.data.id}`));
  // 1 hora antes
  sent.length = 0;
  clock = start - 59 * 60e3;
  await G.sweep(); await G.sweep();
  m = mine();
  assert.equal(m.length, 2);
  assert.ok(m.every((x) => /daqui a 1 hora, hoje às/.test(x.body)));
  // Marcou em cima da hora (menos de 1 hora antes): sem lembrete
  sent.length = 0;
  const pl2 = await mkPatient('Rui Cima Hora', nextCpf());
  const sl2 = (await pl2.get(`/api/agenda/pro/${L.id}/day?date=${G.localDate(G.now())}`)).data.slots;
  if (sl2.length && Date.parse(sl2[0].start) - G.now() < 60 * 60e3) {
    const b2 = await pl2.post('/api/agenda/book', { professional_id: L.id, start: sl2[0].start, accept: true });
    await L.cl.post(`/api/agenda/appointments/${b2.data.id}/send-pix`);
    await L.cl.post(`/api/agenda/appointments/${b2.data.id}/manual-result`, { approved: true });
    await G.sweep();
    assert.equal(sent.filter((x) => /^Lembrete/.test(x.title) && /Rui/.test(x.body)).length, 0);
  }
  push.notify = realNotify;
});

test('financeiro: recebido, a confirmar, reembolsado e não reembolsado; total; lançamento manual; tirar da lista', async () => {
  const { db } = require('../server/db');
  const F = await mkPro('Fabio Financas Lima', 'fabio.fin@example.com', '11955559999', 'CRP 06/51080', { pix_key: 'f@pix.com', session_minutes: 50 });
  assert.equal((await F.cl.put('/api/agenda/settings', { hours: HOURS, session_minutes: 50, online: true })).status, 200);
  const ids = [];
  let date = (await (await mkPatient('Paciente Um Fin', nextCpf())).get(`/api/agenda/pro/${F.id}/next`)).data.next.date;
  for (let i = 0; i < 4; i++) {
    const pt = await mkPatient(`Paciente Fin ${['Ana', 'Bia', 'Cau', 'Dri'][i]}`, nextCpf());
    let sl = (await pt.get(`/api/agenda/pro/${F.id}/day?date=${date}`)).data.slots;
    while (!sl.length) { date = G.addDays(date, 1); sl = (await pt.get(`/api/agenda/pro/${F.id}/day?date=${date}`)).data.slots; }
    const b = await pt.post('/api/agenda/book', { professional_id: F.id, start: sl[0].start, accept: true });
    assert.equal(b.status, 201, JSON.stringify(b.data));
    await F.cl.post(`/api/agenda/appointments/${b.data.id}/send-pix`);
    assert.equal((await F.cl.post(`/api/agenda/appointments/${b.data.id}/manual-result`, { approved: true })).data.status, 'confirmada');
    ids.push(b.data.id);
  }
  // 150 cada: concluída (recebido), reembolsada, paciente faltou (não reembolsado) e uma ainda marcada (a confirmar)
  db.prepare("UPDATE appointments SET status = 'concluida' WHERE id = ?").run(ids[0]);
  db.prepare("UPDATE appointments SET status = 'reembolsada' WHERE id = ?").run(ids[1]);
  db.prepare("UPDATE appointments SET status = 'paciente_ausente' WHERE id = ?").run(ids[2]);
  const from = G.localDate(G.now()); const to = G.addDays(from, 200);
  let d = (await F.cl.get(`/api/professional/finance?from=${from}&to=${to}`)).data;
  assert.equal(d.period.recebido_cents, 15000);
  assert.equal(d.period.reembolsado_cents, 15000);
  assert.equal(d.period.nao_reembolsado_cents, 15000);
  assert.equal(d.period.a_confirmar_cents, 15000);
  assert.equal(d.period.total_cents, 30000, 'recebido + não reembolsado (sem reembolsado nem a confirmar)');
  assert.equal(d.period.reembolsos, 1);
  // Lançamento manual
  assert.equal((await F.cl.post('/api/professional/finance/manual', { name: 'Fora Da Acolia', date: from, amount: '200,00' })).status, 201);
  assert.equal((await F.cl.post('/api/professional/finance/manual', { name: 'Sem Valor', date: from, amount: '' })).status, 400);
  d = (await F.cl.get(`/api/professional/finance?from=${from}&to=${to}`)).data;
  assert.equal(d.period.total_cents, 50000);
  const man = d.items.find((e) => e.kind === 'manual');
  assert.equal(man.state, 'recebido');
  // Registrar o lançamento à mão como reembolsado (sai do total) e como não reembolsado (volta)
  const manId = man.key.slice(1);
  assert.equal((await F.cl.post(`/api/professional/finance/manual/${manId}/state`, { state: 'reembolsado' })).status, 200);
  d = (await F.cl.get(`/api/professional/finance?from=${from}&to=${to}`)).data;
  assert.equal(d.period.total_cents, 30000);
  assert.equal((await F.cl.post(`/api/professional/finance/manual/${manId}/state`, { state: 'xx' })).status, 400);
  assert.equal((await F.cl.post(`/api/professional/finance/manual/${manId}/state`, { state: 'nao_reembolsado' })).status, 200);
  assert.equal((await F.cl.post('/api/professional/finance/manual', { name: 'Devolvido', date: from, amount: '50', state: 'reembolsado' })).status, 201);
  d = (await F.cl.get(`/api/professional/finance?from=${from}&to=${to}`)).data;
  assert.equal(d.period.total_cents, 50000);
  await F.cl.post('/api/professional/finance/remove', { key: d.items.find((e) => e.name === 'Devolvido').key });
  // PDF com o mesmo filtro
  const pdf = await fetch(`${base}/api/professional/finance/report.pdf?from=${from}&to=${to}`, { headers: { Cookie: F.cl.cookie } });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  const pdfText = Buffer.from(await pdf.arrayBuffer()).toString('latin1');
  assert.ok(pdfText.startsWith('%PDF') && pdfText.includes('Lan\xe7ado \xe0 m\xe3o') && pdfText.includes('Fora Da Acolia'));
  assert.equal((await fetch(`${base}/api/professional/finance/report.pdf`)).status, 401, 'sem login não baixa');
  // Tirar da lista: o manual some; o da Acolia some só do financeiro
  assert.equal((await F.cl.post('/api/professional/finance/remove', { key: man.key })).status, 200);
  assert.equal((await F.cl.post('/api/professional/finance/remove', { key: `a${ids[2]}` })).status, 200);
  d = (await F.cl.get(`/api/professional/finance?from=${from}&to=${to}`)).data;
  assert.equal(d.period.total_cents, 15000);
  assert.equal(db.prepare('SELECT status FROM appointments WHERE id = ?').get(ids[2]).status, 'paciente_ausente', 'a consulta não muda');
  // Por mês e o total desde o início
  const ym = G.localDate(G.ms(db.prepare('SELECT start_at FROM appointments WHERE id = ?').get(ids[0]).start_at)).slice(0, 7);
  d = (await F.cl.get(`/api/professional/finance?ym=${ym}`)).data;
  assert.equal(d.ym, ym);
  assert.ok(d.all_time.total_cents >= 15000);
  // Outro profissional não mexe
  assert.equal((await P.cl.post('/api/professional/finance/remove', { key: `a${ids[0]}` })).status, 404);
});

test('link do profissional: visitante cria a conta pelo link → o profissional recebe o aviso e pode mandar mensagem', async () => {
  const slug = (await P.cl.get('/api/professional/me')).data.slug;
  assert.ok(slug);
  // Cadastro sem link: ninguém é avisado
  const semLink = client();
  assert.equal((await semLink.post('/api/auth/patient/register', { name: 'Caio Sem Link', cpf: nextCpf(), state: 'SP', city: 'Campinas', birth_date: '1991-02-03', password: 'senha123', ref: '/app' })).status, 201);
  const before = (await P.cl.get('/api/chat/conversations')).data.items.length;
  // Pelo link do profissional
  const lia = client();
  const r = await lia.post('/api/auth/patient/register', { name: 'Lia Pelo Link', cpf: nextCpf(), state: 'SP', city: 'Campinas', birth_date: '1992-03-04', password: 'senha123', ref: `/${slug}` });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const list = (await P.cl.get('/api/chat/conversations')).data.items;
  assert.equal(list.length, before + 1);
  const c = list.find((x) => x.peer.name === 'Lia Pelo Link');
  assert.ok(c, 'a conversa aparece para o profissional');
  assert.equal(c.unread, 1);
  assert.equal(c.last_message.kind, 'notice');
  assert.match(c.last_message.body, /Lia Pelo Link criou uma conta na Acolia pelo seu link/);
  // O paciente não vê o aviso (nem a conversa vazia)
  assert.equal((await lia.get('/api/chat/conversations')).data.items.length, 0);
  // O profissional manda mensagem primeiro
  const m = await P.cl.post(`/api/chat/conversations/${c.id}/messages`, { body: 'Olá, Lia! Vi que você criou a sua conta. Posso ajudar?' });
  assert.equal(m.status, 201, JSON.stringify(m.data));
  const mine = (await lia.get('/api/chat/conversations')).data.items;
  assert.equal(mine.length, 1);
  const seen = await msgs(lia, mine[0].id);
  assert.deepEqual(seen.map((x) => x.kind), ['text'], 'o aviso é só do profissional');
  // Também pelo endereço antigo (profissional.html?id=)
  const leo = client();
  await leo.post('/api/auth/patient/register', { name: 'Leo Link Antigo', cpf: nextCpf(), state: 'SP', city: 'Campinas', birth_date: '1993-04-05', password: 'senha123', ref: `/profissional.html?id=${P.id}` });
  assert.ok((await P.cl.get('/api/chat/conversations')).data.items.some((x) => x.peer.name === 'Leo Link Antigo'));
});

test('Ver dados do paciente: só dos pacientes dele (link, conversa ou consulta) e depois de assinar o termo de sigilo', async () => {
  const list = (await P.cl.get('/api/chat/conversations')).data.items;
  const lia = list.find((x) => x.peer.name === 'Lia Pelo Link').peer.id;
  const anaId = list.find((x) => x.peer.name === 'Ana Lima Castro')?.peer.id;
  const { db } = require('../server/db');
  const caio = db.prepare("SELECT id FROM patients WHERE name = 'Caio Sem Link'").get().id;
  // Antes do termo: não vê
  let r = await P.cl.get(`/api/professional/patient-data/${lia}`);
  assert.equal(r.status, 428);
  assert.equal(r.data.needs_terms, true);
  const t = (await P.cl.get('/api/professional/patient-data/terms')).data;
  assert.equal(t.accepted, null);
  assert.ok(t.sections.some((s) => /art\. 154/.test(s.title)));
  assert.equal((await P.cl.post('/api/professional/patient-data/terms', { accept: true, version: t.version, name: 'Outro Nome' })).status, 400, 'nome diferente');
  assert.equal((await P.cl.post('/api/professional/patient-data/terms', { accept: false, version: t.version, name: t.full_name })).status, 400, 'sem marcar');
  r = await P.cl.post('/api/professional/patient-data/terms', { accept: true, version: t.version, name: t.full_name });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  // Paciente que veio pelo link
  r = await P.cl.get(`/api/professional/patient-data/${lia}`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.name, 'Lia Pelo Link');
  assert.match(r.data.cpf, /^\d{3}\.\d{3}\.\d{3}-\d{2}$/);
  assert.equal(r.data.birth_date, '1992-03-04');
  assert.ok(r.data.via.includes('Criou a conta pelo seu link'));
  assert.equal(r.data.phone, undefined, 'WhatsApp nunca aparece');
  assert.equal(r.data.email, undefined);
  // Paciente que marcou consulta com ele
  if (anaId) assert.equal((await P.cl.get(`/api/professional/patient-data/${anaId}`)).status, 200);
  // Paciente que não é dele: não vê
  assert.equal((await P.cl.get(`/api/professional/patient-data/${caio}`)).status, 404);
  // Fica registrado
  assert.ok(db.prepare('SELECT COUNT(*) n FROM patient_data_access WHERE professional_id = ?').get(P.id).n >= 1);
  // Paciente não usa
  assert.notEqual((await ana.get(`/api/professional/patient-data/${lia}`)).status, 200);
});

test('portais: Nutri e Fisio funcionam como o Psi (agenda, consulta no mesmo dia em portais diferentes, sem horários cruzados)', async () => {
  await admin.post('/api/auth/admin/login', { username: 'admin', password: 'senha-admin-123' });
  const mk = async (portal, profession, registry, name, email, phone) => {
    const r = await admin.post('/api/admin/professionals', { portal, name, profession, registry, email, phone, state: 'SP', city: 'Campinas', specialties: [portal === 'nutri' ? 'Emagrecimento' : 'Ansiedade'] });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const cl = client();
    await cl.post('/api/auth/professional/login', { login: r.data.code, password: r.data.password });
    const prof = await cl.put('/api/professional/profile', { name, phone, state: 'SP', city: 'Campinas', bio: '', price: '180', specialties: [portal === 'nutri' ? 'Emagrecimento' : 'Ansiedade'] });
    assert.equal(prof.status, 200, JSON.stringify(prof.data));
    assert.equal((await cl.put('/api/agenda/settings', { hours: HOURS, session_minutes: 50, online: true, pix_key: `${email}` })).status, 200);
    return { cl, id: r.data.id };
  };
  const N = await mk('nutri', 'Nutricionista', 'CRN-3 12345', 'Nina Nutri Souza', 'nina.nutri@example.com', '11933330001');
  const S = await mk('psi', 'Psicólogo(a)', 'CRP 06/51077', 'Sara Psi Lima', 'sara.psi@example.com', '11933330002');
  assert.equal((await N.cl.get('/api/auth/me')).data.user.portal, 'nutri');
  const pat = await mkPatient('Paula Portais Dias', nextCpf());
  const day = '2030-03-12';
  // Psi às 08:00
  let r = await pat.post('/api/agenda/book', { professional_id: S.id, start: at(day, '08:00'), accept: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  // Outro psicólogo no mesmo dia: continua proibido (uma por dia no portal)
  r = await pat.post('/api/agenda/book', { professional_id: P.id, start: at(day, '14:00'), accept: true });
  assert.equal(r.status, 409);
  // Nutricionista no mesmo horário: proibido (horários cruzados)
  r = await pat.post('/api/agenda/book', { professional_id: N.id, start: at(day, '08:00'), accept: true });
  assert.equal(r.status, 409);
  // Nutricionista no mesmo dia, outro horário: pode (cada portal tem a sua regra de uma por dia)
  r = await pat.post('/api/agenda/book', { professional_id: N.id, start: at(day, '14:00'), accept: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  // Os dias do mês do nutricionista não aparecem como "ocupados" por causa do psicólogo
  const month = (await pat.get(`/api/agenda/pro/${N.id}/month?ym=2030-03`)).data;
  assert.ok(!(month.days.find((d) => d.date === day) || {}).taken || (month.days.find((d) => d.date === day).taken.with || '').includes('Nina'));
  // O nutricionista vê a consulta dele e conversa com o paciente (igual ao Psi)
  const appts = (await N.cl.get('/api/agenda/appointments')).data;
  assert.ok(JSON.stringify(appts).includes('Paula Portais Dias'));
  // Documentos do nutricionista: declaração e encaminhamento (sem atestado nem receita)
  const { allowedKinds } = require('../server/routes/docs');
  assert.deepEqual(allowedKinds('Nutricionista'), ['declaracao', 'encaminhamento']);
});

test('planos (Nutri e Fisio): plano alimentar com lista de compras, plano de exercícios com "Fiz hoje", evolução; Psi e secretária não montam', async () => {
  await admin.post('/api/auth/admin/login', { username: 'admin', password: 'senha-admin-123' });
  const mk = async (portal, profession, registry, name, email, phone) => {
    const r = await admin.post('/api/admin/professionals', { portal, name, profession, registry, email, phone, state: 'SP', city: 'Campinas', specialties: [portal === 'fisio' ? 'Dor lombar' : 'Emagrecimento'] });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const cl = client();
    await cl.post('/api/auth/professional/login', { login: r.data.code, password: r.data.password });
    return { cl, id: r.data.id };
  };
  const N = await mk('nutri', 'Nutricionista', 'CRN-3 22334', 'Nara Plano Lima', 'nara.plano@example.com', '11944440001');
  const F = await mk('fisio', 'Fisioterapeuta', 'CREFITO-3/223344', 'Fabio Plano Reis', 'fabio.plano@example.com', '11944440002');
  const pat = await mkPatient('Pedro Planos Costa', nextCpf());
  const conv = async (pro) => {
    const c = (await pat.post('/api/chat/conversations', { professional_id: pro.id })).data;
    await pat.post(`/api/chat/conversations/${c.id}/messages`, { body: 'Oi!' });
    return c.id;
  };
  const cn = await conv(N);
  const cf = await conv(F);
  // Nutri: plano alimentar
  let info = (await N.cl.get(`/api/plans/conversation/${cn}`)).data;
  assert.equal(info.can.kind, 'alimentar');
  assert.equal((await N.cl.post('/api/plans', { conversation_id: cn, data: { meals: [] } })).status, 400);
  let r = await N.cl.post('/api/plans', { conversation_id: cn, data: { meals: [{ name: 'Café da manhã', time: '07:00', items: [{ food: 'Pão integral', qty: '2 fatias', subs: 'tapioca' }, { food: 'Ovo', qty: '2' }] }, { name: 'Almoço', items: [{ food: 'Arroz', qty: '4 colheres' }, { food: 'ovo', qty: '1' }] }], water: '2 litros' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const planN = r.data.plan;
  assert.deepEqual(planN.shopping.map((s) => s.food), ['Pão integral', 'Ovo', 'Arroz']); // sem repetir
  const msgsN = (await pat.get(`/api/chat/conversations/${cn}/messages`)).data.items;
  assert.ok(msgsN.some((m) => m.kind === 'plan'));
  r = await pat.post(`/api/plans/${planN.id}/check`, { item: 1 });
  assert.equal(r.data.shopping[1].done, true);
  // Fisio: exercícios e "Fiz hoje"
  info = (await F.cl.get(`/api/plans/conversation/${cf}`)).data;
  assert.equal(info.can.kind, 'exercicios');
  // Vídeo: só link do YouTube
  r = await F.cl.post('/api/plans', { conversation_id: cf, data: { items: [{ name: 'Ponte de glúteo', times: '2 vezes ao dia', video: 'javascript:alert(1)' }] } });
  assert.equal(r.status, 400);
  assert.equal((await F.cl.post('/api/plans', { conversation_id: cf, data: { items: [{ name: 'Ponte', video: 'https://vimeo.com/123' }] } })).status, 400);
  r = await F.cl.post('/api/plans', { conversation_id: cf, data: { items: [{ name: 'Ponte de glúteo', times: '2 vezes ao dia', reps: '12', video: 'youtu.be/abc123' }], freq: '3x por semana' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.plan.data.items[0].video, 'https://youtu.be/abc123');
  assert.equal(r.data.plan.data.items[0].times, '2 vezes ao dia');
  r = await pat.post(`/api/plans/${r.data.plan.id}/check`, {});
  assert.equal(r.data.done_today, true);
  assert.equal(r.data.days.filter((d) => d.done).length, 1);
  // Evolução
  assert.equal((await N.cl.post('/api/plans/evolution', { conversation_id: cn })).status, 400);
  assert.equal((await N.cl.post('/api/plans/evolution', { conversation_id: cn, weight: '82,5', waist: '95' })).status, 201);
  assert.equal((await F.cl.post('/api/plans/evolution', { conversation_id: cf, pain: 7 })).status, 201);
  const mine = (await pat.get('/api/plans/mine')).data;
  assert.equal(mine.plans.length, 2);
  assert.equal(mine.evolution.length, 2);
  assert.ok(mine.evolution.some((e) => e.evo === 'nutri' && e.items[0].weight === 82.5));
  // Outro paciente não vê; Psi não monta
  const other = await mkPatient('Olga Outra Silva', nextCpf());
  assert.equal((await other.get(`/api/plans/${planN.id}`)).status, 404);
  assert.equal((await P.cl.get('/api/plans/templates')).status, 200);
  assert.equal((await N.cl.get('/api/plans/templates')).data.items.length, 1);
  const cp = (await other.post('/api/chat/conversations', { professional_id: P.id })).data;
  await other.post(`/api/chat/conversations/${cp.id}/messages`, { body: 'Oi' });
  assert.equal((await P.cl.post('/api/plans', { conversation_id: cp.id, data: { items: [{ name: 'x' }] } })).status, 403);
});

test('atendimento em grupo (só Acolia Fisio): até 10 pacientes no horário, uma chamada, o profissional vê todos e cada paciente só o profissional', async () => {
  const { io: ioClient } = require('socket.io-client');
  await admin.post('/api/auth/admin/login', { username: 'admin', password: 'senha-admin-123' });
  clock = Date.parse(at('2030-03-25', '09:00'));
  const mk = async (portal, profession, registry, name, email, phone) => {
    const r = await admin.post('/api/admin/professionals', { portal, name, profession, registry, email, phone, state: 'SP', city: 'Campinas', specialties: [portal === 'fisio' ? 'Pilates solo' : 'Emagrecimento'] });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const cl = client();
    await cl.post('/api/auth/professional/login', { login: r.data.code, password: r.data.password });
    await cl.put('/api/professional/profile', { name, phone, state: 'SP', city: 'Campinas', bio: '', price: '90', specialties: [portal === 'fisio' ? 'Pilates solo' : 'Emagrecimento'] });
    return { cl, id: r.data.id };
  };
  const F = await mk('fisio', 'Fisioterapeuta', 'CREFITO-3/123456-F', 'Flávia Pilates Rocha', 'flavia.grupo@example.com', '11944440001');
  const N = await mk('nutri', 'Nutricionista', 'CRN-3 54321', 'Nara Nutri Melo', 'nara.grupo@example.com', '11944440002');
  // Fisio marca o horário das 18:00 de segunda em grupo; o das 19:00 continua individual
  let s = await F.cl.put('/api/agenda/settings', { starts: { 1: ['18:00', '19:00'] }, group_starts: { 1: ['18:00'] }, session_minutes: 50, online: true, pix_key: 'flavia@pix.com' });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.equal(s.data.group_allowed, true);
  assert.deepEqual(s.data.group_starts, { 1: ['18:00'] });
  assert.equal(s.data.group_max, 10);
  // Nutri não tem atendimento em grupo (o pedido é ignorado)
  s = await N.cl.put('/api/agenda/settings', { starts: { 1: ['18:00'] }, group_starts: { 1: ['18:00'] }, session_minutes: 50, online: true, pix_key: 'nara@pix.com' });
  assert.equal(s.data.group_allowed, false);
  assert.deepEqual(s.data.group_starts, {});

  const day = '2030-04-01';
  const pats = [];
  for (let i = 0; i < 11; i++) pats.push(await mkPatient(`Paciente Grupo ${String.fromCharCode(65 + i)} Silva`, nextCpf()));
  const appts = [];
  for (let i = 0; i < 10; i++) {
    const r = await pats[i].post('/api/agenda/book', { professional_id: F.id, start: at(day, '18:00'), accept: true });
    assert.equal(r.status, 201, `paciente ${i + 1}: ${JSON.stringify(r.data)}`);
    await F.cl.post(`/api/agenda/appointments/${r.data.id}/send-pix`);
    assert.equal((await F.cl.post(`/api/agenda/appointments/${r.data.id}/manual-result`, { approved: true })).status, 200);
    appts.push(r.data);
  }
  // O paciente não vê que é em grupo nem quantas vagas têm; o profissional vê
  const seen = (await pats[10].get(`/api/agenda/pro/${F.id}/day?date=${day}`)).data.slots;
  assert.ok(!seen.some((x) => x.label === '18:00'), '10 vagas preenchidas: o horário fechou');
  assert.ok(seen.every((x) => !('group' in x)));
  const r11 = await pats[10].post('/api/agenda/book', { professional_id: F.id, start: at(day, '18:00'), accept: true });
  assert.equal(r11.status, 409, 'o 11º não entra');
  // O horário individual continua normal: um paciente fecha o horário
  assert.equal((await pats[10].post('/api/agenda/book', { professional_id: F.id, start: at(day, '19:00'), accept: true })).status, 201);
  const pv = (await F.cl.get(`/api/agenda/pro/${F.id}/day?date=2030-04-08`)).data.slots.find((x) => x.label === '18:00');
  assert.deepEqual(pv.group, { taken: 0, max: 10 }, 'o profissional vê as vagas');
  // O profissional escolhe quantas vagas cada horário em grupo tem (de 2 a 10)
  assert.equal((await F.cl.put('/api/agenda/settings', { group_size: 11 })).status, 400);
  assert.equal((await F.cl.put('/api/agenda/settings', { group_size: 1 })).status, 400);
  assert.equal((await F.cl.put('/api/agenda/settings', { group_size: 3 })).data.group_max, 3);
  const day2 = '2030-04-08';
  for (let i = 0; i < 3; i++) {
    const r = await pats[i].post('/api/agenda/book', { professional_id: F.id, start: at(day2, '18:00'), accept: true });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    await F.cl.post(`/api/agenda/appointments/${r.data.id}/send-pix`);
    await F.cl.post(`/api/agenda/appointments/${r.data.id}/manual-result`, { approved: true });
  }
  assert.equal((await pats[3].post('/api/agenda/book', { professional_id: F.id, start: at(day2, '18:00'), accept: true })).status, 409, 'com 3 vagas, o 4º não entra');
  await F.cl.put('/api/agenda/settings', { group_size: 10 });

  // Chamada: uma só para o horário, um código para cada paciente
  clock = Date.parse(at(day, '17:56'));
  await G.sweep();
  const views = await Promise.all(appts.map((a, i) => pats[i].get(`/api/agenda/appointments/${a.id}`)));
  const codes = views.map((v) => v.data.call_code);
  assert.equal(new Set(codes).size, 10, 'cada paciente tem o seu código');
  const { db } = require('../server/db');
  assert.equal(new Set(appts.map((a) => db.prepare('SELECT call_id FROM appointments WHERE id = ?').get(a.id).call_id)).size, 1, 'uma chamada só');
  // O paciente não fica sabendo que é em grupo
  const res = (await pats[0].post('/api/calls/resolve', { code: codes[0] })).data;
  assert.equal(res.role, 'guest');
  assert.equal(res.call.group, undefined);
  assert.equal((await F.cl.post('/api/calls/resolve', { code: codes[0] })).data.call.group, true);

  const conn = (cl) => ioClient(base, { extraHeaders: { Cookie: cl.cookie }, transports: ['websocket'] });
  const host = conn(F.cl);
  const joined = [];
  host.on('call:guest-joined', (g) => joined.push(g));
  const hack = await new Promise((ok) => host.emit('call:join', { code: codes[3] }, ok));
  assert.equal(hack.role, 'host');
  assert.equal(hack.group, true);
  const ga = conn(pats[0]);
  const gb = conn(pats[1]);
  assert.equal((await new Promise((ok) => ga.emit('call:join', { code: codes[0] }, ok))).role, 'guest');
  assert.equal((await new Promise((ok) => gb.emit('call:join', { code: codes[1] }, ok))).role, 'guest');
  await new Promise((ok) => setTimeout(ok, 100));
  assert.deepEqual(joined.map((g) => g.label).sort(), ['Paciente Grupo A Silva', 'Paciente Grupo B Silva']);
  const gidA = joined.find((g) => g.label.includes(' A ')).gid;
  // Paciente → só o profissional; profissional → só o paciente indicado
  const gotHost = []; const gotA = []; const gotB = [];
  host.on('call:signal', (p) => gotHost.push(p));
  ga.on('call:signal', (p) => gotA.push(p));
  gb.on('call:signal', (p) => gotB.push(p));
  ga.emit('call:signal', { description: { type: 'answer', sdp: 'a' } });
  host.emit('call:signal', { to: gidA, description: { type: 'offer', sdp: 'h' } });
  await new Promise((ok) => setTimeout(ok, 150));
  assert.equal(gotHost.length, 1);
  assert.equal(gotHost[0].from, gidA);
  assert.equal(gotA.length, 1);
  assert.equal(gotA[0].to, undefined);
  assert.equal(gotB.length, 0, 'o outro paciente não recebe nada');
  // Quem não entrou em 3 minutos fica como ausente; a chamada continua para os outros
  clock = Date.parse(at(day, '18:03'));
  await G.sweep();
  const st = async (i) => (await pats[i].get(`/api/agenda/appointments/${appts[i].id}`)).data;
  assert.equal((await st(0)).status, 'confirmada');
  assert.equal((await st(5)).status, 'paciente_ausente');
  assert.ok((await st(1)).call_code, 'a chamada continua aberta');
  // O profissional finaliza: concluída para quem entrou
  host.emit('call:end');
  await new Promise((ok) => setTimeout(ok, 150));
  [host, ga, gb].forEach((x) => x.close());
  assert.equal((await st(0)).status, 'concluida');
  assert.equal((await st(1)).status, 'concluida');
  assert.equal((await st(0)).call_code, null);
});

test('pacote mensal (qualquer profissional que quiser): profissional cria, paciente compra, profissional confirma o Pix, sessões por semana sem pagar; login pelo CPF', async () => {
  await admin.post('/api/auth/admin/login', { username: 'admin', password: 'senha-admin-123' });
  clock = Date.parse(at('2030-05-06', '09:00')); // segunda-feira
  const cpf = nextCpf();
  const r = await admin.post('/api/admin/professionals', { portal: 'fisio', name: 'Paulo Pacote Ramos', profession: 'Fisioterapeuta', registry: 'CREFITO-3/654321-F', email: 'paulo.pacote@example.com', phone: '11955550001', state: 'SP', city: 'Campinas', specialties: ['Dor lombar'], cpf });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  // Entra pelo CPF (com pontos), além do código e do e-mail
  const F = client();
  const fmt = `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`;
  assert.equal((await F.post('/api/auth/professional/login', { login: fmt, password: r.data.password })).status, 200, 'login pelo CPF');
  await F.put('/api/professional/profile', { name: 'Paulo Pacote Ramos', phone: '11955550001', state: 'SP', city: 'Campinas', bio: '', price: '120', specialties: ['Dor lombar'] });
  await F.put('/api/agenda/settings', { starts: { 1: ['08:00', '09:00'], 2: ['08:00'], 3: ['08:00'], 4: ['08:00'], 5: ['08:00'] }, session_minutes: 50, online: true, pix_key: 'paulo@pix.com' });
  const fid = r.data.id;
  // Cria os pacotes
  assert.equal((await F.post('/api/agenda/packages', { per_week: 0, price: '200' })).status, 400);
  assert.equal((await F.post('/api/agenda/packages', { per_week: 2, price: '' })).status, 400);
  let pk = await F.post('/api/agenda/packages', { per_week: 2, price: '320,00' });
  assert.equal(pk.status, 201, JSON.stringify(pk.data));
  assert.deepEqual(pk.data.items.map((x) => [x.per_week, x.price_cents]), [[2, 32000]]);
  await F.post('/api/agenda/packages', { per_week: 1, price: '180' });
  // Nutri também pode ter (é opcional: quem não cria não mostra nada)
  const N = (await admin.post('/api/admin/professionals', { portal: 'nutri', name: 'Nilo Nutri Lima', profession: 'Nutricionista', registry: 'CRN-3 77777', email: 'nilo.pk@example.com', phone: '11955550002', state: 'SP', city: 'Campinas', specialties: ['Emagrecimento'] })).data;
  const nc = client();
  await nc.post('/api/auth/professional/login', { login: N.code, password: N.password });
  assert.deepEqual((await anon.get(`/api/agenda/pro/${N.id}/packages`)).data.items, [], 'sem pacote criado, nada aparece');
  assert.equal((await nc.post('/api/agenda/packages', { per_week: 1, price: '100' })).status, 201);
  // O paciente vê os pacotes no perfil (até sem conta)
  const offers = (await anon.get(`/api/agenda/pro/${fid}/packages`)).data.items;
  assert.deepEqual(offers.map((x) => x.label), ['1 vez por semana', '2 vezes por semana']);
  const pat = await mkPatient('Pietra Pacote Melo', nextCpf());
  // Sem pacote: não marca usando pacote
  assert.equal((await pat.post('/api/agenda/book', { professional_id: fid, start: at('2030-05-07', '08:00'), accept: true, use_package: true })).status, 409);
  // Compra o de 2x por semana (Pix manual: chave do profissional)
  const offer2 = offers.find((x) => x.per_week === 2);
  assert.equal((await pat.post(`/api/agenda/packages/${offer2.id}/buy`, {})).status, 400, 'precisa aceitar');
  let buy = await pat.post(`/api/agenda/packages/${offer2.id}/buy`, { accept: true });
  assert.equal(buy.status, 201, JSON.stringify(buy.data));
  assert.equal(buy.data.status, 'aguardando_pagamento');
  assert.equal(buy.data.mode, 'manual');
  assert.equal(buy.data.pix_payload, 'paulo@pix.com');
  assert.equal((await pat.post(`/api/agenda/packages/${offer2.id}/buy`, { accept: true })).status, 409, 'já tem um esperando o pagamento');
  // O profissional vê e confirma que recebeu
  const list = (await F.get('/api/agenda/packages')).data;
  assert.equal(list.patients[0].status, 'aguardando_pagamento');
  assert.equal((await pat.post(`/api/agenda/my-packages/${buy.data.id}/confirm`, { received: true })).status, 403, 'o paciente não confirma');
  const conf = await F.post(`/api/agenda/my-packages/${buy.data.id}/confirm`, { received: true });
  assert.equal(conf.data.status, 'ativo');
  assert.equal(conf.data.starts_on, '2030-05-06');
  assert.equal(conf.data.ends_on, '2030-06-05');
  // Calendário do paciente mostra o pacote
  const month = (await pat.get(`/api/agenda/pro/${fid}/month?ym=2030-05`)).data;
  assert.equal(month.my_packages.length, 1);
  assert.equal(month.package_offers.length, 2);
  // Marca 2 sessões na semana sem pagar; a 3ª da mesma semana não
  let b1 = await pat.post('/api/agenda/book', { professional_id: fid, start: at('2030-05-07', '08:00'), accept: true, use_package: true });
  assert.equal(b1.status, 201, JSON.stringify(b1.data));
  assert.equal(b1.data.status, 'confirmada');
  assert.equal(b1.data.billing, 'pacote');
  // Agenda do celular: o paciente vê o botão e baixa o arquivo de calendário com os avisos de 1 dia e 1 hora antes
  assert.equal(b1.data.can.calendar, true);
  const ics = await fetch(`${base}/api/agenda/appointments/${b1.data.id}/calendar.ics`, { headers: { Cookie: pat.cookie } });
  assert.equal(ics.status, 200);
  assert.match(ics.headers.get('content-type'), /text\/calendar/);
  const icsBody = await ics.text();
  assert.match(icsBody, /BEGIN:VEVENT/);
  assert.match(icsBody, /DTSTART:20300507T110000Z/);
  assert.match(icsBody, /TRIGGER:-P1D/);
  assert.match(icsBody, /TRIGGER:-PT1H/);
  assert.match(icsBody, /Paulo Pacote Ramos/);
  assert.equal((await fetch(`${base}/api/agenda/appointments/${b1.data.id}/calendar.ics`)).status, 401, 'sem conta não baixa');
  assert.equal((await pat.post('/api/agenda/book', { professional_id: fid, start: at('2030-05-08', '08:00'), accept: true, use_package: true })).status, 201);
  const b3 = await pat.post('/api/agenda/book', { professional_id: fid, start: at('2030-05-09', '08:00'), accept: true, use_package: true });
  assert.equal(b3.status, 409);
  assert.match(b3.data.error, /2 vezes por semana/);
  // Cancelou uma a tempo: a sessão volta para o pacote (sem reembolso, nada foi cobrado)
  const cn = await pat.post(`/api/agenda/appointments/${b1.data.id}/cancel`, { reason: 'horario' });
  assert.equal(cn.status, 200, JSON.stringify(cn.data));
  assert.equal(cn.data.status, 'cancelada');
  assert.equal((await pat.post('/api/agenda/book', { professional_id: fid, start: at('2030-05-09', '08:00'), accept: true, use_package: true })).status, 201, 'voltou a sessão');
  // Na semana seguinte, mais 2
  assert.equal((await pat.post('/api/agenda/book', { professional_id: fid, start: at('2030-05-13', '08:00'), accept: true, use_package: true })).status, 201);
  // Fora do período do pacote: não
  const out = await pat.post('/api/agenda/book', { professional_id: fid, start: at('2030-06-10', '08:00'), accept: true, use_package: true });
  assert.equal(out.status, 409);
  assert.match(out.data.error, /06\/05\/2030 a 05\/06\/2030/);
  // Financeiro do profissional: o pacote entra como recebido
  const fin = (await F.get('/api/professional/finance?ym=2030-05')).data;
  assert.ok(fin.items.some((x) => x.kind === 'pacote' && x.amount_cents === 32000 && x.state === 'recebido'));
  // Pix não confirmado em 3 dias: o pedido expira
  const offer1 = offers.find((x) => x.per_week === 1);
  const pat2 = await mkPatient('Paulo Sem Pagar Dias', nextCpf());
  const b2 = await pat2.post(`/api/agenda/packages/${offer1.id}/buy`, { accept: true });
  clock += 73 * 3600e3;
  await G.sweep();
  assert.equal((await pat2.get(`/api/agenda/my-packages/${b2.data.id}`)).data.status, 'expirado');
});
