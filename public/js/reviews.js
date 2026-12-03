// Versão 2.7: avaliações com comentário (perfil) e "Seu desempenho" (painel: estatísticas e avaliações)
(function () {
  const A = () => window.Acolia;
  const esc = (s) => A().esc(s);
  const ic = (name, size = 18) => (A().ICONS[name] || '').replace('<svg', `<svg style="width:${size}px;height:${size}px"`);
  const STAR = () => A().STAR;
  const num = (n) => Number(n || 0).toLocaleString('pt-BR');
  const avgTxt = (v) => Number(v).toFixed(1).replace('.', ',');
  const starsRow = (n, size = 16) => `<span class="rv-stars" role="img" aria-label="${n} de 5 estrelas">${[1, 2, 3, 4, 5].map((i) => `<span class="${i <= Math.round(n) ? 'on' : ''}" style="width:${size}px;height:${size}px">${STAR()}</span>`).join('')}</span>`;

  // ---------- Um comentário ----------
  function itemHtml(r, { pro = false } = {}) {
    return `<article class="rv-item" data-rv="${r.id}">
      <div class="rv-head">${starsRow(r.stars, 15)}<span class="small muted">${esc(r.name)} · ${esc(r.date)}${r.modality === 'presencial' ? ' · presencial' : ' · online'}</span></div>
      ${r.hidden ? `<p class="small muted" style="margin:6px 0 0">${pro ? 'Comentário escondido pela equipe da Acolia (a nota continua valendo).' : ''}</p>` : `<p class="rv-text">${esc(r.comment)}</p>`}
      ${r.reply ? `<div class="rv-reply"><b class="small">Resposta do profissional</b><p>${esc(r.reply)}</p></div>` : ''}
      ${pro && !r.hidden && r.comment ? `<div class="row" style="gap:8px;margin-top:6px">
        <button type="button" class="btn ghost sm" data-rv-reply="${r.id}">${r.reply ? 'Editar resposta' : 'Responder'}</button>
        ${r.reported ? '<span class="small muted">Enviado para a equipe olhar</span>' : `<button type="button" class="btn ghost sm" data-rv-report="${r.id}">Pedir para a equipe olhar</button>`}</div>` : ''}
    </article>`;
  }

  // ---------- Perfil: média, quantas de cada estrela e os comentários (com "Ver mais") ----------
  function summaryHtml(d) {
    const s = d.summary;
    if (!s) return '';
    const total = Object.values(d.distribution).reduce((a, b) => a + b, 0) || 1;
    return `<div class="rv-summary">
        <div class="rv-big"><b>${avgTxt(s.avg)}</b>${starsRow(s.avg, 18)}<span class="small muted">${num(s.count)} ${s.count === 1 ? 'avaliação' : 'avaliações'}</span></div>
        <div class="rv-bars">${[5, 4, 3, 2, 1].map((k) => `<div class="rv-bar"><span class="small">${k}</span><span class="rv-mini-star">${STAR()}</span><i><em style="width:${Math.round((d.distribution[k] / total) * 100)}%"></em></i><span class="small muted">${num(d.distribution[k])}</span></div>`).join('')}</div>
      </div>`;
  }
  async function fillProfile(slot) {
    slot.dataset.done = '1';
    const id = slot.dataset.reviewsSlot;
    let d;
    try { d = await A().api(`/api/professionals/${id}/reviews?limit=3`); } catch { return; }
    if (!d.summary) {
      slot.innerHTML = `<div class="card flat stack rv-card"><h3 style="margin:0">${ic('star', 18)} Avaliações</h3><p class="small muted" style="margin:0">Ainda sem avaliações. As avaliações aparecem aqui depois das consultas feitas pela Acolia.</p></div>`;
      return;
    }
    let shown = d.items.length;
    slot.innerHTML = `<div class="card flat stack rv-card">
        <h3 style="margin:0">${ic('star', 18)} Avaliações</h3>
        ${summaryHtml(d)}
        <div class="rv-list" data-rv-list>${d.items.map((r) => itemHtml(r)).join('') || '<p class="small muted" style="margin:0">Ainda sem comentários escritos.</p>'}</div>
        ${d.total_comments > shown ? `<button type="button" class="btn secondary sm" data-rv-more style="width:max-content">Ver mais avaliações (${num(d.total_comments - shown)})</button>` : ''}
        <p class="small muted" style="margin:0">Só quem fez consulta pela Acolia pode avaliar.</p>
      </div>`;
    const more = slot.querySelector('[data-rv-more]');
    more?.addEventListener('click', async () => {
      more.disabled = true;
      try {
        const m = await A().api(`/api/professionals/${id}/reviews?offset=${shown}&limit=10`);
        slot.querySelector('[data-rv-list]').insertAdjacentHTML('beforeend', m.items.map((r) => itemHtml(r)).join(''));
        shown += m.items.length;
        if (shown >= m.total_comments || !m.items.length) more.remove();
        else { more.textContent = `Ver mais avaliações (${num(m.total_comments - shown)})`; more.disabled = false; }
      } catch (ex) { A().toast(ex.message, 'error'); more.disabled = false; }
    });
  }
  const scan = (root) => [...(root.matches?.('[data-reviews-slot]:not([data-done])') ? [root] : []), ...(root.querySelectorAll?.('[data-reviews-slot]:not([data-done])') || [])].forEach(fillProfile);
  new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach((n) => n.nodeType === 1 && scan(n)))).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', () => scan(document));

  // ---------- Toques (estatísticas do perfil): mensagem, agendar e mapa ----------
  const sent = new Set();
  function click(proId, kind) {
    const k = `${proId}|${kind}`;
    if (!proId || sent.has(k)) return;
    sent.add(k);
    try { fetch('/api/stats/click', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pro_id: Number(proId), kind }), keepalive: true, credentials: 'same-origin' }); } catch { /* nada */ }
  }
  document.addEventListener('click', (e) => {
    const book = e.target.closest('[data-book]');
    if (book) return click(book.dataset.book, 'book');
    const msg = e.target.closest('a[href^="#conversar/"], [data-msg-pro], [data-message-pro]');
    if (msg) return click((msg.getAttribute('href') || '').split('/')[1] || msg.dataset.msgPro || msg.dataset.messagePro, 'msg');
    const map = e.target.closest('a[href*="google.com/maps"]');
    if (map) { const card = document.querySelector('[data-pro-id]'); if (card) click(card.dataset.proId, 'maps'); }
  }, true);

  // ---------- Painel: "Seu desempenho" ----------
  const LABEL = {
    view: ['Visitas ao perfil', 'Pessoas que abriram o seu perfil'],
    search: ['Apareceu nas buscas', 'Vezes que o seu cartão apareceu numa busca'],
    msg: ['Toques em "Mensagem"', 'Pessoas que tocaram para falar com você'],
    book: ['Toques em "Agendar"', 'Pessoas que abriram a sua agenda'],
    maps: ['Abriram o mapa', 'Pessoas que abriram o endereço no Google Maps'],
    conversations: ['Conversas novas', 'Pacientes que começaram uma conversa'],
    appointments: ['Consultas marcadas', 'Consultas confirmadas no período'],
    qa: ['Viram suas respostas', 'Pessoas que abriram as perguntas que você respondeu'],
  };
  function diff(cur, prev) {
    if (!prev && !cur) return '';
    if (!prev) return '<span class="st-diff up">novo</span>';
    const p = Math.round(((cur - prev) / prev) * 100);
    return p === 0 ? '<span class="st-diff">=</span>' : `<span class="st-diff ${p > 0 ? 'up' : 'down'}">${p > 0 ? '+' : ''}${p}%</span>`;
  }
  async function mountStats(box) {
    let days = 30;
    async function load() {
      box.innerHTML = '<div class="spinner"></div>';
      let d;
      try { d = await A().api(`/api/professional/stats?days=${days}`); } catch (ex) { box.innerHTML = `<p class="muted">${esc(ex.message)}</p>`; return; }
      const t = d.totals;
      const p = d.previous;
      const max = Math.max(1, ...d.series.map((x) => x.view));
      const conv = t.view ? Math.round(((t.msg + t.book) / t.view) * 100) : 0;
      box.innerHTML = `<div class="row between" style="flex-wrap:wrap;gap:8px"><h2 style="margin:0">${ic('chart', 22)} Seu desempenho</h2>
          <div class="st-seg" role="tablist">${[7, 30, 90].map((n) => `<button type="button" role="tab" class="${n === days ? 'on' : ''}" data-st-days="${n}">${n} dias</button>`).join('')}</div></div>
        <p class="small muted" style="margin:0">Como os pacientes encontram o seu perfil. Comparado com os ${days} dias anteriores.</p>
        <div class="st-grid">${['view', 'search', 'msg', 'book', 'conversations', 'appointments', 'qa'].map((k) => `<div class="st-tile" title="${esc(LABEL[k][1])}"><span class="small muted">${esc(LABEL[k][0])}</span><b>${num(t[k])}</b>${diff(t[k], p[k])}</div>`).join('')}</div>
        <div class="st-chart" aria-label="Visitas ao perfil por dia">${d.series.map((x) => `<i title="${x.day.split('-').reverse().join('/')}: ${x.view} visita(s)" style="height:${Math.max(3, Math.round((x.view / max) * 100))}%" class="${x.view ? '' : 'zero'}"></i>`).join('')}</div>
        <div class="row between small muted"><span>${d.from.split('-').reverse().join('/')}</span><span>Visitas ao perfil por dia</span><span>${d.to.split('-').reverse().join('/')}</span></div>
        <div class="st-tips small">${t.view ? `De cada 100 pessoas que abriram o seu perfil, <b>${conv}</b> tocaram em mensagem ou agendar.` : 'Ainda sem visitas neste período.'}
          ${t.view < 10 ? ' Dica: divulgue o seu link (acima, em "Seu link de divulgação") no Instagram e no WhatsApp.' : ''}
          ${t.view >= 10 && conv < 5 ? ' Dica: perfis com foto, "Sobre você", serviços com valor e horários livres recebem mais contatos.' : ''}</div>`;
      box.querySelectorAll('[data-st-days]').forEach((b) => b.addEventListener('click', () => { days = Number(b.dataset.stDays); load(); }));
    }
    await load();
  }
  async function mountProReviews(box) {
    async function load() {
      let d;
      try { d = await A().api('/api/professional/reviews'); } catch (ex) { box.innerHTML = `<p class="muted">${esc(ex.message)}</p>`; return; }
      const withText = d.items.filter((r) => r.comment || r.hidden);
      box.innerHTML = `<h2 style="margin:0">${ic('star', 22)} Suas avaliações</h2>
        ${d.summary ? `<div class="rv-big inline"><b>${avgTxt(d.summary.avg)}</b>${starsRow(d.summary.avg, 18)}<span class="small muted">${num(d.summary.count)} ${d.summary.count === 1 ? 'avaliação' : 'avaliações'}</span></div>` : ''}
        <p class="small muted" style="margin:0">Depois de cada consulta feita pela Acolia, o paciente pode dar de 1 a 5 estrelas e escrever um comentário. Você pode responder (a resposta aparece no seu perfil). Algum comentário ofensivo ou com dados pessoais? Toque em "Pedir para a equipe olhar".</p>
        <div class="rv-list">${withText.length ? withText.slice(0, 30).map((r) => itemHtml(r, { pro: true })).join('') : '<p class="muted small" style="margin:0">Ainda sem comentários.</p>'}</div>`;
      box.querySelectorAll('[data-rv-reply]').forEach((b) => b.addEventListener('click', async () => {
        const r = d.items.find((x) => String(x.id) === b.dataset.rvReply);
        let text = r.reply || '';
        const v = await A().modal({
          title: 'Responder avaliação',
          html: `<div class="rv-item" style="margin-bottom:10px">${starsRow(r.stars, 15)}<p class="rv-text">${esc(r.comment)}</p></div>
            <textarea data-rv-text rows="4" maxlength="800" style="width:100%" placeholder="Agradeça e, se quiser, explique. Não coloque dados do paciente.">${esc(text)}</textarea>
            <p class="small muted" style="margin:6px 0 0">A resposta aparece no seu perfil, embaixo do comentário. Deixe em branco para tirar a resposta.</p>`,
          onOpen: (dlg) => dlg.querySelector('[data-rv-text]').addEventListener('input', (e) => { text = e.target.value; }),
          actions: [{ label: 'Cancelar', class: 'secondary' }, { label: 'Salvar resposta', value: 'ok' }],
        });
        if (v !== 'ok') return;
        try { await A().api(`/api/professional/reviews/${r.id}/reply`, { method: 'POST', body: { reply: text } }); A().toast('Resposta salva ✓'); load(); } catch (ex) { A().toast(ex.message, 'error'); }
      }));
      box.querySelectorAll('[data-rv-report]').forEach((b) => b.addEventListener('click', async () => {
        if (!(await A().confirmDialog('Pedir para a equipe da Acolia olhar este comentário? Se ele for ofensivo ou tiver dados pessoais, a equipe esconde o texto (a nota continua valendo).', { okLabel: 'Pedir para olhar' }))) return;
        try { await A().api(`/api/professional/reviews/${b.dataset.rvReport}/report`, { method: 'POST' }); A().toast('Pronto: a equipe vai olhar ✓'); load(); } catch (ex) { A().toast(ex.message, 'error'); }
      }));
    }
    await load();
  }

  window.AcoliaReviews = { itemHtml, starsRow, mountStats, mountProReviews, click };
})();
