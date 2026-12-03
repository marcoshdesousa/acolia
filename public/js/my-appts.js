// Versão 3.8: "Consultas" do paciente — Próximas e Histórico de consultas (com avaliar, marcar de novo e conversa)
(function () {
  const A = () => window.Acolia;
  const G = () => window.AcoliaAgenda;
  const esc = (s) => A().esc(s);
  const ic = (n, size = 16) => (A().ICONS[n] || '').replace('<svg', `<svg style="width:${size}px;height:${size}px"`);
  const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const stars = (n) => `<span class="mh-stars" role="img" aria-label="${n} de 5 estrelas">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= n ? 'on' : ''}">${A().STAR}</i>`).join('')}</span>`;

  async function mount(root, { tab = 'proximas' } = {}) {
    const t = tab === 'historico' ? 'historico' : 'proximas';
    root.innerHTML = `<h1 style="font-size:1.5rem;margin:0 0 12px">Minhas consultas</h1>
      <div class="subtabs" role="tablist"><button type="button" role="tab" data-mt="proximas" class="${t === 'proximas' ? 'on' : ''}">Próximas</button><button type="button" role="tab" data-mt="historico" class="${t === 'historico' ? 'on' : ''}">Histórico</button></div>
      <div data-mt-body><div class="spinner"></div></div>`;
    root.querySelectorAll('[data-mt]').forEach((b) => b.addEventListener('click', () => { location.hash = `consultas/${b.dataset.mt}`; }));
    const body = root.querySelector('[data-mt-body]');
    if (t === 'proximas') {
      await G().loadUpcoming();
      const list = G().cache || [];
      body.innerHTML = list.length ? `<div class="appt-list card">${G().upcomingHtml(list)}</div>`
        : `<div class="card stack center"><b>Você não tem consultas marcadas.</b><p class="muted small" style="margin:0">Encontre um profissional e marque pela agenda dele.</p><a class="btn" href="#buscar">Encontrar profissional</a>
          <button type="button" class="link-btn small" data-go-hist>Ver o histórico de consultas</button></div>`;
      body.querySelector('[data-go-hist]')?.addEventListener('click', () => { location.hash = 'consultas/historico'; });
      G().bindActions(body, (id) => G().findAppt(id));
      return;
    }
    let d;
    try { d = await A().api('/api/agenda/appointments?scope=history'); } catch (e) { body.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
    const items = d.items || [];
    if (!items.length) {
      body.innerHTML = '<div class="card stack center"><b>Nenhuma consulta no histórico ainda.</b><p class="muted small" style="margin:0">As suas consultas aparecem aqui depois que acontecem.</p><a class="btn" href="#buscar">Encontrar profissional</a></div>';
      return;
    }
    const done = items.filter((a) => a.status === 'concluida').length;
    const pros = new Set(items.filter((a) => a.status === 'concluida').map((a) => a.professional.id)).size;
    let curMonth = '';
    const rows = items.map((a) => {
      const [y, m] = a.date.split('-').map(Number);
      const mk = `${MONTHS[m - 1]} de ${y}`;
      const head = mk !== curMonth ? `<h3 class="mh-month">${mk.charAt(0).toUpperCase() + mk.slice(1)}</h3>` : '';
      curMonth = mk;
      const where = a.modality === 'presencial' ? `${ic('home', 14)} Presencial${a.location?.name ? ` · ${esc(a.location.name)}` : ''}` : `${ic('video', 14)} Online`;
      return `${head}<div class="mh-item card" data-h="${a.id}">
        <div class="row" style="gap:10px;flex-wrap:nowrap;align-items:flex-start">${A().avatar(a.professional.name, a.professional.photo, 'md')}
          <div class="grow" style="min-width:0"><b>${esc(a.professional.name)}</b><div class="small muted">${esc(a.professional.profession || '')}</div>
            <div class="small" style="margin-top:4px">${esc(a.when)} · ${a.minutes} min</div>
            <div class="small muted">${where}${a.billing === 'convenio' && a.plan_name ? ` · ${esc(a.plan_name)}` : ''}</div>
            <div class="row" style="gap:6px;margin-top:6px;flex-wrap:wrap">${G().badge(a)}${a.my_rating ? stars(a.my_rating) : ''}</div></div></div>
        <div class="bk-actions">
          ${a.can_rate ? `<button type="button" class="btn sm" data-h-rate="${a.id}">${ic('star', 16)} Avaliar</button>` : ''}
          <a class="btn sm secondary" href="#perfil/${a.professional.id}">${ic('calendar', 16)} Marcar de novo</a>
          ${a.conversation_id ? `<a class="btn sm ghost" href="#chat/${a.conversation_id}">${ic('chat', 16)} Conversa</a>` : ''}
        </div></div>`;
    }).join('');
    body.innerHTML = `<div class="mh-sum card"><div><b>${done}</b><span>consulta${done === 1 ? '' : 's'} realizada${done === 1 ? '' : 's'}</span></div><div><b>${pros}</b><span>profissiona${pros === 1 ? 'l' : 'is'}</span></div><div><b>${items.length}</b><span>no histórico</span></div></div>
      <input type="search" class="mh-q" placeholder="Procurar por profissional" aria-label="Procurar por profissional" data-h-q>
      <div class="mh-list" data-h-list>${rows}</div>`;
    body.querySelector('[data-h-q]').addEventListener('input', (e) => {
      const q = A().norm ? A().norm(e.target.value) : e.target.value.toLowerCase();
      body.querySelectorAll('[data-h]').forEach((el) => { const txt = el.textContent.toLowerCase(); el.hidden = !!q && !txt.includes(q); });
      body.querySelectorAll('.mh-month').forEach((h) => { let n = h.nextElementSibling; let any = false; while (n && !n.classList.contains('mh-month')) { if (!n.hidden) any = true; n = n.nextElementSibling; } h.hidden = !any; });
    });
    body.querySelectorAll('[data-h-rate]').forEach((b) => b.addEventListener('click', async () => {
      const a = items.find((x) => x.id === Number(b.dataset.hRate));
      if (await G().rateOne(a)) mount(root, { tab: 'historico' });
    }));
  }

  window.AcoliaMyAppts = { mount };
})();
