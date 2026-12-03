// Versão 2.8: "Google Agenda" — o link de assinatura das consultas (profissional e paciente)
(function () {
  const A = () => window.Acolia;
  const esc = (s) => A().esc(s);
  const ic = (name, size = 18) => (A().ICONS[name] || '').replace('<svg', `<svg style="width:${size}px;height:${size}px"`);
  const GCAL = '<svg viewBox="0 0 24 24" aria-hidden="true" style="width:22px;height:22px"><rect x="3" y="4" width="18" height="17" rx="3" fill="#fff" stroke="#4f7d70" stroke-width="1.6"/><path d="M3 9h18" stroke="#4f7d70" stroke-width="1.6"/><path d="M8 2.5v3M16 2.5v3" stroke="#4f7d70" stroke-width="1.6" stroke-linecap="round"/><text x="12" y="18.3" text-anchor="middle" font-size="8" font-family="Arial" font-weight="700" fill="#2e5a4f">31</text></svg>';

  async function mount(box, { role = 'professional' } = {}) {
    if (!box) return;
    let d;
    async function load(reset = false) {
      try { d = await A().api(`/api/calendar-feed${reset ? '/reset' : ''}`, reset ? { method: 'POST' } : undefined); } catch (ex) { box.innerHTML = `<p class="muted small">${esc(ex.message)}</p>`; return; }
      render();
    }
    function render() {
      const who = role === 'professional' ? 'as consultas marcadas com você' : 'as suas consultas';
      box.innerHTML = `<h2 style="margin:0;display:flex;gap:8px;align-items:center">${GCAL} Google Agenda</h2>
        <p class="small" style="margin:0">Veja ${who} no <b>Google Agenda</b> do seu celular (ou no Apple Calendário e no Outlook), com aviso 1 hora antes. Quando uma consulta é marcada, remarcada ou cancelada, a sua agenda atualiza sozinha.</p>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <a class="btn sm" href="${esc(d.google)}" target="_blank" rel="noopener">${ic('calendar', 16)} Adicionar ao Google Agenda</a>
          <a class="btn secondary sm" href="${esc(d.webcal)}">Apple / Outlook</a>
          <button type="button" class="btn ghost sm" data-cf-copy>${ic('copy', 16)} Copiar link</button></div>
        <details class="small"><summary><b>Passo a passo (no computador)</b></summary>
          <ol style="margin:8px 0 0;padding-left:20px;display:grid;gap:4px">
            <li>Toque em <b>Copiar link</b> (acima).</li>
            <li>Abra <b>calendar.google.com</b> no computador.</li>
            <li>À esquerda, em <b>Outras agendas</b>, toque no <b>+</b> e escolha <b>Do URL</b>.</li>
            <li>Cole o link e toque em <b>Adicionar agenda</b>. Pronto: aparece no celular também.</li>
          </ol>
          <p class="muted" style="margin:8px 0 0">O Google atualiza esse tipo de agenda de tempos em tempos: uma consulta nova pode levar algumas horas para aparecer.</p></details>
        <p class="small muted" style="margin:0">${ic('lock', 14)} O link é secreto: quem tiver o link vê ${who}${role === 'professional' ? ' (só o primeiro nome do paciente)' : ''}. ${d.last_fetch_at ? `Última atualização pela agenda: ${new Date(d.last_fetch_at.replace(' ', 'T') + 'Z').toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}.` : ''}
          <button type="button" class="link-btn" data-cf-reset>Gerar um link novo</button> (o antigo para de funcionar).</p>`;
      box.querySelector('[data-cf-copy]').addEventListener('click', () => A().copyText(d.url));
      box.querySelector('[data-cf-reset]').addEventListener('click', async () => {
        if (!(await A().confirmDialog('Gerar um link novo? O link antigo para de funcionar e você vai precisar colar o novo no Google Agenda.', { okLabel: 'Gerar link novo' }))) return;
        await load(true);
        A().toast('Link novo gerado ✓');
      });
    }
    await load();
  }

  window.AcoliaCalendarFeed = { mount };
})();
