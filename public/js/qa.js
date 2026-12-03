// Versão 3.0: Perguntas e respostas no app (paciente), no painel (profissional), no perfil e na página inicial
(function () {
  const A = () => window.Acolia;
  const esc = (s) => A().esc(s);
  const ic = (name, size = 18) => (A().ICONS[name] || '').replace('<svg', `<svg style="width:${size}px;height:${size}px"`);
  const ago = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }); };
  const helpTxt = (n) => (n ? `${n} ${n === 1 ? 'pessoa achou útil' : 'pessoas acharam útil'}` : 'Ainda sem votos');
  let cfg = null;
  const config = async () => (cfg ||= await A().api('/api/config').catch(() => ({ portals: [], specialties_by_portal: {} })));
  const areaOpts = (sel = '') => (cfg?.portals || []).map((p) => `<option value="${p.key}" ${p.key === sel ? 'selected' : ''}>${esc(p.area)}</option>`).join('');
  const specOpts = (portal, sel = '') => `<option value="">Qualquer assunto</option>${((cfg?.specialties_by_portal || {})[portal] || []).flatMap((g) => g.items).filter((x, i, a) => a.indexOf(x) === i).map((x) => `<option ${x === sel ? 'selected' : ''}>${esc(x)}</option>`).join('')}`;

  function faces(q) {
    return q.answers_count ? `<span class="qa-faces">${q.answerers.map((a) => (a.photo ? `<img src="${esc(a.photo)}" alt="">` : `<i>${esc((a.name || '?')[0])}</i>`)).join('')}</span><b>${q.answers_count} resposta${q.answers_count === 1 ? '' : 's'}</b>`
      : '<span class="muted">Aguardando resposta</span>';
  }
  const itemHtml = (q, href) => `<a class="qa-item card" href="${href}">
      <span class="small muted">${esc(q.area)}${q.specialty ? ` · ${esc(q.specialty)}` : ''}${q.hidden ? ' · <b>escondida pela equipe</b>' : ''}</span>
      <b class="qa-title">${esc(q.title)}</b>
      <span class="qa-foot small">${faces(q)}</span></a>`;

  function answerHtml(a, { canVote = true } = {}) {
    const p = a.professional;
    return `<article class="qa-ans card" data-ans="${a.id}">
        <a class="qa-ans-pro" href="${p.slug ? `/${esc(p.slug)}` : '#'}" data-pro-link="${p.id}">${A().avatar(p.name, p.photo, 'md')}
          <span><b>${esc(p.name)}</b>${p.verified ? A().verifiedBadge : ''}<br><span class="small muted">${esc(p.profession)}${p.registry ? ` · ${esc(p.registry)}` : ''}</span>
          ${p.rating && p.rating.count ? `<br>${A().ratingHtml(p.rating, { short: true })}` : ''}</span></a>
        <div class="qa-ans-text">${esc(a.body).replace(/\n/g, '<br>')}</div>
        <div class="row between" style="gap:8px;flex-wrap:wrap">
          ${canVote ? `<button type="button" class="btn secondary sm qa-help ${a.voted ? 'on' : ''}" data-help="${a.id}">${ic('thumb', 16)} Me ajudou <b>${a.helpful || ''}</b></button>` : `<span class="small muted">${helpTxt(a.helpful)}</span>`}
          <a class="btn sm" href="${p.slug ? `/${esc(p.slug)}` : '#'}" data-pro-link="${p.id}">Ver perfil e agendar</a></div>
        <span class="small muted">Respondida em ${ago(a.created_at)}</span>
      </article>`;
  }
  async function bindHelp(box) {
    box.querySelectorAll('[data-help]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      try { const d = await A().api(`/api/qa/answers/${b.dataset.help}/helpful`, { method: 'POST' }); b.querySelector('b').textContent = d.helpful || ''; b.classList.toggle('on', d.voted); } catch (ex) { A().toast(ex.message, 'error'); }
      b.disabled = false;
    }));
  }

  // ---------- Paciente: aba "Perguntas" do app ----------
  function mountPatient(root, { arg = '', profileHref = (p) => `#perfil/${p.id}` } = {}) {
    if (!root) return;
    let tab = root.dataset.tab || 'todas';
    let q = root.dataset.q || '';
    let portal = root.dataset.portal || '';
    const go = (h) => { location.hash = h; };
    const proLinks = (box) => box.querySelectorAll('[data-pro-link]').forEach((l) => l.setAttribute('href', profileHref({ id: l.dataset.proLink })));
    async function renderList() {
      await config();
      root.innerHTML = `<div class="qa-head"><h1 style="font-size:1.5rem;margin:0">Perguntas e respostas</h1>
          <p class="muted" style="margin:4px 0 0">Dúvidas de pacientes respondidas por profissionais de saúde. Pesquise antes: talvez já tenham perguntado.</p></div>
        <div class="tabs-2" role="tablist"><button type="button" role="tab" class="${tab === 'todas' ? 'on' : ''}" data-qtab="todas">Todas</button><button type="button" role="tab" class="${tab === 'minhas' ? 'on' : ''}" data-qtab="minhas">Minhas perguntas</button></div>
        ${tab === 'todas' ? `<form class="qa-search card" data-qsearch role="search"><input type="search" name="q" value="${esc(q)}" placeholder="Procure sua dúvida (ex.: ansiedade, dieta)" aria-label="Procurar pergunta">
          <select name="portal" aria-label="Área"><option value="">Todas as áreas</option>${areaOpts(portal)}</select><button class="btn" type="submit">${ic('search', 16)} Procurar</button></form>` : ''}
        <a class="btn block qa-ask" href="#perguntas/nova">${ic('chat', 18)} Fazer uma pergunta (anônima)</a>
        <div class="qa-list" data-qlist><div class="spinner"></div></div>`;
      root.querySelectorAll('[data-qtab]').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.qtab; root.dataset.tab = tab; renderList(); }));
      root.querySelector('[data-qsearch]')?.addEventListener('submit', (e) => { e.preventDefault(); q = e.target.q.value.trim(); portal = e.target.portal.value; root.dataset.q = q; root.dataset.portal = portal; loadList(); });
      root.querySelector('[data-qsearch] select')?.addEventListener('change', (e) => { portal = e.target.value; root.dataset.portal = portal; loadList(); });
      loadList();
    }
    async function loadList(offset = 0) {
      const box = root.querySelector('[data-qlist]');
      const qs = new URLSearchParams({ limit: 20, offset });
      if (tab === 'minhas') qs.set('mine', '1');
      else { if (q) qs.set('q', q); if (portal) qs.set('portal', portal); }
      let d;
      try { d = await A().api(`/api/qa?${qs}`); } catch (ex) { box.innerHTML = `<p class="muted">${esc(ex.message)}</p>`; return; }
      const html = d.items.map((x) => itemHtml(x, `#perguntas/${x.id}`)).join('');
      if (!offset) {
        box.innerHTML = d.items.length ? html : `<div class="empty">${ic('chat', 28)}<p>${tab === 'minhas' ? 'Você ainda não fez perguntas.' : q ? 'Nenhuma pergunta encontrada. Faça a sua: os profissionais respondem.' : 'Ainda não há perguntas. Seja a primeira pessoa a perguntar!'}</p></div>`;
      } else box.querySelector('[data-qmore]')?.remove(), box.insertAdjacentHTML('beforeend', html);
      if (offset + d.items.length < d.total) {
        box.insertAdjacentHTML('beforeend', `<button type="button" class="btn secondary sm" data-qmore style="justify-self:center">Ver mais perguntas</button>`);
        box.querySelector('[data-qmore]').addEventListener('click', () => loadList(offset + d.items.length));
      }
    }
    async function renderDetail(id) {
      root.innerHTML = '<div class="spinner"></div>';
      let d;
      try { d = await A().api(`/api/qa/${id}`); } catch (ex) { root.innerHTML = `<a href="#perguntas" class="btn ghost sm">← Perguntas</a><div class="empty">${esc(ex.message)}</div>`; return; }
      root.innerHTML = `<a href="#perguntas" class="btn ghost sm" style="margin-bottom:10px">← Perguntas</a>
        <article class="card qa-q"><span class="small muted">${esc(d.area)}${d.specialty ? ` · ${esc(d.specialty)}` : ''} · ${ago(d.created_at)} · ${d.mine ? '<b>sua pergunta</b> (os outros não veem que é sua)' : 'pergunta anônima'}</span>
          <h1 class="qa-q-title">${esc(d.title)}</h1>${d.body ? `<p style="margin:0">${esc(d.body).replace(/\n/g, '<br>')}</p>` : ''}
          ${d.hidden ? '<p class="notice warn small" style="margin:0">A equipe da Acolia escondeu esta pergunta: ela não aparece para os outros.</p>' : ''}
          ${d.mine ? '<button type="button" class="btn ghost sm danger-text" data-qdel style="justify-self:start">Apagar minha pergunta</button>' : ''}</article>
        <h2 class="qa-ans-title">${d.answers.length ? `${d.answers.length} resposta${d.answers.length === 1 ? '' : 's'} de profissionais` : 'Ainda sem resposta'}</h2>
        <div class="qa-list">${d.answers.length ? d.answers.map((a) => answerHtml(a)).join('') : '<p class="muted">Os profissionais da área já foram avisados. Você recebe uma notificação quando chegar a resposta.</p>'}</div>
        <p class="small muted">As respostas são informativas e não substituem uma consulta. Em crise ou risco de vida, ligue para o CVV 188 ou o SAMU 192.</p>`;
      proLinks(root);
      bindHelp(root);
      root.querySelector('[data-qdel]')?.addEventListener('click', async () => {
        if (!(await A().confirmDialog('Apagar a sua pergunta? Ela e as respostas saem do site.', { okLabel: 'Apagar', danger: true }))) return;
        try { await A().api(`/api/qa/${d.id}`, { method: 'DELETE' }); A().toast('Pergunta apagada'); go('perguntas'); } catch (ex) { A().toast(ex.message, 'error'); }
      });
    }
    async function renderNew() {
      await config();
      const pp = portal || 'psi';
      root.innerHTML = `<a href="#perguntas" class="btn ghost sm" style="margin-bottom:10px">← Perguntas</a>
        <form class="card stack" data-qnew>
          <h1 style="font-size:1.35rem;margin:0">Fazer uma pergunta</h1>
          <div class="notice info small" style="margin:0">${ic('lock', 15)} <b>Sua pergunta é anônima:</b> ninguém vê quem perguntou. Não escreva o seu nome, telefone ou outros dados pessoais.</div>
          <div class="grid-2"><div class="field" style="margin:0"><label for="qa-area">Área</label><select id="qa-area" name="portal">${areaOpts(pp)}</select></div>
            <div class="field" style="margin:0"><label for="qa-sp">Assunto <span class="muted small" style="font-weight:600">(opcional)</span></label><select id="qa-sp" name="specialty">${specOpts(pp)}</select></div></div>
          <div class="field" style="margin:0"><label for="qa-t">Sua pergunta</label><input id="qa-t" name="title" maxlength="160" required placeholder="Ex.: Ansiedade tem cura?">
            <div class="hint"><span data-qcount>0</span>/160</div></div>
          <div class="field" style="margin:0"><label for="qa-b">Explique melhor <span class="muted small" style="font-weight:600">(opcional)</span></label><textarea id="qa-b" name="body" rows="5" maxlength="2000" placeholder="Conte um pouco mais para os profissionais entenderem a sua dúvida."></textarea></div>
          <div data-qsimilar></div>
          <div class="form-error hidden" data-qerr></div>
          <button class="btn" type="submit">Publicar pergunta</button>
          <p class="small muted" style="margin:0">Os profissionais da área recebem a sua pergunta e respondem aqui. As respostas são informativas e não substituem uma consulta. <b>Em crise ou risco de vida, ligue para o CVV 188 ou o SAMU 192.</b></p>
        </form>`;
      const form = root.querySelector('[data-qnew]');
      form.portal.addEventListener('change', () => { form.specialty.innerHTML = specOpts(form.portal.value); });
      let timer = null;
      form.title.addEventListener('input', () => {
        root.querySelector('[data-qcount]').textContent = form.title.value.length;
        clearTimeout(timer);
        timer = setTimeout(async () => {
          const t = form.title.value.trim();
          const box = root.querySelector('[data-qsimilar]');
          if (t.length < 8) { box.innerHTML = ''; return; }
          try {
            const d = await A().api(`/api/qa?${new URLSearchParams({ q: t, limit: 3 })}`);
            box.innerHTML = d.items.length ? `<div class="qa-similar"><b class="small">Perguntas parecidas que já têm resposta:</b>${d.items.map((x) => itemHtml(x, `#perguntas/${x.id}`)).join('')}</div>` : '';
          } catch { /* nada */ }
        }, 450);
      });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const err = root.querySelector('[data-qerr]');
        const btn = form.querySelector('[type=submit]');
        err.classList.add('hidden');
        btn.disabled = true;
        try {
          const d = await A().api('/api/qa', { method: 'POST', body: { title: form.title.value, body: form.body.value, portal: form.portal.value, specialty: form.specialty.value } });
          A().toast('Pergunta publicada ✓ Avisamos os profissionais.');
          go(`perguntas/${d.id}`);
        } catch (ex) {
          btn.disabled = false;
          if (ex.data?.crisis) {
            await A().modal({ title: 'Você não está sozinho(a)', html: `<p>${esc(ex.message)}</p><div class="row" style="gap:8px;flex-wrap:wrap"><a class="btn" href="tel:188">Ligar para o CVV 188</a><a class="btn secondary" href="tel:192">SAMU 192</a></div>`, actions: [{ label: 'Fechar', class: 'secondary' }] });
            return;
          }
          // Versão 3.9: urgência médica → SAMU 192; precisa de consulta → conversar com um profissional
          if (ex.data?.emergency) {
            await A().modal({ title: 'Procure ajuda agora', html: `<p>${esc(ex.message)}</p><div class="row" style="gap:8px;flex-wrap:wrap"><a class="btn" href="tel:192">Ligar para o SAMU 192</a></div>`, actions: [{ label: 'Fechar', class: 'secondary' }] });
            return;
          }
          if (ex.data?.category === 'consulta') {
            await A().modal({ title: 'Converse com um profissional', html: `<p>${esc(ex.message)}</p><a class="btn" href="/app#buscar">Encontrar um profissional</a>`, actions: [{ label: 'Fechar', class: 'secondary' }] });
            return;
          }
          err.textContent = ex.message; err.classList.remove('hidden');
        }
      });
      form.title.focus();
    }
    if (arg === 'nova') renderNew();
    else if (/^\d+$/.test(arg)) renderDetail(Number(arg));
    else renderList();
  }

  // ---------- Profissional: perguntas da área, para responder ----------
  async function renderProCard(box, onOpen) {
    if (!box) return;
    let d;
    try { d = await A().api('/api/qa/for-pro?limit=3'); } catch { box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = `<div class="row between" style="gap:8px;flex-wrap:wrap"><h2 style="margin:0">${ic('chat', 22)} Perguntas de pacientes</h2>
        <button type="button" class="btn sm" data-qa-open>${d.total ? `Responder (${d.total})` : 'Ver perguntas'}</button></div>
      <p class="small muted" style="margin:0">Pacientes perguntam de forma anônima e as suas respostas aparecem com o seu nome e o link para o seu perfil, inclusive no Google. Você já respondeu <b>${d.answered}</b>.</p>
      ${d.items.length ? `<div class="qa-list">${d.items.map((q) => `<button type="button" class="qa-item card" data-qa-open="${q.id}"><span class="small muted">${esc(q.area)}${q.specialty ? ` · ${esc(q.specialty)}` : ''}</span><b class="qa-title">${esc(q.title)}</b><span class="qa-foot small">${faces(q)}</span></button>`).join('')}</div>` : '<p class="small muted" style="margin:0">Nenhuma pergunta nova da sua área agora.</p>'}`;
    box.querySelectorAll('[data-qa-open]').forEach((b) => b.addEventListener('click', () => (onOpen || openPro)({ id: b.dataset.qaOpen || null })));
  }
  function openPro({ id = null, onDone = null } = {}) {
    const el = document.createElement('div');
    el.className = 'rec-page';
    el.innerHTML = `<div class="rec-top"><button type="button" class="icon-btn" data-qa-close aria-label="Voltar">‹</button><h2>Perguntas de pacientes</h2></div><div class="rec-body" data-qa-body><div class="spinner"></div></div>`;
    document.body.appendChild(el);
    document.body.style.overflow = 'hidden';
    const close = () => { el.remove(); document.body.style.overflow = ''; window.removeEventListener('popstate', onPop); onDone?.(); };
    const onPop = () => close();
    history.pushState({ qa: 1 }, '');
    window.addEventListener('popstate', onPop);
    el.querySelector('[data-qa-close]').addEventListener('click', () => history.back());
    const body = el.querySelector('[data-qa-body]');
    let mode = 'abertas';
    let q = '';
    async function list() {
      body.innerHTML = `<div class="tabs-2" role="tablist"><button type="button" class="${mode === 'abertas' ? 'on' : ''}" data-m="abertas">Para responder</button><button type="button" class="${mode === 'todas' ? 'on' : ''}" data-m="todas">Todas</button></div>
        <form class="qa-search card" data-s><input type="search" name="q" value="${esc(q)}" placeholder="Procurar pergunta" aria-label="Procurar pergunta"><button class="btn" type="submit">Procurar</button></form>
        <div class="qa-list" data-l><div class="spinner"></div></div>`;
      body.querySelectorAll('[data-m]').forEach((b) => b.addEventListener('click', () => { mode = b.dataset.m; list(); }));
      body.querySelector('[data-s]').addEventListener('submit', (e) => { e.preventDefault(); q = e.target.q.value.trim(); list(); });
      let d;
      try { d = await A().api(mode === 'abertas' ? `/api/qa/for-pro?${new URLSearchParams({ limit: 50, ...(q ? { q } : {}) })}` : `/api/qa?${new URLSearchParams({ limit: 50, ...(q ? { q } : {}) })}`); } catch (ex) { body.querySelector('[data-l]').innerHTML = esc(ex.message); return; }
      body.querySelector('[data-l]').innerHTML = d.items.length ? d.items.map((x) => `<button type="button" class="qa-item card" data-open="${x.id}"><span class="small muted">${esc(x.area)}${x.specialty ? ` · ${esc(x.specialty)}` : ''} · ${ago(x.created_at)}</span><b class="qa-title">${esc(x.title)}</b><span class="qa-foot small">${faces(x)}</span></button>`).join('')
        : `<p class="muted">${mode === 'abertas' ? 'Nenhuma pergunta nova da sua área para responder agora.' : 'Nenhuma pergunta encontrada.'}</p>`;
      body.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => detail(b.dataset.open)));
    }
    async function detail(qid) {
      body.innerHTML = '<div class="spinner"></div>';
      let d;
      try { d = await A().api(`/api/qa/${qid}`); } catch (ex) { body.innerHTML = `<p class="muted">${esc(ex.message)}</p>`; return; }
      const mine = d.answers.find((a) => a.mine);
      body.innerHTML = `<button type="button" class="btn ghost sm" data-back style="justify-self:start">← Perguntas</button>
        <article class="card qa-q"><span class="small muted">${esc(d.area)}${d.specialty ? ` · ${esc(d.specialty)}` : ''} · ${ago(d.created_at)} · paciente anônimo</span>
          <h1 class="qa-q-title">${esc(d.title)}</h1>${d.body ? `<p style="margin:0">${esc(d.body).replace(/\n/g, '<br>')}</p>` : ''}</article>
        <form class="card stack" data-ans-form>
          <h3 style="margin:0">${mine ? 'Sua resposta (editar)' : 'Sua resposta'}</h3>
          <textarea name="body" rows="7" maxlength="4000" required placeholder="Explique de forma clara e acolhedora. Ao final, se fizer sentido, convide para uma consulta.">${esc(mine ? mine.body : '')}</textarea>
          <div class="notice info small" style="margin:0"><b>Regras dos conselhos:</b> não dê diagnóstico, não prometa cura ou resultado e não fale de preço ou promoção. A resposta aparece com o seu nome, a sua foto e o link para o seu perfil.</div>
          <div class="form-error hidden" data-err></div>
          <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn" type="submit">${mine ? 'Salvar resposta' : 'Publicar resposta'}</button>${mine ? `<button type="button" class="btn ghost sm danger-text" data-ans-del="${mine.id}">Apagar minha resposta</button>` : ''}</div>
        </form>
        ${d.answers.filter((a) => !a.mine).length ? `<h3 style="margin:6px 0 0">Respostas de outros profissionais</h3><div class="qa-list">${d.answers.filter((a) => !a.mine).map((a) => answerHtml(a, { canVote: true })).join('')}</div>` : ''}`;
      body.querySelector('[data-back]').addEventListener('click', list);
      bindHelp(body);
      body.querySelector('[data-ans-form]').addEventListener('submit', async (e) => {
        e.preventDefault();
        const err = body.querySelector('[data-err]');
        const btn = e.target.querySelector('[type=submit]');
        err.classList.add('hidden');
        btn.disabled = true;
        try { await A().api(`/api/qa/${d.id}/answers`, { method: 'POST', body: { body: e.target.body.value } }); A().toast(mine ? 'Resposta salva ✓' : 'Resposta publicada ✓'); list(); } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); btn.disabled = false; }
      });
      body.querySelector('[data-ans-del]')?.addEventListener('click', async (e) => {
        if (!(await A().confirmDialog('Apagar a sua resposta?', { okLabel: 'Apagar', danger: true }))) return;
        try { await A().api(`/api/qa/answers/${e.target.dataset.ansDel}`, { method: 'DELETE' }); A().toast('Resposta apagada'); list(); } catch (ex) { A().toast(ex.message, 'error'); }
      });
    }
    if (id) detail(id); else list();
  }

  // ---------- Perfil: "Respostas de Fulano" ----------
  async function fillProfile(slot) {
    slot.dataset.done = '1';
    const id = slot.dataset.qaSlot;
    let d;
    try { d = await A().api(`/api/qa/by-pro/${id}?limit=3`); } catch { return; }
    if (!d.total) return;
    const name = slot.dataset.name || 'o profissional';
    let shown = d.items.length;
    const item = (a) => `<a class="qa-item card" href="/perguntas/${esc(a.question.slug)}" target="_blank" rel="noopener"><b class="qa-title">${esc(a.question.title)}</b><span class="small qa-snip">${esc(a.body.slice(0, 180))}${a.body.length > 180 ? '…' : ''}</span><span class="small muted">${a.helpful ? `${helpTxt(a.helpful)} · ` : ''}${ago(a.created_at)}</span></a>`;
    slot.innerHTML = `<div class="card flat stack"><h3 style="margin:0">${ic('chat', 18)} Respostas de ${esc(name.split(' ')[0])} (${d.total})</h3>
        <div class="qa-list" data-l>${d.items.map(item).join('')}</div>
        ${d.total > shown ? '<button type="button" class="btn secondary sm" data-more style="width:max-content">Ver mais respostas</button>' : ''}</div>`;
    slot.querySelector('[data-more]')?.addEventListener('click', async (e) => {
      const m = await A().api(`/api/qa/by-pro/${id}?offset=${shown}&limit=10`).catch(() => null);
      if (!m) return;
      slot.querySelector('[data-l]').insertAdjacentHTML('beforeend', m.items.map(item).join(''));
      shown += m.items.length;
      if (shown >= m.total) e.target.remove();
    });
  }
  // ---------- Página inicial: "Dúvidas respondidas por profissionais" ----------
  async function fillHome(box) {
    box.dataset.done = '1';
    let d;
    try { d = await A().api('/api/qa?limit=10'); } catch { return; }
    const items = d.items.filter((x) => x.answers_count).slice(0, 3);
    if (!items.length) return;
    box.innerHTML = `<div class="container qa-home"><h2>Dúvidas respondidas por profissionais</h2>
        <div class="qa-list">${items.map((x) => itemHtml(x, `/perguntas/${x.slug}`)).join('')}</div>
        <a class="btn secondary" href="/perguntas">Ver todas as perguntas</a></div>`;
    box.hidden = false;
  }
  const scan = (root) => {
    // o próprio nó também conta (o perfil é colocado direto no container)
    const pick = (sel) => [...(root.matches?.(sel) ? [root] : []), ...(root.querySelectorAll?.(sel) || [])];
    pick('[data-qa-slot]:not([data-done])').forEach(fillProfile);
    pick('[data-qa-home]:not([data-done])').forEach(fillHome);
  };
  new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach((n) => n.nodeType === 1 && scan(n)))).observe(document.documentElement, { childList: true, subtree: true });
  if (document.readyState !== 'loading') scan(document); else document.addEventListener('DOMContentLoaded', () => scan(document));

  window.AcoliaQA = { mountPatient, renderProCard, openPro };
})();
