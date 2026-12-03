'use strict';
// Versão 3.9: moderação das perguntas de pacientes com inteligência (Google Gemini) — opcional.
// O administrador liga no painel (Perguntas → Moderação automática) e cola a chave da API do Gemini.
// A chave fica guardada criptografada (mesma proteção das chaves de pagamento). Sem chave, desligada ou com
// o Gemini fora do ar, valem só as regras fixas de sempre (crise → CVV 188 / SAMU 192) e a pergunta é publicada.
//
// O Gemini responde uma de quatro decisões:
//   publicar   → dúvida de saúde comum: publica na hora
//   crise      → risco de suicídio, autolesão ou violência: não publica, mostra o CVV 188 e o SAMU 192
//   emergencia → urgência médica agora (dor no peito, AVC, sangramento, intoxicação…): não publica, SAMU 192
//   recusar    → não serve para perguntas públicas (dose/receita, caso que precisa de consulta, ofensa,
//                propaganda, dados pessoais, fora do tema): não publica e orienta a procurar um profissional
const { db } = require('./db');
const box = require('./secretBox');

db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
const getS = (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? null;
const setS = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));
const delS = (k) => db.prepare('DELETE FROM settings WHERE key = ?').run(k);

const DEFAULT_MODEL = 'gemini-2.5-flash';

function apiKey() {
  const sealed = getS('qa_ai_key');
  return (sealed && box.open(sealed)) || process.env.GEMINI_API_KEY || '';
}
function config() {
  const k = apiKey();
  return {
    on: getS('qa_ai_on') === '1',
    has_key: !!k,
    key_hint: k ? `••••${k.slice(-4)}` : '',
    from_env: !getS('qa_ai_key') && !!process.env.GEMINI_API_KEY,
    model: getS('qa_ai_model') || DEFAULT_MODEL,
  };
}
function save({ on, key, model, removeKey } = {}) {
  if (removeKey) delS('qa_ai_key');
  if (typeof key === 'string' && key.trim()) setS('qa_ai_key', box.seal(key.trim()));
  if (typeof model === 'string' && /^[\w.-]{3,60}$/.test(model.trim())) setS('qa_ai_model', model.trim());
  if (on !== undefined) setS('qa_ai_on', on ? '1' : '0');
  return config();
}

// Mensagens que o paciente vê (fixas: a inteligência só escolhe a categoria)
const CVV = 'ligue para o CVV 188 (24 horas, grátis, ou cvv.org.br) ou, em risco de vida, para o SAMU 192';
const MESSAGES = {
  crise: `Sentimos muito que você esteja passando por isso. A sua pergunta não foi publicada para você ter ajuda agora: ${CVV}. Você também pode mandar mensagem para um profissional da Acolia.`,
  emergencia: 'Isso parece uma urgência. Não espere uma resposta aqui: ligue agora para o SAMU 192 ou vá ao pronto-socorro mais perto de você.',
  consulta: 'A sua pergunta precisa de uma avaliação individual (por exemplo, remédio, dose, receita, exame ou um caso só seu). Para a sua segurança, ela não vai para as perguntas públicas: converse com um profissional da Acolia pelo chat ou marque uma consulta.',
  ofensiva: 'A sua pergunta não foi publicada porque tem palavras ofensivas ou desrespeitosas. Reescreva com respeito e envie de novo.',
  dados_pessoais: 'A sua pergunta não foi publicada porque tem dados pessoais (nome completo, telefone, e-mail, endereço ou documento). As perguntas são públicas: tire esses dados e envie de novo.',
  propaganda: 'As perguntas e respostas são só para dúvidas de saúde. Propaganda, links e anúncios não são publicados.',
  fora_do_tema: 'As perguntas e respostas são para dúvidas de saúde (saúde mental, nutrição, fisioterapia, medicina e odontologia). Reescreva a sua dúvida sobre saúde e envie de novo.',
};

const PROMPT = `Você modera as perguntas públicas e anônimas de pacientes na Acolia, uma plataforma brasileira de saúde
(saúde mental, nutrição, fisioterapia e movimento, medicina e odontologia). Profissionais respondem publicamente.
Leia a pergunta e responda SÓ com JSON: {"decisao": "...", "categoria": "...", "motivo": "..."}.

decisao "publicar" (categoria "ok"): dúvida de saúde comum, educativa, que um profissional pode responder em público.
  Ex.: "Terapia online funciona?", "Como saber se tenho ansiedade?", "Quanto tempo dura um tratamento de canal?",
  "O que comer antes do treino?", "Dor nas costas ao acordar, o que pode ser?". Na dúvida entre publicar e recusar, publique.
decisao "crise" (categoria "crise"): pensamento ou plano de suicídio, desejo de morrer, autolesão, risco de violência
  contra si ou contra outros, abuso acontecendo agora.
decisao "emergencia" (categoria "emergencia"): urgência médica acontecendo AGORA (dor forte no peito, falta de ar,
  sinais de AVC, desmaio, convulsão, sangramento intenso, intoxicação ou overdose, febre alta em bebê, trauma grave).
decisao "recusar", com uma destas categorias:
  "consulta": pede dose, receita ou troca de remédio, interpretação do próprio exame com decisão de tratamento,
     ou um caso individual grave que precisa de avaliação pessoal.
  "ofensiva": ofensa, discriminação, conteúdo sexual explícito ou ódio.
  "dados_pessoais": tem nome completo, telefone, e-mail, endereço ou documento de alguém.
  "propaganda": anúncio, link, venda ou divulgação.
  "fora_do_tema": não é sobre saúde.
"motivo": uma frase curta em português explicando a decisão (só para a equipe).`;

let classifierOverride = null; // testes
async function callGemini(text, { key, model }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: PROMPT }] },
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json' },
    }),
    signal: AbortSignal.timeout(9000),
  });
  if (!r.ok) throw new Error(`Gemini HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const data = await r.json();
  const out = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  return JSON.parse(out.replace(/^```(json)?|```$/g, '').trim());
}

const DECISIONS = ['publicar', 'crise', 'emergencia', 'recusar'];
// Devolve { decisao, categoria, motivo, message } ou null (desligado / falhou: segue só com as regras fixas)
async function classify({ title, body, area }, { force = false } = {}) {
  const cfg = config();
  if (!force && !cfg.on) return null;
  const key = apiKey();
  if (!key && !classifierOverride) return null;
  const text = `Área escolhida: ${area || 'não informada'}\nPergunta: ${title}\nDetalhes: ${body || '(sem detalhes)'}`;
  let r;
  try {
    r = classifierOverride ? await classifierOverride(text) : await callGemini(text, { key, model: cfg.model });
  } catch (e) {
    console.warn('[perguntas] moderação por inteligência indisponível:', e.message);
    if (force) throw e;
    return null;
  }
  const decisao = DECISIONS.includes(r?.decisao) ? r.decisao : 'publicar';
  let categoria = String(r?.categoria || '');
  if (decisao === 'crise') categoria = 'crise';
  if (decisao === 'emergencia') categoria = 'emergencia';
  if (decisao === 'recusar' && !MESSAGES[categoria]) categoria = 'consulta';
  if (decisao === 'publicar') categoria = 'ok';
  return { decisao, categoria, motivo: String(r?.motivo || '').slice(0, 300), message: MESSAGES[categoria] || null };
}

module.exports = { config, save, classify, MESSAGES, DEFAULT_MODEL, _setClassifier: (fn) => { classifierOverride = fn; } };
