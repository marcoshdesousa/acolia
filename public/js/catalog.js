/* Vitrine de profissionais (usada na página inicial e no app do paciente) */
(function () {
  'use strict';
  const { $, $$, esc, api, ICONS, avatar, money, toast, modal, ufOptions, bindUfCity } = window.Acolia;

  function priceLine(p) {
    const place = p.locked ? '' : `<span class="badge ${p.near ? 'ok' : ''}">${ICONS.pin.replace('<svg', '<svg style="width:14px;height:14px"')} ${esc(p.city)} - ${esc(p.state)}</span>`;
    const where = `<div class="meta">${place}
      <span class="badge">Atende online</span>${p.has_clinic ? '<span class="badge">Atende presencial</span>' : ''}${p.accepts_insurance ? '<span class="badge ok">Aceita plano de saúde</span>' : ''}</div>`;
    if (p.locked) {
      return `<div class="locked">${ICONS.lock.replace('<svg', '<svg style="width:18px;height:18px"')} Valores e localização: crie sua conta grátis para ver</div>${where}`;
    }
    const bits = [];
    // Sempre o menor valor (online ou presencial); os dois aparecem no perfil
    const min = p.price_min_cents != null ? p.price_min_cents : p.price_cents;
    if (min != null) bits.push(p.price_same === false ? `<span class="muted small">a partir de</span> <span class="price">${money(min)}</span> <span class="muted small">/ sessão</span>`
      : `<span class="price">${money(min)}</span> <span class="muted small">/ sessão${p.price_presencial_cents != null ? ' online e presencial' : ' online'}</span>`);
    else bits.push('<span class="muted small">Valor a combinar</span>');
    return `<div>${bits.join(' ')}</div>${where}`;
  }

  // Quando tem horário: Hoje, Amanhã, Esta semana ou a data
  function whenLabel(nx) {
    if (!nx || !nx.date) return null;
    const t = new Date();
    const today = Date.UTC(t.getFullYear(), t.getMonth(), t.getDate());
    const [y, m, d] = nx.date.split('-').map(Number);
    const days = Math.round((Date.UTC(y, m - 1, d) - today) / 864e5);
    if (days <= 0) return { text: 'Hoje', now: true };
    if (days === 1) return { text: 'Amanhã', now: true };
    if (days <= 6) return { text: 'Esta semana', now: false };
    return { text: `A partir de ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`, now: false };
  }
  // Cartão da vitrine: foto grande, selo de verificado no canto, quando tem horário, nome, profissão,
  // as 2 especialidades principais (o profissional escolhe) e o valor (o mais barato, "a partir de")
  function card(p, { profileHref }) {
    const sp = String(p.specialties || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 2);
    const min = p.price_min_cents != null ? p.price_min_cents : p.price_cents;
    const when = whenLabel(p.next_available || p.next_hint);
    // Versão 2.7: os próximos horários livres aparecem no cartão (tocar abre o perfil, onde marca)
    const nx = p.next_available;
    const slots = nx && Array.isArray(nx.times) && nx.times.length && !p.test_only
      ? `<div class="pc-slots"><span class="small muted">${esc(nx.label)}:</span>${nx.times.map((t) => `<span class="pc-slot">${esc(t)}</span>`).join('')}${nx.more ? `<span class="pc-slot more">+${nx.more}</span>` : ''}</div>` : '';
    const ini = String(p.name || '').split(/\s+/).filter(Boolean).map((w) => w[0]).filter((c, i, a) => i === 0 || i === a.length - 1).join('').toUpperCase();
    const price = p.locked
      ? `<div class="pc-price lock">${ICONS.lock || ''} Entre para ver o valor</div>`
      : min != null
        ? `<div class="pc-price">${p.price_same === false ? '<small>a partir de</small>' : ''}<b>${money(min)}</b></div>`
        : '<div class="pc-price"><small>Valor a combinar</small></div>';
    return `<article class="card pro-card mini" data-id="${p.id}">
      <a class="pc-link" href="${profileHref(p)}" aria-label="Ver o perfil de ${esc(p.name)}"></a>
      <div class="pc-top">
        ${p.photo ? `<img src="${esc(p.photo)}" alt="" loading="lazy">` : `<div class="pc-ini">${esc(ini)}</div>`}
        ${p.verified ? `<span class="pc-ok" title="Verificado pela Acolia">${Acolia.verifiedBadge}</span>` : ''}
        ${when ? `<span class="pc-when ${when.now ? 'now' : ''}"><i></i>${esc(when.text)}</span>` : ''}
      </div>
      <div class="pc-body">
        <div class="pc-name">${esc(p.name)}</div>
        <div class="pc-prof">${esc(p.profession)}</div>
        ${p.rating && p.rating.count ? `<div class="pc-rating">${Acolia.ratingHtml(p.rating, { short: true })}</div>` : ''}
        ${sp.length ? `<div class="pc-sp">${sp.map((x) => `<span>${esc(x)}</span>`).join('')}</div>` : ''}
        ${slots}
        ${price}
      </div>
    </article>`;
  }

  const ic = (name, size = 18) => ICONS[name].replace('<svg', `<svg style="width:${size}px;height:${size}px"`);
  const FILTER_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" style="width:18px;height:18px"><path d="M4 6h16M7 12h10M10 18h4"/></svg>';

  // opts: { root, loggedIn, me, profileHref, onMessage }
  function mount(root, opts) {
    const logged = opts.loggedIn;
    const full = logged || opts.viewerRole === 'professional'; // visitante: sem filtros de localização e valor
    const me = opts.me;
    // Paciente logado: a vitrine já começa filtrada (estado e, se houver, município dele) —
    // o número no botão Filtrar mostra isso. Sem filtro nenhum = todos os profissionais.
    // Versão 2.4: sem busca por nome. Um formulário (área → profissão → especialidades → quando) e o botão
    // "Ver profissionais". Na página inicial (sem conta) não aparece nenhum profissional: o botão leva a criar
    // a conta e, depois, o app abre com essa busca feita. No app, a lista filtrada aparece embaixo.
    const finderOnly = !!opts.finderOnly;
    root.innerHTML = `
      <form data-form class="finder card" role="search" aria-label="Encontre seu profissional">
        <!-- Versão 3.5: passo a passo curto. 1) Presencial ou teleconsulta → 2) (presencial) estado e município →
             3) área → tipo de profissional → 4) para quando → 5) especificações (opcional) → mais filtros -->
        <input type="hidden" name="modo"><input type="hidden" name="disp">
        <div class="fd-modes" role="group" aria-label="Tipo de consulta">
          <button type="button" class="fd-mode" data-modo="presencial" aria-pressed="false">${ic('hospital', 30)}<b>Presencial</b><small>No consultório</small></button>
          <button type="button" class="fd-mode" data-modo="online" aria-pressed="false">${ic('video', 30)}<b>Teleconsulta</b><small>Por vídeo, de onde estiver</small></button>
        </div>
        <div class="fd-rest hidden" data-rest>
          <div class="filter-grid hidden" data-where>
            <div class="field"><label for="f-state">Estado</label>
              <select id="f-state" name="state"><option value="todos">Selecione</option></select></div>
            <div class="field"><label for="f-city">Município</label><input id="f-city" name="city" placeholder="Seu município"></div>
          </div>
          <div class="filter-grid">
            <div class="field"><label for="f-portal">Área</label>
              <select id="f-portal" name="portal"><option value="">Todas as áreas</option></select></div>
            <div class="field hidden" data-prof-field><label for="f-prof">Tipo de profissional</label>
              <select id="f-prof" name="profession"><option value="">Qualquer profissional</option></select></div>
          </div>
          <div class="field"><label>Para quando?</label>
            <div class="fd-days" role="group" aria-label="Para quando">
              <button type="button" class="chip-btn on" data-day="">Qualquer dia</button>
              <button type="button" class="chip-btn" data-day="hoje">Hoje</button>
              <button type="button" class="chip-btn" data-day="amanha">Até amanhã</button>
              <button type="button" class="chip-btn" data-day="3">Em 3 dias</button>
              <button type="button" class="chip-btn" data-day="7">Em 7 dias</button>
            </div></div>
          <details class="fd-more sp-filter hidden" data-sp-wrap><summary>Quer algo mais específico? <span class="muted small" data-sp-sum>(opcional)</span></summary>
            <p class="small muted" style="margin:6px 0">Ex.: coluna, joelho, crianças, ansiedade, implante… Marque o que você procura.</p>
            <div data-sp-filter></div></details>
          <details class="fd-more more-filters hidden" data-more><summary>Mais filtros <span class="muted small">(gênero, plano de saúde${full ? ', valor e ordem' : ''})</span></summary>
          <div class="filter-grid">
            <div class="field"><label for="f-gender">Gênero do profissional</label>
              <select id="f-gender" name="gender">
                <option value="">Todos</option>
                <option value="masculino">Masculino</option>
                <option value="feminino">Feminino</option>
                <option value="outro">Outros</option>
              </select></div>
            <div class="field"><label for="f-pay">Atendimento</label>
              <select id="f-pay" name="pay">
                <option value="">Particular ou plano</option>
                <option value="particular">Particular</option>
                <option value="plano">Plano de saúde</option>
              </select></div>
            <div class="field hidden" data-plan-field><label for="f-plan">Qual plano?</label>
              <select id="f-plan" name="plan"><option value="">Qualquer plano</option></select></div>
            <div class="field ${full ? '' : 'hidden'}"><label for="f-place">Bairro ou localidade</label><input id="f-place" name="place" type="search" placeholder="Ex.: Centro"></div>
            <div class="field ${full ? '' : 'hidden'}"><label for="f-sort">Ordenar por</label>
              <select id="f-sort" name="sort">
                <option value="">${logged ? 'Mais perto de você' : 'Destaques'}</option>
                <option value="avaliacao">Mais bem avaliados</option>
                <option value="preco_menor">Menor valor primeiro</option>
                <option value="preco_maior">Maior valor primeiro</option>
              </select></div>
            <div class="field ${full ? '' : 'hidden'}"><label for="f-max">Valor máximo da consulta</label>
              <select id="f-max" name="max_price">
                <option value="">Qualquer valor</option>
                <option value="80">Até R$ 80</option><option value="100">Até R$ 100</option><option value="150">Até R$ 150</option>
                <option value="200">Até R$ 200</option><option value="300">Até R$ 300</option>
              </select></div>
          </div></details>
        </div>
        <!-- O botão aparece desde o começo: sem escolher nada, mostra todos; cada escolha deixa a busca mais específica -->
        <div class="row finder-actions" data-actions>
          <button class="btn" type="submit">${ic('search')} Ver profissionais <span class="nav-badge filter-count" data-count></span></button>
          <button class="btn ghost" type="button" data-clear>Limpar</button>
        </div>
      </form>
      ${finderOnly ? '' : '<p class="muted small" data-hint style="margin:12px 0"></p><div class="pro-grid" data-grid><div class="spinner"></div></div>'}`;

    const form = $('[data-form]', root);
    const grid = $('[data-grid]', root) || document.createElement('div');
    const panel = form;
    form.state.insertAdjacentHTML('beforeend', ufOptions('', '').replace('<option value=""></option>', ''));
    form.state.value = 'todos';
    // ---------- Versão 3.5: presencial ou teleconsulta, área → tipo de profissional, para quando ----------
    const meLoc = () => (me && me.state ? { state: me.state, city: me.city || '' } : null);
    function setModo(m, { quiet = false } = {}) {
      form.modo.value = m;
      $$('[data-modo]', root).forEach((b) => { b.classList.toggle('on', b.dataset.modo === m); b.setAttribute('aria-pressed', String(b.dataset.modo === m)); });
      $('[data-rest]', root).classList.toggle('hidden', !m);
      const pres = m === 'presencial';
      $('[data-where]', root).classList.toggle('hidden', !pres);
      if (pres) {
        // Com conta: já vem o estado e o município da pessoa (dá para trocar)
        if (meLoc() && (form.state.value === 'todos' || !form.state.value || (form.state.value === meLoc().state && !form.city.value.trim()))) { form.state.value = meLoc().state; form.city.value = meLoc().city; }
      } else { form.state.value = 'todos'; form.city.value = ''; }
      if (!quiet) { if (finderOnly) showCount(); else load(); }
    }
    $$('[data-modo]', root).forEach((b) => b.addEventListener('click', () => setModo(form.modo.value === b.dataset.modo ? '' : b.dataset.modo)));
    function setDay(v, { quiet = false } = {}) {
      form.disp.value = v;
      $$('[data-day]', root).forEach((b) => b.classList.toggle('on', b.dataset.day === v));
      if (!quiet) { if (finderOnly) showCount(); else load(); }
    }
    $$('[data-day]', root).forEach((b) => b.addEventListener('click', () => setDay(b.dataset.day)));
    // O tipo de profissional aparece depois da área; "Quer algo mais específico?" e "Mais filtros", só depois de
    // escolher o tipo de profissional. O botão "Ver profissionais" fica sempre (sem nada escolhido, mostra todos).
    const syncProfField = () => {
      const area = !!form.portal.value;
      const prof = area && !!form.profession.value;
      $('[data-prof-field]', root).classList.toggle('hidden', !area);
      ['[data-sp-wrap]', '[data-more]'].forEach((sel) => $(sel, root).classList.toggle('hidden', !prof));
    };
    // Versão 2.3: tudo pelo "Filtrar". Área (saúde mental, nutrição, movimento) → profissões daquela área →
    // especialidades daquela área. Escolher só a profissão já marca a área dela.
    let portals = [];
    let allProfs = [];
    const areaOf = (prof) => (portals.find((x) => x.professions.includes(prof)) || {}).key || '';
    const fillProfessions = () => {
      const P = portals.find((x) => x.key === form.portal.value);
      const keep = form.profession.value;
      const list = P ? P.professions : allProfs;
      form.profession.innerHTML = '<option value="">Selecione o profissional</option>' + (P || !portals.length
        ? list.map((x) => `<option>${esc(x)}</option>`).join('')
        : portals.map((x) => `<optgroup label="${esc(x.area)}">${x.professions.map((y) => `<option>${esc(y)}</option>`).join('')}</optgroup>`).join(''));
      form.profession.value = list.includes(keep) ? keep : '';
    };
    const ready = api('/api/config').then((c) => {
      portals = c.portals_enabled !== false ? (c.portals || []) : [];
      allProfs = [...new Set(portals.length ? portals.flatMap((x) => x.professions) : c.professions)];
      form.portal.insertAdjacentHTML('beforeend', portals.map((x) => `<option value="${x.key}">${esc(x.area)}</option>`).join(''));
      form.plan.insertAdjacentHTML('beforeend', (c.health_plans || []).map((x) => `<option>${esc(x)}</option>`).join(''));
      if (!portals.length) form.portal.closest('.field').classList.add('hidden');
      if (opts.portal && portals.some((x) => x.key === opts.portal)) form.portal.value = opts.portal;
      fillProfessions();
      mountSp();
    }).catch(() => {});
    bindUfCity(form.state, form.city);
    // Especialidades escolhidas no filtro (vão para a busca separadas por "|"): cada portal tem a sua lista,
    // então aparecem depois de escolher o portal
    let spChosen = [];
    let spPick = null;
    function mountSp() {
      const host = $('[data-sp-filter]', root);
      spChosen = [];
      syncProfField();
      const sm = $('[data-sp-sum]', root); if (sm) sm.textContent = '(opcional)';
      if (!host) return;
      if (!window.AcoliaSpecialties || !form.portal.value) {
        host.innerHTML = '<p class="small muted" style="margin:0">Escolha a área ou a profissão acima para filtrar por especialidade.</p>';
        return;
      }
      spPick = AcoliaSpecialties.picker(host, { portal: form.portal.value, onChange: (l) => { spChosen = l; const sm = $('[data-sp-sum]', root); if (sm) sm.textContent = l.length ? `(${l.length} marcada${l.length === 1 ? '' : 's'})` : '(opcional)'; showCount(); } });
    }
    // Plano de saúde: só aparece a escolha do plano quando a pessoa marca "Plano de saúde"
    const syncPay = () => { const on = form.pay.value === 'plano'; $('[data-plan-field]', root).classList.toggle('hidden', !on); if (!on) form.plan.value = ''; };
    form.pay.addEventListener('change', syncPay);
    form.portal.addEventListener('change', () => { form.profession.value = ''; fillProfessions(); mountSp(); if (finderOnly) showCount(); else load(); });
    // Escolheu a profissão sem a área: a área dela fica marcada (e aparecem as especialidades dela)
    form.profession.addEventListener('change', () => {
      const k = areaOf(form.profession.value);
      if (k && form.portal.value !== k) { const prof = form.profession.value; form.portal.value = k; fillProfessions(); form.profession.value = prof; mountSp(); }
      syncProfField();
    });

    $('[data-clear]', root).addEventListener('click', () => {
      form.reset();
      syncPay();
      form.state.value = 'todos';
      form.city.value = '';
      setDay('', { quiet: true });
      setModo('', { quiet: true });
      fillProfessions();
      mountSp();
      if (!finderOnly) load(); else showCount();
    });

    function activeFilters() {
      let n = 0;
      if (form.modo.value) n++;
      if (form.portal.value) n++;
      if (form.profession.value) n++;
      if (form.disp.value) n++;
      if (form.gender.value) n++;
      if (form.pay.value) n++;
      if (form.plan.value) n++;
      if (form.state.value && form.state.value !== 'todos') n++;
      if (form.city.value.trim()) n++;
      if (form.place.value.trim()) n++;
      if (form.sort.value) n++;
      if (form.max_price.value) n++;
      if (form.favorites?.checked) n++;
      n += spChosen.length;
      return n;
    }

    function hint(data) {
      const h = $('[data-hint]', root);
      if (opts.viewerRole === 'professional') { h.textContent = ''; return; }
      if (!logged) { h.innerHTML = 'Profissionais em destaque. <a href="/cadastro-paciente">Crie sua conta</a> para ver valores, localização e conversar.'; return; }
      if (form.place.value.trim() || form.sort.value) { h.textContent = ''; return; }
      if (data.widened === 'brasil') {
        h.innerHTML = `Ainda não temos profissionais em <b>${esc(data.my_city)} - ${esc(data.my_state)}</b>, então mostramos os de <b>todo o Brasil</b> — todos atendem online.`;
      } else if (data.city && data.state) {
        h.innerHTML = `Mostrando profissionais de <b>${esc(data.city)} - ${esc(data.state)}</b>, perto de você. Para ver outros lugares, use <b>Filtrar</b> ou <a href="#" data-clear-link>ver todos</a>.`;
      } else if (data.state) {
        h.innerHTML = `Mostrando profissionais de <b>${esc(data.state)}</b>. Para ver outros estados, use <b>Filtrar</b> ou <a href="#" data-clear-link>ver todos</a>.`;
      } else h.textContent = 'Profissionais de todo o Brasil.';
      $('[data-clear-link]', h)?.addEventListener('click', (e) => { e.preventDefault(); $('[data-clear]', root).click(); });
    }

    let items = [];
    const showCount = () => { const n = activeFilters(); $('[data-count]', root).textContent = n ? String(n) : ''; };
    async function load({ auto = false } = {}) {
      if (finderOnly) return goFind();
      const params = new URLSearchParams();
      for (const [k, v] of new FormData(form).entries()) {
        if (!v || (auto && (k === 'state' || k === 'city'))) continue;
        params.set(k, v);
      }
      if (spChosen.length) params.set('specialties', spChosen.join('|'));
      if (auto) params.set('auto', '1');
      showCount();
      grid.innerHTML = '<div class="spinner"></div>';
      let data;
      try {
        data = await api(`/api/professionals?${params}`);
        items = data.items.filter((p) => p.id !== opts.excludeId); // painel: a própria pessoa não aparece em "outros profissionais"
      } catch (e) { grid.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
      if (auto) {
        // Mostra no painel o filtro que foi aplicado automaticamente
        form.state.value = data.state || 'todos';
        form.city.value = data.city || '';
        showCount();
      }
      hint(data);
      if (!items.length) {
        // Versão 2.4: nunca "não encontramos". Afrouxa a busca aos poucos, sempre dentro da mesma área
        // (especialidades → dia → profissão → localização e valor) e mostra quem pode ajudar.
        const near = await nearby(params);
        if (near) {
          items = near.items;
          const area = (portals.find((x) => x.key === near.area) || {}).area;
          const deArea = area ? ` de <b>${esc(area.toLowerCase())}</b>` : '';
          // Sincero: não achamos exatamente o que a pessoa pediu, mas separamos quem pode ajudar
          const plan = form.plan.value;
          $('[data-hint]', root).innerHTML = `<span class="near-note">${ICONS.heart || ''}<span>${near.noPlan
            ? `Não encontramos profissionais que atendem ${plan ? `pelo plano <b>${esc(plan)}</b>` : 'por plano de saúde'} com o que você escolheu, mas separamos profissionais${deArea} que atendem <b>particular</b> e podem te ajudar no que você precisa.`
            : `Não encontramos um profissional com todas as características que você escolheu, mas separamos profissionais${deArea} que podem te ajudar no que você precisa.`}</span></span>`;
          grid.innerHTML = items.map((p) => card(p, opts)).join('');
          return;
        }
        grid.innerHTML = `<div class="empty" style="grid-column:1/-1">${ICONS.therapist}<p>Novos profissionais estão chegando à Acolia. Tente outra área ou volte em breve.</p></div>`;
        return;
      }
      grid.innerHTML = items.map((p) => card(p, opts)).join('');
    }
    // Busca parecida: tira um filtro de cada vez (a área fica: é ela que garante que a sugestão faz sentido)
    async function nearby(base) {
      const area = form.portal.value || areaOf(form.profession.value);
      const p = new URLSearchParams(base);
      p.delete('auto');
      if (area) p.set('portal', area);
      const noPlanStep = (q) => { q.delete('pay'); q.delete('plan'); };
      const hadPlan = p.get('pay') === 'plano';
      const steps = [
        noPlanStep, // plano de saúde: primeiro mostra os particulares com o resto da busca igual
        (q) => q.delete('specialties'),
        (q) => q.delete('disp'),
        (q) => { q.delete('city'); q.delete('place'); if (q.get('modo') !== 'presencial') q.set('state', 'todos'); }, // online: todo o Brasil; presencial: o estado fica
        (q) => { q.delete('max_price'); q.delete('favorites'); },
        (q) => q.delete('gender'),
        (q) => q.delete('profession'), // por último: outro profissional da mesma área
      ];
      for (const step of steps) {
        const before = p.toString();
        step(p);
        if (p.toString() === before) continue;
        try {
          const d = await api(`/api/professionals?${p}`);
          const list = d.items.filter((x) => x.id !== opts.excludeId);
          if (list.length) return { items: list, area, noPlan: hadPlan };
        } catch { return null; }
      }
      return null;
    }

    function needAccount() {
      modal({
        title: 'Crie sua conta grátis',
        html: '<p>Para mandar mensagem e ver os valores dos profissionais, é preciso ter uma conta grátis. É rápido.</p>',
        actions: [{ label: 'Já tenho conta', value: 'entrar', class: 'secondary' }, { label: 'Criar conta', value: 'criar' }],
      }).then((v) => {
        if (v === 'criar') location.href = '/cadastro-paciente';
        if (v === 'entrar') location.href = '/entrar';
      });
    }

    grid.addEventListener('click', async (e) => {
      const art = e.target.closest('[data-id]');
      if (!art) return;
      const id = Number(art.dataset.id);
      if (e.target.closest('[data-need-account]')) return needAccount();
      if (e.target.closest('[data-msg]')) return opts.onMessage?.(id);
      // Toque em qualquer parte do cartão (foto, nome, cidade, especialidades…) abre o perfil;
      // os botões (Mensagem, "+N" das especialidades) continuam fazendo o que fazem
      if (e.target.closest('a, button, input, select, label')) return;
      const link = art.querySelector('.pc-link, .actions a[href]');
      if (link) link.click();
    });
    // Página inicial: "Ver profissionais" guarda a busca e leva a criar a conta (ou entrar); o app abre com ela
    const SAVED = 'acolia.busca';
    function goFind() {
      try { localStorage.setItem(SAVED, JSON.stringify({ modo: form.modo.value, state: form.state.value, city: form.city.value, portal: form.portal.value, profession: form.profession.value, disp: form.disp.value, gender: form.gender.value, pay: form.pay.value, plan: form.plan.value, specialties: spChosen, at: Date.now() })); } catch { /* sem armazenamento */ }
      const next = encodeURIComponent('/app#buscar');
      modal({
        title: 'Falta pouco!',
        html: '<p style="margin-top:0">Crie sua conta grátis para ver os profissionais que combinam com você, os valores e conversar pelo chat. Leva 1 minuto e a sua busca fica guardada.</p>',
        actions: [{ label: 'Já tenho conta', value: 'entrar', class: 'secondary' }, { label: 'Criar conta grátis', value: 'criar' }],
      }).then((v) => {
        if (v === 'criar') location.href = `/cadastro-paciente?next=${next}`;
        if (v === 'entrar') location.href = `/entrar?next=${next}`;
      });
    }
    // No app: aplica a busca feita na página inicial (uma vez)
    async function restoreSaved() {
      let sv = null;
      try { sv = JSON.parse(localStorage.getItem(SAVED) || 'null'); localStorage.removeItem(SAVED); } catch { /* nada */ }
      if (!sv || Date.now() - (sv.at || 0) > 86400e3) return false;
      if (sv.portal && portals.some((x) => x.key === sv.portal)) form.portal.value = sv.portal;
      fillProfessions();
      if (sv.profession) { form.profession.value = sv.profession; if (!form.portal.value) { const k = areaOf(sv.profession); if (k) { form.portal.value = k; fillProfessions(); form.profession.value = sv.profession; } } }
      setDay(sv.disp || '', { quiet: true });
      if (sv.state && sv.state !== 'todos') { form.state.value = sv.state; form.city.value = sv.city || ''; }
      if (sv.modo) setModo(sv.modo, { quiet: true });
      form.gender.value = sv.gender || '';
      form.pay.value = sv.pay || '';
      syncPay();
      if (sv.plan) form.plan.value = sv.plan;
      mountSp();
      if (Array.isArray(sv.specialties) && sv.specialties.length && spPick) { (await spPick).set(sv.specialties); spChosen = sv.specialties.slice(); }
      return true;
    }
    // Município digitado: no app, a lista atualiza ao sair do campo
    form.city.addEventListener('change', () => { if (!finderOnly) load(); else showCount(); });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      // Presencial: precisa do estado (e, de preferência, do município) para achar quem atende perto
      if (form.modo.value === 'presencial' && (!form.state.value || form.state.value === 'todos')) { toast('Escolha o estado (e o município) para a consulta presencial.', 'error'); form.state.focus(); return; }
      load();
    });
    if (!finderOnly) $$('select, input[type=checkbox]', panel).forEach((el) => { if (el !== form.portal) el.addEventListener('change', () => load()); });
    if (finderOnly) $$('select', panel).forEach((el) => el.addEventListener('change', showCount));
    ready.then(async () => {
      if (finderOnly) { showCount(); return; }
      const restored = await restoreSaved();
      load({ auto: logged && !restored });
    });
    return { reload: () => load() };
  }

  window.AcoliaCatalog = { mount, card };
})();
