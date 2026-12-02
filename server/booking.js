'use strict';
// Versão 2.6: como cada consulta pode ser marcada e paga.
//
//  • Presencial (o profissional tem consultório): o paciente escolhe o dia e o horário e paga no consultório
//    (ou direto ao profissional), mesmo sem pagamento pelo app. Se o profissional tiver o recebimento
//    automático, o paciente também pode pagar pelo app. Se aceitar plano de saúde, pode marcar pelo plano.
//  • Online: marca pelo app só com o recebimento automático (Asaas, Mercado Pago ou PagBank).
//    Sem ele, o paciente manda uma mensagem para combinar.
//  • O profissional pode marcar uma consulta para o paciente (pelo chat ou pela agenda), mesmo sem
//    recebimento automático: pagamento direto com ele, plano de saúde ou Pix pelo app.
//  • Vários endereços de atendimento presencial (o principal e até 4 a mais).
const { db } = require('./db');
const U = require('./util');

const addColumn = (table, col, def) => { try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`); } catch { /* já existe */ } };
addColumn('appointments', 'address_idx', 'INTEGER NOT NULL DEFAULT 0'); // qual endereço (0 = o principal)
addColumn('appointments', 'plan_name', "TEXT NOT NULL DEFAULT ''"); // plano de saúde usado (billing = convenio)
addColumn('appointments', 'note', "TEXT NOT NULL DEFAULT ''"); // observação do profissional ao marcar
addColumn('professionals', 'extra_addresses', "TEXT NOT NULL DEFAULT '[]'");
addColumn('professionals', 'pay_local_on', 'INTEGER NOT NULL DEFAULT 1'); // aceita pagamento no consultório

const MAX_EXTRA = 4;
const BILLING_LABEL = {
  local: 'Pagamento direto com o profissional',
  local_presencial: 'Pagamento no consultório',
  convenio: 'Plano de saúde',
  pix: 'Pago pelo app',
  pacote: 'Pacote mensal',
};
const billingLabel = (a) => (a.billing === 'local' ? (a.modality === 'presencial' ? BILLING_LABEL.local_presencial : BILLING_LABEL.local)
  : a.billing === 'convenio' ? `Plano de saúde${a.plan_name ? ` (${a.plan_name})` : ''}` : BILLING_LABEL[a.billing] || BILLING_LABEL.pix);
// Cobranças que não passam pelo app: cancelar não gera reembolso pela Acolia
const OFF_APP = ['convenio', 'pacote', 'local'];
const offApp = (a) => OFF_APP.includes(a?.billing);

function parseExtra(v) {
  try { const x = JSON.parse(String(v || '[]')); return Array.isArray(x) ? x.slice(0, MAX_EXTRA) : []; } catch { return []; }
}

// Lista dos endereços (o principal é o "Consultório" do perfil)
function addresses(pro) {
  if (!pro || !pro.has_clinic || !String(pro.clinic_address || '').trim()) return [];
  const maps = require('./maps');
  const S = require('./serialize');
  const m = S.clinicMap(pro);
  const out = [{ idx: 0, name: pro.clinic_name || '', address: pro.clinic_address, city: pro.city || '', state: pro.state || '',
    place: [pro.city, pro.state].filter(Boolean).join(' - '), maps_url: m.maps_url, map_embed: m.map_embed }];
  parseExtra(pro.extra_addresses).forEach((x, i) => {
    if (!x || !String(x.address || '').trim()) return;
    const city = x.city || pro.city || '';
    const state = x.state || pro.state || '';
    const full = [x.address, city && `${city} - ${state}`].filter(Boolean).join(', ');
    const query = x.maps_query || maps.mapQuery(x.maps_url, full);
    out.push({ idx: i + 1, name: x.name || '', address: x.address, city, state, place: [city, state].filter(Boolean).join(' - '),
      maps_url: x.maps_url || (query ? maps.searchUrl(query) : ''), map_embed: maps.embedUrl(query) });
  });
  return out;
}
const addressAt = (pro, idx = 0) => { const list = addresses(pro); return list.find((x) => x.idx === Number(idx || 0)) || list[0] || null; };

// Endereços a mais, vindos do formulário do perfil (o link do Maps é opcional)
async function cleanExtra(list, pro) {
  if (!Array.isArray(list)) return parseExtra(pro.extra_addresses);
  const maps = require('./maps');
  const out = [];
  for (const raw of list.slice(0, MAX_EXTRA)) {
    const address = U.cleanText(raw && raw.address, 250);
    const name = U.cleanText(raw && raw.name, 120);
    if (!address && !name) continue;
    if (address.length < 5) throw new U.HttpError(400, `Informe o endereço completo de "${name || 'outro endereço'}" (ou tire este endereço).`);
    let city = U.cleanText(raw.city, 80);
    let state = String(raw.state || '').toUpperCase();
    if (state && !U.isUf(state)) throw new U.HttpError(400, 'Confira o estado do endereço.');
    if (!state) { state = pro.state || ''; city = city || pro.city || ''; }
    const mapsUrl = raw.maps_url ? maps.cleanMapsUrl(raw.maps_url) : '';
    const prev = parseExtra(pro.extra_addresses).find((p) => p.maps_url && p.maps_url === mapsUrl);
    const mapsQuery = mapsUrl ? (prev?.maps_query || maps.mapQuery(await maps.resolveShort(mapsUrl))) : '';
    out.push({ name, address, city, state, maps_url: mapsUrl, maps_query: mapsQuery });
  }
  return out;
}

// O que dá para marcar pelo app com este profissional
function bookable(pro) {
  const G = require('./agenda');
  const rd = G.readiness(pro);
  const base = rd.missing.every((m) => m === 'pix' || m === 'valor'); // agenda aberta, com horários e sem pausa
  const auto = !!G.autoPayment(pro.id);
  const appPay = auto && pro.price_cents > 0; // pagar pelo app (Pix automático)
  const presOpen = G.presencialOpen(pro);
  const online = !!pro.agenda_on && base && (appPay || rd.ok); // rd.ok: Pix manual antigo (só nos testes)
  const presencial = presOpen && base;
  const plans = require('./profileExtras').plans(pro.insurance_plans);
  const insurance = !!pro.accepts_insurance;
  // Pagamento no consultório: sempre que não houver pagamento pelo app; com ele, o profissional escolhe
  const local = presencial && (!appPay || pro.pay_local_on !== 0);
  return {
    online, presencial, any: online || presencial, auto: appPay, local, insurance, plans,
    pay_app_presencial: presencial && (appPay || rd.ok),
    paused: pro.accepts_messages === 0,
  };
}

// Formas de pagamento para o paciente, conforme o tipo de consulta
function payOptions(pro, modality) {
  const b = bookable(pro);
  const out = [];
  if (modality === 'presencial') {
    if (!b.presencial) return out;
    if (b.local) out.push('local');
    if (b.pay_app_presencial) out.push('pix');
    if (b.insurance) out.push('convenio');
  } else {
    if (!b.online) return out;
    out.push('pix');
    if (b.insurance) out.push('convenio');
  }
  return out;
}

// O plano escolhido precisa ser um dos que o profissional aceita (se ele marcou a lista)
function checkPlan(pro, name) {
  const X = require('./profileExtras');
  const list = X.plans(pro.insurance_plans);
  const plan = X.canonPlan(name || '');
  if (!list.length) return plan;
  if (!plan) throw new U.HttpError(400, 'Escolha o seu plano de saúde.');
  if (!list.some((x) => X.keyOf(x) === X.keyOf(plan))) throw new U.HttpError(400, `Este profissional não atende pelo plano ${plan}. Escolha outra forma de pagamento.`);
  return list.find((x) => X.keyOf(x) === X.keyOf(plan));
}

// Marcação livre pelo profissional ("Outro horário"): qualquer horário futuro que não bata com outra
// consulta dele, com um bloqueio ou com outra consulta do paciente (e uma consulta por dia por paciente)
function assertManualFree(pro, startIso, { patientId, minutes } = {}) {
  const G = require('./agenda');
  const t = G.ms(startIso);
  if (!Number.isFinite(t)) throw new U.HttpError(400, 'Escolha o dia e o horário.');
  if (t < G.now() + 5 * 60e3) throw new U.HttpError(400, 'Escolha um horário daqui a pelo menos 5 minutos.');
  const dur = [30, 40, 45, 50, 60, 90, 120].includes(Number(minutes)) ? Number(minutes) : G.duration(pro);
  const end = t + dur * 60e3;
  const date = G.localDate(t);
  const taken = G.patientDayTaken(patientId, date, 0, pro.portal || 'psi');
  if (taken) throw new U.HttpError(409, `Este paciente já tem uma consulta marcada para ${G.fmtWhen(G.ms(taken.start_at))}. Cada paciente marca uma consulta por dia: escolha outro dia.`);
  // (os horários da agenda não limitam a marcação livre: só não pode bater com nada)
  const iso = (x) => new Date(x).toISOString();
  const nowIso = iso(G.now());
  const proBusy = db.prepare(`SELECT start_at, end_at FROM appointments WHERE professional_id = ? AND ${G.OCCUPY_SQL} AND end_at > ? AND start_at < ?`)
    .get(pro.id, nowIso, iso(t), iso(end));
  if (proBusy) throw new U.HttpError(409, `Você já tem uma consulta das ${G.hhmm(G.localMin(G.ms(proBusy.start_at)))} às ${G.hhmm(G.localMin(G.ms(proBusy.end_at)))} nesse dia. Escolha outro horário.`);
  const block = db.prepare('SELECT 1 FROM agenda_blocks WHERE professional_id = ? AND end_at > ? AND start_at < ?').get(pro.id, iso(t), iso(end));
  if (block) throw new U.HttpError(409, 'Esse horário está fechado na sua agenda (bloqueio). Escolha outro ou tire o bloqueio.');
  const mine = db.prepare(`SELECT 1 FROM appointments WHERE patient_id = ? AND ${G.OCCUPY_SQL} AND end_at > ? AND start_at < ?`)
    .get(patientId, nowIso, iso(t), iso(end));
  if (mine) throw new U.HttpError(409, 'O paciente já tem outra consulta nesse horário.');
  return { start: t, end, group: 0 };
}

module.exports = { MAX_EXTRA, OFF_APP, offApp, billingLabel, parseExtra, addresses, addressAt, cleanExtra, bookable, payOptions, checkPlan, assertManualFree };
