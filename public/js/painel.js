/* Painel do profissional */
(async function () {
  'use strict';
  const { $, $$, api, ICONS, avatar, esc, toast, handleForm, logout, installApp, ufOptions, bindUfCity, maskPhone, fmtPhone,
    fmtDate, parseDate, copyText, confirmDialog, modal, money } = Acolia;

  const auth = await api('/api/auth/me').catch((e) => ({ offline: e.status === 0 }));
  if (auth.offline) { window.addEventListener('online', () => location.reload(), { once: true }); return; } // sem internet: espera voltar
  if (auth.role !== 'professional') { location.replace(location.hash ? '/entrar?next=' + encodeURIComponent('/painel' + location.hash) + '#profissional' : '/'); return; }
  // Bloqueado pelo admin: só a tela de bloqueio. Mensalidade vencida: entra no painel, mas tudo travado até pagar.
  const unpaid = auth.account?.blocked === 'vencido';
  if (auth.account?.blocked && !unpaid) { Acolia.showBlocked(auth); return; }
  if (auth.account?.needs_password && !auth.secretary) { Acolia.showNeedsPassword(auth); return; } // 1º acesso: cria a própria senha
  if (auth.account?.needs_cpf) { Acolia.showNeedsCpf(auth); return; } // conta antiga sem CPF: informa para liberar
  let me = auth.user;
  // Versão 1.1.3: secretária usa este mesmo painel, com limites (ver js/secretary.js)
  const isSec = !!auth.secretary;
  const cfg = await api('/api/config');
  // Portais (versão 2.0): o painel tem a logo e a cor do portal da conta (não muda o portal do aparelho)
  if (cfg.portals_enabled !== false) Acolia.applyPortal(me.portal || 'psi');

  $('[data-logo]').innerHTML = ICONS.logo;
  $$('[data-i]').forEach((el) => { el.outerHTML = ICONS[el.dataset.i]; });

  function renderLink() {
    const url = `${location.origin}/${me.slug}`;
    $('[data-my-link]').textContent = url;
    $('[data-open-link]').href = `/${me.slug}`;
    if ($('[data-origin]')) $('[data-origin]').textContent = `${location.host}/`;
    if ($('[data-slug-form]')) $('[data-slug-form]').slug.value = me.slug || ''; // (a secretária não tem)
  }
  // Plano: mostra o atual; com mais de um plano, o profissional troca aqui (a secretária não vê)
  function renderPlan() {
    const box = $('[data-plan-box]');
    if (!box) return;
    if (isSec) { $('[data-plan-row]')?.remove(); return; }
    const plans = cfg.plans || [];
    const cur = plans.find((x) => x.key === me.plan) || plans[0];
    if (plans.length < 2) { box.innerHTML = `<b>${esc(cur ? cur.label : '—')}</b>`; return; }
    box.innerHTML = `<select data-plan-sel aria-label="Plano">${plans.map((x) => `<option value="${esc(x.key)}" ${x.key === cur?.key ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select>`;
    $('[data-plan-sel]').addEventListener('change', async (e) => {
      try { await api('/api/professional/plan', { method: 'POST', body: { plan: e.target.value } }); me.plan = e.target.value; toast('Plano alterado!'); }
      catch (ex) { toast(ex.message, 'error'); renderPlan(); }
    });
  }
  renderPlan();
  // "Aceitar mensagens e agendamentos": salva na hora (a secretária não muda esta opção)
  if (isSec) $('[data-accepts-card]')?.remove();
  $('[data-accepts-messages]')?.addEventListener('change', async (e) => {
    const on = e.target.checked;
    if (!on && !await confirmDialog('Desligar as mensagens e os agendamentos? Seu perfil continua aparecendo, mas os pacientes não conseguem mandar mensagem nova nem marcar consulta até você ligar de novo. Sua agenda fica guardada.', { okLabel: 'Desligar', title: 'Pausar atendimento' })) { e.target.checked = true; return; }
    try {
      await api('/api/professional/accepts-messages', { method: 'POST', body: { on } });
      me.accepts_messages = on;
      toast(on ? 'Pronto! Pacientes já podem mandar mensagem e marcar consulta.' : 'Mensagens e agendamentos pausados. Sua agenda ficou guardada.');
    } catch (ex) { e.target.checked = !on; toast(ex.message, 'error'); }
  });
  $('[data-copy-link]').addEventListener('click', () => copyText(`${location.origin}/${me.slug}`));
  $('[data-share-link]').addEventListener('click', async () => {
    const url = `${location.origin}/${me.slug}`;
    if (navigator.share) {
      try { await navigator.share({ title: `${me.name} — Acolia`, text: 'Agende sua consulta online comigo pela Acolia:', url }); } catch { /* cancelado */ }
    } else copyText(url);
  });
  handleForm($('[data-slug-form]'), async (d) => {
    me = await api('/api/professional/slug', { method: 'POST', body: d });
    renderLink();
    toast('Link atualizado! O link antigo deixou de funcionar.');
  });

  function renderMe() {
    renderLink();
    $('[data-me-avatar]').innerHTML = `<a href="#perfil" aria-label="Meu perfil">${avatar(me.name, me.photo, 'sm')}</a>`;
    $('[data-photo]').innerHTML = avatar(me.name, me.photo, 'lg');
    if ($('[data-my-code]')) $('[data-my-code]').textContent = me.code || '';
    if ($('[data-my-code2]')) $('[data-my-code2]').textContent = me.code || '';
    // (a engrenagem da secretária não tem esses campos)
    if ($('[data-sub-until]')) $('[data-sub-until]').textContent = fmtDate(me.subscription_until);
    // Mensalidade pelo Pix da Acolia (quando ligado): +30 dias na hora (a secretária não vê)
    if ($('[data-pay-month]') && !auth.secretary) {
      Acolia.platformPixOn().then((on) => {
        if (!on) return;
        $('[data-pay-month]').classList.remove('hidden');
        $('[data-pay-month]').onclick = () => Acolia.renewPix();
        $('[data-renew-note]').textContent = 'A presença na vitrine depende da mensalidade em dia. Pague pelo Pix aqui: cada pagamento soma 30 dias.';
      });
    }
    if ($('[data-visibility]')) $('[data-visibility]').innerHTML = me.visible ? '<span class="badge ok">Visível para pacientes</span>'
      : me.status === 'restrito' ? '<span class="badge danger">Restrito pela administração</span>'
        : '<span class="badge warn">Oculto — mensalidade vencida</span>';
    const n = $('[data-status-notice]');
    if (me.visible) n.innerHTML = '';
    else n.innerHTML = `<div class="notice ${me.status === 'restrito' ? 'danger' : ''}" style="margin-bottom:16px">${me.status === 'restrito'
      ? 'Seu perfil está restrito pela administração e não aparece na vitrine. Você ainda pode responder às conversas existentes.'
      : 'Sua mensalidade está vencida e seu perfil não aparece na vitrine. Fale com a administração para renovar.'}</div>`;
  }

  // ---------- Perfil ----------
  const form = $('[data-profile-form]');
  form.profession.innerHTML = cfg.professions.map((p) => `<option>${esc(p)}</option>`).join('');
  maskPhone(form.phone);
  // Consultório: com a opção marcada, nome, endereço e link do Google Maps são obrigatórios
  const syncClinic = () => {
    const on = form.has_clinic.checked;
    $('[data-clinic]').classList.toggle('hidden', !on);
    [form.clinic_name, form.clinic_address, form.maps_url].forEach((i) => { i.required = on; });
  };
  $('[data-has-clinic]').addEventListener('change', syncClinic);
  // Saiu do Meu perfil sem salvar: a parte do consultório volta a ser o que está salvo (a caixinha fecha)
  let lastHash = location.hash;
  window.addEventListener('hashchange', () => {
    const was = lastHash; lastHash = location.hash;
    if (!/^#perfil/.test(was) || /^#perfil/.test(location.hash)) return;
    const changed = form.has_clinic.checked !== !!me.has_clinic || (form.has_clinic.checked && (form.clinic_name.value !== (me.clinic_name || '') || form.clinic_address.value !== (me.clinic_address || '') || form.maps_url.value !== (me.maps_url || '')));
    if (!changed) return;
    form.has_clinic.checked = !!me.has_clinic;
    form.clinic_name.value = me.clinic_name || '';
    form.clinic_address.value = me.clinic_address || '';
    form.maps_url.value = me.maps_url || '';
    syncClinic();
    toast(me.has_clinic ? 'Os dados do consultório não foram salvos: voltaram para os anteriores.' : 'O consultório não foi salvo: a opção presencial ficou desmarcada. Para atender presencial, preencha tudo e toque em "Salvar perfil".');
  });
  // Valor da presencial: o mesmo da online ou diferente (aí o campo do valor aparece)
  const syncPres = () => $('[data-pres-diff]').classList.toggle('hidden', form.presencial_price.value !== 'diff');
  $$('input[name="presencial_price"]', form).forEach((r) => r.addEventListener('change', syncPres));

  // Especialidades: escolhe na lista (pode acrescentar e tirar; as 2 primeiras aparecem no perfil)
  const spPicker = AcoliaSpecialties.picker($('[data-sp-picker]', form), { name: 'specialties', main: true, hint: 'Toque na <b>estrela</b> para escolher as <b>2 principais</b>: elas aparecem no seu cartão na vitrine e no topo do seu perfil. As outras ficam no botão <b>+</b>.' });
  // Planos de saúde aceitos (versão 2.5): chips com busca, só com "Aceito plano de saúde" ligado
  let hpSel = new Set();
  const hpBox = $('[data-hp-box]', form);
  function renderPlans() {
    hpBox.classList.toggle('hidden', !form.accepts_insurance.checked);
    const n = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const q = n($('[data-hp-search]', form).value.trim());
    const raw = $('[data-hp-search]', form).value.trim();
    const all = [...new Set([...(cfg.health_plans || []), ...hpSel])];
    const exact = all.some((x) => n(x).replace(/[^a-z0-9]/g, '') === q.replace(/[^a-z0-9]/g, ''));
    $('[data-hp-add]', form).hidden = !(raw.length >= 2 && !exact);
    $('[data-hp-q]', form).textContent = `"${raw}"`;
    $('[data-hp-chips]', form).innerHTML = all.filter((x) => hpSel.has(x) || !q || n(x).includes(q)).sort((a, b) => hpSel.has(b) - hpSel.has(a))
      .map((x) => `<button type="button" class="chip${hpSel.has(x) ? ' on' : ''}" data-hp="${esc(x)}" aria-pressed="${hpSel.has(x)}">${hpSel.has(x) ? '✓ ' : ''}${esc(x)}</button>`).join('');
  }
  form.accepts_insurance.addEventListener('change', renderPlans);
  $('[data-hp-search]', form).addEventListener('input', renderPlans);
  // Plano que não está na lista: o profissional digita e adiciona
  $('[data-hp-add-btn]', form).addEventListener('click', () => {
    const v = $('[data-hp-search]', form).value.trim().replace(/\s+/g, ' ').slice(0, 60);
    if (v.length < 2) return;
    hpSel.add(v);
    $('[data-hp-search]', form).value = '';
    renderPlans();
    toast(`"${v}" adicionado. Toque em Salvar perfil.`);
  });
  $('[data-hp-chips]', form).addEventListener('click', (e) => {
    const b = e.target.closest('[data-hp]');
    if (!b) return;
    const k = b.dataset.hp;
    if (hpSel.has(k)) hpSel.delete(k); else hpSel.add(k);
    renderPlans();
  });
  // Serviços com preço (até 12)
  const svBox = $('[data-sv-editor]', form);
  const svMoney = (c) => (c != null ? (c / 100).toFixed(2).replace('.', ',') : '');
  function renderServices(list) {
    svBox.innerHTML = list.map((s) => `<div class="sv-row"><input data-sv-name maxlength="60" placeholder="Nome do serviço" aria-label="Nome do serviço" value="${esc(s.name || '')}">
      <input data-sv-price inputmode="decimal" placeholder="R$ 0,00" aria-label="Valor" value="${esc(svMoney(s.price_cents))}">
      <button type="button" class="icon-btn" data-sv-del aria-label="Tirar este serviço">${ICONS.trash || '×'}</button></div>`).join('');
  }
  const readServices = () => $$('.sv-row', svBox).map((r) => ({ name: $('[data-sv-name]', r).value.trim(), price: $('[data-sv-price]', r).value.trim() }));
  $('[data-sv-add]', form).addEventListener('click', () => {
    const cur = readServices();
    if (cur.length >= 12) return toast('Até 12 serviços.', 'error');
    renderServices([...cur.map((s) => ({ name: s.name, price_cents: s.price ? Math.round(Number(s.price.replace(/\./g, '').replace(',', '.')) * 100) || null : null })), { name: cur.length ? '' : 'Primeira consulta' }]);
    $$('[data-sv-name]', svBox).pop().focus();
  });
  svBox.addEventListener('click', (e) => { if (e.target.closest('[data-sv-del]')) e.target.closest('.sv-row').remove(); });
  // Outros endereços (versão 2.6): até 4, além do principal
  const addrBox = $('[data-addr-list]', form);
  function renderAddrs(list) {
    addrBox.innerHTML = list.map((x, i) => `<div class="addr-row card flat" data-addr>
        <div class="row between"><b class="small">Endereço ${i + 2}</b><button type="button" class="icon-btn" data-addr-del aria-label="Tirar este endereço">${ICONS.trash || '×'}</button></div>
        <input data-a="name" maxlength="120" placeholder="Nome do local (ex.: Clínica Centro)" aria-label="Nome do local" value="${esc(x.name || '')}">
        <input data-a="address" maxlength="250" placeholder="Rua, número, bairro" aria-label="Endereço completo" value="${esc(x.address || '')}">
        <div class="grid-uf"><select data-a="state" aria-label="Estado">${ufOptions(x.state || me.state, 'UF')}</select><input data-a="city" placeholder="Município" aria-label="Município" value="${esc(x.city || me.city || '')}"></div>
        <input data-a="maps_url" maxlength="1000" inputmode="url" placeholder="Link do Google Maps (opcional)" aria-label="Link do Google Maps" value="${esc(x.maps_url || '')}">
      </div>`).join('');
    $('[data-addr-add]', form).hidden = list.length >= 4;
  }
  const readAddrs = () => $$('[data-addr]', addrBox).map((r) => Object.fromEntries($$('[data-a]', r).map((i) => [i.dataset.a, i.value.trim()])));
  $('[data-addr-add]', form).addEventListener('click', () => { const l = readAddrs(); if (l.length >= 4) return; renderAddrs([...l, {}]); $$('[data-a="name"]', addrBox).pop().focus(); });
  addrBox.addEventListener('click', (e) => { if (e.target.closest('[data-addr-del]')) { e.target.closest('[data-addr]').remove(); $('[data-addr-add]', form).hidden = readAddrs().length >= 4; } });
  function fillProfile() {
    $('[data-legal-name]').textContent = me.legal_name || me.name;
    Acolia.namePicker($('[data-name-picker]'), { full: me.legal_name || me.name, value: me.name, input: form.name });
    form.profession.value = me.profession;
    form.registry.value = me.registry;
    form.registry.closest('.field').classList.toggle('hidden', !me.registry); // psicanalista, psicoterapeuta e terapeuta: sem conselho
    form.phone.value = fmtPhone(me.phone);
    form.email.value = me.email || '';
    spPicker.then((sp) => sp.set(AcoliaSpecialties.list(me.specialties)));
    form.bio.value = me.bio;
    $('[data-social-fields]', form).innerHTML = window.Acolia.socialFields(me.social_values);
    form.price.value = me.price_cents != null ? (me.price_cents / 100).toFixed(2).replace('.', ',') : '';
    form.state.innerHTML = ufOptions(me.state, 'UF');
    form.city.value = me.city;
    form.has_clinic.checked = me.has_clinic;
    form.accepts_insurance.checked = me.accepts_insurance;
    form.gender.value = me.gender || '';
    form.curriculum.value = me.curriculum || '';
    hpSel = new Set(me.insurance_plans || []);
    renderPlans();
    renderServices(me.services || []);
    renderAddrs(me.extra_addresses || []);
    const am = $('[data-accepts-messages]'); if (am) am.checked = me.accepts_messages !== false;
    form.clinic_name.value = me.clinic_name;
    form.clinic_address.value = me.clinic_address;
    form.maps_url.value = me.maps_url || '';
    form.presencial_price.value = me.presencial_price || 'same';
    form.price_presencial.value = me.price_presencial_cents != null ? (me.price_presencial_cents / 100).toFixed(2).replace('.', ',') : '';
    syncPres();
    syncClinic();
  }
  fillProfile();
  // Secretária (só o profissional cria; fica logo depois da Localização)
  // Versão 3.1: secretárias por convite (Configurações)
  $('[data-secretary-card]')?.remove();
  if (!isSec) window.AcoliaSecretary?.card($('[data-secretaries-card]'));
  // Versão 3.2: clínicas em que o profissional atende (pode sair quando quiser)
  async function myClinics() {
    const box = $('[data-myclinics-card]');
    if (!box) return;
    let d;
    try { d = await api('/api/professional/clinics'); } catch { return; }
    box.hidden = !d.items.length;
    box.innerHTML = `<h2 style="margin:0">Minhas clínicas</h2><p class="small muted" style="margin:0">Você aparece na página destas clínicas. A recepção delas ajuda com a sua agenda (veja em Secretárias).</p>
      ${d.items.map((c) => `<div class="ct-item">${c.logo ? `<img src="${esc(c.logo)}" alt="" style="width:40px;height:40px;border-radius:10px;object-fit:cover">` : avatar(c.name, null, 'sm')}<div class="grow"><b>${esc(c.name)}</b><div class="small muted">${esc(c.city)} - ${esc(c.state)}</div></div>
        <a class="btn ghost sm" href="/${esc(c.slug)}" target="_blank" rel="noopener">Ver</a><button type="button" class="btn ghost sm danger-text" data-leave="${c.id}">Sair</button></div>`).join('')}`;
    box.querySelectorAll('[data-leave]').forEach((b) => b.addEventListener('click', async () => {
      if (!(await confirmDialog('Sair desta clínica? Você deixa de aparecer na página dela e a recepção dela deixa de ver a sua agenda.', { okLabel: 'Sair', danger: true }))) return;
      try { await api(`/api/professional/clinics/${b.dataset.leave}`, { method: 'DELETE' }); toast('Você saiu da clínica'); myClinics(); window.AcoliaSecretary?.card($('[data-secretaries-card]')); } catch (ex) { toast(ex.message, 'error'); }
    }));
  }
  if (!isSec) myClinics();
  // Mensagens prontas (até 10), usadas no chat pelo "+"
  window.AcoliaQuick?.editor($('[data-quick-card]'));
  bindUfCity(form.state, form.city);
  form.city.value = me.city;

  handleForm(form, async (d) => {
    d.has_clinic = form.has_clinic.checked;
    if (d.has_clinic) {
      if (form.clinic_name.value.trim().length < 2) { form.clinic_name.focus(); throw new Error('Informe o nome da clínica (ou desmarque "Tenho consultório/clínica presencial").'); }
      if (form.clinic_address.value.trim().length < 5) { form.clinic_address.focus(); throw new Error('Informe o endereço completo da clínica (ou desmarque "Tenho consultório/clínica presencial").'); }
      if (!form.maps_url.value.trim()) { form.maps_url.focus(); throw new Error('Cole o link do Google Maps da clínica (no Google Maps: Compartilhar → Copiar link), ou desmarque "Tenho consultório/clínica presencial".'); }
    }
    d.specialties = (await spPicker).value();
    if (!d.specialties.length) throw new Error('Escolha pelo menos uma especialidade.');
    d.accepts_insurance = form.accepts_insurance.checked;
    if (d.accepts_insurance && !hpSel.size) throw new Error('Marque os planos de saúde que você aceita (ou desligue "Aceito plano de saúde").');
    d.insurance_plans = [...hpSel];
    d.services = readServices().filter((s) => s.name);
    d.extra_addresses = d.has_clinic ? readAddrs().filter((x) => x.name || x.address) : [];
    me = await api('/api/professional/profile', { method: 'PUT', body: d });
    renderMe();
    toast('Perfil salvo!');
  });

  // ---------- Fotos do perfil (versão 2.2: sem feed; até 4 fotos no perfil) ----------
  const photosBox = $('[data-my-photos]');
  const photosInput = $('[data-photos-input]');
  function renderPhotos() {
    const list = me.photos || [];
    photosBox.innerHTML = list.map((src, i) => `<div class="ph"><img src="${esc(src)}" alt="Foto ${i + 1}">
        <button type="button" class="icon-btn x" data-photo-del="${i}" title="Tirar esta foto" aria-label="Tirar a foto ${i + 1}">${ICONS.trash || '×'}</button></div>`).join('')
      + (list.length < 4 ? `<button type="button" class="ph add" data-photo-add>+ Colocar foto</button>` : '');
  }
  photosBox.addEventListener('click', async (e) => {
    if (e.target.closest('[data-photo-add]')) return photosInput.click();
    const del = e.target.closest('[data-photo-del]');
    if (!del) return;
    if (!(await Acolia.confirmDialog('Tirar esta foto do seu perfil?', { okLabel: 'Tirar', title: 'Fotos do perfil' }))) return;
    try { me = await api(`/api/professional/photos/${del.dataset.photoDel}`, { method: 'DELETE' }); renderPhotos(); toast('Foto retirada.'); } catch (ex) { toast(ex.message, 'error'); }
  });
  photosInput.addEventListener('change', async () => {
    const f = photosInput.files[0];
    photosInput.value = '';
    if (!f) return;
    const fd = new FormData();
    try {
      fd.append('photo', await Acolia.shrinkImage(f), 'foto.jpg');
      me = await api('/api/professional/photos', { method: 'POST', form: fd });
      renderPhotos(); toast('Foto colocada!');
    } catch (ex) { toast(ex.message, 'error'); }
  });
  if (isSec) $('[data-photos-card]').classList.add('hidden');
  renderPhotos();

  $('[data-photo-input]').addEventListener('change', async (e) => {
    const picked = e.target.files[0];
    e.target.value = '';
    // Antes de salvar, a pessoa ajusta a posição e o tamanho dentro do círculo (sai em 640 px)
    const file = picked && await Acolia.cropPhoto(picked, { title: 'Ajustar foto de perfil' });
    if (!file) return;
    const fd = new FormData();
    fd.append('photo', file);
    try {
      me = await api('/api/professional/photo', { method: 'POST', form: fd }); renderMe(); toast('Foto atualizada!');
      if (me.photo && $('[data-photo-banner]')) { $('[data-photo-banner]').remove(); Acolia.installBanner($('.panel-main')); }
    } catch (ex) { toast(ex.message, 'error'); }
    e.target.value = '';
  });

  $('[data-preview]').addEventListener('click', (e) => {
    e.preventDefault();
    const p = { ...me, locked: false };
    modal({ title: 'Prévia do seu perfil', html: `<div style="zoom:.85">${AcoliaProfile.render(p)}</div>`, actions: [{ label: 'Fechar' }] })
      .then(() => {});
    $$('dialog').at(-1).style.maxWidth = 'min(900px, calc(100vw - 32px))';
  });

  // ---------- Conta ----------
  handleForm($('[data-pw-form]'), async (d, f) => {
    if (d.password !== d.confirm) throw new Error('A nova senha e a repetição não são iguais.');
    await api('/api/professional/password', { method: 'POST', body: d });
    f.reset();
    toast('Senha alterada!');
  });
  $('[data-logout]').addEventListener('click', () => logout('/'));
  AcoliaDeleteAccount($('[data-delete-account]'), '/api/professional/delete');
  $('[data-install-btn]').addEventListener('click', installApp);
  Acolia.setupNotifications($('.panel-main'));
  // Sem foto de perfil: aviso fixo para colocar (some quando colocar). Com foto: aviso de baixar o app.
  if (!isSec && !me.photo) {
    const ph = document.createElement('div');
    ph.className = 'notice warn push-banner';
    ph.dataset.photoBanner = '';
    ph.innerHTML = '<span class="grow"><b>Coloque a sua foto de perfil.</b> Perfis com foto passam mais confiança e aparecem melhor na vitrine.</span><button class="btn sm" type="button" data-add-photo>Colocar foto</button>';
    $('[data-add-photo]', ph).addEventListener('click', () => $('[data-photo-input]').click());
    $('.panel-main').prepend(ph);
  } else if (!isSec) Acolia.installBanner($('.panel-main'));
  Acolia.renewBanner(auth, $('.panel-main')); // aviso: assinatura acabando (2 dias antes)

  // ---------- Atendimento ----------
  async function loadCalls() {
    const data = await api('/api/calls');
    const box = $('[data-active-call]');
    const actives = data.actives || [];
    box.innerHTML = actives.map((c) => `<div class="card stack" style="border-color:var(--primary);margin-bottom:16px" data-call="${c.id}">
        <div class="row between"><h2 style="margin:0">Chamada com ${esc(c.patient_label)}</h2><span class="badge ok">Aberta</span></div>
        ${isSec ? '<p class="small muted" style="margin:0">Só o profissional entra na chamada.</p>' : `<div class="row">
          <a class="btn" href="/atendimento?codigo=${encodeURIComponent(c.patient_code)}" target="_blank" rel="noopener">${ICONS.video.replace('<svg', '<svg style="width:20px;height:20px"')} Entrar na chamada</a>
          <button class="btn danger" data-end-call="${c.id}">Finalizar atendimento</button>
        </div>`}
      </div>`).join('');
    $$('[data-end-call]', box).forEach((b) => b.addEventListener('click', async () => {
      if (!await confirmDialog('Finalizar este atendimento? O código do paciente deixará de funcionar.', { okLabel: 'Finalizar', danger: true })) return;
      await api(`/api/calls/${b.dataset.endCall}/end`, { method: 'POST' });
      toast('Atendimento finalizado');
      loadCalls();
    }));
    // Situação de cada chamada: só "Consulta realizada" quando aconteceu de verdade
    const OUTCOME = {
      ativo: '<span class="badge ok">Aberta</span>',
      realizada: '<span class="badge ok">Consulta realizada</span>',
      profissional_ausente: '<span class="badge warn">Não aconteceu: profissional não entrou (reembolso)</span>',
      paciente_ausente: '<span class="badge warn">Não aconteceu: paciente não entrou</span>',
      nao_realizada: '<span class="badge">Não aconteceu</span>',
    };
    $('[data-history]').innerHTML = data.items.length ? data.items.map((h) => `<tr>
      <td>${esc(h.patient_label)}</td><td>${h.patient_code ? `<code>${esc(h.patient_code)}</code>` : '—'}</td>
      <td>${parseDate(h.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</td>
      <td>${OUTCOME[h.outcome] || OUTCOME[h.status === 'ativo' ? 'ativo' : 'nao_realizada']}</td></tr>`).join('')
      : '<tr><td colspan="4" class="muted center">Nenhum atendimento ainda.</td></tr>';
  }
  // Meus pacientes: os da Acolia entram sozinhos (consulta online); os de fora ele adiciona (presencial ou online).
  // Filtro por nome/CPF, modalidade e período; lixeira tira da lista; baixar em PDF.
  let patTimer = null;
  let patMod = '';
  let patItems = [];
  const patQuery = () => {
    const qs = new URLSearchParams();
    const q = $('[data-pat-q]').value.trim();
    if (q) qs.set('q', q);
    if (patMod) qs.set('modality', patMod);
    if ($('[data-pat-from]').value) qs.set('from', $('[data-pat-from]').value);
    if ($('[data-pat-to]').value) qs.set('to', $('[data-pat-to]').value);
    return qs.toString();
  };
  async function loadMyPatients() {
    if (!$('[data-pat-list]')) return; // secretária sem a permissão "Pacientes"
    const filtered = !!patQuery();
    const { items, totals, period } = await api(`/api/professional/patients?${patQuery()}`);
    patItems = items;
    $('[data-pat-list]').innerHTML = items.length ? items.map((p) => `<tr>
      <td><b>${esc(p.name)}</b>${p.kind === 'manual' ? '<div class="small muted">Adicionado por você</div>' : '<div class="small muted">Pela Acolia</div>'}
        <button type="button" class="btn sm secondary" style="margin-top:6px" data-pat-rec="${esc(p.record_key)}" data-name="${esc(p.name)}" title="Abrir o prontuário">${ICONS.record.replace('<svg', '<svg style="width:15px;height:15px"')} Prontuário${p.records ? ` (${p.records})` : ''}</button></td>
      <td style="white-space:nowrap">${esc(p.cpf)}</td><td>${esc(p.birth_date)}</td>
      <td>${esc(p.place)}</td><td><span class="badge ${p.modality === 'online' ? 'ok' : ''}">${p.modality === 'online' ? 'Online' : 'Presencial'}</span></td>
      <td class="center">${p.consultas}</td><td>${esc(p.ultima)}</td>
      <td style="white-space:nowrap">${p.kind === 'manual' ? `<button type="button" class="icon-btn" data-pat-edit="${esc(p.key)}" aria-label="Editar ${esc(p.name)}" title="Editar">${ICONS.edit}</button>` : ''}<button type="button" class="icon-btn" data-pat-del="${esc(p.key)}" aria-label="Tirar ${esc(p.name)} da lista" title="Tirar da lista">${ICONS.trash}</button></td></tr>`).join('')
      : `<tr><td colspan="8" class="muted center">${filtered ? 'Nenhum paciente encontrado com esse filtro.' : 'Quando você fizer consultas pela Acolia, seus pacientes aparecem aqui. Atendeu fora? Toque em "Adicionar paciente".'}</td></tr>`;
    $('[data-pat-summary]').innerHTML = `<span class="small muted">Período: <b>${esc(period)}</b></span>
      <span class="pat-num"><b>${totals.patients}</b> paciente${totals.patients === 1 ? '' : 's'}</span>
      <span class="pat-num"><b>${totals.consultations}</b> consulta${totals.consultations === 1 ? '' : 's'}</span>`;
  }
  // Prontuário (versão 2.8)
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pat-rec]');
    if (b) window.AcoliaRecords?.open(b.dataset.patRec, b.dataset.name);
  });
  window.AcoliaAgenda?.onChange(() => { loadMyPatients().catch(() => {}); loadFinance().catch(() => {}); }); // presencial confirmada entra na lista e no financeiro

  // ---------- Financeiro ----------
  const MONTHS_PT = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const FIN_STATE = { recebido: ['Recebido', 'ok'], a_confirmar: ['A confirmar', 'warn'], reembolsado: ['Reembolsado', ''], nao_reembolsado: ['Não reembolsado', 'danger'] };
  const MANUAL_STATES = ['recebido', 'reembolsado', 'nao_reembolsado'];
  const FIN_WHY = {
    recebido: ['Recebido', 'Consultas pagas que aconteceram: online, quando a chamada terminou; presencial, quando você confirmou que aconteceu. Inclui os lançamentos que você fez à mão e marcou como recebido.'],
    a_confirmar: ['A confirmar', 'Consultas já pagas que ainda vão acontecer. Ainda podem ser remarcadas ou reembolsadas, por isso ficam separadas. Depois que acontecem, passam para Recebido.'],
    reembolsado: ['Reembolsado', 'Consultas não realizadas em que o paciente pediu o reembolso no prazo (ou você não pôde atender). Esse dinheiro voltou para o paciente.'],
    nao_reembolsado: ['Dinheiro não reembolsado', 'Consultas não realizadas em que o paciente perdeu o prazo de reembolso (por exemplo, não entrou na chamada ou faltou na presencial). O pagamento fica com você.'],
  };
  let finYm = null;
  let finTimer = null;
  const finQuery = () => {
    const qs = new URLSearchParams();
    const from = $('[data-fin-from]').value; const to = $('[data-fin-to]').value; const q = $('[data-fin-q]').value.trim();
    if (from || to) { if (from) qs.set('from', from); if (to) qs.set('to', to); } else if (finYm) qs.set('ym', finYm);
    if (q) qs.set('q', q);
    return qs.toString();
  };
  async function loadFinance() {
    if (!$('[data-finance]') || (isSec && !auth.secretary?.perms?.financeiro)) return;
    const d = await api(`/api/professional/finance?${finQuery()}`);
    finYm = d.ym;
    const ranged = !!($('[data-fin-from]').value || $('[data-fin-to]').value);
    const [y, m] = d.ym.split('-').map(Number);
    $('[data-fin-month]').textContent = ranged ? 'Período escolhido' : `${MONTHS_PT[m - 1].charAt(0).toUpperCase() + MONTHS_PT[m - 1].slice(1)} de ${y}`;
    const P = d.period;
    const tile = (k, cents, n) => `<div class="fin-tile ${k}"><span class="small">${FIN_STATE[k][0]} <button type="button" class="pause-q" data-fin-why="${k}" aria-label="O que é">?</button></span><b>${money(cents)}</b><small>${n} consulta${n === 1 ? '' : 's'}</small></div>`;
    $('[data-fin-grid]').innerHTML = tile('recebido', P.recebido_cents, P.realizadas) + tile('a_confirmar', P.a_confirmar_cents, P.a_confirmar)
      + tile('reembolsado', P.reembolsado_cents, P.reembolsos) + tile('nao_reembolsado', P.nao_reembolsado_cents, P.nao_reembolsados);
    $('[data-fin-counts]').innerHTML = `<span><b>${P.clientes}</b> cliente${P.clientes === 1 ? '' : 's'}</span><span><b>${P.realizadas}</b> consulta${P.realizadas === 1 ? '' : 's'} realizada${P.realizadas === 1 ? '' : 's'}</span><span><b>${P.reembolsos}</b> reembolso${P.reembolsos === 1 ? '' : 's'}</span>`;
    $('[data-fin-list]').innerHTML = d.items.length ? d.items.map((e) => `<tr>
      <td style="white-space:nowrap">${e.date.split('-').reverse().join('/')}</td>
      <td><b>${esc(e.name)}</b><div class="small muted">${e.kind === 'manual' ? `<span class="badge manual">Lançado à mão</span>${e.note ? ` ${esc(e.note)}` : ''}` : `Pela Acolia · ${e.modality === 'presencial' ? 'presencial' : 'online'}`}</div></td>
      <td style="white-space:nowrap">${esc(e.cpf || '—')}</td><td style="white-space:nowrap"><b>${money(e.amount_cents)}</b></td>
      <td><span class="badge ${FIN_STATE[e.state][1]}">${FIN_STATE[e.state][0]}</span>${e.kind === 'manual' ? `<div><button type="button" class="link-btn small" data-fin-reg="${esc(e.key.slice(1))}" data-cur="${e.state}">Registrar</button></div>` : ''}</td>
      <td><button type="button" class="icon-btn" data-fin-del="${esc(e.key)}" aria-label="Tirar este valor" title="Tirar da lista">${ICONS.trash}</button></td></tr>`).join('')
      : '<tr><td colspan="6" class="muted center">Nenhum valor neste período.</td></tr>';
  }
  if ($('[data-finance]') && (!isSec || auth.secretary?.perms?.financeiro)) {
    const reloadFin = () => { clearTimeout(finTimer); finTimer = setTimeout(() => loadFinance().catch((e) => toast(e.message, 'error')), 250); };
    const shift = (n) => { const [y, m] = finYm.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); finYm = d.toISOString().slice(0, 7); $('[data-fin-from]').value = ''; $('[data-fin-to]').value = ''; reloadFin(); };
    // PDF com o mesmo filtro da tela (mês, período e busca)
    $('[data-fin-pdf]').addEventListener('click', (e) => { e.preventDefault(); location.href = `/api/professional/finance/report.pdf?${finQuery()}`; });
    $('[data-fin-prev]').addEventListener('click', () => shift(-1));
    $('[data-fin-next]').addEventListener('click', () => shift(1));
    $('[data-fin-from]').addEventListener('change', reloadFin);
    $('[data-fin-to]').addEventListener('change', reloadFin);
    $('[data-fin-q]').addEventListener('input', reloadFin);
    $('[data-fin-clear]').addEventListener('click', () => { $('[data-fin-from]').value = ''; $('[data-fin-to]').value = ''; $('[data-fin-q]').value = ''; reloadFin(); });
    $('[data-finance]').addEventListener('click', async (e) => {
      const w = e.target.closest('[data-fin-why]');
      if (w) { const [t, x] = FIN_WHY[w.dataset.finWhy]; modal({ title: t, html: `<p>${esc(x)}</p>`, actions: [{ label: 'Entendi' }] }); return; }
      const reg = e.target.closest('[data-fin-reg]');
      if (reg) {
        const st = await modal({
          title: 'Registrar como',
          html: '<p class="small muted" style="margin-top:0">Como fica este lançamento feito à mão?</p>',
          actions: MANUAL_STATES.map((k) => ({ label: FIN_STATE[k][0], value: k, class: k === reg.dataset.cur ? '' : 'secondary' })).concat([{ label: 'Cancelar', value: null, class: 'ghost' }]),
        });
        if (!st || st === reg.dataset.cur) return;
        try { await api(`/api/professional/finance/manual/${reg.dataset.finReg}/state`, { method: 'POST', body: { state: st } }); toast('Registrado!'); loadFinance(); } catch (ex) { toast(ex.message, 'error'); }
        return;
      }
      const del = e.target.closest('[data-fin-del]');
      if (del) {
        if (!await confirmDialog('Tirar este valor do financeiro? (Não muda a consulta nem o pagamento.)', { okLabel: 'Tirar', danger: true, title: 'Financeiro' })) return;
        try { await api('/api/professional/finance/remove', { method: 'POST', body: { key: del.dataset.finDel } }); toast('Valor tirado da lista.'); loadFinance(); } catch (ex) { toast(ex.message, 'error'); }
      }
    });
    $('[data-fin-add]').addEventListener('click', async () => {
      const ok = await modal({
        title: 'Lançar consulta',
        html: `<div class="form-error hidden" data-err></div>
          <div class="field"><label>Nome do paciente</label><input data-f="name" maxlength="120"></div>
          <div class="grid-2"><div class="field"><label>CPF (opcional)</label><input data-f="cpf" inputmode="numeric" placeholder="000.000.000-00"></div>
            <div class="field"><label>Data da consulta</label><input data-f="date" type="date" value="${new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10)}"></div></div>
          <div class="field"><label>Valor da consulta (R$)</label><input data-f="amount" inputmode="decimal" placeholder="Ex.: 150,00"></div>
          <div class="field"><label>Registrar como</label><div class="row" style="gap:8px;flex-wrap:wrap" role="radiogroup">
            ${MANUAL_STATES.map((k, i) => `<label class="chip-radio"><input type="radio" name="fin-state" value="${k}" ${i ? '' : 'checked'}> ${FIN_STATE[k][0]}</label>`).join('')}</div></div>
          <div class="field"><label>Observação (opcional)</label><input data-f="note" maxlength="200"></div>`,
        onOpen: (dlg) => Acolia.maskCpf($('[data-f="cpf"]', dlg)),
        actions: [{ label: 'Cancelar', value: false, class: 'secondary' }, { label: 'Lançar', handler: async (dlg) => {
          const v = (k) => $(`[data-f="${k}"]`, dlg).value;
          try { await api('/api/professional/finance/manual', { method: 'POST', body: { name: v('name'), cpf: v('cpf'), date: v('date'), amount: v('amount'), note: v('note'), state: $('[name="fin-state"]:checked', dlg).value } }); return true; }
          catch (ex) { const er = $('[data-err]', dlg); er.textContent = ex.message; er.classList.remove('hidden'); return false; }
        } }],
      });
      if (ok) { toast('Consulta lançada!'); loadFinance(); }
    });
    loadFinance().catch(() => {});
  }
  const reloadPatients = () => { clearTimeout(patTimer); patTimer = setTimeout(() => loadMyPatients().catch((e) => toast(e.message, 'error')), 250); };
  $('[data-pat-q]').addEventListener('input', reloadPatients);
  $('[data-pat-from]').addEventListener('change', reloadPatients);
  $('[data-pat-to]').addEventListener('change', reloadPatients);
  $$('[data-pat-mod]').forEach((b) => b.addEventListener('click', () => {
    patMod = b.dataset.patMod;
    $$('[data-pat-mod]').forEach((x) => x.classList.toggle('on', x === b));
    reloadPatients();
  }));
  // Atalhos de período (datas do aparelho)
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  $$('[data-pat-range]').forEach((b) => b.addEventListener('click', () => {
    const now = new Date();
    let from = '';
    let to = '';
    if (b.dataset.patRange === 'month') { from = ymd(new Date(now.getFullYear(), now.getMonth(), 1)); to = ymd(new Date(now.getFullYear(), now.getMonth() + 1, 0)); }
    if (b.dataset.patRange === 'last') { from = ymd(new Date(now.getFullYear(), now.getMonth() - 1, 1)); to = ymd(new Date(now.getFullYear(), now.getMonth(), 0)); }
    if (b.dataset.patRange === 'year') { from = `${now.getFullYear()}-01-01`; to = `${now.getFullYear()}-12-31`; }
    $('[data-pat-from]').value = from;
    $('[data-pat-to]').value = to;
    $$('[data-pat-range]').forEach((x) => x.classList.toggle('on', x === b));
    reloadPatients();
  }));
  $$('[data-pat-export]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    const qs = patQuery();
    location.href = `/api/professional/patients.pdf${qs ? `?${qs}` : ''}`;
  }));
  // Adicionar / editar paciente atendido fora da Acolia
  async function patientForm(p) {
    const v = p?.raw || { modality: 'presencial', consultas: 1 };
    const today = ymd(new Date());
    await modal({
      title: p ? 'Editar paciente' : 'Adicionar paciente',
      html: `<p class="small muted" style="margin-top:0">Para pacientes que você atendeu fora da Acolia. Quem faz consulta pela Acolia entra na lista sozinho.</p>
        <div class="form-error hidden" data-err></div>
        <form class="stack" data-pf novalidate>
          <div class="field"><label>Nome completo</label><input name="name" required maxlength="120" value="${esc(v.name || '')}" autocomplete="off"></div>
          <div class="grid-2">
            <div class="field"><label>CPF</label><input name="cpf" required inputmode="numeric" placeholder="000.000.000-00" value="${esc(v.cpf || '')}"></div>
            <div class="field"><label>Data de nascimento</label><input name="birth_date" type="date" required max="${today}" value="${esc(v.birth_date || '')}"></div>
          </div>
          <div class="field"><label>Município</label><div class="grid-uf"><select name="state" aria-label="Estado" required>${Acolia.ufOptions(v.state || '')}</select><input name="city" required placeholder="Município" value="${esc(v.city || '')}"></div></div>
          <div class="field"><label>Atendimento</label><div class="row" style="gap:8px" role="radiogroup">
            <label class="chip-radio"><input type="radio" name="modality" value="presencial" ${v.modality !== 'online' ? 'checked' : ''}> Presencial</label>
            <label class="chip-radio"><input type="radio" name="modality" value="online" ${v.modality === 'online' ? 'checked' : ''}> Online</label></div></div>
          <div class="grid-2">
            <div class="field"><label>Consultas feitas</label><input name="consultas" type="number" min="1" max="9999" required value="${esc(String(v.consultas || 1))}"></div>
            <div class="field"><label>Data da última consulta</label><input name="last_date" type="date" required max="${today}" value="${esc(v.last_date || today)}"></div>
          </div>
        </form>`,
      onOpen: (dlg) => {
        const f = $('[data-pf]', dlg);
        Acolia.maskCpf(f.cpf);
        Acolia.bindUfCity(f.state, f.city);
        if (v.city) f.city.value = v.city;
        f.name.focus();
      },
      actions: [{ label: 'Cancelar', value: null, class: 'secondary' }, {
        label: p ? 'Salvar' : 'Adicionar',
        handler: async (dlg) => {
          const f = $('[data-pf]', dlg);
          const body = Object.fromEntries(new FormData(f));
          const err = $('[data-err]', dlg);
          try {
            await api(p ? `/api/professional/patients/manual/${p.id}` : '/api/professional/patients', { method: p ? 'PUT' : 'POST', body });
            toast(p ? 'Paciente atualizado ✓' : 'Paciente adicionado ✓');
            loadMyPatients();
            return true;
          } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); return false; }
        },
      }],
    });
  }
  $('[data-pat-add]').addEventListener('click', () => patientForm(null));
  $('[data-pat-list]').addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-pat-edit]');
    if (ed) { patientForm(patItems.find((x) => x.key === ed.dataset.patEdit)); return; }
    const del = e.target.closest('[data-pat-del]');
    if (!del) return;
    const p = patItems.find((x) => x.key === del.dataset.patDel);
    if (!p) return;
    const msg = p.kind === 'manual'
      ? `Apagar ${p.name} da sua lista de pacientes?`
      : `Tirar ${p.name} da sua lista? Use para consultas de teste, por exemplo. Se você fizer uma nova consulta com ele(a) pela Acolia, ele(a) volta a aparecer.`;
    if (!await confirmDialog(msg, { okLabel: p.kind === 'manual' ? 'Apagar' : 'Tirar da lista', danger: true })) return;
    try {
      await api(p.kind === 'manual' ? `/api/professional/patients/manual/${p.id}` : `/api/professional/patients/${p.id}/hide`, { method: p.kind === 'manual' ? 'DELETE' : 'POST' });
      toast('Pronto ✓');
      loadMyPatients();
    } catch (ex) { toast(ex.message, 'error'); }
  });


  // ---------- Chat ----------
  const socket = io();
  socket.on('account:blocked', () => location.reload());
  const setUnread = (n) => $$('[data-unread]').forEach((el) => { el.textContent = n ? String(n) : ''; });
  // Consultas: aviso fixo da próxima consulta ("Ver" abre a página Consultas) e a agenda
  AcoliaAgenda.setContext({ role: 'professional', onGoChat: (id) => { location.hash = `conversas/${id}`; } });
  AcoliaAgenda.mountBar({ role: 'professional', socket, onSee: () => { location.hash = 'agenda'; }, secretary: isSec ? { proName: me.name } : null });
  // A equipe conferiu os dados e deu o selo: "Você é verificado!" (aparece uma vez)
  if (!isSec && me.verified && !me.verified_seen) {
    setTimeout(async () => {
      await Acolia.modal({
        title: 'Você é verificado!',
        html: `<div class="center" style="font-size:3rem;line-height:1">${Acolia.verifiedBadge}</div>
          <p>A equipe Acolia conferiu os seus dados. O <b>selo azul de verificado</b> agora aparece ao lado do seu nome no perfil, na vitrine, e nas conversas.</p>`,
        actions: [{ label: 'Que bom!' }],
      });
      api('/api/professional/verified-seen', { method: 'POST' }).catch(() => {});
    }, 1200);
  }
  const agendaPro = AcoliaAgendaPro.mount({ appts: $('[data-appts]'), agenda: $('[data-agenda-card]'), asaas: $('[data-asaas-card]'), secretary: isSec, getMe: () => me });
  // Chamadas (câmera): só o profissional
  const callsPage = isSec ? null : AcoliaSecretary.mountCalls($('[data-calls-list]'));
  // ---------- Criar chamada a qualquer hora (versão 2.3): solo ou em grupo, com link para mandar por onde quiser ----------
  const callsNew = $('[data-calls-new]');
  let newKind = 'solo';
  const callLink = (code) => `${location.origin}/atendimento?codigo=${encodeURIComponent(code)}`;
  async function renderCallsNew() {
    if (!callsNew || isSec) return;
    let data = { actives: [], max_active: 3 };
    try { data = await api('/api/calls'); } catch { /* mostra só o formulário */ }
    const open = (data.actives || []).filter((c) => !c.appointment_id);
    callsNew.innerHTML = `<h2 style="margin:0">${ICONS.video} Criar chamada agora</h2>
      <p class="small muted" style="margin:0">Para atender na hora, com ou sem consulta marcada. Mande o link pelo WhatsApp ou por onde quiser: a pessoa entra pelo navegador, sem baixar nada.</p>
      <div class="seg-pick" role="group" aria-label="Tipo de chamada">
        <button type="button" class="chip-btn ${newKind === 'solo' ? 'on' : ''}" data-call-kind="solo">Individual (você e 1 paciente)</button>
        <button type="button" class="chip-btn ${newKind === 'grupo' ? 'on' : ''}" data-call-kind="grupo">Em grupo (até 10 pessoas)</button>
      </div>
      <form class="row" data-call-form style="gap:8px;align-items:flex-end">
        <div class="field grow" style="margin:0"><label for="cl-name">${newKind === 'grupo' ? 'Nome da turma ou do grupo' : 'Nome do paciente'}</label>
          <input id="cl-name" name="patient_label" maxlength="80" required placeholder="${newKind === 'grupo' ? 'Ex.: Turma de Pilates das 18h' : 'Ex.: Maria'}"></div>
        <button class="btn" type="submit">Criar chamada</button>
      </form>
      ${newKind === 'grupo' ? '<p class="small muted" style="margin:0">Em grupo, todos entram pelo mesmo link e dizem o nome. Você vê todo mundo; cada pessoa vê só você.</p>' : ''}
      ${open.length ? `<div class="stack" style="gap:10px;margin-top:6px"><b>Chamadas abertas</b>${open.map((c) => `<div class="card flat stack" style="padding:12px;gap:8px">
          <div><b>${esc(c.patient_label)}</b> <span class="badge">${c.is_group ? 'Em grupo' : 'Individual'}</span></div>
          <div class="link-box small"><span>${esc(callLink(c.patient_code))}</span></div>
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <a class="btn sm" href="${esc(callLink(c.patient_code))}" target="_blank" rel="noopener">Entrar na chamada</a>
            <button type="button" class="btn secondary sm" data-call-copy="${esc(c.patient_code)}">Copiar link</button>
            <a class="btn secondary sm" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`Entre na chamada de vídeo pela Acolia: ${callLink(c.patient_code)}`)}">Mandar no WhatsApp</a>
            <button type="button" class="btn ghost sm" data-call-end="${c.id}">Finalizar</button>
          </div></div>`).join('')}</div>` : ''}`;
  }
  if (callsNew && !isSec) {
    callsNew.addEventListener('click', async (e) => {
      const k = e.target.closest('[data-call-kind]');
      if (k) { newKind = k.dataset.callKind; renderCallsNew(); return; }
      const cp = e.target.closest('[data-call-copy]');
      if (cp) { copyText(callLink(cp.dataset.callCopy)); toast('Link copiado!'); return; }
      const en = e.target.closest('[data-call-end]');
      if (en) {
        if (!await confirmDialog('Finalizar esta chamada? O link deixa de funcionar.', { okLabel: 'Finalizar', title: 'Finalizar chamada' })) return;
        try { await api(`/api/calls/${en.dataset.callEnd}/end`, { method: 'POST' }); toast('Chamada finalizada.'); } catch (ex) { toast(ex.message, 'error'); }
        renderCallsNew();
      }
    });
    callsNew.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target.closest('[data-call-form]');
      try {
        await api('/api/calls', { method: 'POST', body: { patient_label: f.patient_label.value, group: newKind === 'grupo' } });
        toast('Chamada criada! Copie o link ou mande no WhatsApp.');
        renderCallsNew();
      } catch (ex) { toast(ex.message, 'error'); }
    });
  }
  // Secretária sem a permissão "Conversas": o chat não carrega
  const chat = isSec && !auth.secretary?.perms?.chat ? { current: null, open() {}, close() {}, openSupport() {} } : AcoliaChat.mount($('[data-chat]'), {
    secretary: isSec, // secretária: sem documentos
    role: 'professional', me: () => me, socket, onUnreadChange: setUnread,
    onNavigate: (id) => { const h = id ? `#conversas/${id}` : '#conversas'; if (location.hash.startsWith('#conversas') && location.hash !== h) history.replaceState(null, '', h); },
  });

  // ---------- Outros profissionais e clínicas ----------
  const openPro = (id) => { location.hash = id === me.id ? 'perfil' : `verpro/${id}`; };
  AcoliaClinics.setOpenPro(openPro); // profissionais da clínica: abre o perfil no painel
  AcoliaSocial.setContext({ role: 'professional', me, onOpenProfile: openPro });
  AcoliaSocial.mountBell($('[data-bell]'), { socket }); // avisos da Acolia
  let catalogMounted = false;

  async function showPro(id) {
    const box = $('[data-pro-view]');
    box.innerHTML = '<div class="spinner"></div>';
    try {
      const p = await api(`/api/professionals/${id}`);
      // Profissional não manda mensagem para profissional: só vê o perfil
      box.innerHTML = AcoliaProfile.render(p);
    } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }

  // ---------- Início (versão 3.3): o dia do profissional numa tela só ----------
  async function renderHome() {
    const box = $('[data-home]');
    if (!box) return;
    if (!box.innerHTML) box.innerHTML = '<div class="spinner"></div>';
    const [ap, fin, qa, st] = await Promise.all([
      api('/api/agenda/appointments').catch(() => ({ items: [] })),
      api('/api/professional/finance').catch(() => null),
      api('/api/qa/for-pro?limit=1').catch(() => null),
      api('/api/professional/stats').catch(() => null),
    ]);
    const now = Date.now();
    const todayStr = new Date(now - 3 * 3600e3).toISOString().slice(0, 10);
    const live = (ap.items || []).filter((a) => ['confirmada', 'aguardando_paciente', 'aguardando_pagamento', 'aguardando_pix'].includes(a.status) && Date.parse(a.end_at) > now)
      .sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
    const today = live.filter((a) => a.date === todayStr);
    const waiting = live.filter((a) => a.status !== 'confirmada');
    const next = live.filter((a) => a.date !== todayStr).slice(0, 3);
    const hour = new Date(now - 3 * 3600e3).getUTCHours();
    const hello = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
    const dateLabel = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Sao_Paulo' });
    const unread = Number($('[data-unread]')?.textContent || 0);
    const P = fin?.period;
    const WA_IC = '<svg viewBox="0 0 24 24"  aria-hidden="true"><path fill="currentColor" d="M12 2a9.9 9.9 0 0 0-8.5 15l-1.4 5 5.2-1.4A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3.1.8.8-3-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.4.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3z"/></svg>';
    const remindRow = (a) => (a.wa_reminder ? `<button type="button" class="hm-wa ${a.wa_reminder.sent_at ? 'sent' : ''}" data-wa-remind="${a.id}" title="${a.wa_reminder.sent_at ? 'Lembrete enviado (mandar de novo)' : 'Enviar lembrete no WhatsApp'}" aria-label="Enviar lembrete no WhatsApp para ${esc(a.patient.name)}">${WA_IC}</button>` : '');
    const apptRow = (a) => `<div class="row" style="gap:8px;flex-wrap:nowrap"><a class="hm-appt grow" style="min-width:0" href="#agenda">
        <b class="hm-time">${esc(a.time)}${a.date !== todayStr ? `<small>${esc(a.date.split('-').reverse().slice(0, 2).join('/'))}</small>` : ''}</b>
        ${avatar(a.patient.name, a.patient.photo, 'sm')}
        <span class="grow" style="min-width:0"><b>${esc(a.patient.name)}</b><small class="muted">${a.modality === 'presencial' ? 'Presencial' : 'Online'} · ${a.minutes} min${a.status !== 'confirmada' ? ' · <span class="hm-warn">esperando</span>' : ''}</small></span>
        ${a.can?.enter_call && a.call_code ? `<span class="btn sm">Entrar</span>` : '<span class="muted" aria-hidden="true">›</span>'}</a>${remindRow(a)}</div>`;
    const todo = [];
    // Versão 3.7: consultas de hoje e de amanhã ainda sem lembrete no WhatsApp
    const toRemind = live.filter((a) => a.wa_reminder && !a.wa_reminder.sent_at && (a.wa_reminder.today || a.wa_reminder.tomorrow));
    if (toRemind.length) todo.push(`<a href="#" data-wa-first>${WA_IC}<span><b>${toRemind.length}</b> lembrete${toRemind.length === 1 ? '' : 's'} para enviar no WhatsApp (consultas de hoje e amanhã)</span></a>`);
    if (unread) todo.push(`<a href="#conversas">${ICONS.chat}<span><b>${unread}</b> mensage${unread === 1 ? 'm nova' : 'ns novas'}</span></a>`);
    if (waiting.length) todo.push(`<a href="#agenda">${ICONS.calendar}<span><b>${waiting.length}</b> consulta${waiting.length === 1 ? '' : 's'} esperando confirmação</span></a>`);
    if (qa?.total) todo.push(`<a href="#perfil/perguntas">${ICONS.qa || ICONS.chat}<span><b>${qa.total}</b> pergunta${qa.total === 1 ? '' : 's'} de pacientes para responder</span></a>`);
    const daysLeft = me.subscription_until ? Math.ceil((Date.parse(`${me.subscription_until}T23:59:59-03:00`) - now) / 864e5) : null;
    if (daysLeft != null && daysLeft <= 5) todo.push(`<a href="#financeiro/mensalidade">${ICONS.money}<span>${daysLeft < 0 ? 'Sua mensalidade <b>venceu</b>' : `Sua mensalidade vence em <b>${daysLeft} dia${daysLeft === 1 ? '' : 's'}</b>`}</span></a>`);
    box.innerHTML = `
      <div class="hm-head"><div><h1 class="pv-title" style="margin:0">${hello}, ${esc(me.name.split(' ')[0])}!</h1><p class="muted" style="margin:2px 0 0">${esc(dateLabel.charAt(0).toUpperCase() + dateLabel.slice(1))}</p></div></div>
      <div class="hm-actions">
        <a class="hm-act" href="#chamadas">${ICONS.video}<b>Criar chamada</b><small>Link pelo WhatsApp</small></a>
        <a class="hm-act" href="#agenda" data-home-book>${ICONS.calendar}<b>Marcar consulta</b><small>Para um paciente</small></a>
        <a class="hm-act" href="#conversas">${ICONS.chat}<b>Mensagens</b><small>${unread ? `${unread} nova${unread === 1 ? '' : 's'}` : 'Conversas'}</small></a>
        <button type="button" class="hm-act" data-home-link>${ICONS.copy}<b>Meu link</b><small>Copiar para divulgar</small></button>
      </div>
      ${todo.length ? `<div class="card stack hm-todo"><h2 class="hm-h">Para você ver</h2>${todo.join('')}</div>` : ''}
      <div class="hm-grid">
        <div class="card stack"><div class="row between"><h2 class="hm-h">Hoje</h2><a class="small" href="#agenda">Ver agenda ›</a></div>
          ${today.length ? today.map(apptRow).join('') : '<p class="muted small" style="margin:0">Nenhuma consulta hoje.</p>'}
          ${next.length ? `<h3 class="hm-sub">Próximas</h3>${next.map(apptRow).join('')}` : ''}</div>
        <div class="card stack"><div class="row between"><h2 class="hm-h">Este mês</h2><a class="small" href="#financeiro">Financeiro ›</a></div>
          <div class="hm-nums">
            <div><b>${P ? money(P.recebido_cents) : '—'}</b><small>recebido</small></div>
            <div><b>${P ? money(P.a_confirmar_cents) : '—'}</b><small>a confirmar</small></div>
            <div><b>${P ? P.realizadas : '—'}</b><small>consultas realizadas</small></div>
            <div><b>${st ? st.totals.view : '—'}</b><small>visitas no perfil (30 dias)</small></div>
          </div>
          <a class="small" href="#perfil/desempenho">Ver desempenho do perfil ›</a></div>
      </div>
      <p class="small muted center" style="margin-top:14px"><a href="#profissionais">Ver outros profissionais da Acolia</a></p>`;
    // Lembrete no WhatsApp (Início): o botão de cada consulta e o atalho de "Para você ver"
    box.querySelectorAll('[data-wa-remind]').forEach((b) => b.addEventListener('click', () => { const a = live.find((x) => x.id === Number(b.dataset.waRemind)); window.AcoliaAgenda.sendWaReminder(a).then(() => setTimeout(() => renderHome().catch(() => {}), 600)); }));
    $('[data-wa-first]', box)?.addEventListener('click', (e) => { e.preventDefault(); window.AcoliaAgenda.sendWaReminder(toRemind[0]).then(() => setTimeout(() => renderHome().catch(() => {}), 600)); });
    $('[data-home-link]', box)?.addEventListener('click', () => { copyText(`${location.origin}/${me.slug || ''}`); toast('Link copiado! Cole no Instagram ou no WhatsApp.'); });
    $('[data-home-book]', box)?.addEventListener('click', () => setTimeout(() => $('[data-appts] [data-pro-book], [data-appts] .btn')?.focus(), 300));
  }

  // Versão 3.7: aviso "Envie um lembrete para o seu paciente" (1 dia antes) → confirma e abre o WhatsApp
  async function openReminder(id) {
    let a;
    try { a = await api(`/api/agenda/appointments/${id}`); } catch (e) { toast(e.message, 'error'); return; }
    if (!a.wa_reminder) { toast('Esta consulta não está mais marcada.', 'error'); return; }
    const v = await modal({
      title: `Lembrete para ${a.patient.name.split(' ')[0]}`,
      html: `<p class="small muted" style="margin-top:0">Consulta ${a.modality === 'presencial' ? 'presencial' : 'online'} · ${esc(a.when)}</p>
        <div class="wa-preview">${esc(a.wa_reminder.text)}</div>
        <p class="small muted">O WhatsApp abre com essa mensagem pronta para o paciente. É só tocar em enviar.</p>
        <a class="btn wa-btn block" href="${esc(a.wa_reminder.url)}" target="_blank" rel="noopener" data-wa-go>Abrir o WhatsApp</a>`,
      // Link de verdade (abre o WhatsApp no próprio toque, até no iPhone) e marca como enviado
      onOpen: (dlg) => dlg.querySelector('[data-wa-go]').addEventListener('click', () => {
        api(`/api/agenda/appointments/${a.id}/reminded`, { method: 'POST' }).then(() => window.AcoliaAgenda.refreshAll()).catch(() => {});
        setTimeout(() => dlg.querySelector('[data-dlg-close]')?.click(), 300);
      }),
      actions: [{ label: 'Agora não', class: 'secondary' }],
    });
    void v;
  }

  // ---------- Rotas ----------
  // Versão 3.3: cada assunto numa aba (Início, Agenda, Mensagens, Chamadas, Pacientes, Financeiro, Meu perfil,
  // Configurações) e, dentro, sub-abas (#agenda/horarios, #financeiro/receber, #perfil/avaliacoes…).
  // Os links antigos (#atendimento, #atendimento/perguntas) continuam funcionando.
  let calFeedMounted = false; // Google Agenda (versão 2.8)
  const refreshQa = () => window.AcoliaQA?.renderProCard($('[data-qa-card]'), (o) => window.AcoliaQA.openPro({ ...o, onDone: refreshQa }));
  function showSub(view, want) {
    const sec = $(`[data-view="${view}"]`);
    const tabs = sec && $('[data-subtabs]', sec);
    if (!tabs) return null;
    const panels = $$('[data-subpanel]', sec);
    const keys = panels.map((p) => p.dataset.subpanel);
    $$('[data-sub]', tabs).forEach((b) => { if (!keys.includes(b.dataset.sub)) b.remove(); });
    const k = keys.includes(want) ? want : keys[0];
    panels.forEach((p) => { p.hidden = p.dataset.subpanel !== k; });
    $$('[data-sub]', tabs).forEach((b) => { b.classList.toggle('on', b.dataset.sub === k); b.setAttribute('aria-selected', String(b.dataset.sub === k)); });
    tabs.hidden = keys.length < 2;
    return k;
  }
  $$('[data-subtabs]').forEach((tabs) => tabs.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sub]');
    if (b) location.hash = `${tabs.dataset.subtabs}/${b.dataset.sub}`;
  }));
  function route() {
    // Links antigos
    const h = location.hash.slice(1);
    if (/^atendimento\/perguntas/.test(h)) { history.replaceState(null, '', `#perfil/perguntas/${h.split('/')[2] || 'abrir'}`); }
    else if (/^atendimento/.test(h)) history.replaceState(null, '', '#agenda');
    const home = isSec ? 'agenda' : 'inicio';
    const [view, arg, arg2] = (location.hash.slice(1) || home).split('/');
    const sp = auth.secretary?.perms || {};
    const views = ['profissionais', 'verpro', 'clinicas', 'agenda', 'perfil', 'conta', ...(isSec && !sp.chat ? [] : ['conversas']),
      ...(isSec ? [...(sp.financeiro ? ['financeiro'] : []), ...(sp.pacientes ? ['pacientes'] : [])] : ['inicio', 'chamadas', 'financeiro', 'pacientes'])];
    const v = views.includes(view) && $(`[data-view="${view}"]`) ? view : home;
    $$('[data-view]').forEach((s) => s.classList.toggle('hidden', s.dataset.view !== v));
    $$('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === (v === 'verpro' ? 'profissionais' : v)));
    const sub = showSub(v, arg);
    window.scrollTo(0, 0);
    if (v === 'inicio') renderHome().catch((e) => toast(e.message, 'error'));
    if (v === 'profissionais' && !catalogMounted) {
      catalogMounted = true;
      AcoliaCatalog.mount($('[data-catalog]'), { loggedIn: false, viewerRole: 'professional', excludeId: me.id, profileHref: (p) => `#verpro/${p.id}` });
    }
    if (v === 'verpro' && arg) showPro(Number(arg));
    if (v === 'agenda') {
      agendaPro.load();
      if (arg === 'lembrete' && arg2) { history.replaceState(null, '', '#agenda'); openReminder(Number(arg2)); }
      if (sub === 'google' && !isSec && !calFeedMounted) { calFeedMounted = true; window.AcoliaCalendarFeed?.mount($('[data-calfeed-card]'), { role: 'professional' }); }
    }
    if (v === 'chamadas') { callsPage?.load(); renderCallsNew(); loadCalls().catch((e) => toast(e.message, 'error')); }
    if (v === 'pacientes') loadMyPatients().catch((e) => toast(e.message, 'error'));
    if (v === 'financeiro') {
      if (sub === 'relatorio') loadFinance().catch((e) => toast(e.message, 'error'));
      if (sub === 'receber') agendaPro.load();
    }
    if (v === 'perfil') {
      if (sub === 'editar') renderPhotos();
      // Desempenho e avaliações (versão 2.7): carrega toda vez que abre (os números mudam)
      if (!isSec && window.AcoliaReviews) {
        if (sub === 'desempenho') AcoliaReviews.mountStats($('[data-stats-card]'));
        if (sub === 'avaliacoes') AcoliaReviews.mountProReviews($('[data-reviews-card]'));
      }
      // Perguntas de pacientes (versão 3.0): #perfil/perguntas/abrir (ou /id) abre a tela de responder
      if (sub === 'perguntas' && !isSec) {
        refreshQa();
        if (arg2) { history.replaceState(null, '', '#perfil/perguntas'); window.AcoliaQA?.openPro({ id: arg2 === 'abrir' ? null : arg2, onDone: refreshQa }); }
      }
    }
    if (v === 'conversas') {
      if (arg === 'suporte') { if (!chat.current?.support) chat.openSupport(); } else if (arg && chat.current?.id !== Number(arg)) chat.open(Number(arg)); // Suporte Acolia: #…/suporte
      if (!arg && chat.current) chat.close();
    }
    document.body.style.overflow = v === 'conversas' ? 'hidden' : '';
  }
  window.addEventListener('hashchange', route);
  renderMe();
  if (isSec) AcoliaSecretary.lockPanel(me, auth.secretary);
  if (unpaid) Acolia.lockUnpaid(auth, $('.panel-main'));
  route();
})();
