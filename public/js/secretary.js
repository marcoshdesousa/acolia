/* Versão 1.1.3 — Secretária e Chamadas.
   - Meu perfil (só o profissional): criar a secretária. O sistema gera o login e a senha (aleatórios).
   - Painel da secretária: o mesmo do profissional, com limites (não entra nas chamadas, não muda perfil,
     senha, conta nem pagamento, não vê o código único).
   - Chamadas (só o profissional): a próxima chamada em destaque e as outras pequenas embaixo. */
(function () {
  'use strict';
  const { $, $$, esc, api, toast, confirmDialog, copyText, avatar, ICONS } = window.Acolia;
  const ic = (name, s = 18) => ICONS[name].replace('<svg', `<svg style="width:${s}px;height:${s}px"`);

  // ---------- Secretárias (versão 3.1): Configurações do profissional ----------
  const money = (c) => `R$ ${(c / 100).toFixed(2).replace('.', ',')}`;
  const when = (t) => (t ? new Date(String(t).replace(' ', 'T') + (String(t).includes('Z') ? '' : 'Z')).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '');
  function card(root) {
    if (!root) return;
    let d = null;
    const permBoxes = (perms, attr) => d.perms.map((p) => `<label class="sec-perm"><input type="checkbox" ${attr}="${p.key}" ${perms[p.key] ? 'checked' : ''}><span><b>${esc(p.label)}</b><small>${esc(p.help)}</small></span></label>`).join('');
    function paint() {
      const b = d.billing;
      root.innerHTML = `<h2 style="margin:0">${ic('users', 22)} Secretárias</h2>
        <p class="small muted" style="margin:0">Sua secretária cuida das conversas, da agenda e dos pacientes para você. Ela tem login próprio e só vê o que você liberar. <b>Nunca</b> vê o prontuário, não entra nas consultas por vídeo, não envia documentos e não mexe no pagamento.</p>
        <div class="sec-price small"><b>A 1ª secretária é grátis.</b> Cada secretária a mais custa <b>${money(b.extra_cents)} por mês</b>, somado à sua mensalidade${b.extras ? ` (hoje: +${money(b.total_extra_cents)} por ${b.extras} a mais)` : ''}.</div>
        <div class="sec-list">${d.items.length ? d.items.map((x, i) => `<div class="sec-item card flat" data-sec="${x.id}">
            <div class="row between" style="gap:8px;flex-wrap:nowrap"><div class="row" style="gap:10px;flex-wrap:nowrap;min-width:0">${avatar(x.name, null, 'sm')}<div style="min-width:0"><b>${esc(x.name)}</b>${x.clinic ? ` <span class="badge">recepção da ${esc(x.clinic)}</span>` : (d.items.filter((y) => !y.clinic).indexOf(x) >= b.free ? ` <span class="badge">${money(b.extra_cents)}/mês</span>` : ' <span class="badge ok">grátis</span>')}
              <div class="small muted">${esc(x.login || 'login antigo')}${x.phone ? ` · ${esc(Acolia.fmtPhone ? Acolia.fmtPhone(x.phone) : x.phone)}` : ''}</div>
              <div class="small muted">${x.last_login_at ? `Último acesso: ${when(x.last_login_at)}` : 'Ainda não entrou'}</div></div></div>
              <button type="button" class="icon-btn" data-sec-del="${x.id}" aria-label="Tirar ${esc(x.name)}" title="Tirar">${ic('trash', 18)}</button></div>
            <details class="sec-perms-box"><summary class="small"><b>O que ${esc(x.name.split(' ')[0])} pode fazer</b></summary><div class="sec-perms">${permBoxes(x.perms, 'data-perm')}</div></details>
          </div>`).join('') : '<p class="muted small" style="margin:0">Você ainda não tem secretária.</p>'}</div>
        ${d.invites.length ? `<div class="sec-invites"><b class="small">Convites esperando</b>${d.invites.map((i) => `<div class="row between small" style="gap:8px"><span>${esc(i.name || 'Convite')} · vence em ${when(i.expires_at)}</span><button type="button" class="link-btn" data-inv-del="${esc(i.token)}">Cancelar convite</button></div>`).join('')}</div>` : ''}
        <button type="button" class="btn" data-sec-invite style="width:max-content">${ic('userPlus', 18)} Convidar secretária</button>
        <button type="button" class="btn ghost sm" data-sec-log style="width:max-content">Ver o que as secretárias fizeram</button>`;
    }
    async function load() {
      try { d = await api('/api/professional/secretaries'); paint(); } catch (ex) { root.innerHTML = `<p class="muted small">${esc(ex.message)}</p>`; }
    }
    root.addEventListener('change', async (e) => {
      const box = e.target.closest('[data-perm]');
      if (!box) return;
      const item = box.closest('[data-sec]');
      const perms = Object.fromEntries($$('[data-perm]', item).map((i) => [i.dataset.perm, i.checked]));
      try { d = await api(`/api/professional/secretaries/${item.dataset.sec}`, { method: 'PUT', body: { perms } }); toast('Permissões salvas ✓'); } catch (ex) { toast(ex.message, 'error'); box.checked = !box.checked; }
    });
    root.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      try {
        if (b.matches('[data-sec-invite]')) {
          const extra = d.billing.count >= d.billing.free;
          let name = '';
          const perms = { ...Object.fromEntries(d.perms.map((p) => [p.key, p.key !== 'financeiro'])) };
          const v = await window.Acolia.modal({
            title: 'Convidar secretária',
            html: `<p class="small" style="margin-top:0">Você gera um link e manda pelo WhatsApp. Ela abre, cria a conta dela (nome, e-mail, WhatsApp e senha) e já entra no seu painel. O link vale 7 dias.</p>
              ${extra ? `<div class="notice warn small" style="margin:0 0 10px">Você já tem ${d.billing.count} secretária(s). Esta vai custar <b>${money(d.billing.extra_cents)} por mês</b>, somado à sua mensalidade, a partir do próximo pagamento.</div>` : '<div class="notice info small" style="margin:0 0 10px">A 1ª secretária é <b>grátis</b>.</div>'}
              <div class="field"><label>Nome dela <span class="muted small" style="font-weight:600">(opcional)</span></label><input data-inv-name maxlength="80" placeholder="Ex.: Ana Paula"></div>
              <div class="small" style="font-weight:700;margin-bottom:4px">O que ela vai poder fazer</div>
              <div class="sec-perms">${d.perms.map((p) => `<label class="sec-perm"><input type="checkbox" data-inv-perm="${p.key}" ${perms[p.key] ? 'checked' : ''}><span><b>${esc(p.label)}</b><small>${esc(p.help)}</small></span></label>`).join('')}</div>`,
            onOpen: (dlg) => {
              $('[data-inv-name]', dlg).addEventListener('input', (ev) => { name = ev.target.value; });
              $$('[data-inv-perm]', dlg).forEach((i) => i.addEventListener('change', () => { perms[i.dataset.invPerm] = i.checked; }));
            },
            actions: [{ label: 'Cancelar', class: 'secondary' }, { label: 'Gerar link', value: 'ok' }],
          });
          if (v !== 'ok') return;
          const r = await api('/api/professional/secretaries/invites', { method: 'POST', body: { name, perms } });
          d = r;
          paint();
          await window.Acolia.modal({
            title: 'Link pronto!',
            html: `<p class="small" style="margin-top:0">Mande para a sua secretária. Quando ela criar a conta, aparece aqui.</p>
              <div class="link-box" style="word-break:break-all">${esc(r.url)}</div>
              <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:12px"><a class="btn" href="${esc(r.whatsapp)}" target="_blank" rel="noopener">${ic('chat', 18)} Mandar pelo WhatsApp</a><button type="button" class="btn secondary" data-copy-inv>Copiar link</button></div>`,
            onOpen: (dlg) => $('[data-copy-inv]', dlg).addEventListener('click', () => copyText(r.url)),
            actions: [{ label: 'Fechar', class: 'secondary' }],
          });
        } else if (b.matches('[data-sec-del]')) {
          const x = d.items.find((i) => String(i.id) === b.dataset.secDel);
          if (!await confirmDialog(`Tirar ${x.name} das suas secretárias? Ela sai do seu painel na hora. As mensagens que ela mandou continuam na conversa.`, { okLabel: 'Tirar', danger: true })) return;
          d = await api(`/api/professional/secretaries/${x.id}`, { method: 'DELETE' });
          paint();
          toast('Secretária retirada');
        } else if (b.matches('[data-inv-del]')) {
          d = await api(`/api/professional/secretaries/invites/${encodeURIComponent(b.dataset.invDel)}`, { method: 'DELETE' });
          paint();
        } else if (b.matches('[data-sec-log]')) {
          const { items } = await api('/api/professional/secretaries/log');
          window.Acolia.modal({
            title: 'O que as secretárias fizeram',
            html: items.length ? `<ul class="sec-log">${items.map((l) => `<li><b>${esc(l.name || 'Secretária')}</b> ${esc(l.action.charAt(0).toLowerCase() + l.action.slice(1))}<small class="muted">${when(l.at)}</small></li>`).join('')}</ul>` : '<p class="muted">Nada ainda.</p>',
            actions: [{ label: 'Fechar' }],
          });
        }
      } catch (ex) { toast(ex.message, 'error'); }
    });
    load();
  }

  // ---------- Painel da secretária: só o que o profissional liberou ----------
  function lockPanel(me, sec = {}) {
    const perms = sec.perms || {};
    $$('[data-pro-only]').forEach((el) => el.remove());
    const hideNav = (v) => { $$(`[data-nav="${v}"]`).forEach((a) => a.remove()); $(`[data-view="${v}"]`)?.remove(); };
    if (!perms.chat) hideNav('conversas');
    if (!perms.financeiro) hideNav('financeiro');
    hideNav('chamadas');
    if (!perms.pacientes) $('[data-my-patients]')?.remove();
    if (!perms.agenda) {
      $('[data-agenda-card]')?.insertAdjacentHTML('beforebegin', '<div class="notice small">Você vê a agenda, mas o profissional não liberou marcar ou mudar consultas para você.</div>');
    }
    const form = $('[data-profile-form]');
    if (form) {
      if (!perms.perfil) {
        $$('input, select, textarea, button', form).forEach((el) => { el.disabled = true; });
        form.insertAdjacentHTML('afterbegin', '<div class="notice small" style="margin-bottom:12px">O profissional não liberou mudar o perfil para você.</div>');
      } else {
        ['name', 'phone', 'email', 'bio', 'price', 'price_presencial'].forEach((n) => { if (form[n]) { form[n].disabled = true; form[n].closest('.field')?.classList.add('sec-locked'); } });
        $('[data-sp-picker]', form)?.closest('.field')?.classList.add('sec-locked', 'sec-locked-box');
        $$('input[name="presencial_price"]', form).forEach((r) => { r.disabled = true; });
        $('[data-pres-price]', form)?.classList.add('sec-locked');
        form.insertAdjacentHTML('afterbegin', '<div class="notice small" style="margin-bottom:12px">Nome, WhatsApp, e-mail, especialidades, "Sobre você" e valor da consulta só o profissional muda. Você pode mudar serviços, planos de saúde, endereços, currículo e redes sociais.</div>');
      }
    }
    $('[data-slug-form]')?.remove();
    $('[data-photo-input]')?.closest('label')?.remove();
    if (!perms.perfil) $('[data-photos-card]')?.remove();
    // Engrenagem: a conta dela (trocar de profissional, senha, sair)
    const conta = $('[data-view="conta"]');
    const pros = sec.pros || [];
    if (conta) {
      conta.innerHTML = `<h1 style="font-size:1.5rem">Configurações</h1>
        <div class="card stack">
          <div class="row" style="gap:10px">${avatar(sec.name || 'Secretária', null, 'md')}<div><b>${esc(sec.name || 'Secretária')}</b><div class="small muted">${esc(sec.login || '')}</div></div></div>
          <p style="margin:0">Você está ajudando <b>${esc(me.name)}</b>.</p>
          ${pros.length > 1 ? `<div class="field" style="margin:0"><label>Trocar de profissional</label><div class="sec-pros">${pros.map((p) => `<button type="button" class="sec-pro ${p.id === me.id ? 'on' : ''}" data-switch="${p.id}">${avatar(p.name, p.photo, 'sm')}<span><b>${esc(p.name)}</b><small>${esc(p.profession)}</small></span></button>`).join('')}</div></div>` : ''}
          <div class="small muted">O que você pode fazer: ${Object.entries({ chat: 'conversas', agenda: 'agenda e consultas', pacientes: 'pacientes', perfil: 'perfil', financeiro: 'financeiro' }).filter(([k]) => perms[k]).map(([, v]) => v).join(', ') || 'só ver'}.</div>
          <div class="row" style="gap:8px;flex-wrap:wrap"><button type="button" class="btn secondary" data-install>Instalar o app</button><button type="button" class="btn secondary" data-enable-push>Ativar notificações</button></div>
        </div>
        <form class="card stack" data-sec-pw style="margin-top:16px"><h2 style="margin:0">Trocar a minha senha</h2>
          <div class="field" style="margin:0"><label>Senha atual</label><input type="password" name="current" autocomplete="current-password" required></div>
          <div class="field" style="margin:0"><label>Senha nova</label><input type="password" name="password" minlength="6" autocomplete="new-password" required></div>
          <button class="btn" type="submit">Salvar senha</button></form>
        <button class="btn secondary block" style="margin-top:16px" data-sec-logout>Sair</button>`;
      $('[data-sec-logout]', conta).addEventListener('click', () => window.Acolia.logout('/entrar#profissional'));
      $$('[data-switch]', conta).forEach((b) => b.addEventListener('click', async () => {
        if (Number(b.dataset.switch) === me.id) return;
        try { await api('/api/secretaria/trocar', { method: 'POST', body: { professional_id: Number(b.dataset.switch) } }); location.href = '/painel'; } catch (ex) { toast(ex.message, 'error'); }
      }));
      window.Acolia.handleForm($('[data-sec-pw]', conta), async (dd, f) => { await api('/api/secretaria/senha', { method: 'POST', body: dd }); f.reset(); toast('Senha trocada ✓'); });
    }
    // No topo: de quem ela é secretária (e trocar)
    // O selo "Profissional" vira "Secretária · Helena" (toca para trocar de profissional)
    const badge = document.querySelector('.topbar .brand .badge');
    if (badge && !$('[data-sec-chip]')) {
      badge.outerHTML = `<a class="sec-chip" data-sec-chip href="#conta" title="Trocar de profissional">Secretária · ${esc(me.name.split(' ')[0])}${pros.length > 1 ? ' ▾' : ''}</a>`;
    }
  }

  // ---------- Chamadas (só o profissional) ----------
  let callsTimer = null;
  async function renderCalls(root) {
    const G = window.AcoliaAgenda;
    let list;
    try { list = await G.loadUpcoming(); } catch (ex) { root.innerHTML = `<p class="muted">${esc(ex.message)}</p>`; return; }
    const calls = list.filter((a) => a.status === 'confirmada' && a.modality !== 'presencial').sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
    if (!calls.length) {
      root.innerHTML = `<div class="card empty-calls">${ic('video', 34)}<p style="margin:8px 0 0"><b>Nenhuma chamada marcada.</b></p><p class="small muted" style="margin:4px 0 0">Quando um paciente confirmar uma consulta, a chamada aparece aqui.</p></div>`;
      return;
    }
    const [first, ...rest] = calls;
    // Limite para o profissional entrar (horário + tolerância); depois disso o paciente é reembolsado
    const deadline = (a) => new Date(Date.parse(a.start_at) + (G.rules?.PRO_GRACE_MIN || 3) * 60e3)
      .toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
    const left = (a) => Date.parse(a.start_at) - Date.now();
    const status = (a) => (a.can.enter_call ? '<span class="badge ok">Chamada aberta</span>'
      : left(a) > 0 ? `<span class="badge">Faltam <b data-cd="${esc(a.start_at)}">${G.countdown(left(a))}</b></span>` : '<span class="badge warn">Acontecendo agora</span>');
    root.innerHTML = `<div class="card call-next">
        <div class="small muted" style="font-weight:800;letter-spacing:.04em">PRÓXIMA CHAMADA</div>
        <div class="row" style="gap:12px;flex-wrap:nowrap;align-items:center">${avatar(first.patient.name, first.patient.photo, 'lg')}
          <div class="grow" style="min-width:0"><h2 style="margin:0">${esc(first.patient.name)}</h2>
            <div class="muted">${esc(first.when)} · ${first.minutes} min</div><div style="margin-top:6px">${status(first)}</div></div></div>
        ${first.can.enter_call
          ? `<button type="button" class="btn block call-enter" data-call-enter="${first.id}">${ic('video', 22)} Entrar na chamada</button>`
          : '<p class="small muted" style="margin:0">O botão <b>Entrar na chamada</b> aparece aqui 5 minutos antes do horário.</p>'}
        <p class="small" style="margin:0">Entre até as <b>${esc(deadline(first))}</b> (${G.rules?.PRO_GRACE_MIN || 3} minutos depois do horário). Depois disso a chamada fecha e o paciente é reembolsado.</p>
        <button type="button" class="btn ghost sm" data-call-chat="${first.id}">${ic('chat', 16)} Abrir a conversa</button>
      </div>
      ${rest.length ? `<h2 style="margin:20px 0 8px;font-size:1.05rem">Depois (${rest.length})</h2>
      <div class="call-rest">${rest.map((a) => `<button type="button" class="call-row" data-call-chat="${a.id}">
          ${avatar(a.patient.name, a.patient.photo, 'sm')}<span class="grow"><b>${esc(a.patient.name)}</b><span class="small muted">${esc(a.when)}</span></span></button>`).join('')}</div>` : ''}`;
  }
  function mountCalls(root) {
    root.addEventListener('click', (e) => {
      const en = e.target.closest('[data-call-enter]');
      const G = window.AcoliaAgenda;
      if (en) {
        const a = G.findAppt(Number(en.dataset.callEnter));
        if (a?.call_code) window.open(`/atendimento?codigo=${encodeURIComponent(a.call_code)}`, '_blank', 'noopener');
        return;
      }
      const ch = e.target.closest('[data-call-chat]');
      if (ch) {
        const a = G.findAppt(Number(ch.dataset.callChat));
        if (a?.conversation_id) location.hash = `conversas/${a.conversation_id}`;
      }
    });
    const load = () => renderCalls(root);
    window.AcoliaAgenda?.onChange(() => { if (!root.closest('.hidden')) load(); });
    clearInterval(callsTimer);
    callsTimer = setInterval(() => {
      if (root.closest('.hidden')) return;
      $$('[data-cd]', root).forEach((el) => { el.textContent = window.AcoliaAgenda.countdown(Date.parse(el.dataset.cd) - Date.now()); });
    }, 30000);
    return { load };
  }

  window.AcoliaSecretary = { card, lockPanel, mountCalls };
})();
