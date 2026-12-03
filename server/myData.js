'use strict';
// Versão 3.10: "Baixar meus dados" (LGPD, art. 18): a pessoa recebe na hora um arquivo com os dados dela.
// Paciente, profissional e clínica. Senhas, chaves e códigos de acesso nunca vão no arquivo.
// Também guarda quando a pessoa aceitou os Termos de Uso e a Política de Privacidade (versão).
const express = require('express');
const { db } = require('./db');
const U = require('./util');

const LEGAL_VERSION = 'termos-privacidade-2026-12-03';
for (const t of ['patients', 'professionals', 'clinics']) {
  try { db.exec(`ALTER TABLE ${t} ADD COLUMN legal_version TEXT`); } catch { /* já existe */ }
  try { db.exec(`ALTER TABLE ${t} ADD COLUMN legal_accepted_at TEXT`); } catch { /* já existe */ }
}
const TABLE = { patient: 'patients', professional: 'professionals', clinic: 'clinics' };
// Marca o aceite (cadastro): só quando a pessoa marcou a caixinha
function recordAcceptance(role, id, body) {
  const ok = body && ['1', 'true', 'on', true].includes(body.legal_accept ?? body.terms);
  if (!ok || !TABLE[role]) return;
  db.prepare(`UPDATE ${TABLE[role]} SET legal_version = ?, legal_accepted_at = datetime('now') WHERE id = ?`).run(LEGAL_VERSION, Number(id));
}

const SECRET = /password|hash|token|key_enc|secret|pix_payload|pix_image|code$/i;
const clean = (row) => {
  if (!row) return row;
  const out = {};
  for (const [k, v] of Object.entries(row)) if (!SECRET.test(k)) out[k] = v;
  return out;
};
const all = (sql, ...a) => { try { return db.prepare(sql).all(...a).map(clean); } catch { return []; } };
const one = (sql, ...a) => { try { return clean(db.prepare(sql).get(...a)); } catch { return null; } };

function conversationsOf(col, id) {
  return all(`SELECT c.id, c.created_at, p.name AS professional, pa.name AS patient FROM conversations c
    LEFT JOIN professionals p ON p.id = c.professional_id LEFT JOIN patients pa ON pa.id = c.patient_id WHERE c.${col} = ? ORDER BY c.id`, id)
    .map((c) => ({ ...c, messages: all("SELECT sender_role AS de, kind AS tipo, body AS texto, created_at AS quando FROM messages WHERE conversation_id = ? ORDER BY id", c.id) }));
}

function exportFor(role, id) {
  const base = { gerado_em: new Date().toISOString(), plataforma: 'Acolia', aviso: 'Estes são os dados da sua conta na Acolia (LGPD, art. 18). Guarde este arquivo com cuidado: ele tem dados pessoais e de saúde.' };
  if (role === 'patient') {
    return { ...base, tipo: 'paciente',
      cadastro: one('SELECT * FROM patients WHERE id = ?', id),
      consultas: all(`SELECT a.id, a.start_at AS inicio, a.end_at AS fim, a.modality AS modalidade, a.status AS situacao, a.price_cents AS valor_centavos, a.billing AS pagamento, p.name AS profissional, p.profession AS profissao
        FROM appointments a JOIN professionals p ON p.id = a.professional_id WHERE a.patient_id = ? ORDER BY a.start_at DESC`, id),
      avaliacoes: all('SELECT appointment_id AS consulta, stars AS estrelas, comment AS comentario, created_at AS quando FROM appointment_ratings WHERE patient_id = ?', id),
      perguntas: all("SELECT title AS pergunta, body AS detalhes, status AS situacao, created_at AS quando FROM qa_questions WHERE patient_id = ? AND status <> 'apagada'", id),
      favoritos: all('SELECT p.name AS profissional FROM favorites f JOIN professionals p ON p.id = f.professional_id WHERE f.patient_id = ?', id),
      seguindo: all("SELECT p.name AS profissional FROM follows f JOIN professionals p ON p.id = f.professional_id WHERE f.follower_role = 'patient' AND f.follower_id = ?", id),
      conversas: conversationsOf('patient_id', id),
    };
  }
  if (role === 'professional') {
    return { ...base, tipo: 'profissional',
      cadastro: one('SELECT * FROM professionals WHERE id = ?', id),
      consultas: all(`SELECT a.id, a.start_at AS inicio, a.end_at AS fim, a.modality AS modalidade, a.status AS situacao, a.price_cents AS valor_centavos, a.billing AS pagamento, pa.name AS paciente
        FROM appointments a JOIN patients pa ON pa.id = a.patient_id WHERE a.professional_id = ? ORDER BY a.start_at DESC`, id),
      avaliacoes_recebidas: all('SELECT stars AS estrelas, comment AS comentario, reply AS sua_resposta, created_at AS quando FROM appointment_ratings WHERE professional_id = ?', id),
      respostas_publicas: all("SELECT q.title AS pergunta, a.body AS sua_resposta, a.created_at AS quando FROM qa_answers a JOIN qa_questions q ON q.id = a.question_id WHERE a.professional_id = ?", id),
      publicacoes: all('SELECT caption AS legenda, image AS imagem, created_at AS quando FROM posts WHERE professional_id = ?', id),
      conversas: conversationsOf('professional_id', id),
      observacao: 'O prontuário dos seus pacientes fica no painel (Pacientes → Prontuário) e pode ser baixado em PDF por paciente.',
    };
  }
  if (role === 'clinic') {
    return { ...base, tipo: 'clínica',
      cadastro: one('SELECT * FROM clinics WHERE id = ?', id),
      profissionais: all("SELECT p.name AS profissional, p.profession AS profissao, m.created_at AS desde FROM clinic_members m JOIN professionals p ON p.id = m.professional_id WHERE m.clinic_id = ? AND m.status = 'ativo'", id),
      recepcao: all("SELECT s.name AS nome, s.login AS email FROM clinic_staff c JOIN sec_people s ON s.id = c.secretary_id WHERE c.clinic_id = ? AND c.status = 'ativo'", id),
    };
  }
  throw new U.HttpError(403, 'Só pacientes, profissionais e clínicas baixam os próprios dados.');
}

const router = express.Router();
router.get('/', (req, res) => {
  if (!req.auth?.role) throw new U.HttpError(401, 'Entre na sua conta para baixar os seus dados.');
  if (req.auth.secretary) throw new U.HttpError(403, 'Só o profissional baixa os dados da conta dele.');
  const data = exportFor(req.auth.role, req.auth.user.id);
  res.setHeader('Content-Disposition', `attachment; filename="acolia-meus-dados-${new Date().toISOString().slice(0, 10)}.json"`);
  res.type('application/json').send(JSON.stringify(data, null, 2));
});

module.exports = { router, exportFor, recordAcceptance, LEGAL_VERSION };
