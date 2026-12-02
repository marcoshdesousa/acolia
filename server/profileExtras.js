'use strict';
// Versão 2.5: gênero (paciente e profissional), planos de saúde aceitos, lista de serviços com preço e
// currículo (formação e experiência) do profissional.
const { db } = require('./db');
const U = require('./util');

const addColumn = (table, col, def) => { try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`); } catch { /* já existe */ } };
addColumn('professionals', 'gender', "TEXT NOT NULL DEFAULT ''");
addColumn('patients', 'gender', "TEXT NOT NULL DEFAULT ''");
addColumn('professionals', 'insurance_plans', "TEXT NOT NULL DEFAULT '[]'");
addColumn('professionals', 'services', "TEXT NOT NULL DEFAULT '[]'");
addColumn('professionals', 'curriculum', "TEXT NOT NULL DEFAULT ''");

// Gênero: quem não quiser dizer também tem a sua opção
// Pedido do dono: só Masculino, Feminino e Outros (os nomes antigos viram "outro")
const GENDERS = { masculino: 'Masculino', feminino: 'Feminino', outro: 'Outros' };
const OLD_GENDERS = { nao_binario: 'outro', nao_informar: 'outro' };
const gender = (v) => { const k = OLD_GENDERS[String(v || '')] || String(v || ''); return Object.prototype.hasOwnProperty.call(GENDERS, k) ? k : ''; };
for (const t of ['professionals', 'patients']) db.prepare(`UPDATE ${t} SET gender = 'outro' WHERE gender IN ('nao_binario', 'nao_informar')`).run();

// Planos de saúde (versão 2.5.1): lista grande das operadoras do Brasil (nacionais, regionais, de autogestão,
// de servidores e militares). Plano que não está na lista: o profissional digita o nome e ele passa a existir.
const HEALTH_PLANS = [
  'Afresp Saúde', 'Agemed', 'Alice', 'Allianz Saúde', 'Ameplan', 'Amil', 'Amil One', 'Ana Costa Saúde', 'Assefaz',
  'Assim Saúde', 'Austa Saúde', 'Biovida Saúde', 'Blue Med', 'Bradesco Saúde', 'BRB Saúde', 'Cabesp', 'Caberj',
  'Camed', 'Capesesp', 'Care Plus', 'Casembrapa', 'Cassems', 'Cassi', 'Cemig Saúde', 'Central Nacional Unimed',
  'Clinipam', 'Copass Saúde', 'Cruz Azul Saúde', 'E-vida', 'Economus', 'Eletros Saúde', 'Fachesf', 'Fapes (BNDES)',
  'FioSaúde', 'Fundação Saúde Itaú', 'FUNSA (Aeronáutica)', 'Fusex (Exército)', 'Fusma (Marinha)', 'Gama Saúde',
  'Geap', 'GoCare', 'Golden Cross', 'Hapvida', 'Humana Saúde', 'Iapep Saúde', 'IAMSPE', 'IPASGO', 'IPE Saúde',
  'IPSEMG', 'ISSEC', 'Klini Saúde', 'Leve Saúde', 'Lincx', 'MedSênior', 'Mediservice', 'MT Saúde', 'Nossa Saúde',
  'NotreDame Intermédica', 'Omint', 'One Health', 'PAS (Vale)', 'Paraná Clínicas', 'Plan-Assiste (MPF)', 'Planserv',
  'Plena Saúde', 'Porto Saúde', 'Postal Saúde', 'Prevent Senior', 'Proasa', 'Promed', 'QSaúde', 'Real Grandeza',
  'Sabesprev', 'Sami', 'Samp', 'Santa Casa Saúde', 'Santa Helena Saúde', 'São Cristóvão Saúde', 'São Francisco Saúde',
  'Sassepe', 'Saúde Caixa', 'Saúde Petrobras (AMS)', 'SC Saúde', 'Seguros Unimed', 'SIS (Senado Federal)',
  'Smile Saúde', 'Sompo Saúde', 'SulAmérica Saúde', 'Trasmontano', 'Unafisco Saúde', 'Unihosp', 'Unimed', 'Vitallis',
];
const keyOf = (x) => U.norm(String(x || '')).replace(/[^a-z0-9]/g, '');
// Nomes antigos ou apelidos → nome da lista (ex.: quem procura "AMS" acha a Saúde Petrobras)
const ALIASES = { petrobrassaudepetrobras: 'Saúde Petrobras (AMS)', ams: 'Saúde Petrobras (AMS)', saudeams: 'Saúde Petrobras (AMS)',
  amspetrobras: 'Saúde Petrobras (AMS)', saudepetrobras: 'Saúde Petrobras (AMS)', fusex: 'Fusex (Exército)', fusma: 'Fusma (Marinha)',
  intermedica: 'NotreDame Intermédica', notredame: 'NotreDame Intermédica', gndi: 'NotreDame Intermédica', sulamerica: 'SulAmérica Saúde',
  bradesco: 'Bradesco Saúde', porto: 'Porto Saúde', portoseguro: 'Porto Saúde', portosegurosaude: 'Porto Saúde', cnu: 'Central Nacional Unimed' };
const BY_KEY = new Map(HEALTH_PLANS.map((x) => [keyOf(x), x]));
// Um nome digitado vira o nome da lista quando é o mesmo plano; senão fica como a pessoa escreveu
function canonPlan(x) {
  const k = keyOf(x);
  if (!k || k === 'outroplano') return '';
  return BY_KEY.get(k) || ALIASES[k] || U.cleanText(String(x), 60);
}

function parseJsonList(v) {
  if (Array.isArray(v)) return v;
  try { const x = JSON.parse(String(v || '[]')); return Array.isArray(x) ? x : []; } catch { return []; }
}
const plans = (v) => [...new Set(parseJsonList(v).map(canonPlan).filter((x) => x.length >= 2))].slice(0, 60);
// Lista para o filtro e para o painel: a lista fixa + os planos que algum profissional digitou
function allPlans() {
  const extra = new Set();
  for (const r of db.prepare("SELECT insurance_plans FROM professionals WHERE accepts_insurance = 1 AND insurance_plans <> '[]'").all()) {
    for (const x of plans(r.insurance_plans)) if (!BY_KEY.has(keyOf(x))) extra.add(x);
  }
  return [...HEALTH_PLANS, ...extra].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}
// Arruma os nomes já salvos (ex.: "Petrobras (Saúde Petrobras)" → "Saúde Petrobras (AMS)")
for (const r of db.prepare("SELECT id, insurance_plans FROM professionals WHERE insurance_plans <> '[]'").all()) {
  const fixed = JSON.stringify(plans(r.insurance_plans));
  if (fixed !== r.insurance_plans) db.prepare('UPDATE professionals SET insurance_plans = ? WHERE id = ?').run(fixed, r.id);
}

// Serviços: até 12 (nome + valor; duração opcional)
function services(v) {
  return parseJsonList(v).slice(0, 12).map((s) => {
    const name = U.cleanText(s && s.name, 60);
    let cents = s && Number.isInteger(s.price_cents) ? s.price_cents : null;
    if (cents == null && s && s.price != null && String(s.price).trim()) {
      // "1.200,50", "150", "150,00" → centavos
      const raw = String(s.price).replace(/[^\d,.]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
      cents = Math.round(Number(raw) * 100);
    }
    return { name, price_cents: Number.isFinite(cents) && cents > 0 ? cents : null };
  }).filter((s) => s.name.length >= 2);
}

const curriculum = (v) => U.cleanText(String(v || '').replace(/\r/g, ''), 3000);

// O que o perfil público mostra (valores só com conta, igual aos outros valores)
function publicFields(p, { locked = false } = {}) {
  const sv = services(p.services);
  return {
    gender: gender(p.gender),
    insurance_plans: p.accepts_insurance ? plans(p.insurance_plans) : [],
    services: sv.map((s) => (locked ? { name: s.name } : s)),
    curriculum: p.curriculum || '',
  };
}

module.exports = { GENDERS, gender, HEALTH_PLANS, allPlans, canonPlan, keyOf, plans, services, curriculum, publicFields };
