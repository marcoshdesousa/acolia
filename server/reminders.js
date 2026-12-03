'use strict';
// Lembretes de consulta (paciente e profissional), pela notificação do app:
// - 1 dia antes: só se a consulta foi marcada com mais de 1 dia de antecedência;
// - 1 hora antes: só se foi marcada com mais de 1 hora de antecedência (marcou em cima da hora → sem lembrete).
// Cada lembrete sai uma vez só (por consulta, tipo e horário: se remarcar, os lembretes valem de novo).
// Só consultas confirmadas (pagas ou pelo convênio).
const { db } = require('./db');

db.exec(`CREATE TABLE IF NOT EXISTS reminder_log (
  appointment_id INTEGER NOT NULL,
  kind TEXT NOT NULL,          -- 1d | 1h
  start_at TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  wa_patient TEXT,             -- (antigo, sem uso: o envio pelo WhatsApp saiu)
  wa_pro TEXT,
  PRIMARY KEY (appointment_id, kind, start_at)
)`);

const MIN = 60e3;

function texts(G, a, kind, pro, pat) {
  const t = G.ms(a.start_at);
  const date = G.localDate(t);
  const [y, m, d] = date.split('-');
  const time = G.hhmm(G.localMin(t));
  const tipo = a.modality === 'presencial' ? 'presencial' : 'online';
  const when = kind === '1d' ? `amanhã, ${d}/${m}/${y}, às ${time}` : `daqui a 1 hora, hoje às ${time}`;
  const place = a.modality === 'presencial' && pro.clinic_address ? ` Local: ${pro.clinic_name ? `${pro.clinic_name}, ` : ''}${pro.clinic_address}.` : '';
  const forPatient = kind === '1d'
    ? `você tem uma consulta ${tipo} com ${pro.name} ${when}.${place}`
    : `sua consulta ${tipo} com ${pro.name} é ${when}.${place}`;
  const forPro = kind === '1d'
    ? `você tem uma consulta ${tipo} com o(a) paciente ${pat.name} ${when}.`
    : `sua consulta ${tipo} com o(a) paciente ${pat.name} é ${when}.`;
  return { forPatient, forPro };
}

function run(G) {
  const t = G.now();
  const rows = db.prepare("SELECT * FROM appointments WHERE status = 'confirmada' AND start_at > ? AND start_at <= ?").all(G.iso(t), G.iso(t + 24 * 60 * MIN));
  for (const a of rows) {
    const start = G.ms(a.start_at);
    const ref = G.ms(a.scheduled_at || a.paid_at || a.created_at);
    const left = start - t;
    let kind = null;
    if (left <= 60 * MIN) kind = start - ref > 60 * MIN ? '1h' : null;
    else if (start - ref >= 24 * 60 * MIN) kind = '1d';
    if (!kind) continue;
    const ins = db.prepare('INSERT OR IGNORE INTO reminder_log (appointment_id, kind, start_at, sent_at) VALUES (?, ?, ?, ?)').run(a.id, kind, a.start_at, G.iso(t));
    if (!ins.changes) continue; // já foi
    const pro = db.prepare('SELECT * FROM professionals WHERE id = ?').get(a.professional_id);
    const pat = db.prepare('SELECT * FROM patients WHERE id = ?').get(a.patient_id);
    if (!pro || !pat) continue;
    const { forPatient, forPro } = texts(G, a, kind, pro, pat);
    // No app (notificação no celular / computador)
    const title = kind === '1d' ? 'Lembrete: sua consulta é amanhã' : 'Lembrete: sua consulta é daqui a 1 hora';
    const push = require('./push');
    push.notify('patient', pat.id, { title, body: forPatient.charAt(0).toUpperCase() + forPatient.slice(1), url: `/app#chat/${a.conversation_id || ''}` });
    // Versão 3.7: 1 dia antes, o aviso do profissional (e da secretária) chama para mandar o lembrete no WhatsApp
    if (kind === '1d' && !a.wa_reminded_at && pat.phone) {
      push.notify('professional', pro.id, { title: `Envie um lembrete para ${String(pat.name).split(' ')[0]}`,
        body: `${forPro.charAt(0).toUpperCase() + forPro.slice(1)} Toque para mandar o lembrete no WhatsApp, com a mensagem pronta.`, url: `/painel#agenda/lembrete/${a.id}`, tag: `lembrete-${a.id}` });
    } else push.notify('professional', pro.id, { title, body: forPro.charAt(0).toUpperCase() + forPro.slice(1), url: '/painel#agenda' });
  }
}

module.exports = { run, texts };
