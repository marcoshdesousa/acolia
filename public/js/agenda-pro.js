/* Painel do profissional — Consultas: próximas consultas, minha agenda (horários, duração, horários
   fechados) e o pagamento automático pelo Asaas (com o passo a passo). */
(function () {
  'use strict';
  const { $, $$, esc, api, ICONS, avatar, money, toast, modal, confirmDialog } = window.Acolia;
  const G = window.AcoliaAgenda;
  const ic = (name, s = 18) => ICONS[name].replace('<svg', `<svg style="width:${s}px;height:${s}px"`);
  const DAYS = [[1, 'Segunda'], [2, 'Terça'], [3, 'Quarta'], [4, 'Quinta'], [5, 'Sexta'], [6, 'Sábado'], [0, 'Domingo']];
  const MINUTES = [30, 40, 45, 50, 60, 90, 120];
  const MISSING = {
    pausado: 'Você pausou as mensagens e os agendamentos. Para os pacientes marcarem, ligue <b>"Aceitar mensagens e agendamentos"</b> em <a href="#perfil">Meu perfil</a> (sua agenda está guardada).',
    online: 'Ligue <b>"Disponível para atendimento online"</b> ou <b>"presencial"</b> (logo acima).',
    horarios: 'Coloque os horários de início das consultas (abaixo) e toque em "Salvar agenda".',
    valor: 'Coloque o valor da consulta em <a href="#perfil">Meu perfil</a>.',
    pix: 'Para os pacientes marcarem <b>online</b> sozinhos, conecte o <b>recebimento automático</b> (abaixo). Sem ele, eles mandam mensagem e você marca para eles.',
  };

  let els = null;
  let settings = null;

  // ---------- Próximas consultas e Presenciais ----------
  // Aba "Presenciais": as consultas no consultório. Do horário em diante, pergunta se aconteceu:
  // "Sim" → vai para Meus pacientes; "Não" → some (sem justificativa)
  let tab = 'next';
  const HOLD_OR_ON = ['confirmada', 'aguardando_pagamento', 'aguardando_pix', 'pagamento_recusado', 'aguardando_paciente'];
  function apptCard(a) {
    const check = a.can.presence_check;
    return `<div class="appt-item ${check ? 'needs-check' : ''}">
        <div class="row" style="gap:10px;align-items:flex-start;flex-wrap:nowrap">${avatar(a.patient.name, a.patient.photo, 'sm')}<div class="grow" style="min-width:0"><b>${esc(a.patient.name)}</b>
          <div class="small muted appt-meta">${ic(a.modality === 'presencial' ? 'home' : 'video', 14)} ${a.modality === 'presencial' ? 'Presencial' : 'Online'} · ${esc(a.when)} · ${a.minutes} min · ${a.billing === 'convenio' ? esc(a.billing_label || 'Plano de saúde') : a.billing === 'local' ? `${a.price_cents != null ? `${money(a.price_cents)} · ` : ''}${a.modality === 'presencial' ? 'paga no consultório' : 'pagamento direto'}` : a.billing === 'pacote' ? 'pacote mensal' : `${a.price_cents != null ? money(a.price_cents) : ''} · ${a.mode === 'auto' ? 'Pix automático' : 'Pix manual'}`}${a.note ? ` · <i>${esc(a.note)}</i>` : ''}</div><div style="margin-top:4px">${G.badge(a)}</div></div></div>
        ${check ? `<div class="presence-q">${ic('home', 16)}<b>Esta consulta presencial aconteceu?</b></div>`
          : a.status === 'confirmada' ? `<div class="small appt-left">Faltam <b data-cd="${esc(a.start_at)}">${G.countdown(Date.parse(a.start_at) - Date.now())}</b>${a.can.pro_cancel ? '' : ' · <span class="muted">com menos de 24 h você não pode mais desmarcar</span>'}</div>` : ''}
        <div class="bk-actions">${G.buttons(a, 'professional')}<button type="button" class="btn sm ghost" data-ag-act="chat" data-ag-id="${a.id}">${ic('chat', 16)} Conversa</button></div>
      </div>`;
  }
  async function renderAppts() {
    const box = els.appts;
    const list = await G.loadUpcoming();
    const pres = list.filter((a) => a.modality === 'presencial' && HOLD_OR_ON.includes(a.status));
    const pending = pres.filter((a) => a.can.presence_check).length;
    // A aba "Presenciais" só existe para quem tem consultório (Meu perfil → "Tenho consultório/clínica
    // presencial"). Se ainda sobrou alguma presencial para responder, ela continua aparecendo.
    const showPres = !!settings?.has_clinic || pres.length > 0;
    if (!showPres) tab = 'next';
    const shown = tab === 'pres' ? pres : list;
    const empty = tab === 'pres' ? 'Você não tem nenhuma consulta presencial agendada.'
      : 'Nenhuma consulta marcada ainda. Quando um paciente marcar pela sua agenda (ou você marcar pelo chat), ela aparece aqui.';
    box.innerHTML = `<div class="card stack"><div class="row between"><h2 style="margin:0">${showPres ? 'Consultas' : 'Próximas consultas'}</h2><button type="button" class="btn sm ghost" data-hist>Histórico</button></div>
      ${els.secretary ? '' : `<button type="button" class="btn sm" data-new-appt style="width:max-content">${ic('calendar', 16)} Marcar consulta para um paciente</button>`}
      ${showPres ? `<div class="tabs-2" role="tablist">
        <button type="button" role="tab" class="${tab === 'next' ? 'on' : ''}" data-tab="next">${ic('calendar', 16)} Próximas</button>
        <button type="button" role="tab" class="${tab === 'pres' ? 'on' : ''}" data-tab="pres">${ic('home', 16)} Presenciais${pending ? ` <span class="nav-badge static">${pending}</span>` : ''}</button></div>` : ''}
      ${tab === 'pres' && pres.length ? '<p class="small muted" style="margin:0">Do horário em diante, cada consulta pergunta se aconteceu. <b>Sim</b>: o paciente entra em Meus pacientes. <b>Não</b>: ela sai da lista.</p>' : ''}
      ${shown.length ? `<div class="appt-list">${shown.map(apptCard).join('')}</div>` : `<p class="muted" style="margin:0">${empty}</p>`}</div>`;
    $('[data-hist]', box).addEventListener('click', openHistory);
    $('[data-new-appt]', box)?.addEventListener('click', pickPatient);
    $$('[data-tab]', box).forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; renderAppts(); }));
  }

  // Versão 2.6: o profissional marca a consulta para um paciente (mesmo sem recebimento automático):
  // escolhe o paciente (das conversas), o dia e o horário — da agenda ou "Outro horário" — e a forma de pagamento
  async function pickPatient() {
    let list = [];
    try { list = (await api('/api/chat/conversations')).items || []; } catch (ex) { toast(ex.message, 'error'); return; }
    list = list.filter((c) => c.peer && c.peer.role !== 'support' && !c.support && c.peer.id);
    if (!list.length) {
      modal({ title: 'Marcar consulta', html: '<p>Você ainda não tem conversas com pacientes. Quando um paciente mandar mensagem (ou entrar pelo seu link), ele aparece aqui.</p>', actions: [{ label: 'Entendi' }] });
      return;
    }
    const pick = modal({
      title: 'Marcar consulta para quem?',
      html: `<input type="search" class="hp-search" data-pp-q placeholder="Procurar paciente…" aria-label="Procurar paciente">
        <div class="pp-list" data-pp-list>${list.map((c) => `<button type="button" class="pp-item" data-pp="${c.id}" data-name="${esc(c.peer.name)}">${Acolia.avatar(c.peer.name, c.peer.photo, 'sm')}<span><b>${esc(c.peer.name)}</b>${c.peer.subtitle ? `<small class="muted">${esc(c.peer.subtitle)}</small>` : ''}</span></button>`).join('')}</div>`,
      actions: [{ label: 'Cancelar', class: 'secondary' }],
      onOpen: (dlg) => {
        const n = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        $('[data-pp-q]', dlg).addEventListener('input', (e) => { const q = n(e.target.value); $$('[data-pp]', dlg).forEach((b) => { b.hidden = q && !n(b.dataset.name).includes(q); }); });
        $$('[data-pp]', dlg).forEach((b) => b.addEventListener('click', () => {
          const c = list.find((x) => String(x.id) === b.dataset.pp);
          $('[data-dlg-close]', dlg)?.click();
          window.AcoliaAgenda.openBooking({ mode: 'propose', conversationId: c.id, patientId: c.peer.id, peerName: c.peer.name, me: els.getMe(), onDone: () => renderAppts() });
        }));
      },
    });
    void pick;
  }

  async function openHistory() {
    const { items } = await api('/api/agenda/appointments?scope=all');
    modal({
      title: 'Histórico de consultas',
      html: items.length ? `<div class="table-wrap"><table><thead><tr><th>Paciente</th><th>Quando</th><th>Situação</th></tr></thead><tbody>${items.map((a) => `<tr><td>${esc(a.patient.name)}</td><td>${esc(a.when)}</td><td>${G.badge(a)}</td></tr>`).join('')}</tbody></table></div>`
        : '<p class="muted">Ainda não há consultas.</p>',
      actions: [{ label: 'Fechar' }],
    });
  }

  // ---------- Minha agenda ----------
  // ---------- Minha agenda ----------
  // Cada horário é o INÍCIO de uma consulta; o fim aparece sozinho (início + duração). "+ adicionar
  // horário" já sugere o próximo contando o descanso. Dá para empurrar para mais tarde (almoço, pausa),
  // mas nunca para antes do fim da anterior + descanso.
  const toMin = (t) => { const [h, m] = String(t || '').split(':').map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null; };
  const toHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  // Acolia Fisio: cada horário pode ser "Em grupo" (até 10 pacientes no mesmo horário, numa chamada só)
  const startRow = (t, grp = false) => `<div class="start-row" data-start-row><input type="time" data-start value="${esc(t)}" aria-label="Começa às" step="300"><span class="small muted">até <b data-end></b></span>
      ${settings?.group_allowed ? `<label class="check small grp-check" title="Até ${settings.group_max} pacientes neste horário"><input type="checkbox" data-grp ${grp ? 'checked' : ''}> Grupo</label>` : ''}
      <button type="button" class="icon-btn" data-rm aria-label="Tirar este horário" title="Tirar">✕</button></div>`;

  function renderAgenda() {
    const s = settings;
    // Versão 2.6: online pelo app só com recebimento automático; presencial marca e paga no consultório
    const bk = s.bookable || {};
    const lines = [];
    if (s.online) lines.push(bk.online ? `<li>${ic('video', 15)} <b>Online:</b> os pacientes marcam e pagam pelo app (Pix automático${s.payment?.provider_label ? `, ${esc(s.payment.provider_label)}` : ''}).</li>`
      : `<li>${ic('video', 15)} <b>Online:</b> os pacientes mandam mensagem para combinar e você marca para eles. Para eles marcarem sozinhos, conecte o recebimento automático.</li>`);
    if (s.has_clinic && s.presencial_on) lines.push(`<li>${ic('home', 15)} <b>Presencial:</b> os pacientes marcam pelo app e pagam ${bk.local && bk.pay_app_presencial ? 'no consultório ou pelo app' : bk.local ? 'no consultório (ou direto com você)' : 'pelo app'}${bk.insurance ? ', ou pelo plano de saúde' : ''}.</li>`);
    const realMissing = (s.missing || []).filter((m) => !(m === 'pix' && bk.any) && !(m === 'valor' && bk.presencial && !s.online));
    const status = bk.any || s.ready
      ? `<div class="notice ok small">✅ Pacientes já podem marcar. ${s.next ? `Próximo horário livre: <b>${esc(s.next.label)} às ${esc(s.next.first)}</b>.` : 'Não há horário livre no período aberto para marcar.'}
          <ul class="ag-ways">${lines.join('')}</ul></div>`
      : `<div class="notice warn small"><b>Os pacientes ainda não conseguem marcar pelo app.</b> ${realMissing.length ? `Falta:<ul style="margin:6px 0 0;padding-left:18px">${realMissing.map((m) => `<li>${MISSING[m]}</li>`).join('')}</ul>` : ''}
          ${lines.length ? `<ul class="ag-ways">${lines.join('')}</ul>` : ''}</div>`;
    els.agenda.innerHTML = `<h2 style="margin:0">Minha agenda</h2>
      <label class="switch-row"><span class="sw-ic">${ic('video', 22)}</span>
        <span class="sw-text"><b>Disponível para atendimento online</b><span class="sw-state"><i class="sw-on">● Ligado</i><i class="sw-off">○ Desligado: ninguém marca online</i></span>
          <span class="small muted">${bk.auto ? 'Pacientes marcam e pagam pelo Pix automático.' : 'Sem recebimento automático, o paciente manda mensagem e você marca a consulta para ele.'}</span></span>
        <input type="checkbox" class="switch" role="switch" data-online ${s.online ? 'checked' : ''} aria-label="Disponível para atendimento online"></label>
      ${s.has_clinic ? `<label class="switch-row"><span class="sw-ic">${ic('home', 22)}</span>
        <span class="sw-text"><b>Disponível para atendimento presencial</b><span class="sw-state"><i class="sw-on">● Ligado</i><i class="sw-off">○ Desligado: ninguém marca presencial</i></span>
          <span class="small muted">No seu consultório${(s.addresses || []).length > 1 ? ` (${s.addresses.length} endereços)` : ''}. Os mesmos horários da agenda. O paciente marca pelo app e paga no consultório${bk.auto ? ' ou pelo app' : ''}.</span></span>
        <input type="checkbox" class="switch" role="switch" data-presencial ${s.presencial_on ? 'checked' : ''} aria-label="Disponível para atendimento presencial"></label>` : ''}
      ${s.has_clinic && bk.auto ? `<label class="switch-row"><span class="sw-ic">${ic('home', 22)}</span>
        <span class="sw-text"><b>Aceitar pagamento no consultório</b><span class="sw-state"><i class="sw-on">● Sim: o paciente escolhe pagar no consultório ou pelo app</i><i class="sw-off">○ Não: na presencial, o paciente paga pelo app</i></span>
          <span class="small muted">O pagamento pelo app é opcional: deixe ligado para o paciente poder pagar direto a você.</span></span>
        <input type="checkbox" class="switch" role="switch" data-pay-local ${s.pay_local_on ? 'checked' : ''} aria-label="Aceitar pagamento no consultório"></label>` : ''}
      ${status}
      <div class="grid-2">
        <div class="field" style="margin:0"><label for="ag-min">Duração de cada consulta</label>
          <select id="ag-min" data-min>${MINUTES.map((m) => `<option value="${m}" ${m === s.session_minutes ? 'selected' : ''}>${m} minutos</option>`).join('')}</select></div>
        <div class="field" style="margin:0"><label for="ag-break">Descanso entre as consultas</label>
          <select id="ag-break" data-break>${[0, 5, 10, 15, 20, 30].map((m) => `<option value="${m}" ${m === (s.break_minutes || 0) ? 'selected' : ''}>${m ? `${m} minutos` : 'Sem descanso'}</option>`).join('')}</select></div>
      </div>
      <div><b>Horários de início das consultas</b><div class="small muted">Coloque a hora em que <b>começa</b> cada consulta; o fim aparece sozinho. Em "+ adicionar horário" o próximo já vem contando o descanso. Você pode deixar para mais tarde (almoço, pausa), mas não para antes.</div></div>
      ${s.group_allowed ? `<div class="notice info small"><b>Atendimento em grupo</b> (Pilates, yoga, funcional…): marque <b>"Grupo"</b> nos horários que recebem mais de um paciente ao mesmo tempo e escolha quantas vagas cada um tem (de 2 a ${s.group_limit}). O horário só fecha quando as vagas forem preenchidas. Online, a chamada é uma só: você vê todos e toca em um para ampliar; cada paciente vê só você (nunca os outros pacientes). O paciente não vê que o horário é em grupo.</div>
      <div class="field" style="margin:0"><label for="ag-gsize">Pacientes em cada horário em grupo</label>
        <select id="ag-gsize" data-gsize>${Array.from({ length: s.group_limit - 1 }, (_, i) => i + 2).map((n) => `<option value="${n}" ${n === s.group_max ? 'selected' : ''}>${n} pacientes${n === s.group_limit ? ' (máximo)' : ''}</option>`).join('')}</select></div>
      <div class="row" style="gap:8px;flex-wrap:wrap"><button type="button" class="btn secondary sm" data-grp-all>Marcar todos os horários em grupo</button><button type="button" class="btn secondary sm" data-grp-none>Nenhum em grupo</button></div>` : ''}
      <div class="row" style="gap:8px;flex-wrap:wrap"><button type="button" class="btn secondary sm" data-commercial>Preencher horário comercial (seg. a sex.)</button><button type="button" class="btn secondary sm" data-copy-mon>Copiar segunda para os dias úteis</button></div>
      <div class="week">${DAYS.map(([d, name]) => { const list = s.starts[d] || []; return `<div class="week-day ${list.length ? 'closed' : ''}" data-day="${d}">
          <div class="wd-head"><label class="check"><input type="checkbox" data-on ${list.length ? 'checked' : ''}> <b>${name}</b></label>
            <button type="button" class="link-btn small wd-sum" data-toggle-day></button></div>
          <div class="ranges" data-ranges>${list.map((t) => startRow(t, (s.group_starts?.[d] || []).includes(t))).join('')}</div>
          <button type="button" class="btn sm ghost ${list.length ? '' : 'hidden'}" data-add>+ adicionar horário</button>
        </div>`; }).join('')}</div>
      <div class="form-error hidden" data-agerr></div>
      <button type="button" class="btn" data-save>Salvar agenda</button>
      <hr>
      <div><b>Fechar um horário</b><div class="small muted">Tem consulta presencial ou um compromisso? Feche o horário <b>antes</b> que alguém marque. Consulta já paga continua valendo: você precisa atender.</div></div>
      <div class="block-form">
        <input type="date" data-bdate aria-label="Dia">
        <label class="check small"><input type="checkbox" data-ball> Dia inteiro</label>
        <span class="row" style="gap:6px" data-btimes><input type="time" data-bfrom value="08:00" aria-label="De"><span>às</span><input type="time" data-bto value="12:00" aria-label="Até"></span>
        <input data-bnote maxlength="120" placeholder="Anotação (só você vê)">
        <button type="button" class="btn secondary sm" data-badd>Fechar horário</button>
      </div>
      ${s.blocks.length ? `<ul class="block-list">${s.blocks.map((b) => `<li><span>${b.date.split('-').reverse().join('/')} · ${b.from === '00:00' && (b.to === '00:00' || b.to === '24:00') ? 'dia inteiro' : `${b.from} às ${b.to}`}${b.note ? ` · <span class="muted">${esc(b.note)}</span>` : ''}</span><button type="button" class="icon-btn" data-bdel="${b.id}" aria-label="Reabrir este horário" title="Reabrir">✕</button></li>`).join('')}</ul>` : ''}`;

    const root = els.agenda;
    const dur = () => Number($('[data-min]', root).value);
    const brk = () => Number($('[data-break]', root).value);
    // Atualiza o "até" de cada linha e empurra para frente o que ficou cedo demais
    const fix = (day, changed) => {
      const rows = $$('[data-start-row]', day);
      let prevEnd = null;
      let pushed = false;
      rows.forEach((row) => {
        const input = $('[data-start]', row);
        let m = toMin(input.value);
        if (m === null) m = prevEnd !== null ? prevEnd + brk() : 8 * 60;
        const min = prevEnd !== null ? prevEnd + brk() : 0;
        if (m < min) { m = min; pushed = true; }
        if (m + dur() > 1440) m = Math.max(min, 1440 - dur());
        input.value = toHHMM(m);
        input.min = prevEnd !== null ? toHHMM(min) : '';
        $('[data-end]', row).textContent = toHHMM(m + dur());
        prevEnd = m + dur();
      });
      if (pushed && changed) toast(`Não dá para começar antes do fim da consulta anterior + descanso. Ajustei para ${changed.value}.`);
      // Resumo do dia (aparece com o dia fechado): "8 horários · 08:00 às 17:50 ▾"
      const sum = $('[data-toggle-day]', day);
      if (sum) {
        const starts = rows.map((r) => $('[data-start]', r).value);
        sum.textContent = starts.length ? `${starts.length} horário${starts.length > 1 ? 's' : ''} · ${starts[0]} às ${toHHMM(prevEnd)} ${day.classList.contains('closed') ? '▾ ver' : '▴ fechar'}` : '';
      }
    };
    const days = $$('.week-day', root);
    days.forEach((day) => {
      const ranges = $('[data-ranges]', day);
      const add = $('[data-add]', day);
      const addNext = () => {
        const last = [...$$('[data-start]', day)].pop();
        const next = last ? toMin(last.value) + dur() + brk() : 8 * 60;
        if (next + dur() > 1440) { toast('Não cabe outra consulta neste dia.', 'error'); return; }
        ranges.insertAdjacentHTML('beforeend', startRow(toHHMM(next)));
        fix(day);
      };
      $('[data-on]', day).addEventListener('change', (e) => {
        day.classList.remove('closed');
        if (e.target.checked && !ranges.children.length) addNext();
        if (!e.target.checked) ranges.innerHTML = '';
        add.classList.toggle('hidden', !e.target.checked);
      });
      add.addEventListener('click', () => { day.classList.remove('closed'); addNext(); });
      $('[data-toggle-day]', day).addEventListener('click', () => { day.classList.toggle('closed'); fix(day); });
      ranges.addEventListener('click', (e) => {
        if (!e.target.closest('[data-rm]')) return;
        e.target.closest('[data-start-row]').remove();
        if (!ranges.children.length) { $('[data-on]', day).checked = false; add.classList.add('hidden'); }
        fix(day);
      });
      ranges.addEventListener('change', (e) => { if (e.target.matches('[data-start]')) fix(day, e.target); });
      fix(day);
    });
    [$('[data-min]', root), $('[data-break]', root)].forEach((sel) => sel.addEventListener('change', () => days.forEach((d) => fix(d))));
    // Horário comercial: seg. a sex., das 08:00 ao meio-dia e das 14:00 às 18:00
    $('[data-commercial]', root).addEventListener('click', () => {
      for (const d of [1, 2, 3, 4, 5]) {
        const day = $(`.week-day[data-day="${d}"]`, root);
        const list = [];
        for (const [from, to] of [[480, 720], [840, 1080]]) {
          const first = list.length ? Math.max(from, list[list.length - 1] + dur() + brk()) : from;
          for (let m = first; m + dur() <= to; m += dur() + brk()) list.push(m);
        }
        $('[data-ranges]', day).innerHTML = list.map((m) => startRow(toHHMM(m))).join('');
        $('[data-on]', day).checked = true;
        $('[data-add]', day).classList.remove('hidden');
        day.classList.add('closed');
        fix(day);
      }
      toast('Horário comercial preenchido. Confira e toque em "Salvar agenda".');
    });
    const setAllGrp = (on) => {
      $$('[data-grp]', root).forEach((x) => { x.checked = on; });
      toast(on ? 'Todos os horários ficaram em grupo. Toque em "Salvar agenda".' : 'Nenhum horário em grupo. Toque em "Salvar agenda".');
    };
    $('[data-grp-all]', root)?.addEventListener('click', () => setAllGrp(true));
    $('[data-grp-none]', root)?.addEventListener('click', () => setAllGrp(false));
    $('[data-copy-mon]', root).addEventListener('click', () => {
      const mon = $('.week-day[data-day="1"]', root);
      const list = $$('[data-start-row]', mon).map((r) => [$('[data-start]', r).value, !!$('[data-grp]', r)?.checked]);
      if (!list.length) { toast('Preencha a segunda-feira primeiro.', 'error'); return; }
      for (const d of [2, 3, 4, 5]) {
        const day = $(`.week-day[data-day="${d}"]`, root);
        $('[data-ranges]', day).innerHTML = list.map(([t, g]) => startRow(t, g)).join('');
        $('[data-on]', day).checked = true;
        $('[data-add]', day).classList.remove('hidden');
        day.classList.add('closed');
        fix(day);
      }
      toast('Copiado para terça a sexta. Toque em "Salvar agenda".');
    });
    const save = async (extra = {}) => {
      const starts = {};
      const group_starts = {};
      days.forEach((day) => {
        const list = $$('[data-start]', day).map((x) => x.value).filter(Boolean);
        if (list.length) starts[day.dataset.day] = list;
        const grp = $$('[data-start-row]', day).filter((r) => $('[data-grp]', r)?.checked).map((r) => $('[data-start]', r).value).filter(Boolean);
        if (grp.length) group_starts[day.dataset.day] = grp;
      });
      return api('/api/agenda/settings', { method: 'PUT', body: { starts, group_starts, ...($('[data-gsize]', root) ? { group_size: Number($('[data-gsize]', root).value) } : {}), session_minutes: dur(), break_minutes: brk(), ...extra } });
    };
    $('[data-save]', root).addEventListener('click', async (e) => {
      const btn = e.currentTarget; // (depois do await o evento já não guarda o botão)
      const err = $('[data-agerr]', root);
      err.classList.add('hidden');
      btn.disabled = true;
      try {
        settings = await save();
        toast('Agenda salva ✓', '', { top: true });
        renderAgenda();
      } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); btn.disabled = false; }
    });
    $('[data-online]', root).addEventListener('change', async (e) => {
      const on = e.target.checked;
      try {
        // Ligar já salva os horários que estão na tela
        settings = await save({ online: on });
        toast(on ? (settings.ready ? 'Atendimento online ligado: os pacientes já podem marcar ✓' : 'Ligado. Falta completar o que aparece no aviso.')
          : settings.has_clinic && settings.presencial_on ? 'Atendimento online desligado: agora os pacientes só marcam presencial.' : 'Agenda desligada: ninguém marca até você ligar de novo.', '', { top: true });
        renderAgenda();
      } catch (ex) { e.target.checked = !on; toast(ex.message, 'error'); }
    });
    $('[data-pay-local]', root)?.addEventListener('change', async (e) => {
      const on = e.target.checked;
      try {
        settings = await save({ pay_local_on: on });
        toast(on ? 'Pronto: o paciente pode pagar no consultório ✓' : 'Pronto: na presencial, o paciente paga pelo app.', '', { top: true });
        renderAgenda();
      } catch (ex) { e.target.checked = !on; toast(ex.message, 'error'); }
    });
    $('[data-presencial]', root)?.addEventListener('change', async (e) => {
      const on = e.target.checked;
      try {
        settings = await save({ presencial: on });
        toast(on ? 'Atendimento presencial ligado: os pacientes podem marcar no consultório ✓' : 'Atendimento presencial desligado: ninguém marca presencial até você ligar de novo.', '', { top: true });
        renderAgenda();
      } catch (ex) { e.target.checked = !on; toast(ex.message, 'error'); }
    });
    $('[data-ball]', root).addEventListener('change', (e) => $('[data-btimes]', root).classList.toggle('hidden', e.target.checked));
    $('[data-badd]', root).addEventListener('click', async () => {
      try {
        const r = await api('/api/agenda/blocks', { method: 'POST', body: { date: $('[data-bdate]', root).value, all_day: $('[data-ball]', root).checked, from: $('[data-bfrom]', root).value, to: $('[data-bto]', root).value, note: $('[data-bnote]', root).value } });
        settings = r;
        toast(r.clash ? `Horário fechado. Atenção: já há ${r.clash} consulta(s) paga(s) nesse horário, e ela(s) continua(m) valendo.` : 'Horário fechado ✓');
        renderAgenda();
      } catch (ex) { toast(ex.message, 'error'); }
    });
    $$('[data-bdel]', root).forEach((b) => b.addEventListener('click', async () => {
      settings = await api(`/api/agenda/blocks/${b.dataset.bdel}`, { method: 'DELETE' });
      renderAgenda();
    }));
  }

  // ---------- Pix manual (fica abaixo do pagamento automático): usado quando o pagamento automático não está ligado ----------
  function pixManualHtml() {
    const p = settings.payment;
    const auto = p.connected && p.enabled && p.key_ok;
    return `<div class="pix-manual">
        <h3 style="margin:0">Pix manual (pela conversa)</h3>
        <p class="small muted" style="margin:0">${auto
          ? 'Hoje as consultas usam o pagamento automático. A chave abaixo só é usada se você desligar o automático.'
          : 'É o que está valendo agora: o paciente pede a consulta, a Acolia manda esta chave na conversa e você confirma quando o dinheiro cair.'}</p>
        <div class="field" style="margin:0"><label for="ag-pix">Sua chave Pix</label>
          <div class="row" style="gap:8px;flex-wrap:nowrap"><input id="ag-pix" data-pixkey maxlength="140" value="${esc(settings.pix_key || '')}" placeholder="CPF, e-mail, telefone ou chave aleatória" autocomplete="off" style="min-width:0;flex:1">
          <button type="button" class="btn sm" data-pixsave>Salvar</button></div></div>
      </div>`;
  }
  function bindPixManual(box) {
    $('[data-pixsave]', box).addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        settings = await api('/api/agenda/settings', { method: 'PUT', body: { pix_key: $('[data-pixkey]', box).value } });
        toast('Chave Pix salva ✓', '', { top: true });
        render();
      } catch (ex) { toast(ex.message, 'error'); btn.disabled = false; }
    });
  }

  // ---------- Pagamento automático (Asaas, Mercado Pago ou PagBank) ----------
  function renderAsaas() {
    const p = settings.payment;
    const box = els.asaas;
    // Secretária (versão 1.1.3): só vê se o pagamento automático está ligado; não mexe em nada
    if (els.secretary) {
      const on = p.connected && p.enabled && p.key_ok;
      box.innerHTML = `<h2 style="margin:0">${ic('pix', 22)} Pagamento pelo Pix</h2>
        <div class="notice ${on ? 'ok' : ''} small">${on ? '✅ Pagamento automático ligado: as consultas pagas são confirmadas sozinhas.' : 'Pagamento manual: a chave Pix do profissional vai pela conversa e a consulta é confirmada quando o dinheiro cair.'}</div>
        <p class="small muted" style="margin:0">🔒 Só o profissional muda a forma de pagamento e a chave Pix.</p>`;
      return;
    }
    if (!p.connected) {
      box.innerHTML = `<h2 style="margin:0">${ic('pix', 22)} Pagamento automático pelo Pix</h2>
        <p style="margin:0">O paciente paga o Pix <b>dentro da Acolia</b> e a consulta é marcada sozinha. Se ele cancelar no prazo, o reembolso também é automático. O dinheiro cai <b>direto na sua conta</b>: a Acolia não recebe nem cobra taxa.</p>
        <p class="small" style="margin:0"><b>Escolha onde você quer receber:</b></p>
        <div class="pay-opts">${PROVS.map(([k, name, sub]) => `<button type="button" class="pay-opt" data-connect="${k}"><b>${name}</b><span class="small muted">${sub}</span><span class="small pay-go">Conectar (passo a passo) ›</span></button>`).join('')}</div>
        <p class="small muted" style="margin:0">Sem conectar nenhuma, o pagamento é manual: o paciente pede a consulta, você manda a sua chave Pix na conversa e confirma quando o dinheiro cair.</p>
        ${pixManualHtml()}`;
      $$('[data-connect]', box).forEach((b) => b.addEventListener('click', () => wizard(b.dataset.connect)));
      bindPixManual(box);
      return;
    }
    const name = p.provider_label || 'Asaas';
    box.innerHTML = `<h2 style="margin:0">${ic('pix', 22)} Pagamento automático pelo Pix (${esc(name)})</h2>
      <div class="notice ${p.key_ok ? 'ok' : 'warn'} small">${p.key_ok ? `✅ ${esc(name)} conectado` : '⚠️ A chave guardada não abre mais: conecte de novo'}${p.account_name && p.env !== 'simulado' ? `: <b>${esc(p.account_name)}</b>` : ''} · ${p.env === 'simulado' ? '<b>Asaas simulado</b> (conta de teste, sem dinheiro)' : p.env === 'teste' ? '<b>conta de teste</b> (dinheiro de mentira)' : 'conta real'}</div>
      <label class="check"><input type="checkbox" data-enabled ${p.enabled ? 'checked' : ''}> Usar o pagamento automático nas novas consultas</label>
      ${p.enabled ? '<p class="small" style="margin:0">As consultas pagas pelo Pix são <b>confirmadas sozinhas</b>, e os reembolsos no prazo também saem sozinhos.</p>' : ''}
      <p class="small muted" style="margin:0">Desligado, as novas consultas vão pelo Pix manual (a sua chave Pix na conversa).</p>
      <div class="row" style="gap:8px;flex-wrap:wrap"><button type="button" class="btn secondary sm" data-connect="${esc(p.provider || 'asaas')}">Trocar a chave</button><button type="button" class="btn secondary sm" data-change>Usar outra empresa</button><button type="button" class="btn ghost sm danger-text" data-disconnect>Desconectar</button></div>
      ${pixManualHtml()}`;
    $('[data-connect]', box).addEventListener('click', (e) => wizard(e.currentTarget.dataset.connect));
    $('[data-change]', box).addEventListener('click', async () => {
      const k = await modal({ title: 'Receber por outra empresa', html: '<p class="small muted" style="margin-top:0">Escolha a empresa. As consultas que já foram pagas continuam com a empresa antiga até terminarem.</p>',
        actions: PROVS.filter(([x]) => x !== (p.provider || 'asaas')).map(([x, n]) => ({ label: n, value: x, class: 'secondary' })) });
      if (k) wizard(k);
    });
    bindPixManual(box);
    $('[data-enabled]', box).addEventListener('change', async (e) => {
      try { settings = await api('/api/agenda/payment', { method: 'PUT', body: { enabled: e.target.checked } }); render(); toast(e.target.checked ? 'Pagamento automático ligado ✓' : 'Pagamento automático desligado'); } catch (ex) { toast(ex.message, 'error'); }
    });
    $('[data-disconnect]', box).addEventListener('click', async () => {
      if (!await confirmDialog(`Desconectar o ${name}? As novas consultas passam a ser pagas pelo Pix manual.`, { okLabel: 'Desconectar', danger: true })) return;
      try { settings = await api('/api/agenda/payment', { method: 'DELETE' }); render(); toast(`${name} desconectado`); } catch (ex) { toast(ex.message, 'error'); }
    });
  }

  // Empresas para receber o Pix na conta do profissional
  const PROVS = [
    ['asaas', 'Asaas', 'Conta digital grátis, feita para profissionais.'],
    ['mercadopago', 'Mercado Pago', 'Use a conta do Mercado Pago que você já tem.'],
    ['pagbank', 'PagBank', 'Use a conta do PagBank (PagSeguro) que você já tem.'],
  ];
  const howItWorks = (name) => ['Como funciona', `<ul class="policy-list">
      <li>O paciente escolhe o dia e o horário na sua agenda e paga o <b>Pix dentro da Acolia</b> (QR Code ou "copia e cola").</li>
      <li>Quando o Pix cai na sua conta ${name}, a <b>consulta é confirmada sozinha</b>: você não precisa conferir nada. A chamada também é criada sozinha.</li>
      <li>O dinheiro vai <b>direto para a sua conta no ${name}</b>. A Acolia <b>não recebe</b> o dinheiro e <b>não cobra taxa</b> sobre a consulta. A tarifa do Pix é a do próprio ${name}.</li>
      <li>Se o paciente cancelar no prazo (até 30 minutos antes), o <b>reembolso sai automático</b> da sua conta ${name}. Deixe saldo para isso.</li>
      <li>Só <b>Pix</b> (cai na hora). Não há cartão nem boleto.</li></ul>`];
  const WIZ = {
    mercadopago: {
      title: 'Conectar o Mercado Pago', keyLabel: 'Access Token do Mercado Pago', placeholder: 'APP_USR-...',
      steps: [howItWorks('Mercado Pago'),
        ['Passo 1 — Conta e chave Pix no Mercado Pago', `<ol class="policy-list">
          <li>Tenha uma conta no <b>Mercado Pago</b> (app ou site mercadopago.com.br), pessoa física ou jurídica, com os dados e documentos confirmados.</li>
          <li>No app, abra a área <b>Pix</b> e entre em <b>Minhas chaves</b> (ou "Chaves Pix").</li>
          <li>Cadastre uma chave (aleatória, CPF, e-mail ou telefone). É nessa conta que os pagamentos vão cair.</li></ol>`],
        ['Passo 2 — Pegue o seu Access Token', `<ol class="policy-list">
          <li>No computador, entre em <b>mercadopago.com.br/developers</b> com a sua conta e abra <b>Suas integrações</b>.</li>
          <li>Toque em <b>Criar aplicação</b>: nome <b>Acolia</b>, tipo <b>pagamentos online</b>. Se perguntar o produto, escolha a opção de <b>API / Checkout Transparente</b>.</li>
          <li>Na aplicação, abra <b>Credenciais de produção</b> (se pedir, preencha os dados do seu negócio e ative).</li>
          <li>Copie o <b>Access Token</b>: ele começa com <code>APP_USR-</code>.</li>
          <li>Não mande para ninguém. Aqui ele fica guardado <b>criptografado</b> e só é usado para criar o Pix das consultas e fazer os reembolsos.</li></ol>
          <p class="small muted">As telas do Mercado Pago mudam de vez em quando; se o nome de algum botão estiver diferente, procure por "Credenciais de produção". Token de teste (começa com TEST-) não é aceito.</p>`]],
    },
    pagbank: {
      title: 'Conectar o PagBank', keyLabel: 'Token do PagBank', placeholder: 'Cole o token aqui',
      steps: [howItWorks('PagBank'),
        ['Passo 1 — Conta e chave Pix no PagBank', `<ol class="policy-list">
          <li>Tenha uma conta no <b>PagBank</b> (app ou site pagbank.com.br), pessoa física ou jurídica, com os dados confirmados.</li>
          <li>No app, abra a área <b>Pix</b> → <b>Minhas chaves</b> e cadastre uma chave. É nessa conta que os pagamentos vão cair.</li></ol>`],
        ['Passo 2 — Gere o seu token', `<ol class="policy-list">
          <li>No computador, entre na sua conta pelo site do <b>PagBank</b>.</li>
          <li>No menu, procure <b>Venda online</b> → <b>Integrações</b>.</li>
          <li>Toque em <b>Gerar token</b> (token de <b>produção</b>). O PagBank mostra o token ou manda para o seu e-mail.</li>
          <li>Copie o token inteiro.</li>
          <li>Não mande para ninguém. Aqui ele fica guardado <b>criptografado</b> e só é usado para criar o Pix das consultas e fazer os reembolsos.</li></ol>
          <p class="small muted">Se o nome de algum menu estiver diferente no seu PagBank, procure por "Integrações" ou "Token". Token de teste (sandbox) não é aceito.</p>`]],
    },
  };

  // Passo a passo: cada tela pede um print e só avança com "Sim, tirei print" (o ✕ fecha)
  const STEPS = [
    ['Como funciona', `<ul class="policy-list">
      <li>O paciente escolhe o dia e o horário na sua agenda e paga o <b>Pix dentro da Acolia</b> (QR Code ou "copia e cola").</li>
      <li>Quando o Pix cai na sua conta Asaas, a <b>consulta é confirmada sozinha</b>: você não precisa conferir nada. A chamada também é criada sozinha (o link aparece na conversa 5 minutos antes).</li>
      <li>O dinheiro vai <b>direto para a sua conta no Asaas</b>. A Acolia <b>não recebe</b> o dinheiro e <b>não cobra taxa</b> sobre a consulta. A tarifa do Pix é a do próprio Asaas.</li>
      <li>Se o paciente cancelar no prazo (até 30 minutos antes), o <b>reembolso sai automático</b> da sua conta Asaas. Deixe saldo para isso.</li>
      <li>Só <b>Pix</b> (cai na hora). Não há cartão nem boleto.</li>
      <li>São 4 passos: criar a conta, cadastrar uma chave Pix, gerar a chave de API e colar aqui.</li></ul>`],
    ['Passo 1 — Crie a sua conta no Asaas', `<ol class="policy-list">
      <li>Baixe o app <b>Asaas</b> (Play Store ou App Store) ou entre no site <b>asaas.com</b> e toque em <b>Criar conta grátis</b>.</li>
      <li>Escolha <b>pessoa física (CPF)</b> ou <b>pessoa jurídica (CNPJ)</b>. Preencha nome, e-mail e celular e crie uma senha.</li>
      <li>Confirme o e-mail e o celular com o código que o Asaas envia.</li>
      <li>Complete o cadastro (endereço e informações do seu trabalho: pode colocar que presta serviços de saúde).</li>
      <li>Envie os documentos que o Asaas pedir (normalmente um documento com foto e uma selfie).</li>
      <li><b>Espere a aprovação da conta</b> (o Asaas avisa por e-mail; costuma levar poucos dias úteis). A conta só recebe Pix depois de aprovada.</li></ol>`],
    ['Passo 2 — Cadastre uma chave Pix no Asaas', `<ol class="policy-list">
      <li>No Asaas, abra o menu <b>Pix</b>.</li>
      <li>Toque em <b>Minhas chaves</b> e depois em <b>Cadastrar chave</b>.</li>
      <li>Escolha <b>Chave aleatória</b> (recomendado) ou use CPF, e-mail ou telefone, e confirme com o código de segurança.</li>
      <li>É nessa conta que os pagamentos das consultas vão cair.</li></ol>
      <p class="small muted">Sem uma chave Pix cadastrada no Asaas, o QR Code da consulta não é gerado.</p>`],
    ['Passo 3 — Gere a sua chave de API', `<ol class="policy-list">
      <li>Pelo <b>site do Asaas</b> (no computador é mais fácil), abra o menu e entre em <b>Integrações</b>.</li>
      <li>Vá em <b>Chaves de API</b> e toque em <b>Gerar chave de API</b>.</li>
      <li>Dê um nome para a chave (por exemplo, <b>Acolia</b>). Se pedir validade, escolha <b>sem validade</b> (ou a mais longa).</li>
      <li>Confirme com o código de segurança que o Asaas manda por SMS ou e-mail.</li>
      <li>A chave aparece na tela: ela começa com <code>$aact_prod_</code>. Toque em <b>Copiar</b>. <b>O Asaas mostra a chave uma vez só</b>: se perder, gere outra e troque aqui.</li>
      <li>Não mande essa chave para ninguém. Aqui na Acolia ela fica guardada <b>criptografada</b> e só é usada para criar o Pix das consultas e fazer os reembolsos.</li></ol>
      <p class="small muted">Use a chave da sua <b>conta real</b> do Asaas. Chave de conta de teste (Sandbox) não é aceita, porque não recebe dinheiro de verdade.</p>`],
  ];
  function wizard(provider = 'asaas') {
    const W = WIZ[provider] || { title: 'Conectar o Asaas', keyLabel: 'Chave de API do Asaas', placeholder: '$aact_prod_...', steps: STEPS };
    const name = (PROVS.find(([k]) => k === provider) || [])[1] || 'Asaas';
    const steps = W.steps;
    let i = 0;
    let asked = false;
    modal({
      title: W.title,
      html: '<div data-wz></div>',
      actions: [],
      onOpen: (dlg) => {
        const wz = $('[data-wz]', dlg);
        const paint = () => {
          if (i < steps.length) {
            const [t, body] = steps[i];
            wz.innerHTML = `<div class="wz-step">Tela ${i + 1} de ${steps.length + 1}</div><h3 style="margin:4px 0 10px">${t}</h3>${body}
              ${asked ? `<div class="wz-ask"><b>Você tirou print desta tela?</b><button type="button" class="btn" data-yes>Sim</button></div>`
                : `<p class="notice info small" style="margin-top:12px">📸 <b>Tire um print desta tela</b> para rever as informações depois.</p><button type="button" class="btn block" data-next>Avançar</button>`}`;
            $('[data-next]', wz)?.addEventListener('click', () => { asked = true; paint(); });
            $('[data-yes]', wz)?.addEventListener('click', () => { asked = false; i++; paint(); });
            return;
          }
          wz.innerHTML = `<div class="wz-step">Tela ${steps.length + 1} de ${steps.length + 1}</div><h3 style="margin:4px 0 10px">Último passo — Cole e confirme</h3>
            <div class="form-error hidden" data-err></div>
            <div class="field"><label for="wz-key">${esc(W.keyLabel)}</label><input id="wz-key" data-key autocomplete="off" spellcheck="false" placeholder="${esc(W.placeholder)}"></div>
            <button type="button" class="btn block" data-save>Conectar e confirmar</button>
            <p class="small muted">A Acolia confere a chave com o ${esc(name)} na hora. Depois de conectar, deixe marcado <b>"Usar o pagamento automático"</b>: a partir daí as consultas pagas pelo Pix são <b>confirmadas sozinhas</b>. Confira também se a sua <b>agenda</b> está aberta (horários e valor da consulta).</p>`;
          $('[data-save]', wz).addEventListener('click', async (e) => {
            const btn = e.currentTarget;
            const err = $('[data-err]', wz);
            err.classList.add('hidden');
            btn.disabled = true;
            try {
              settings = await api('/api/agenda/payment', { method: 'POST', body: { provider, key: $('[data-key]', wz).value } });
              dlg.close(); dlg.remove();
              render();
              toast(`${name} conectado ✓ Consultas confirmadas automaticamente${settings.payment.env !== 'producao' ? ' (teste)' : ''}`, '', { top: true });
            } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); btn.disabled = false; }
          });
        };
        paint();
      },
    });
  }

  // ---------- Pacote mensal (qualquer profissional; só aparece para o paciente se ele criar algum) ----------
  // O profissional cria os pacotes (sessões por semana e valor do mês), vê quem comprou e, no Pix manual,
  // confirma quando o dinheiro cair. Com o pacote valendo, o paciente marca as sessões sem pagar cada uma.
  async function renderPackages() {
    const editor = document.querySelector('[data-pk-editor]'); // Meu perfil → Valores
    const box = document.querySelector('[data-packages-card]'); // Consultas: pacientes com pacote
    let d;
    try { d = await api('/api/agenda/packages'); } catch { box?.classList.add('hidden'); return; }
    if (!d.allowed) { box?.classList.add('hidden'); if (editor) editor.innerHTML = ''; return; }
    if (editor) {
      editor.innerHTML = `<h3 style="margin:14px 0 4px">Pacotes mensais <span class="small muted" style="font-weight:600">(opcional)</span></h3>
        <p class="small muted" style="margin:0 0 10px">Se quiser, venda um pacote por mês: escolha <b>quantas sessões por semana</b> e o <b>valor do mês</b>. O paciente compra no seu perfil, paga o Pix (direto para você) e marca as sessões na sua agenda <b>sem pagar cada uma</b>, até o limite da semana. Sem pacote, a consulta é avulsa.</p>
        ${d.items.length ? `<ul class="pk-list">${d.items.map((p) => `<li><span>${ic('calendar', 18)}<span><b>${esc(p.label)}</b><br><span class="small muted">${money(p.price_cents)} por mês</span></span></span>${d.secretary ? '' : `<button type="button" class="icon-btn" data-pk-del="${p.id}" aria-label="Tirar este pacote" title="Tirar da venda">✕</button>`}</li>`).join('')}</ul>` : ''}
        ${d.secretary ? '' : `<div class="pk-form" style="margin-top:10px">
          <div class="field" style="margin:0"><label for="pk-n">Sessões por semana</label><select id="pk-n" data-pk-n>${[1, 2, 3, 4, 5, 6, 7].map((n) => `<option value="${n}" ${n === 2 ? 'selected' : ''}>${n}x por semana</option>`).join('')}</select></div>
          <div class="field" style="margin:0"><label for="pk-v">Valor do mês (R$)</label><input id="pk-v" data-pk-v inputmode="decimal" placeholder="Ex.: 320,00"></div>
          <button type="button" class="btn secondary" data-pk-add>+ Adicionar pacote</button></div>`}`;
      $('[data-pk-v]', editor)?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('[data-pk-add]', editor).click(); } });
      $('[data-pk-add]', editor)?.addEventListener('click', async (e) => {
        e.currentTarget.disabled = true;
        try { await api('/api/agenda/packages', { method: 'POST', body: { per_week: Number($('[data-pk-n]', editor).value), price: $('[data-pk-v]', editor).value } }); toast('Pacote adicionado ✓ Já aparece no seu perfil.', '', { top: true }); } catch (ex) { toast(ex.message, 'error'); }
        renderPackages();
      });
      $$('[data-pk-del]', editor).forEach((b) => b.addEventListener('click', async () => {
        if (!await confirmDialog('Tirar este pacote da venda? Quem já comprou continua com o seu até o fim do mês.', { okLabel: 'Tirar' })) return;
        await api(`/api/agenda/packages/${b.dataset.pkDel}`, { method: 'DELETE' });
        renderPackages();
      }));
    }
    if (!box) return;
    const waiting = d.patients.filter((p) => p.status === 'aguardando_pagamento');
    const active = d.patients.filter((p) => p.status === 'ativo');
    box.classList.toggle('hidden', !waiting.length && !active.length);
    box.innerHTML = `<h2 style="margin:0">Pacotes dos pacientes</h2>
      ${waiting.length ? `<h3 style="margin:8px 0 0">Esperando o pagamento</h3>${waiting.map((p) => `<div class="appt-item"><div class="row" style="gap:10px;flex-wrap:nowrap">${avatar(p.patient.name, p.patient.photo, 'sm')}<div class="grow" style="min-width:0"><b>${esc(p.patient.name)}</b>
          <div class="small muted">${esc(p.label)} · ${money(p.price_cents)} · ${p.mode === 'auto' ? 'Pix automático (confirma sozinho)' : 'Pix na sua chave'}</div></div></div>
          ${p.mode === 'manual' && !d.secretary ? `<div class="small" style="margin-top:6px"><b>O Pix caiu na sua conta?</b></div><div class="bk-actions"><button type="button" class="btn sm" data-pk-ok="${p.id}">Sim, recebi</button><button type="button" class="btn sm secondary" data-pk-no="${p.id}">Não recebi</button></div>` : ''}</div>`).join('')}` : ''}
      ${active.length ? `<h3 style="margin:8px 0 0">Pacotes valendo</h3>${active.map((p) => `<div class="appt-item"><div class="row" style="gap:10px;flex-wrap:nowrap">${avatar(p.patient.name, p.patient.photo, 'sm')}<div class="grow" style="min-width:0"><b>${esc(p.patient.name)}</b>
          <div class="small muted">${esc(p.label)} · ${esc(p.period)}${p.used_this_week ? ` · ${p.used_this_week} de ${p.per_week} nesta semana` : ''}</div></div></div></div>`).join('')}` : ''}`;
    const confirmPk = async (id, received) => {
      if (!received && !await confirmDialog('O Pix não caiu? O pedido do pacote é cancelado e o paciente recebe um aviso na conversa.', { okLabel: 'Não recebi', danger: true })) return;
      try { await api(`/api/agenda/my-packages/${id}/confirm`, { method: 'POST', body: { received } }); toast(received ? 'Pacote ativado ✓ O paciente já pode marcar as sessões.' : 'Pedido cancelado.', '', { top: true }); } catch (ex) { toast(ex.message, 'error'); }
      renderPackages();
    };
    $$('[data-pk-ok]', box).forEach((b) => b.addEventListener('click', () => confirmPk(b.dataset.pkOk, true)));
    $$('[data-pk-no]', box).forEach((b) => b.addEventListener('click', () => confirmPk(b.dataset.pkNo, false)));
  }

  function render() { renderAgenda(); renderAsaas(); renderPackages(); }

  async function load() {
    try {
      settings = await api('/api/agenda/settings');
      render();
    } catch (e) { els.agenda.innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
    renderAppts().catch(() => {});
  }

  function mount(opts) {
    els = opts;
    G.bindActions(els.appts, (id) => G.findAppt(id));
    G.onChange(() => { if (!els.appts.closest('.hidden')) renderAppts().catch(() => {}); });
    setInterval(() => $$('[data-cd]', els.appts).forEach((el) => { el.textContent = G.countdown(Date.parse(el.dataset.cd) - Date.now()); }), 30000);
    setTimeout(() => renderPackages().catch(() => {}), 0); // pacotes em Meu perfil → Valores
    return { load };
  }

  window.AcoliaAgendaPro = { mount };
})();
