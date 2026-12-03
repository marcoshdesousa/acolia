'use strict';
// Validação do registro profissional (carteirinha) no autocadastro.
//
// 1) Sempre: confere o formato e se o conselho regional bate com o estado informado
//    (CRP para psicólogos e neuropsicólogos, CRM para psiquiatras).
// 2) Opcional: consulta automática ao conselho para confirmar que o registro existe,
//    está ativo e pertence a esse nome. Os conselhos não oferecem consulta pública
//    gratuita por API; é preciso contratar um serviço. Configure:
//      REGISTRY_API_URL    URL com {tipo} (CRP|CRM), {uf} e {numero}
//      REGISTRY_API_TOKEN  Token "Bearer"
//      REGISTRY_API_NAME_FIELD    campo do nome no JSON (padrão "nome")
//      REGISTRY_API_ACTIVE_FIELD  campo booleano/situação (opcional, padrão "ativo")
// 3) Sempre: a foto da carteirinha é enviada no cadastro e a administração confere
//    nome e endereço antes de aprovar.
const U = require('./util');
const { namesMatch } = require('./cpf');

// Conselhos Regionais de Psicologia → estados atendidos
const CRP_REGIONS = {
  '01': ['DF'], '02': ['PE'], '03': ['BA'], '04': ['MG'], '05': ['RJ'], '06': ['SP'], '07': ['RS'], '08': ['PR'],
  '09': ['GO'], '10': ['PA', 'AP'], '11': ['CE'], '12': ['SC'], '13': ['PB'], '14': ['MS'], '15': ['AL'], '16': ['ES'],
  '17': ['RN'], '18': ['MT'], '19': ['SE'], '20': ['AM', 'RR'], '21': ['PI'], '22': ['MA'], '23': ['TO'], '24': ['RO', 'AC'],
};

const COUNCIL_BY_PROFESSION = {
  'Psicólogo(a)': 'CRP',
  'Neuropsicólogo(a)': 'CRP',
  Psiquiatra: 'CRM',
  // Portais Nutri e Fisio (versão 2.0)
  Nutricionista: 'CRN',
  'Técnico(a) em Nutrição': 'CRN',
  'Nutrólogo(a)': 'CRM',
  Fisioterapeuta: 'CREFITO',
  'Terapeuta ocupacional': 'CREFITO',
  'Profissional de Educação Física': 'CREF',
  'Médico(a) do esporte': 'CRM',
  // Versão 3.4: todo médico com CRM; todo dentista com CRO (a carteirinha é obrigatória)
  'Clínico(a) geral': 'CRM',
  'Médico(a) de família': 'CRM',
  'Pediatra': 'CRM',
  'Ginecologista e obstetra': 'CRM',
  'Cardiologista': 'CRM',
  'Ortopedista e traumatologista': 'CRM',
  'Dermatologista': 'CRM',
  'Endocrinologista': 'CRM',
  'Gastroenterologista': 'CRM',
  'Neurologista': 'CRM',
  'Oftalmologista': 'CRM',
  'Otorrinolaringologista': 'CRM',
  'Urologista': 'CRM',
  'Pneumologista': 'CRM',
  'Reumatologista': 'CRM',
  'Nefrologista': 'CRM',
  'Geriatra': 'CRM',
  'Infectologista': 'CRM',
  'Alergista e imunologista': 'CRM',
  'Hematologista': 'CRM',
  'Oncologista clínico(a)': 'CRM',
  'Mastologista': 'CRM',
  'Angiologista': 'CRM',
  'Coloproctologista': 'CRM',
  'Geneticista': 'CRM',
  'Homeopata': 'CRM',
  'Acupunturista': 'CRM',
  'Médico(a) fisiatra': 'CRM',
  'Médico(a) do trabalho': 'CRM',
  'Médico(a) do tráfego': 'CRM',
  'Médico(a) de emergência': 'CRM',
  'Médico(a) intensivista': 'CRM',
  'Anestesiologista': 'CRM',
  'Radiologista': 'CRM',
  'Radioterapeuta': 'CRM',
  'Médico(a) nuclear': 'CRM',
  'Patologista': 'CRM',
  'Endoscopista': 'CRM',
  'Médico(a) legista e perito(a)': 'CRM',
  'Cirurgião(ã) geral': 'CRM',
  'Cirurgião(ã) plástico(a)': 'CRM',
  'Cirurgião(ã) vascular': 'CRM',
  'Cirurgião(ã) cardiovascular': 'CRM',
  'Cirurgião(ã) do aparelho digestivo': 'CRM',
  'Cirurgião(ã) de cabeça e pescoço': 'CRM',
  'Cirurgião(ã) torácico(a)': 'CRM',
  'Cirurgião(ã) pediátrico(a)': 'CRM',
  'Cirurgião(ã) oncológico(a)': 'CRM',
  'Cirurgião(ã) da mão': 'CRM',
  'Neurocirurgião(ã)': 'CRM',
  'Cirurgião(ã)-dentista (clínico geral)': 'CRO',
  'Ortodontista': 'CRO',
  'Implantodontista': 'CRO',
  'Endodontista': 'CRO',
  'Periodontista': 'CRO',
  'Odontopediatra': 'CRO',
  'Protesista': 'CRO',
  'Dentista em dentística e estética': 'CRO',
  'Cirurgião(ã) bucomaxilofacial': 'CRO',
  'Dentista em harmonização orofacial': 'CRO',
  'Dentista em DTM e dor orofacial': 'CRO',
  'Odontogeriatra': 'CRO',
  'Estomatologista': 'CRO',
  'Radiologista odontológico(a)': 'CRO',
  'Ortopedista funcional dos maxilares': 'CRO',
  'Dentista para pacientes com necessidades especiais': 'CRO',
  'Dentista do esporte': 'CRO',
  'Dentista do trabalho': 'CRO',
  'Dentista em odontologia hospitalar': 'CRO',
};
// Exemplo de cada conselho (aparece no cadastro e nas mensagens de erro)
const COUNCIL_EXAMPLE = { CRP: 'CRP 06/12345', CRM: 'CRM-SP 123456', CRN: 'CRN-3 12345', CREFITO: 'CREFITO-3/123456-F', CREF: 'CREF 012345-G/SP', CRO: 'CRO-SP 12345' };

function councilFor(profession) {
  return COUNCIL_BY_PROFESSION[profession] || null;
}

// Retorna { registry (normalizado), council, uf, number } ou lança HttpError
function validateRegistry(profession, raw, state) {
  const text = U.cleanText(raw, 40).toUpperCase();
  const council = councilFor(profession);
  if (council === 'CRP') {
    const m = text.match(/(\d{1,2})\s*[/\-.\s]\s*(\d{3,6})/);
    if (!m) throw new U.HttpError(400, 'Informe o CRP no formato região/número. Ex.: CRP 10/12345.');
    const region = m[1].padStart(2, '0');
    const ufs = CRP_REGIONS[region];
    if (!ufs) throw new U.HttpError(400, `A região ${region} do CRP não existe. Confira o número da sua carteirinha.`);
    if (!ufs.includes(state)) {
      throw new U.HttpError(400, `O CRP ${region} é do(s) estado(s) ${ufs.join('/')}, mas você informou ${state}. O estado precisa ser o mesmo da sua carteirinha.`);
    }
    const number = m[2].padStart(5, '0');
    return { registry: `CRP ${region}/${number}`, council, uf: state, number };
  }
  if (council === 'CRM') {
    const num = text.match(/(\d{3,7})/);
    if (!num) throw new U.HttpError(400, 'Informe o número do CRM. Ex.: CRM-PA 12345.');
    const ufInText = (text.replace(/CRM/, '').match(/\b([A-Z]{2})\b/) || [])[1];
    if (ufInText && U.isUf(ufInText) && ufInText !== state) {
      throw new U.HttpError(400, `Seu CRM é do estado ${ufInText}, mas você informou ${state}. O estado precisa ser o mesmo da sua carteirinha.`);
    }
    return { registry: `CRM-${state} ${num[1]}`, council, uf: state, number: num[1] };
  }
  // CRO (dentistas, versão 3.4): número e estado (o estado precisa ser o mesmo do cadastro)
  if (council === 'CRO') {
    const num = text.match(/(\d{2,7})/);
    if (!num) throw new U.HttpError(400, 'Informe o número do CRO. Ex.: CRO-SP 12345.');
    const ufInText = (text.replace(/CRO/, '').match(/\b([A-Z]{2})\b/) || [])[1];
    if (ufInText && U.isUf(ufInText) && ufInText !== state) {
      throw new U.HttpError(400, `Seu CRO é do estado ${ufInText}, mas você informou ${state}. O estado precisa ser o mesmo da sua carteirinha.`);
    }
    return { registry: `CRO-${state} ${num[1]}`, council, uf: state, number: num[1] };
  }
  // CRN (nutrição): região e número. As regiões cobrem vários estados; a equipe confere pela carteirinha.
  if (council === 'CRN') {
    const m = text.match(/(\d{1,2})\s*[/\-.\s]\s*(\d{3,6})/) || text.match(/CRN\s*-?\s*(\d{1,2})\D+(\d{3,6})/);
    if (!m || Number(m[1]) < 1 || Number(m[1]) > 11) throw new U.HttpError(400, 'Informe o CRN com a região e o número. Ex.: CRN-3 12345.');
    return { registry: `CRN-${Number(m[1])} ${m[2]}`, council, uf: state, number: m[2] };
  }
  // CREFITO (fisioterapia e terapia ocupacional): região/número e F (fisioterapeuta) ou TO
  if (council === 'CREFITO') {
    const m = text.match(/(\d{1,2})\s*[/\-.\s]\s*(\d{3,7})/);
    if (!m || Number(m[1]) < 1 || Number(m[1]) > 25) throw new U.HttpError(400, 'Informe o CREFITO com a região e o número. Ex.: CREFITO-3/123456-F.');
    const suffix = profession === 'Terapeuta ocupacional' ? 'TO' : 'F';
    return { registry: `CREFITO-${Number(m[1])}/${m[2]}-${suffix}`, council, uf: state, number: m[2] };
  }
  // CREF (educação física): número, categoria (G ou P) e estado
  if (council === 'CREF') {
    const m = text.match(/(\d{3,6})\s*-?\s*([GP])?/);
    if (!m) throw new U.HttpError(400, 'Informe o CREF. Ex.: CREF 012345-G/SP.');
    const ufInText = (text.replace(/CREF/, '').match(/\b([A-Z]{2})\b/) || [])[1];
    if (ufInText && U.isUf(ufInText) && ufInText !== state) {
      throw new U.HttpError(400, `Seu CREF é do estado ${ufInText}, mas você informou ${state}. O estado precisa ser o mesmo da sua carteirinha.`);
    }
    return { registry: `CREF ${m[1].padStart(6, '0')}-${m[2] || 'G'}/${state}`, council, uf: state, number: m[1] };
  }
  // Profissões sem conselho federal (psicanalista, terapeuta…): registro da entidade/associação
  // Não é obrigatório: só CRP e CRM exigem carteirinha. Se informar, fica no perfil.
  return { registry: U.cleanText(raw, 40), council: null, uf: state, number: text };
}

function isApiConfigured() {
  return Boolean(process.env.REGISTRY_API_URL && process.env.REGISTRY_API_TOKEN);
}

// Retorna { checked, match, message? }
async function verifyRegistry({ council, uf, number }, name) {
  if (!council || !isApiConfigured()) return { checked: false, match: false };
  const url = process.env.REGISTRY_API_URL.replace('{tipo}', council).replace('{uf}', uf).replace('{numero}', number);
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${process.env.REGISTRY_API_TOKEN}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (res.status === 404) return { checked: true, match: false, message: `${council} não encontrado no conselho. Confira o número.` };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const activeField = process.env.REGISTRY_API_ACTIVE_FIELD || 'ativo';
    if (data[activeField] === false || /inativ|cancel|suspens/i.test(String(data[activeField] ?? ''))) {
      return { checked: true, match: false, message: `Este ${council} não está ativo no conselho.` };
    }
    const official = data[process.env.REGISTRY_API_NAME_FIELD || 'nome'];
    if (!official) throw new Error('resposta sem nome');
    const match = namesMatch(name, official);
    return { checked: true, match, message: match ? undefined : `O nome informado não confere com o do ${council}. Use o nome completo como está na carteirinha.` };
  } catch (e) {
    console.error('[registro] falha na consulta:', e.message);
    return { checked: false, match: false, error: true };
  }
}

module.exports = { validateRegistry, verifyRegistry, councilFor, isApiConfigured, CRP_REGIONS, COUNCIL_BY_PROFESSION, COUNCIL_EXAMPLE };
