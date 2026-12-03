// Versão 3.2: painel da clínica — Profissionais, Recepção, Agenda da clínica e Financeiro
(function () {
  const A = () => window.Acolia;
  const esc = (s) => A().esc(s);
  const ic = (name, size = 18) => (A().ICONS[name] || '').replace('<svg', `<svg style="width:${size}px;height:${size}px"`);
  const money = (c) => A().money(c || 0);
  const when = (t) => (t ? new Date(String(t).replace(' ', 'T') + (String(t).includes('Z') ? '' : 'Z')).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '');
  const today = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const addDays = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const dayName = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
  const STATUS = { confirmada: ['Marcada', 'ok'], concluida: ['Realizada', ''], aguardando_paciente: ['Esperando o paciente', 'warn'], aguardando_pagamento: ['Esperando pagamento', 'warn'], aguardando_pix: ['Esperando pagamento', 'warn'] };

  async function linkModal(r, what) {
    await A().modal({
      title: 'Link pronto!',
      html: `<p class="small" style="margin-top:0">Mande ${what}. Quando aceitar, aparece aqui.</p><div class="link-box" style="word-break:break-all">${esc(r.url)}</div>
        <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:12px"><a class="btn" href="${esc(r.whatsapp)}" target="_blank" rel="noopener">${ic('chat', 18)} Mandar pelo WhatsApp</a><button type="button" class="btn secondary" data-copy>Copiar link</button></div>`,
      onOpen: (dlg) => dlg.querySelector('[data-copy]').addEventListener('click', () => A().copyText(r.url)),
      actions: [{ label: 'Fechar', class: 'secondary' }],
    });
  }

  // ---------- Profissionais ----------
  async function mountTeam(box) {
    let d;
    async function load() { try { d = await A().api('/api/clinic/team'); paint(); } catch (ex) { box.innerHTML = `<p class="muted">${esc(ex.message)}</p>`; } }
    function paint() {
      box.innerHTML = `<div class="card stack">
          <div class="row between" style="gap:8px;flex-wrap:wrap"><h2 style="margin:0">${ic('therapist', 22)} Profissionais da clínica (${d.members.length})</h2>${d.rating ? `<span>${A().ratingHtml(d.rating)}</span>` : ''}</div>
          <p class="small muted" style="margin:0">Convide os profissionais que atendem na clínica. Eles aceitam com a conta deles na Acolia e aparecem na página da clínica, cada um com o perfil, a agenda e as avaliações. Não custa nada para eles.</p>
          <div class="ct-list">${d.members.length ? d.members.map((p) => `<div class="ct-item">${A().avatar(p.name, p.photo, 'md')}<div class="grow" style="min-width:0"><b>${esc(p.name)}</b><div class="small muted">${esc(p.profession)}${p.registry ? ` · ${esc(p.registry)}` : ''}</div>
              ${p.rating ? A().ratingHtml(p.rating, { short: true }) : ''}${p.visible ? '' : ' <span class="badge warn">fora da vitrine</span>'}</div>
              <a class="btn ghost sm" href="/${esc(p.slug)}" target="_blank" rel="noopener">Perfil</a><button type="button" class="icon-btn" data-out="${p.id}" aria-label="Tirar ${esc(p.name)} da clínica">${ic('trash', 18)}</button></div>`).join('') : '<p class="muted small" style="margin:0">Nenhum profissional ainda.</p>'}</div>
          ${d.invites.length ? `<div class="sec-invites"><b class="small">Convites esperando</b>${d.invites.map((i) => `<div class="row between small" style="gap:8px"><span>${esc(i.name || 'Convite')} · vence em ${when(i.expires_at)}</span><button type="button" class="link-btn" data-inv-del="${esc(i.token)}">Cancelar</button></div>`).join('')}</div>` : ''}
          <button type="button" class="btn" data-invite style="width:max-content">${ic('userPlus', 18)} Convidar profissional</button>
        </div>`;
    }
    box.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      try {
        if (b.matches('[data-invite]')) {
          let name = '';
          const v = await A().modal({ title: 'Convidar profissional', html: '<p class="small" style="margin-top:0">Você gera um link e manda pelo WhatsApp. O profissional entra com a conta dele na Acolia (ou cria uma) e aceita. O link vale 14 dias.</p><div class="field"><label>Nome do profissional <span class="muted small" style="font-weight:600">(opcional)</span></label><input data-n maxlength="80"></div>',
            onOpen: (dlg) => dlg.querySelector('[data-n]').addEventListener('input', (ev) => { name = ev.target.value; }), actions: [{ label: 'Cancelar', class: 'secondary' }, { label: 'Gerar link', value: 'ok' }] });
          if (v !== 'ok') return;
          const r = await A().api('/api/clinic/invites', { method: 'POST', body: { name } });
          d = r; paint();
          await linkModal(r, 'para o profissional');
        } else if (b.matches('[data-out]')) {
          const p = d.members.find((x) => String(x.id) === b.dataset.out);
          if (!(await A().confirmDialog(`Tirar ${p.name} da clínica? Ele sai da página da clínica e a recepção deixa de ver a agenda dele. O perfil dele continua na Acolia.`, { okLabel: 'Tirar', danger: true }))) return;
          d = await A().api(`/api/clinic/members/${p.id}`, { method: 'DELETE' }); paint();
        } else if (b.matches('[data-inv-del]')) {
          d = await A().api(`/api/clinic/invites/${encodeURIComponent(b.dataset.invDel)}`, { method: 'DELETE' }); paint();
        }
      } catch (ex) { A().toast(ex.message, 'error'); }
    });
    await load();
  }

  // ---------- Recepção ----------
  async function mountStaff(box) {
    let d;
    async function load() { try { d = await A().api('/api/clinic/team'); paint(); } catch (ex) { box.innerHTML = `<p class="muted">${esc(ex.message)}</p>`; } }
    const boxes = (perms, attr) => d.perms.map((p) => `<label class="sec-perm"><input type="checkbox" ${attr}="${p.key}" ${perms[p.key] ? 'checked' : ''}><span><b>${esc(p.label)}</b><small>${esc(p.help)}</small></span></label>`).join('');
    function paint() {
      box.innerHTML = `<div class="card stack">
          <h2 style="margin:0">${ic('users', 22)} Recepção</h2>
          <p class="small muted" style="margin:0">As recepcionistas cuidam da <b>agenda, das conversas e dos pacientes de todos os profissionais da clínica</b>, numa conta só (trocam de profissional no painel). Elas <b>nunca</b> veem o prontuário nem entram nas consultas por vídeo.</p>
          <div class="notice small"><b>A 1ª recepcionista é grátis.</b> Cada uma a mais custa <b>${money(d.billing.extra_cents)} por mês</b>, somado à mensalidade da clínica${d.billing.extras ? ` (hoje: +${money(d.billing.total_extra_cents)} por ${d.billing.extras} a mais)` : ''}.</div>
          <div class="sec-list">${d.staff.length ? d.staff.map((x) => `<div class="sec-item card flat" data-staff="${x.id}">
              <div class="row between" style="gap:8px;flex-wrap:nowrap"><div class="row" style="gap:10px;flex-wrap:nowrap;min-width:0">${A().avatar(x.name, null, 'sm')}<div style="min-width:0"><b>${esc(x.name)}</b> ${d.staff.indexOf(x) < d.billing.free ? '<span class="badge ok">grátis</span>' : `<span class="badge">${money(d.billing.extra_cents)}/mês</span>`}<div class="small muted">${esc(x.login)}</div><div class="small muted">${x.last_login_at ? `Último acesso: ${when(x.last_login_at)}` : 'Ainda não entrou'}</div></div></div>
                <button type="button" class="icon-btn" data-staff-del="${x.id}" aria-label="Tirar ${esc(x.name)}">${ic('trash', 18)}</button></div>
              <details class="sec-perms-box"><summary class="small"><b>O que ${esc(x.name.split(' ')[0])} pode fazer</b></summary><div class="sec-perms">${boxes(x.perms, 'data-sperm')}</div></details></div>`).join('') : '<p class="muted small" style="margin:0">Nenhuma recepcionista ainda.</p>'}</div>
          ${d.staff_invites.length ? `<div class="sec-invites"><b class="small">Convites esperando</b>${d.staff_invites.map((i) => `<div class="row between small" style="gap:8px"><span>${esc(i.name || 'Convite')} · vence em ${when(i.expires_at)}</span><button type="button" class="link-btn" data-sinv-del="${esc(i.token)}">Cancelar</button></div>`).join('')}</div>` : ''}
          <button type="button" class="btn" data-staff-invite style="width:max-content">${ic('userPlus', 18)} Convidar recepcionista</button>
        </div>`;
    }
    box.addEventListener('change', async (e) => {
      const cb = e.target.closest('[data-sperm]');
      if (!cb) return;
      const item = cb.closest('[data-staff]');
      const perms = Object.fromEntries([...item.querySelectorAll('[data-sperm]')].map((i) => [i.dataset.sperm, i.checked]));
      try { d = await A().api(`/api/clinic/staff/${item.dataset.staff}`, { method: 'PUT', body: { perms } }); A().toast('Permissões salvas ✓'); } catch (ex) { A().toast(ex.message, 'error'); cb.checked = !cb.checked; }
    });
    box.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      try {
        if (b.matches('[data-staff-invite]')) {
          let name = '';
          const perms = Object.fromEntries(d.perms.map((p) => [p.key, p.key !== 'financeiro']));
          const v = await A().modal({ title: 'Convidar recepcionista',
            html: `<p class="small" style="margin-top:0">Ela abre o link, cria a conta (nome, e-mail, WhatsApp e senha) e já entra no painel, com a agenda dos profissionais da clínica.</p>
              <div class="field"><label>Nome dela <span class="muted small" style="font-weight:600">(opcional)</span></label><input data-n maxlength="80"></div>
              <div class="small" style="font-weight:700;margin-bottom:4px">O que ela vai poder fazer</div><div class="sec-perms">${d.perms.map((p) => `<label class="sec-perm"><input type="checkbox" data-ip="${p.key}" ${perms[p.key] ? 'checked' : ''}><span><b>${esc(p.label)}</b><small>${esc(p.help)}</small></span></label>`).join('')}</div>`,
            onOpen: (dlg) => { dlg.querySelector('[data-n]').addEventListener('input', (ev) => { name = ev.target.value; }); dlg.querySelectorAll('[data-ip]').forEach((i) => i.addEventListener('change', () => { perms[i.dataset.ip] = i.checked; })); },
            actions: [{ label: 'Cancelar', class: 'secondary' }, { label: 'Gerar link', value: 'ok' }] });
          if (v !== 'ok') return;
          if (d.billing.count >= d.billing.free && !(await A().confirmDialog(`A clínica já tem ${d.billing.count} recepcionista(s). Esta vai somar ${money(d.billing.extra_cents)} por mês na mensalidade da clínica (só quando ela aceitar o convite). Continuar?`, { okLabel: 'Continuar' }))) return;
          const r = await A().api('/api/clinic/staff/invites', { method: 'POST', body: { name, perms } });
          d = r; paint();
          await linkModal(r, 'para a recepcionista');
        } else if (b.matches('[data-staff-del]')) {
          const x = d.staff.find((s) => String(s.id) === b.dataset.staffDel);
          if (!(await A().confirmDialog(`Tirar ${x.name} da recepção? Ela deixa de ver a agenda dos profissionais da clínica na hora.`, { okLabel: 'Tirar', danger: true }))) return;
          d = await A().api(`/api/clinic/staff/${x.id}`, { method: 'DELETE' }); paint();
        } else if (b.matches('[data-sinv-del]')) {
          d = await A().api(`/api/clinic/staff/invites/${encodeURIComponent(b.dataset.sinvDel)}`, { method: 'DELETE' }); paint();
        }
      } catch (ex) { A().toast(ex.message, 'error'); }
    });
    await load();
  }

  // ---------- Agenda da clínica ----------
  async function mountAgenda(box) {
    let from = today();
    let days = 1;
    let pro = '';
    async function load() {
      box.innerHTML = '<div class="spinner"></div>';
      let d;
      try { d = await A().api(`/api/clinic/agenda?from=${from}&days=${days}`); } catch (ex) { box.innerHTML = `<p class="muted">${esc(ex.message)}</p>`; return; }
      const items = d.items.filter((a) => !pro || String(a.professional.id) === pro);
      const byDay = {};
      for (const a of items) (byDay[a.date] ||= []).push(a);
      const dates = days === 1 ? [from] : Array.from({ length: 7 }, (_, i) => addDays(from, i));
      box.innerHTML = `<div class="card stack">
          <div class="row between" style="gap:8px;flex-wrap:wrap"><h2 style="margin:0">${ic('calendar', 22)} Agenda da clínica</h2>
            <div class="st-seg"><button type="button" class="${days === 1 ? 'on' : ''}" data-days="1">Dia</button><button type="button" class="${days === 7 ? 'on' : ''}" data-days="7">Semana</button></div></div>
          <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><button type="button" class="icon-btn" data-prev aria-label="Anterior">‹</button><b>${days === 1 ? esc(dayName(from)) : `${from.split('-').reverse().join('/')} a ${addDays(from, 6).split('-').reverse().join('/')}`}</b><button type="button" class="icon-btn" data-next aria-label="Próximo">›</button>
            <button type="button" class="btn ghost sm" data-today>Hoje</button>
            <select data-pro aria-label="Profissional"><option value="">Todos os profissionais</option>${d.members.map((m) => `<option value="${m.id}" ${String(m.id) === pro ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></div>
          <p class="small muted" style="margin:0">${items.length} consulta${items.length === 1 ? '' : 's'}. Para marcar, remarcar ou cancelar, a recepção entra no painel e escolhe o profissional.</p>
          ${dates.map((dt) => `<div class="ca-day"><h3>${esc(dayName(dt))}</h3>${(byDay[dt] || []).length ? (byDay[dt] || []).map((a) => `<div class="ca-item">
              <b class="ca-time">${esc(a.time)}<small>${esc(a.end)}</small></b>
              <div class="grow" style="min-width:0"><b>${esc(a.patient)}</b><div class="small muted">${esc(a.professional.name)} · ${a.modality === 'presencial' ? `presencial${a.place ? ` (${esc(a.place)})` : ''}` : 'online'} · ${esc(a.billing)}${a.price_cents ? ` · ${money(a.price_cents)}` : ''}</div></div>
              <span class="badge ${STATUS[a.status]?.[1] || ''}">${esc(STATUS[a.status]?.[0] || a.status)}</span></div>`).join('') : '<p class="small muted" style="margin:0">Sem consultas.</p>'}</div>`).join('')}
        </div>`;
      box.querySelectorAll('[data-days]').forEach((b) => b.addEventListener('click', () => { days = Number(b.dataset.days); load(); }));
      box.querySelector('[data-prev]').addEventListener('click', () => { from = addDays(from, -days); load(); });
      box.querySelector('[data-next]').addEventListener('click', () => { from = addDays(from, days); load(); });
      box.querySelector('[data-today]').addEventListener('click', () => { from = today(); load(); });
      box.querySelector('[data-pro]').addEventListener('change', (e) => { pro = e.target.value; load(); });
    }
    await load();
  }

  // ---------- Financeiro ----------
  async function mountFinance(box) {
    let ym = today().slice(0, 7);
    const M = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
    async function load() {
      box.innerHTML = '<div class="spinner"></div>';
      let d;
      try { d = await A().api(`/api/clinic/finance?ym=${ym}`); } catch (ex) { box.innerHTML = `<p class="muted">${esc(ex.message)}</p>`; return; }
      const [y, m] = ym.split('-').map(Number);
      const t = d.totals;
      box.innerHTML = `<div class="card stack">
          <div class="row between" style="gap:8px;flex-wrap:wrap"><h2 style="margin:0">${ic('money', 22)} Financeiro da clínica</h2>
            <div class="row" style="gap:6px"><button type="button" class="icon-btn" data-prev aria-label="Mês anterior">‹</button><b>${M[m - 1].charAt(0).toUpperCase() + M[m - 1].slice(1)} de ${y}</b><button type="button" class="icon-btn" data-next aria-label="Próximo mês">›</button></div></div>
          <div class="st-grid">
            <div class="st-tile"><span class="small muted">Consultas realizadas</span><b>${t.realizadas}</b></div>
            <div class="st-tile"><span class="small muted">Marcadas (a acontecer)</span><b>${t.marcadas}</b></div>
            <div class="st-tile"><span class="small muted">Pelo plano de saúde</span><b>${t.convenio}</b></div>
            <div class="st-tile"><span class="small muted">Valor das realizadas</span><b>${money(t.recebido_cents)}</b></div>
            <div class="st-tile"><span class="small muted">Valor das marcadas</span><b>${money(t.a_receber_cents)}</b></div>
          </div>
          <div class="table-wrap"><table><thead><tr><th>Profissional</th><th>Realizadas</th><th>Marcadas</th><th>Plano</th><th>Valor realizado</th><th>A receber</th><th>Nota</th></tr></thead><tbody>
            ${d.items.length ? d.items.map((p) => `<tr><td><b>${esc(p.name)}</b><div class="small muted">${esc(p.profession)}</div></td><td class="center">${p.realizadas}</td><td class="center">${p.marcadas}</td><td class="center">${p.convenio}</td><td>${money(p.recebido_cents)}</td><td>${money(p.a_receber_cents)}</td><td>${p.rating ? A().ratingHtml(p.rating, { short: true }) : '—'}</td></tr>`).join('')
              : '<tr><td colspan="7" class="muted center">Nenhum profissional na clínica ainda.</td></tr>'}</tbody></table></div>
          <p class="small muted" style="margin:0">Valores das consultas pagas pelo app ou no consultório. O dinheiro das consultas vai direto para cada profissional: a Acolia não fica com nada.</p>
        </div>`;
      const shift = (n) => { const dt = new Date(Date.UTC(y, m - 1 + n, 1)); ym = dt.toISOString().slice(0, 7); load(); };
      box.querySelector('[data-prev]').addEventListener('click', () => shift(-1));
      box.querySelector('[data-next]').addEventListener('click', () => shift(1));
    }
    await load();
  }

  window.AcoliaClinicPanel = { mountTeam, mountStaff, mountAgenda, mountFinance };
})();
