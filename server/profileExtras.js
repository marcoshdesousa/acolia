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

// Planos de saúde (operadoras mais comuns no Brasil). "Outro plano" cobre os regionais que não estão na lista.
const HEALTH_PLANS = [
  'Allianz Saúde', 'Alice', 'Ameplan', 'Amil', 'Assim Saúde', 'Bradesco Saúde', 'Cabesp', 'Care Plus', 'Cassi',
  'Central Nacional Unimed', 'Economus', 'Fusex', 'Geap', 'Golden Cross', 'Hapvida', 'IAMSPE', 'IPSEMG', 'Leve Saúde',
  'MedSênior', 'Mediservice', 'NotreDame Intermédica', 'Omint', 'Paraná Clínicas', 'Petrobras (Saúde Petrobras)',
  'Plan-Assiste (MPF)', 'Planserv', 'Plena Saúde', 'Porto Saúde', 'Postal Saúde', 'Prevent Senior', 'QSaúde', 'Sami',
  'Samp', 'Santa Helena Saúde', 'São Cristóvão Saúde', 'SC Saúde', 'Saúde Caixa', 'Seguros Unimed', 'SulAmérica Saúde',
  'Trasmontano', 'Unimed', 'Vitallis', 'Outro plano',
];
const PLAN_SET = new Set(HEALTH_PLANS);

function parseJsonList(v) {
  if (Array.isArray(v)) return v;
  try { const x = JSON.parse(String(v || '[]')); return Array.isArray(x) ? x : []; } catch { return []; }
}
const plans = (v) => [...new Set(parseJsonList(v).map(String).filter((x) => PLAN_SET.has(x)))];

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

module.exports = { GENDERS, gender, HEALTH_PLANS, plans, services, curriculum, publicFields };
