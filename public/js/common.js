/* Acolia — utilitários compartilhados pelas páginas */
(function () {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }


  // ---------- Sem internet ----------
  // Faixa no topo "Você está sem internet"; quando a conexão volta, some (com um "De volta!" rápido)
  (function offlineBar() {
    let bar = null;
    let timer = null;
    const show = (on) => {
      if (!document.body) return;
      if (!bar) {
        bar = document.createElement('div');
        bar.className = 'net-bar';
        bar.setAttribute('role', 'status');
        bar.setAttribute('aria-live', 'polite');
        document.body.appendChild(bar);
      }
      if (on) {
        clearTimeout(timer);
        bar.className = 'net-bar off show';
        bar.innerHTML = '<span class="net-dot"></span> Você está sem internet — assim que voltar, tudo continua';
      } else if (bar.classList.contains('off')) {
        clearTimeout(timer);
        bar.className = 'net-bar on show';
        bar.innerHTML = '<span class="net-dot"></span> Conexão de volta';
        timer = setTimeout(() => { bar.classList.remove('show'); }, 2500);
      }
    };
    window.addEventListener('offline', () => show(true));
    window.addEventListener('online', () => show(false));
    const init = () => { if (navigator.onLine === false) show(true); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  })();

  // ---------- Conta bloqueada / assinatura ----------
  // Bloqueado (pelo admin, ou profissional com a assinatura vencida): a tela inteira vira o aviso
  // "Perfil bloqueado", com o botão para falar com a administração (WhatsApp de atendimento) e
  // "Excluir conta permanentemente". Não dá para ver feed, Reels, pacientes nem editar o perfil.
  const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
  function supportLink(support, text) {
    return `https://wa.me/${String(support || '').replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
  }
  // Profissional com cadastro em análise: aviso + botão para o WhatsApp de atendimento
  function pendingProBox({ support, name = '', code = '' }) {
    const msg = `Olá, Acolia! Já fiz meu pré-cadastro pelo site e quero terminar o meu cadastro.${code ? ` Meu código é ${code}.` : ''}`;
    return `<div class="notice info" style="text-align:left">
        <b>Seu pré-cadastro foi feito!</b><br>
        A equipe Acolia vai falar com você pelo WhatsApp para terminar o seu cadastro. <b>Para agilizar, mande uma mensagem para nós agora.</b>
      </div>
      <a class="btn block" href="${esc(supportLink(support, msg))}" target="_blank" rel="noopener" style="margin-top:12px">${ICONS.send} Mandar mensagem no WhatsApp</a>`;
  }
  // Cadastro com CPF que já tem conta: "Entrar na sua conta" ou "Redefinir senha".
  // Profissional redefine pelo WhatsApp da Acolia; paciente, na hora (CPF + nome completo + nascimento).
  async function cpfExistsDialog({ role, support, cpf = '' }) {
    const isPro = role === 'professional';
    const r = await modal({
      title: 'Você já tem uma conta',
      html: `<p>Já existe uma conta de ${isPro ? 'profissional' : 'paciente'} com este CPF. Cada CPF pode ter só uma conta ${isPro ? 'de profissional' : 'de paciente'}.</p>
        <p class="muted small">Se é você, entre na sua conta. Se esqueceu a senha, é só redefinir${isPro ? ' com o nosso atendimento no WhatsApp' : ''}.</p>`,
      actions: [
        { label: 'Redefinir senha', value: 'reset', class: 'secondary', handler: () => {
          if (isPro) window.open(supportLink(support, 'Olá, Acolia! Quero redefinir a senha da minha conta de profissional.'), '_blank', 'noopener');
          return 'reset';
        } },
        { label: 'Entrar na sua conta', value: 'login' },
      ],
    });
    if (r === 'login') location.href = isPro ? '/entrar#profissional' : '/entrar';
    if (r === 'reset' && !isPro) {
      try { sessionStorage.setItem('acolia-recover-cpf', cpf); } catch { /* sem armazenamento: a pessoa digita */ }
      location.href = '/entrar#recuperar';
    }
  }

  function showBlocked(me) {
    const a = me.account || {};
    const isPro = me.role === 'professional' || me.role === 'clinic';
    const isClinic = me.role === 'clinic';
    const u = me.user || {};
    const who = isPro ? `${u.name || ''}${u.code ? ` (código ${u.code})` : ''}` : (u.name || '');
    let text;
    let btn;
    let msg;
    if (isPro && a.blocked === 'vencido' && a.trial) {
      text = `Os seus <b>7 dias grátis</b> terminaram em <b>${brDate(a.until)}</b>. O seu perfil saiu da vitrine — os seus dados, conversas e publicações continuam guardados.<br>Pague a mensalidade e tudo volta ao normal na hora.`;
      btn = 'Falar com a equipe';
      msg = `Olá! Sou ${who}, profissional da Acolia. Meus 7 dias grátis terminaram e quero continuar.`;
    } else if (isPro && a.blocked === 'vencido') {
      text = `Sua assinatura terminou em <b>${brDate(a.until)}</b> e não foi renovada. Seu perfil está bloqueado e não aparece para ninguém — seus dados continuam guardados.<br>Para reativar a conta, renove sua assinatura.`;
      btn = 'Renovar assinatura';
      msg = isClinic ? `Olá! Sou da clínica ${who} na Acolia. A mensalidade venceu e quero renovar para reativar a conta.` : `Olá! Sou ${who}, profissional da Acolia. Minha assinatura venceu e quero renovar para reativar a conta.`;
    } else if (isPro) {
      text = 'Seu perfil foi bloqueado pela administração e não aparece para ninguém — seus dados continuam guardados.<br>Converse com o administrador para resolver o problema.';
      btn = 'Falar com o administrador';
      msg = isClinic ? `Olá! Sou da clínica ${who} na Acolia. O perfil da clínica está bloqueado e quero resolver.` : `Olá! Sou ${who}, profissional da Acolia. Meu perfil está bloqueado e quero resolver.`;
    } else {
      text = 'Seu perfil foi bloqueado. Converse com o administrador para resolver o problema.';
      btn = 'Falar com o administrador';
      msg = `Olá! Sou ${who}, paciente da Acolia. Meu perfil está bloqueado e quero resolver.`;
    }
    document.body.className = 'blocked-page';
    document.body.innerHTML = `
      <header class="topbar"><div class="container"><a class="brand" href="/">${ICONS.logo}<img class="brand-word" src="/img/logo-nome.png" alt="Acolia"></a></div></header>
      <main class="blocked-wrap">
        <div class="card blocked-card">
          <span class="blocked-ic">${ICONS.lock}</span>
          <h1>Perfil bloqueado</h1>
          <p>${text}</p>
          <span data-renew-pix></span>
          <a class="btn block" data-renew-wa href="${esc(supportLink(a.support, msg))}" target="_blank" rel="noopener">${ICONS.send} ${btn}</a>
          <button type="button" class="btn ghost sm" data-blocked-logout>Sair</button>
          <button type="button" class="link-danger" data-blocked-delete>Excluir conta permanentemente</button>
        </div>
      </main>`;
    $('[data-blocked-logout]').onclick = () => logout('/');
    $('[data-blocked-delete]').onclick = () => deleteAccountFlow(me.role);
    // Mensalidade vencida: paga o Pix aqui mesmo e a conta volta na hora (a secretária não paga)
    if (isPro && a.blocked === 'vencido' && !me.secretary) {
      platformPixOn().then((on) => {
        if (!on) return;
        $('[data-renew-pix]').innerHTML = `<button type="button" class="btn block" data-pay-pix>Pagar mensalidade (Pix)</button>`;
        $('[data-pay-pix]').onclick = () => renewPix();
        const wa = $('[data-renew-wa]');
        wa.classList.add('secondary');
        wa.lastChild.textContent = ' Falar com a equipe';
      });
    }
  }
  // Mensalidade vencida (profissional): entra e vê o painel, mas qualquer ação pede o pagamento.
  // O servidor também recusa qualquer mudança (402) até pagar.
  function paymentRequired(me) {
    const a = me.account || {};
    const u = me.user || {};
    const who = `${u.name || ''}${u.code ? ` (código ${u.code})` : ''}`;
    const msg = `Olá! Sou ${who}, profissional da Acolia. Quero pagar a mensalidade para reativar a minha conta.`;
    const text = a.trial
      ? `Os seus <b>7 dias grátis</b> terminaram em <b>${brDate(a.until)}</b>.`
      : `A sua mensalidade venceu em <b>${brDate(a.until)}</b>.`;
    return modal({
      title: 'Pagamento pendente',
      html: `<p style="margin-top:0">${text} Enquanto não pagar, o seu perfil não aparece para os pacientes e você não consegue usar nem mudar nada no painel.</p>
        <p class="small muted" style="margin:0">Pagou, tudo volta na hora: perfil, conversas e agenda.</p>`,
      actions: [{ label: 'Agora não', value: '', class: 'secondary' }, { label: 'Pagar mensalidade', value: 'pay' }],
    }).then(async (v) => {
      if (v !== 'pay') return;
      if (!me.secretary && await platformPixOn()) return renewPix();
      window.open(supportLink(a.support, msg), '_blank', 'noopener');
    });
  }
  function lockUnpaid(me, root) {
    const bar = document.createElement('div');
    bar.className = 'notice warn unpaid-bar';
    bar.innerHTML = `<b>Pagamento pendente.</b> Seu perfil está fora do ar e o painel está travado até você pagar. <button type="button" class="btn sm" data-unpaid-pay>Pagar mensalidade</button>`;
    root.prepend(bar);
    // Qualquer toque para fazer ou mudar algo (botões, campos, chaves) pede o pagamento. Navegar no menu continua.
    document.addEventListener('click', (e) => {
      const t = e.target.closest('button, input, select, textarea, label, [contenteditable], [role="menuitem"], [data-post-open]');
      if (!t || t.closest('.sidebar, .bottom-nav, .topbar nav') || (t.closest('dialog') && !t.closest('[data-unpaid-pay]'))) return;
      if (t.closest('.conv') || t.closest('[data-back], .thread-head .icon-btn[data-back]')) return; // abrir e voltar das conversas (só ler)
      e.preventDefault(); e.stopPropagation();
      paymentRequired(me);
    }, true);
    document.addEventListener('submit', (e) => { e.preventDefault(); e.stopPropagation(); paymentRequired(me); }, true);
    setTimeout(() => paymentRequired(me), 600);
  }

  // Página inicial com a conta já conectada (paciente, profissional, admin): só a logo oficial grande, o botão
  // grande para entrar e "Trocar de conta" embaixo. Sem vitrine (sem conta, a página inicial funciona normal).
  function loggedHome(me) {
    const ENTER = {
      patient: { href: '/app', label: 'Entrar no aplicativo' },
      professional: { href: '/painel', label: 'Entrar no aplicativo' },
      admin: { href: '/admin', label: 'Entrar no administrativo' },
      clinic: { href: '/clinica', label: 'Entrar no aplicativo' },
    }[me && me.role];
    if (!ENTER) return false;
    const u = me.user || {};
    const first = String(u.display_name || u.name || u.username || '').trim().split(/\s+/)[0];
    document.body.classList.add('logged-home-page');
    document.body.innerHTML = `<main class="logged-home">
        <img class="lh-logo" src="/img/acolia-logo.png" alt="Acolia: saúde ao seu alcance">
        ${first ? `<p class="lh-hello">Olá, <b>${esc(first)}</b>!</p>` : ''}
        <a class="btn lh-enter" href="${ENTER.href}">${ENTER.label}</a>
        <button type="button" class="lh-switch" data-lh-switch>Trocar de conta</button>
      </main>`;
    $('[data-lh-switch]').addEventListener('click', (e) => { e.currentTarget.disabled = true; logout('/entrar'); });
    return true;
  }

  // Aviso com "?" quando o profissional não recebe mensagens/agendamentos ou está sem agenda.
  // kind: 'msg' (não recebe mensagens), 'agenda' (não faz agendamentos), 'closed' (sem agenda aberta)
  const PAUSE_TEXT = {
    msg: 'Este profissional não está recebendo mensagens no momento.',
    agenda: 'Este profissional não está fazendo agendamentos no momento.',
    closed: 'Este profissional está sem agenda disponível no momento.',
  };
  function pauseNote(kind) {
    return `<div class="pause-note" data-pause-note="${kind}"><span>${esc(PAUSE_TEXT[kind])}</span>
      <button type="button" class="pause-q" data-pause-why="${kind}" aria-label="Saiba mais" title="Saiba mais">?</button></div>`;
  }
  function pauseWhy(kind) {
    const paused = kind !== 'closed';
    return modal({
      title: paused ? 'Pausa no atendimento' : 'Sem agenda no momento',
      html: paused
        ? `<p>${esc(PAUSE_TEXT[kind])} Por isso, agora não dá para <b>mandar mensagem</b> nem <b>marcar consulta</b> com ele(a).</p>
          <p>Os profissionais podem pausar o atendimento por um tempo, por exemplo por <b>férias</b>, <b>repouso</b>, <b>licença ou atestado médico</b>, <b>congressos e cursos</b> ou <b>questões pessoais</b> que os impedem de atender neste momento.</p>
          <p>O perfil e as publicações continuam aqui. Assim que ele(a) voltar, as mensagens e os agendamentos abrem de novo.</p>
          <p class="muted small">Se você já tem uma consulta marcada com este profissional, ela continua valendo e a conversa sobre ela continua aberta.</p>`
        : `<p>${esc(PAUSE_TEXT.closed)} Por isso, agora não dá para <b>marcar a consulta por aqui</b>.</p>
          <p>Isso acontece, por exemplo, quando a <b>agenda está lotada</b>, quando ele(a) ainda está <b>organizando os horários</b> ou ainda não abriu a agenda online.</p>
          <p>Você pode <b>mandar uma mensagem</b> para combinar ou tentar de novo mais tarde.</p>`,
      actions: [{ label: 'Entendi' }],
    });
  }
  document.addEventListener('click', (e) => {
    const q = e.target.closest('[data-pause-why]');
    if (q) { e.preventDefault(); e.stopPropagation(); pauseWhy(q.dataset.pauseWhy); }
  });

  // Profissional com conta antiga sem CPF: tela única pedindo o CPF para liberar a plataforma.
  // A secretária não informa o CPF (só vê o aviso para o profissional entrar e informar).
  function showNeedsCpf(me) {
    const sec = !!me.secretary;
    document.body.className = 'blocked-page';
    document.body.innerHTML = `
      <header class="topbar"><div class="container"><a class="brand" href="/">${ICONS.logo}<img class="brand-word" src="/img/logo-nome.png" alt="Acolia"></a></div></header>
      <main class="blocked-wrap">
        <div class="card blocked-card cpf-card">
          <span class="blocked-ic">${ICONS.lock}</span>
          <h1>Coloque seu CPF</h1>
          ${sec
    ? '<p>Para liberar toda a plataforma, o profissional precisa entrar na conta dele e informar o CPF. Assim que ele fizer isso, o painel volta a funcionar para você também.</p>'
    : `<p>Para liberar toda a plataforma, informe o seu CPF. Cada CPF pode ter só um cadastro de profissional. <b>Depois de salvo, não dá para mudar.</b></p>
          <form data-cpf-form novalidate style="text-align:left">
            <div class="field"><label for="needCpf">CPF</label><input id="needCpf" name="cpf" inputmode="numeric" autocomplete="off" placeholder="000.000.000-00" required></div>
            <button class="btn block" type="submit">Liberar a plataforma</button>
          </form>`}
          <a class="btn ghost sm" href="${esc(supportLink((me.account || {}).support, 'Olá, Acolia! Tenho uma dúvida sobre informar o CPF na minha conta de profissional.'))}" target="_blank" rel="noopener">Alguma dúvida? Fale no WhatsApp</a>
          <button type="button" class="btn ghost sm" data-blocked-logout>Sair</button>
        </div>
      </main>`;
    $('[data-blocked-logout]').onclick = () => logout('/');
    const f = $('[data-cpf-form]');
    if (!f) return;
    maskCpf(f.cpf);
    handleForm(f, async (d) => {
      if (!isValidCpf(d.cpf)) throw new Error('CPF inválido. Confira os números digitados.');
      await api('/api/professional/cpf', { method: 'POST', body: { cpf: d.cpf } });
      toast('CPF salvo! A plataforma está liberada.');
      setTimeout(() => location.reload(), 700);
    });
  }
  // 1º acesso com a senha de acesso único (enviada pela equipe Acolia): cria a própria senha antes de usar.
  // O código (e o e-mail) para entrar continuam os mesmos; só a senha muda.
  function showNeedsPassword(me) {
    const clinic = me.role === 'clinic';
    const u = me.user || {};
    document.body.className = 'blocked-page';
    document.body.innerHTML = `
      <header class="topbar"><div class="container"><a class="brand" href="/">${ICONS.logo}<img class="brand-word" src="/img/logo-nome.png" alt="Acolia"></a></div></header>
      <main class="blocked-wrap">
        <div class="card blocked-card cpf-card">
          <span class="blocked-ic">${ICONS.lock}</span>
          <h1>Crie a sua senha</h1>
          <p>Você entrou com a <b>senha de acesso único</b> enviada pela equipe Acolia. Agora crie a sua própria senha.</p>
          <p class="small muted" style="margin-top:-4px">Para entrar, você continua usando ${u.code ? `o ${clinic ? 'código da clínica' : 'seu código'} <b>${esc(u.code)}</b>` : 'o seu código'}${u.email ? ` ou o e-mail <b>${esc(u.email)}</b>` : ''}. O código não muda; a senha você troca quando quiser.</p>
          <form data-first-pw novalidate style="text-align:left">
            <div class="field"><label for="fpw1">Nova senha</label><input id="fpw1" name="password" type="password" minlength="6" required autocomplete="new-password"></div>
            <div class="field"><label for="fpw2">Repita a nova senha</label><input id="fpw2" name="confirm" type="password" minlength="6" required autocomplete="new-password"></div>
            <button class="btn block" type="submit">Salvar minha senha</button>
          </form>
          <button type="button" class="btn ghost sm" data-blocked-logout>Sair</button>
        </div>
      </main>`;
    $('[data-blocked-logout]').onclick = () => logout('/');
    handleForm($('[data-first-pw]'), async (d) => {
      if ((d.password || '').length < 6) throw new Error('A senha precisa ter pelo menos 6 caracteres.');
      if (d.password !== d.confirm) throw new Error('A nova senha e a repetição não são iguais.');
      await api(clinic ? '/api/clinic/first-password' : '/api/professional/first-password', { method: 'POST', body: d });
      toast('Senha criada! Agora é só usar a sua senha.');
      setTimeout(() => location.reload(), 700);
    });
  }
  let needsPasswordShown = false;
  async function onNeedsPassword() {
    if (needsPasswordShown) return;
    needsPasswordShown = true;
    try { const me = await api('/api/auth/me'); if (me.account?.needs_password && !me.secretary) showNeedsPassword(me); } catch { /* ignora */ }
  }
  // Voltou para a aba do painel (ex.: o site foi atualizado com a página aberta): confere se precisa criar a senha
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || needsPasswordShown || !/^\/(painel|clinica)/.test(location.pathname)) return;
    fetch('/api/auth/me', { cache: 'no-store' }).then((r) => r.json()).then((me) => {
      if (me.account?.needs_password && !me.secretary && !needsPasswordShown) { needsPasswordShown = true; showNeedsPassword(me); }
    }).catch(() => {});
  });
  let needsCpfShown = false;
  async function onNeedsCpf() {
    if (needsCpfShown) return;
    needsCpfShown = true;
    try { const me = await api('/api/auth/me'); if (me.account?.needs_cpf) showNeedsCpf(me); } catch { /* ignora */ }
  }

  // Excluir a própria conta: 3 passos para não apagar sem querer
  //   1) "Excluir sua conta?"  2) "Tem certeza? Se apagar, já era"  3) digitar o CPF (paciente)
  //   ou o código de acesso (profissional). Só então apaga tudo.
  async function deleteAccountFlow(role) {
    const isPro = role === 'professional' || role === 'clinic';
    const plain = (title, html, ok) => modal({ title, html, actions: [{ label: 'Não', value: false, class: 'secondary' }, { label: ok, value: true, class: 'danger' }] });
    if (!await plain('Excluir sua conta?', '<p>Você quer mesmo excluir a sua conta da Acolia?</p>', 'Sim')) return;
    if (!await plain('Tem certeza?', `<p><b>Se apagar, já era.</b> Some tudo: seus dados, fotos${isPro ? ', publicações, reels, stories e o seu perfil' : ''}, curtidas, comentários e o conteúdo das mensagens que você enviou. <b>Não dá para recuperar.</b></p>`, 'Sim, quero apagar')) return;
    const done = await modal({
      title: 'Última confirmação',
      html: `<p>${isPro ? 'Digite o seu <b>código de acesso</b> (o código da sua conta, que você usa para entrar).' : 'Digite o seu <b>CPF</b> para confirmar.'}</p>
        <div class="form-error hidden" data-err></div>
        <div class="field"><label for="delKey">${isPro ? 'Código de acesso' : 'CPF'}</label>
          <input id="delKey" data-del-key autocomplete="off" ${isPro ? 'autocapitalize="characters" spellcheck="false" placeholder="Ex.: K74HD92P"' : 'inputmode="numeric" placeholder="000.000.000-00"'}></div>`,
      actions: [{ label: 'Cancelar', value: false, class: 'secondary' }, {
        label: 'Apagar minha conta',
        class: 'danger',
        handler: async (dlg) => {
          const v = dlg.querySelector('[data-del-key]').value.trim();
          const err = dlg.querySelector('[data-err]');
          if (!v) { err.textContent = isPro ? 'Digite o seu código de acesso.' : 'Digite o seu CPF.'; err.classList.remove('hidden'); return false; }
          try {
            await api(role === 'clinic' ? '/api/clinic/delete' : isPro ? '/api/professional/delete' : '/api/patient/delete', { method: 'POST', body: isPro ? { code: v } : { cpf: v } });
            return true;
          } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); return false; }
        },
      }],
      onOpen: (dlg) => { if (!isPro) maskCpf(dlg.querySelector('[data-del-key]')); },
    });
    if (!done) return;
    await modal({ title: 'Conta excluída', html: '<p>Sua conta foi excluída. Obrigado por ter usado a Acolia.</p>' });
    location.replace('/');
  }

  // Aviso de renovação (profissional): 2 dias antes do vencimento até o último dia
  function renewBanner(me, where) {
    const a = me.account || {};
    if (!a.warn || !where) return;
    const u = me.user || {};
    const el = document.createElement('div');
    el.className = 'notice warn renew-banner';
    el.innerHTML = a.trial
      ? `<div class="grow"><b>${a.ended ? 'Os seus 7 dias grátis terminaram' : 'Os seus 7 dias grátis estão acabando'}</b>
        <div class="small">${a.ended ? `Terminaram em <b>${brDate(a.until)}</b>.` : `Terminam em <b>${brDate(a.until)}</b>.`} Pague a mensalidade (${a.monthly_cents ? money(a.monthly_cents) : 'R$ 30,00'} a cada 30 dias) para continuar aparecendo para os pacientes.</div></div>`
      : `<div class="grow"><b>${a.ended ? 'Sua assinatura terminou' : 'Sua assinatura está acabando'}</b>
        <div class="small">${a.ended ? `O plano finalizou em <b>${brDate(a.until)}</b>. Renove agora para continuar aparecendo para os pacientes.` : `O plano finaliza em <b>${brDate(a.until)}</b>. Renove para continuar aparecendo para os pacientes.`}</div></div>
      <a class="btn sm" data-renew-btn target="_blank" rel="noopener" href="${esc(supportLink(a.support, `Olá! Sou ${u.name || ''}${u.code ? ` (código ${u.code})` : ''}, ${me.role === 'clinic' ? 'da clínica' : 'profissional da'} Acolia, e quero renovar minha assinatura.`))}">Renovar</a>`;
    where.prepend(el);
    // Com o Pix da Acolia ligado: "Renovar" abre o Pix (a secretária só vê o aviso)
    if (me.secretary) { el.querySelector('[data-renew-btn]').remove(); return; }
    platformPixOn().then((on) => {
      if (!on) return;
      const b = el.querySelector('[data-renew-btn]');
      b.removeAttribute('href'); b.removeAttribute('target'); b.setAttribute('role', 'button'); b.textContent = 'Pagar (Pix)';
      b.addEventListener('click', (e) => { e.preventDefault(); renewPix(); });
    });
  }
  // Qualquer chamada respondeu "bloqueado": mostra a tela de bloqueio (uma vez só)
  let blockedShown = false;
  async function onBlocked() {
    if (blockedShown) return;
    blockedShown = true;
    try { const me = await api('/api/auth/me'); if (me.account?.blocked) showBlocked(me); } catch { /* ignora */ }
  }

  // ---------- Nome no perfil (profissional) ----------
  // Toca nas palavras do nome completo para escolher como aparece no perfil e nas mensagens
  // (ex.: "Débora Alice Gonzaga dos Santos" → "Débora Gonzaga"). Pelo menos 2 palavras, na mesma ordem.
  // Os documentos (atestado, receita, encaminhamento, declaração) continuam com o nome completo.
  const normWord = (w) => w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function namePicker(host, { full, value, input }) {
    const words = String(full || '').trim().split(/\s+/).filter(Boolean);
    // Marca as palavras do nome atual na ordem (se não bater, começa com o nome completo)
    let on = words.map(() => false);
    const cur = String(value || '').trim().split(/\s+/).filter(Boolean).map(normWord);
    let i = 0;
    words.forEach((w, k) => { if (i < cur.length && normWord(w) === cur[i]) { on[k] = true; i++; } });
    if (i !== cur.length || cur.length < 2) on = words.map(() => true);
    host.classList.add('name-picker');
    const render = () => {
      const chosen = words.filter((_, k) => on[k]).join(' ');
      if (input) input.value = chosen;
      host.innerHTML = `<div class="row" style="gap:6px;flex-wrap:wrap" role="group" aria-label="Palavras do nome completo">${words.map((w, k) => `<button type="button" class="chip-btn ${on[k] ? 'on' : ''}" data-word="${k}" aria-pressed="${on[k]}">${esc(w)}</button>`).join('')}</div>
        <div class="name-preview">Aparece no perfil e nas mensagens: <b>${esc(chosen || '—')}</b></div>`;
    };
    const onClick = (e) => {
      const b = e.target.closest('[data-word]');
      if (!b || input?.disabled) return;
      const k = Number(b.dataset.word);
      if (on[k] && on.filter(Boolean).length <= 2) { toast('Escolha pelo menos 2 palavras do nome.', 'error'); return; }
      on[k] = !on[k];
      render();
    };
    if (host._nameClick) host.removeEventListener('click', host._nameClick); // chamado de novo: não duplica
    host._nameClick = onClick;
    host.addEventListener('click', onClick);
    render();
    return { value: () => words.filter((_, k) => on[k]).join(' ') };
  }

  // ---------- Site atualizando / servidor reiniciando ----------
  // No lugar de erro, aparece "Estamos preparando tudo para você" por cima da página; quando o site
  // responder de novo, a página recarrega sozinha. (Na chamada de vídeo não aparece: não atrapalha a consulta.)
  const isServerDown = (res) => [502, 503, 504].includes(res.status) || /^(no-server|suspend)/.test(res.headers.get('x-render-routing') || '');
  let updatingEl = null;
  async function checkServer() {
    try { const r = await fetch('/api/config', { cache: 'no-store' }); if (isServerDown(r)) showUpdating(); } catch { if (navigator.onLine !== false) showUpdating(); }
  }
  function showUpdating() {
    if (updatingEl || location.pathname.startsWith('/atendimento')) return;
    updatingEl = document.createElement('div');
    updatingEl.className = 'updating-screen';
    updatingEl.setAttribute('role', 'status');
    updatingEl.innerHTML = `<div class="updating-breath" aria-hidden="true"><img src="/img/acolia-icone.png" alt=""></div>
      <h2>Estamos preparando tudo para você</h2>
      <p>A Acolia está passando por uma atualização rápida. Respire fundo: em instantes tudo volta ao normal.</p>
      <p class="small">Esta página volta sozinha assim que estiver pronta.</p>
      <div class="updating-dots" aria-hidden="true"><span></span><span></span><span></span></div>`;
    document.body.appendChild(updatingEl);
    const timer = setInterval(async () => {
      try {
        const r = await fetch('/api/config', { cache: 'no-store' });
        if (r.ok && !isServerDown(r)) { clearInterval(timer); location.reload(); }
      } catch { /* ainda fora */ }
    }, 5000);
  }

  async function api(path, { method = 'GET', body, form } = {}) {
    const opts = { method, headers: {}, credentials: 'same-origin' };
    if (form) opts.body = form;
    else if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(path, opts);
    } catch {
      if (navigator.onLine !== false) checkServer(); // tem internet mas o servidor não respondeu: pode ser atualização
      throw Object.assign(new Error('Sem conexão com o servidor. Verifique sua internet.'), { status: 0 });
    }
    if (isServerDown(res)) {
      showUpdating();
      throw Object.assign(new Error('Estamos atualizando a Acolia. Em instantes tudo volta ao normal.'), { status: res.status, updating: true });
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 423 && data.blocked) onBlocked();
    if (res.status === 428 && data.needs_cpf) onNeedsCpf();
    if (res.status === 428 && data.needs_password) onNeedsPassword();
    if (!res.ok) throw Object.assign(new Error(data.error || 'Algo deu errado.'), { status: res.status, data });
    return data;
  }

  const OFFICIAL_SYMBOL = '/img/acolia-icone.png'; // logo oficial da Acolia Brasil
  const ICONS = {
    // Símbolo do portal atual (Psi, Nutri ou Fisio); fora de um portal, o símbolo oficial da Acolia Brasil
    get logo() { return `<img class="brand-mark" src="${OFFICIAL_SYMBOL}" alt="" width="34" height="34" style="object-fit:contain">`; },
    therapist: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M9.5 7.5h.01M14.5 7.5h.01"/><path d="M10.5 10c.9.6 2.1.6 3 0"/><path d="M8 3.8C9 2.7 10.4 2 12 2s3 .7 4 1.8"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/><path d="M12 14v3"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8.5 8.5 0 0 1-12.4 7.6L3 21l1.5-5.2A8.5 8.5 0 1 1 21 12z"/></svg>',
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 20.5S3 15 3 8.8A4.8 4.8 0 0 1 12 6.3a4.8 4.8 0 0 1 9 2.5C21 15 12 20.5 12 20.5z"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.4 20.4 21 12 3.4 3.6 3.3 10l12.6 2-12.6 2z"/></svg>',
    archive: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8"/><path d="M10 12h4"/></svg>',
    unarchive: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8"/><path d="M12 17v-6m-3 3 3-3 3 3"/></svg>',
    video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="6" width="14" height="12" rx="2"/><path d="m16 10 6-3v10l-6-3z"/></svg>',
    videoOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 16v1a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2m4 0h4a2 2 0 0 1 2 2v3.3l6-3.3v10"/><path d="m2 2 20 20"/></svg>',
    mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v5"/></svg>',
    micOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 2 20 20M9 9v1a3 3 0 0 0 5.1 2.1M15 9.3V5a3 3 0 0 0-5.9-.6"/><path d="M17 16.9A7 7 0 0 1 5 10m14 0a7 7 0 0 1-.1 1.2M12 17v5"/></svg>',
    phoneEnd: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 9c-2.4 0-4.6.4-6.7 1.2-.9.3-1.4 1.2-1.3 2.1l.2 1.8c.1.9 1 1.5 1.9 1.4l2.6-.4c.8-.1 1.4-.8 1.4-1.6v-1.6a13 13 0 0 1 3.8 0v1.6c0 .8.6 1.5 1.4 1.6l2.6.4c.9.1 1.8-.5 1.9-1.4l.2-1.8c.1-.9-.4-1.8-1.3-2.1C16.6 9.4 14.4 9 12 9z"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18 9 12l6-6"/></svg>',
    logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></svg>',
    users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="4"/><path d="M2 21v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1M16 4a4 4 0 0 1 0 8M22 21v-1a6 6 0 0 0-4-5.7"/></svg>',
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21v-1a7 7 0 0 1 16 0v1"/></svg>',
    hospital: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 21V7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14"/><path d="M2 21h20M12 8v6M9 11h6M9 21v-3h6v3"/></svg>',
    money: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 9.5v5M18 9.5v5"/></svg>',
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 11 9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5L20 7"/></svg>',
    checks: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 12 5 5L17 7M12 16l1 1L23 7"/></svg>',
    wallet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5"/><path d="M16 14h2"/></svg>',
    pix: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="m12 2.5 4 4-4 4-4-4zM12 13.5l4 4-4 4-4-4zM2.5 12l4-4 4 4-4 4zM13.5 12l4-4 4 4-4 4z"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg>',
    download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 21h16"/></svg>',
    shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>',
    badge: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="11" r="2.5"/><path d="M5.5 17a3.5 3.5 0 0 1 7 0M15 9h3M15 13h3"/></svg>',
    calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
    qa: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.2 8.6a3.9 3.9 0 1 1 5.6 3.5c-1.1.6-1.8 1.4-1.8 2.7v.6"/><path d="M12 19.4h.01"/></svg>',
    thumb: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10v11H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h3z"/><path d="M7 10l4-7a2 2 0 0 1 3 1.7V9h5.2a2 2 0 0 1 2 2.3l-1.3 8A2 2 0 0 1 17.9 21H7"/></svg>',
    clip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.4 11.1-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/></svg>',
    record: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h6a1 1 0 0 1 1 1v1H8V4a1 1 0 0 1 1-1z"/><path d="M8 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><path d="M12 10v6M9 13h6"/></svg>',
    star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.8l2.8 5.7 6.3.9-4.6 4.4 1.1 6.2L12 17.1 6.4 20l1.1-6.2L2.9 9.4l6.3-.9z"/></svg>',
    chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18"/><path d="M7 15v2M11 11v6M15 7v10M19 12v5"/></svg>',
    userPlus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="4"/><path d="M2 21v-1a7 7 0 0 1 11-5.7M19 14v6M16 17h6"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m2 0v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V6M10 11v6M14 11v6"/></svg>',
    storyAdd: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m10 2.8 2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L2.8 8.1l5-.7z"/><path d="M19 14v7M15.5 17.5h7"/></svg>',
    bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/></svg>',
    plane: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/></svg>',
    comment: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-12.2 7.5L3 21l2-5.3A8.4 8.4 0 1 1 21 11.5z"/></svg>',
    text: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M8 8h8M12 8v9"/></svg>',
    reel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M3 8.5h18M8 3l2.5 5.5M13.5 3 16 8.5"/><path d="m10 12 5 3-5 3z" fill="currentColor"/></svg>',
    doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>',
    grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M15 3v18M3 9h18M3 15h18"/></svg>',
    volume: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
    volumeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor"/><path d="m16 9 6 6M22 9l-6 6"/></svg>',
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15a1 1 0 0 0 1.5.9l12-7.5a1 1 0 0 0 0-1.8l-12-7.5A1 1 0 0 0 7 4.5z" fill="currentColor"/></svg>',
    // Funções do chat do profissional (quatro pontinhos: dois em cima, dois embaixo)
    apps: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="7.5" cy="7.5" r="2.4"/><circle cx="16.5" cy="7.5" r="2.4"/><circle cx="7.5" cy="16.5" r="2.4"/><circle cx="16.5" cy="16.5" r="2.4"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="m13.5 6.5 4 4"/></svg>',
    camera: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    stop: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
    ban: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true" style="width:15px;height:15px;vertical-align:-3px"><circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/></svg>',
    instagram: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4.2"/><circle cx="17.4" cy="6.6" r="1.1" fill="currentColor" stroke="none"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    clinic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 21V8l8-5 8 5v13H4z"/><path d="M12 10v6M9 13h6"/></svg>',
  };

  function initials(name) {
    const parts = String(name || '?').trim().replace(/^@/, '').split(/[\s._]+/).filter(Boolean);
    return ((parts[0]?.[0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }

  function avatar(name, photo, size = '') {
    if (photo) return `<img class="avatar ${size}" src="${esc(photo)}" alt="" loading="lazy">`;
    return `<span class="avatar ${size}" aria-hidden="true">${esc(initials(name))}</span>`;
  }

  function money(cents) {
    if (cents === null || cents === undefined) return '';
    return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function fmtTime(sqlDate) {
    const d = parseDate(sqlDate);
    return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }
  function fmtDay(sqlDate) {
    const d = parseDate(sqlDate);
    const today = new Date();
    const y = new Date(); y.setDate(today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return 'Hoje';
    if (d.toDateString() === y.toDateString()) return 'Ontem';
    return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
  }
  function fmtShort(sqlDate) {
    const d = parseDate(sqlDate);
    return d.toDateString() === new Date().toDateString() ? fmtTime(sqlDate) : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  }
  function fmtDate(iso) {
    if (!iso) return '—';
    const [y, m, d] = iso.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  }
  // Datas do SQLite vêm em UTC sem fuso
  function parseDate(s) {
    return new Date(String(s).replace(' ', 'T') + (String(s).includes('Z') ? '' : 'Z'));
  }

  // { top: true } = aviso bem em cima da tela (ex.: "Mensagem enviada para este profissional")
  function toast(msg, type = '', { top = false } = {}) {
    const sel = top ? '.toasts.top' : '.toasts:not(.top)';
    let box = $(sel);
    if (!box) { box = document.createElement('div'); box.className = top ? 'toasts top' : 'toasts'; box.setAttribute('role', 'status'); document.body.appendChild(box); }
    const t = document.createElement('div');
    t.className = `toast ${type}`;
    t.textContent = msg;
    box.appendChild(t);
    setTimeout(() => t.remove(), type === 'error' ? 5000 : 3000);
  }

  // Janela modal simples. actions: [{label, value, class}]
  // locked: não fecha pelo X, pelo Esc nem tocando fora (só pelos botões)
  function modal({ title = '', html = '', actions = [{ label: 'OK', value: true }], onOpen, locked = false } = {}) {
    return new Promise((resolve) => {
      const dlg = document.createElement('dialog');
      dlg.innerHTML = `${locked ? '' : '<button type="button" class="dlg-close" data-dlg-close aria-label="Fechar" title="Fechar">✕</button>'}
        <div class="dlg-body">${title ? `<h2>${esc(title)}</h2>` : ''}${html}</div>
        <div class="dlg-actions">${actions.map((a, i) => `<button type="button" class="btn ${a.class || ''}" data-i="${i}">${esc(a.label)}</button>`).join('')}</div>`;
      document.body.appendChild(dlg);
      let done = false;
      const opened = Date.now();
      const close = (v) => { done = true; window.removeEventListener('hashchange', onHash); dlg.close(); dlg.remove(); resolve(v); };
      // Mudou de tela (menu, voltar do navegador/Android): a janela não fica aberta por cima da tela nova
      function onHash() { if (!locked && !done && Date.now() - opened > 400) close(undefined); }
      window.addEventListener('hashchange', onHash);
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); if (!locked) close(undefined); });
      // O navegador pode fechar mesmo assim (Esc duas vezes, botão voltar do Android): se é obrigatória, abre de novo
      dlg.addEventListener('close', () => { if (locked && !done) setTimeout(() => { if (!done && dlg.isConnected) dlg.showModal(); }, 0); });
      // X no canto: fecha e volta para onde a pessoa estava
      $('[data-dlg-close]', dlg)?.addEventListener('click', () => close(undefined));
      dlg.addEventListener('click', (e) => { if (e.target === dlg && !locked) close(undefined); }); // toque fora da janela
      $$('.dlg-actions button', dlg).forEach((b) => b.addEventListener('click', async () => {
        const a = actions[b.dataset.i];
        if (a.handler) {
          const r = await a.handler(dlg);
          if (r === false) return;
          return close(r === undefined ? a.value : r);
        }
        close(a.value);
      }));
      dlg.showModal();
      if (onOpen) onOpen(dlg);
    });
  }

  function confirmDialog(text, { okLabel = 'Confirmar', danger = false, title = 'Confirmar', cancelLabel = 'Cancelar' } = {}) {
    return modal({
      title, html: `<p>${esc(text)}</p>`,
      actions: [{ label: cancelLabel, value: false, class: 'secondary' }, { label: okLabel, value: true, class: danger ? 'danger' : '' }],
    });
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); toast('Copiado!'); } catch { toast('Não foi possível copiar. Selecione e copie manualmente.', 'error'); }
  }


  // ---------- Mensalidade da Acolia pelo Pix (SyncPay) ----------
  // Mostra o QR Code e o "copia e cola" e confere sozinho a cada 4 s. Pago → onPaid(resposta).
  function pixBox(host, pay, { poll, onPaid }) {
    host.innerHTML = `<div class="stack center pix-card">
        <div class="pix-value">${money(pay.amount_cents)}</div>
        <div class="small muted">Libera ${pay.days || 30} dias de uso da plataforma</div>
        ${pay.qr ? `<img class="pix-qr" src="${esc(pay.qr)}" alt="QR Code do Pix">` : ''}
        <button type="button" class="btn block" data-copy-pix>${ICONS.copy} Copiar código Pix</button>
        <p class="small muted" style="margin:0">Abra o app do seu banco, escolha <b>Pix → Pix copia e cola</b> (ou leia o QR Code) e pague. Depois volte aqui: a liberação é automática.</p>
        <div class="pix-wait" data-wait><span class="spinner sm"></span> Aguardando o pagamento…</div>
      </div>`;
    $('[data-copy-pix]', host).addEventListener('click', () => copyText(pay.pix_code));
    let stop = false;
    let busy = false;
    const tick = async () => {
      if (stop || busy || !host.isConnected) { if (!host.isConnected) clearInterval(t); return; }
      busy = true;
      try {
        const r = await api(poll);
        if (r.status === 'pago') { stop = true; clearInterval(t); onPaid(r); }
        else if (r.status !== 'pendente') {
          stop = true; clearInterval(t);
          $('[data-wait]', host).innerHTML = 'Este Pix não vale mais. Feche e gere outro.';
        }
      } catch { /* tenta de novo */ } finally { busy = false; }
    };
    const t = setInterval(tick, 4000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
    return { stop: () => { stop = true; clearInterval(t); } };
  }
  // Renovar a mensalidade (profissional ou clínica): gera o Pix e, pago, recarrega a página com a conta em dia
  async function renewPix() {
    let pay;
    try { pay = await api('/api/plataforma/pagamento/renovar', { method: 'POST', body: {} }); } catch (e) { toast(e.message, 'error'); return; }
    let box = null;
    await modal({
      title: 'Pagar mensalidade (Pix)', html: '<div data-pix-host></div>', actions: [{ label: 'Fechar', value: false, class: 'secondary' }],
      onOpen(dlg) {
        box = pixBox($('[data-pix-host]', dlg), pay, {
          poll: `/api/plataforma/pagamento/renovar/${pay.id}`,
          onPaid: () => { toast('Pagamento confirmado! Sua conta está em dia.'); setTimeout(() => location.reload(), 1200); },
        });
      },
    });
    box?.stop();
  }
  let pixOn = null; // a SyncPay está configurada? (vem do /api/config)
  async function platformPixOn() {
    if (pixOn === null) { try { pixOn = !!(await api('/api/config')).platform_pix; } catch { pixOn = false; } }
    return pixOn;
  }

  // ---------- Selo de verificado (azul) e estrelas da avaliação ----------
  // Azul: profissional que a equipe conferiu. (O da Acolia Brasil é dourado: .official-badge)
  const verifiedBadge = '<span class="verified-badge" title="Verificado pela Acolia" aria-label="Verificado"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1.5l2.6 1.9 3.2-.1 1 3 2.6 1.9-1 3.1 1 3.1-2.6 1.9-1 3-3.2-.1L12 22.5l-2.6-1.9-3.2.1-1-3-2.6-1.9 1-3.1-1-3.1 2.6-1.9 1-3 3.2.1z"/><path d="M8 12.2l2.7 2.7L16.2 9.4" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
  const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.8l2.8 5.7 6.3.9-4.6 4.4 1.1 6.2L12 17.1 6.4 20l1.1-6.2L2.9 9.4l6.3-.9z"/></svg>';
  // "★ 4,8 (23 avaliações)" — só aparece quando já tem avaliação
  function ratingHtml(r, { short = false } = {}) {
    if (!r || !r.count) return '';
    return `<span class="rating-line" title="Média de ${r.count} avaliação(ões)"><span class="rl-star">${STAR}</span><b>${r.avg.toFixed(1).replace('.', ',')}</b>${short ? ` <span class="muted">(${r.count})</span>` : ` <span class="muted">(${r.count} ${r.count === 1 ? 'avaliação' : 'avaliações'})</span>`}</span>`;
  }

  // ---------- Estados e municípios (IBGE) ----------
  const UFS = [['AC', 'Acre'], ['AL', 'Alagoas'], ['AP', 'Amapá'], ['AM', 'Amazonas'], ['BA', 'Bahia'], ['CE', 'Ceará'], ['DF', 'Distrito Federal'], ['ES', 'Espírito Santo'], ['GO', 'Goiás'], ['MA', 'Maranhão'], ['MT', 'Mato Grosso'], ['MS', 'Mato Grosso do Sul'], ['MG', 'Minas Gerais'], ['PA', 'Pará'], ['PB', 'Paraíba'], ['PR', 'Paraná'], ['PE', 'Pernambuco'], ['PI', 'Piauí'], ['RJ', 'Rio de Janeiro'], ['RN', 'Rio Grande do Norte'], ['RS', 'Rio Grande do Sul'], ['RO', 'Rondônia'], ['RR', 'Roraima'], ['SC', 'Santa Catarina'], ['SP', 'São Paulo'], ['SE', 'Sergipe'], ['TO', 'Tocantins']];

  function ufOptions(selected = '', placeholder = 'UF') {
    return `<option value="">${esc(placeholder)}</option>` + UFS.map(([uf, nm]) => `<option value="${uf}" title="${esc(nm)}" ${uf === selected ? 'selected' : ''}>${uf}</option>`).join('');
  }

  const cityCache = {};
  async function citiesOf(uf) {
    if (!uf) return [];
    if (cityCache[uf]) return cityCache[uf];
    try {
      const cached = localStorage.getItem(`cities:${uf}`);
      if (cached) return (cityCache[uf] = JSON.parse(cached));
    } catch { /* ignora */ }
    try {
      const r = await fetch(`https://servicodados.ibge.gov.br/api/v1/localidades/estados/${uf}/municipios?orderBy=nome`);
      const list = (await r.json()).map((m) => m.nome);
      cityCache[uf] = list;
      try { localStorage.setItem(`cities:${uf}`, JSON.stringify(list)); } catch { /* ignora */ }
      return list;
    } catch {
      return [];
    }
  }

  // Liga um <select> de UF a um <input> de município com sugestões (datalist)
  function bindUfCity(ufSelect, cityInput) {
    const listId = `dl-${Math.random().toString(36).slice(2)}`;
    const dl = document.createElement('datalist');
    dl.id = listId;
    cityInput.setAttribute('list', listId);
    cityInput.after(dl);
    const load = async () => {
      const list = await citiesOf(ufSelect.value);
      dl.innerHTML = list.map((c) => `<option value="${esc(c)}">`).join('');
    };
    ufSelect.addEventListener('change', () => { cityInput.value = ''; load(); });
    load();
  }

  // ---------- Máscaras ----------
  function maskCpf(input) {
    input.addEventListener('input', () => {
      const d = input.value.replace(/\D/g, '').slice(0, 11);
      input.value = d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
    });
  }
  function maskPhone(input) {
    input.addEventListener('input', () => {
      const d = input.value.replace(/\D/g, '').slice(0, 11);
      input.value = d.length > 10 ? d.replace(/(\d{2})(\d{5})(\d{0,4})/, '($1) $2-$3')
        : d.replace(/(\d{2})(\d{0,4})(\d{0,4})/, (m, a, b, c) => (b ? `(${a}) ${b}${c ? '-' + c : ''}` : a));
    });
  }
  function fmtPhone(d) {
    d = String(d || '');
    return d.length === 11 ? d.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3') : d.length === 10 ? d.replace(/(\d{2})(\d{4})(\d{4})/, '($1) $2-$3') : d;
  }

  function isValidCpf(v) {
    const c = String(v).replace(/\D/g, '');
    if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
    const calc = (len) => { let s = 0; for (let i = 0; i < len; i++) s += c[i] * (len + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
    return calc(9) === +c[9] && calc(10) === +c[10];
  }

  // Diminui a foto no próprio aparelho antes de enviar (fotos de celular costumam passar de 3 MB)
  async function shrinkImage(file, max = 1600) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
      if (scale === 1 && file.size < 2.5 * 1024 * 1024) return file;
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * scale);
      c.height = Math.round(bmp.height * scale);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
      return blob ? new File([blob], 'foto.jpg', { type: 'image/jpeg' }) : file;
    } catch { return file; }
  }

  // Ajustar a foto de perfil (ou a logo) antes de salvar: arrasta para posicionar dentro do círculo e
  // aumenta/diminui o tamanho (barra, pinça com dois dedos ou rodinha do mouse). Devolve a foto quadrada
  // (640 × 640, como fica no círculo) ou null se a pessoa cancelar. Diminuir mais que o círculo deixa
  // um fundo branco em volta (bom para logos).
  async function cropPhoto(file, { title = 'Ajustar foto', label = 'Usar foto' } = {}) {
    if (!file || !/^image\//.test(file.type)) return null;
    const url = URL.createObjectURL(file);
    const img = new Image();
    try {
      await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; img.src = url; });
    } catch { URL.revokeObjectURL(url); toast('Não foi possível abrir essa imagem. Escolha outra.', 'error'); return null; }
    const W = img.naturalWidth;
    const H = img.naturalHeight;
    let S = 280; // lado da área de ajuste na tela (px)
    let fit;
    let scale;
    let x = 0;
    let y = 0;
    let stage;
    let pic;
    let range;
    const minS = () => fit * 0.5;
    const maxS = () => fit * 5;
    const clamp = () => {
      scale = Math.min(maxS(), Math.max(minS(), scale));
      const w = W * scale;
      const h = H * scale;
      // Maior que o círculo: não deixa sobrar buraco; menor: fica dentro da área
      x = w >= S ? Math.min(0, Math.max(S - w, x)) : Math.max(0, Math.min(S - w, x));
      y = h >= S ? Math.min(0, Math.max(S - h, y)) : Math.max(0, Math.min(S - h, y));
    };
    const draw = () => {
      clamp();
      pic.style.width = `${W * scale}px`;
      pic.style.height = `${H * scale}px`;
      pic.style.transform = `translate(${x}px, ${y}px)`;
      range.value = String(Math.round(((scale - minS()) / (maxS() - minS())) * 1000));
    };
    // Zoom mantendo fixo o ponto (cx, cy) da área
    const zoomTo = (ns, cx = S / 2, cy = S / 2) => {
      ns = Math.min(maxS(), Math.max(minS(), ns));
      x = cx - ((cx - x) * ns) / scale;
      y = cy - ((cy - y) * ns) / scale;
      scale = ns;
      draw();
    };
    const out = await modal({
      title,
      html: `<p class="small muted" style="margin:0 0 10px">Arraste a foto para posicionar e use a barra (ou dois dedos) para aumentar ou diminuir. O que está dentro do círculo é o que aparece no perfil.</p>
        <div class="crop-stage" data-crop-stage><img data-crop-img alt="" draggable="false"><div class="crop-ring" aria-hidden="true"></div></div>
        <div class="crop-zoom"><span aria-hidden="true">−</span><input type="range" min="0" max="1000" step="1" data-crop-range aria-label="Tamanho da foto"><span aria-hidden="true">+</span></div>`,
      actions: [{ label: 'Cancelar', value: null, class: 'secondary' }, {
        label,
        handler: async () => {
          const N = 640;
          const c = document.createElement('canvas');
          c.width = N; c.height = N;
          const g = c.getContext('2d');
          g.fillStyle = '#fff';
          g.fillRect(0, 0, N, N);
          const k = N / S;
          g.drawImage(img, x * k, y * k, W * scale * k, H * scale * k);
          const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
          return blob ? new File([blob], 'foto.jpg', { type: 'image/jpeg' }) : null;
        },
      }],
      onOpen(dlg) {
        stage = $('[data-crop-stage]', dlg);
        pic = $('[data-crop-img]', dlg);
        range = $('[data-crop-range]', dlg);
        S = stage.clientWidth || S;
        fit = Math.max(S / W, S / H); // cobre o círculo inteiro
        scale = fit;
        x = (S - W * scale) / 2;
        y = (S - H * scale) / 2;
        pic.src = url;
        draw();
        range.addEventListener('input', () => {
          const t = Number(range.value) / 1000;
          zoomTo(minS() + t * (maxS() - minS()));
        });
        // Arrastar (um dedo / mouse) e pinça (dois dedos)
        const pts = new Map();
        let last = null;
        stage.addEventListener('pointerdown', (e) => { stage.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); last = null; });
        stage.addEventListener('pointermove', (e) => {
          if (!pts.has(e.pointerId)) return;
          const prev = pts.get(e.pointerId);
          pts.set(e.pointerId, [e.clientX, e.clientY]);
          if (pts.size === 1) { x += e.clientX - prev[0]; y += e.clientY - prev[1]; draw(); return; }
          const [a, b] = [...pts.values()];
          const dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
          const r = stage.getBoundingClientRect();
          if (last) zoomTo(scale * (dist / last), (a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top);
          last = dist;
        });
        const up = (e) => { pts.delete(e.pointerId); last = null; };
        stage.addEventListener('pointerup', up);
        stage.addEventListener('pointercancel', up);
        stage.addEventListener('wheel', (e) => {
          e.preventDefault();
          const r = stage.getBoundingClientRect();
          zoomTo(scale * (e.deltaY < 0 ? 1.08 : 1 / 1.08), e.clientX - r.left, e.clientY - r.top);
        }, { passive: false });
      },
    });
    URL.revokeObjectURL(url);
    return out || null;
  }

  // "há 5 min", "há 2 h", "ontem", "12 de set."
  // Barra flutuante: encolhe quando a pessoa rola para baixo e volta ao subir
  (function shrinkNavOnScroll() {
    let last = 0;
    let ticking = false;
    window.addEventListener('scroll', () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        const nav = document.querySelector('.bottom-nav.icons');
        const y = window.scrollY;
        if (nav) {
          if (y < 60) nav.classList.remove('compact');
          else if (y > last + 6) nav.classList.add('compact');
          else if (y < last - 6) nav.classList.remove('compact');
        }
        last = y;
        ticking = false;
      });
    }, { passive: true });
  }());

  // Computador: o chat ocupa a tela até pouco antes da barra flutuante (não fica por baixo dela)
  function fitChat() {
    if (!window.matchMedia('(min-width: 801px)').matches) {
      document.querySelectorAll('.chat').forEach((c) => { c.style.height = ''; });
      return;
    }
    const chat = [...document.querySelectorAll('.chat')].find((c) => c.offsetParent !== null);
    if (!chat) return;
    const nav = document.querySelector('.bottom-nav.icons');
    const reserve = nav && getComputedStyle(nav).display !== 'none' ? (window.innerHeight - nav.getBoundingClientRect().top) + 16 : 24;
    const top = chat.getBoundingClientRect().top + window.scrollY;
    chat.style.height = `${Math.max(360, window.innerHeight - top - reserve)}px`;
  }
  window.addEventListener('resize', fitChat);
  window.addEventListener('hashchange', () => setTimeout(fitChat, 60));
  window.addEventListener('load', () => setTimeout(fitChat, 300));
  // Quando algo aparece acima do chat (ex.: aviso de notificações), reajusta
  if ('ResizeObserver' in window) {
    let raf = 0;
    new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(fitChat); }).observe(document.documentElement);
  }

  function timeAgo(sqlDate) {
    const d = parseDate(sqlDate);
    const s = Math.max(0, (Date.now() - d.getTime()) / 1000);
    if (s < 60) return 'agora';
    if (s < 3600) return `há ${Math.floor(s / 60)} min`;
    if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
    if (s < 172800) return 'ontem';
    if (s < 604800) return `há ${Math.floor(s / 86400)} dias`;
    return d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  }

  function formData(form) {
    return Object.fromEntries(new FormData(form).entries());
  }

  // Envia um formulário mostrando erro no topo e travando o botão
  function handleForm(form, fn) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = form.querySelector('[type=submit]');
      let err = form.querySelector('.form-error');
      if (!err) { err = document.createElement('div'); err.className = 'form-error hidden'; err.setAttribute('role', 'alert'); form.prepend(err); }
      err.classList.add('hidden');
      if (btn) btn.disabled = true;
      try {
        await fn(formData(form), form);
      } catch (ex) {
        err.textContent = ex.message;
        err.classList.remove('hidden');
        err.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  // Sair: desconecta na hora e volta para a página inicial (sem precisar atualizar a página).
  // Desligar as notificações do aparelho tem limite de tempo para nunca travar a saída.
  async function logout(to = '/') {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await Promise.race([stopPushOnThisDevice().catch(() => {}), wait(1500)]);
    await Promise.race([api('/api/auth/logout', { method: 'POST' }).catch(() => {}), wait(4000)]);
    location.replace(to);
  }

  // ---------- App instalável (PWA) ----------
  const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  // App instalado: toda vez que abre, começa pela página inicial (lá tem o botão para entrar).
  // Links de notificação (/app#chat/…, /painel#conversas/…) abrem direto onde devem.
  try {
    if (isStandalone() && !sessionStorage.getItem('acolia-aberto')) {
      sessionStorage.setItem('acolia-aberto', '1');
      if (['/app', '/painel', '/entrar', '/admin'].includes(location.pathname) && !location.hash && !location.search) location.replace('/');
    }
  } catch { /* sem sessionStorage: segue normal */ }
  const platform = () => {
    const ua = navigator.userAgent;
    if (/iphone|ipad|ipod/i.test(ua) || (ua.includes('Macintosh') && 'ontouchend' in document)) return 'ios';
    if (/android/i.test(ua)) return 'android';
    return 'pc';
  };
  let deferredInstall = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstall = e;
    $$('[data-install-now]').forEach((b) => b.classList.remove('hidden'));
  });
  window.addEventListener('appinstalled', () => { deferredInstall = null; toast('App instalado! Procure o ícone da Acolia.'); });

  const STEPS = {
    android: {
      label: 'Android',
      steps: [
        'Abra este site no <b>Google Chrome</b>.',
        'Toque nos <b>três pontinhos ⋮</b>, no canto de cima.',
        'Toque em <b>Instalar app</b> (ou <b>Adicionar à tela inicial</b>).',
        'Confirme em <b>Instalar</b>. O ícone da Acolia aparece na sua tela inicial.',
        'Abra o app e toque em <b>Ativar notificações</b> para saber quando chegar mensagem.',
      ],
    },
    ios: {
      label: 'iPhone',
      steps: [
        'Abra este site no <b>Safari</b>.',
        'Toque no botão <b>Compartilhar</b> (o quadrado com a setinha para cima), na barra de baixo.',
        'Role e toque em <b>Adicionar à Tela de Início</b>.',
        'Toque em <b>Adicionar</b>, no canto de cima.',
        'Abra a Acolia <b>pelo ícone novo</b> e toque em <b>Ativar notificações</b>. No iPhone as notificações só funcionam pelo app instalado (iOS 16.4 ou mais novo).',
      ],
    },
    pc: {
      label: 'Computador',
      steps: [
        'Abra este site no <b>Google Chrome</b> ou no <b>Microsoft Edge</b>.',
        'Clique no ícone de <b>instalar</b> no fim da barra de endereço (um monitor com uma setinha), ou no menu <b>⋮ → Instalar Acolia</b>.',
        'Clique em <b>Instalar</b>. A Acolia fica no menu Iniciar e na área de trabalho, como um programa.',
        'Abra e clique em <b>Ativar notificações</b>.',
      ],
    },
  };

  function installGuide() {
    if (isStandalone()) {
      return modal({ title: 'App já instalado', html: '<p>Você já está usando o app da Acolia. </p>' });
    }
    const current = platform();
    const tabs = Object.entries(STEPS).map(([k, v]) => `<button type="button" data-tab="${k}" class="${k === current ? 'active' : ''}">${v.label}</button>`).join('');
    const panels = Object.entries(STEPS).map(([k, v]) => `<ol class="install-steps ${k === current ? '' : 'hidden'}" data-panel="${k}">${v.steps.map((t) => `<li>${t}</li>`).join('')}</ol>`).join('');
    return modal({
      title: 'Baixe o app da Acolia',
      html: `<p class="muted" style="margin-top:-4px">Grátis, direto pelo site — sem precisar da Play Store ou da App Store. Com o app você recebe as mensagens como notificação.</p>
        <button type="button" class="btn block ${deferredInstall ? '' : 'hidden'}" data-install-now style="margin-bottom:14px">Instalar agora</button>
        <div class="tabs" role="tablist" style="margin-bottom:12px">${tabs}</div>${panels}`,
      actions: [{ label: 'Fechar', class: 'secondary' }],
      onOpen: (dlg) => {
        $$('[data-tab]', dlg).forEach((b) => b.addEventListener('click', () => {
          $$('[data-tab]', dlg).forEach((x) => x.classList.toggle('active', x === b));
          $$('[data-panel]', dlg).forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== b.dataset.tab));
        }));
        $('[data-install-now]', dlg).addEventListener('click', async () => {
          if (!deferredInstall) return;
          deferredInstall.prompt();
          await deferredInstall.userChoice;
          deferredInstall = null;
          dlg.querySelector('.dlg-actions button').click();
        });
      },
    });
  }
  const installApp = installGuide;

  // ---------- Notificações (Web Push) ----------
  function urlB64ToUint8Array(b64) {
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
  }
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  async function registerPush() {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const { publicKey } = await api('/api/push/key');
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(publicKey) });
    }
    await api('/api/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
  }

  // Botão "Ativar notificações"
  async function enableNotifications() {
    if (!pushSupported()) {
      if (platform() === 'ios' && !isStandalone()) {
        return modal({
          title: 'Instale o app primeiro',
          html: '<p>No iPhone, as notificações só funcionam depois de instalar a Acolia na tela de início.</p>',
          actions: [{ label: 'Fechar', class: 'secondary' }, { label: 'Ver como instalar', handler: () => { setTimeout(installGuide, 50); } }],
        });
      }
      return toast('Este navegador não aceita notificações. Tente o Chrome.', 'error');
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      return modal({
        title: 'Notificações bloqueadas',
        html: '<p>Para receber avisos de mensagem, libere as notificações da Acolia nas configurações do navegador ou do celular (toque no cadeado ao lado do endereço do site → Notificações → Permitir) e tente de novo.</p>',
      });
    }
    try {
      await registerPush();
      toast('Notificações ativadas! Você será avisado quando chegar mensagem.');
      $$('[data-push-banner]').forEach((b) => b.remove());
    } catch (e) {
      toast('Não foi possível ativar as notificações agora.', 'error');
      console.error(e);
    }
  }

  // Ao abrir o app/painel: mantém a inscrição em dia ou mostra o convite
  async function setupNotifications(bannerParent) {
    if (!pushSupported()) {
      if (platform() === 'ios' && !isStandalone() && bannerParent) showPushBanner(bannerParent, true);
      return;
    }
    if (Notification.permission === 'granted') { registerPush().catch(() => {}); return; }
    if (Notification.permission === 'default' && bannerParent) showPushBanner(bannerParent, false);
  }
  function showPushBanner(parent, iosInstall) {
    try { if (localStorage.getItem('push-banner-fechado') === '1') return; } catch { /* ignora */ }
    const div = document.createElement('div');
    div.className = 'notice info push-banner';
    div.dataset.pushBanner = '';
    div.innerHTML = `<span class="grow">${iosInstall ? 'Instale o app da Acolia para receber as mensagens como notificação.' : 'Ative as notificações para saber na hora quando chegar mensagem.'}</span>
      <button class="btn sm" type="button" data-act>${iosInstall ? 'Como instalar' : 'Ativar'}</button>
      <button class="icon-btn" type="button" aria-label="Fechar aviso" data-close>✕</button>`;
    $('[data-act]', div).addEventListener('click', () => (iosInstall ? installGuide() : enableNotifications()));
    $('[data-close]', div).addEventListener('click', () => {
      div.remove();
      try { localStorage.setItem('push-banner-fechado', '1'); } catch { /* ignora */ }
    });
    parent.prepend(div);
  }

  // Aviso "Baixe o app" (no topo, com X). Some se fechar ou se o app já estiver instalado.
  function installBanner(parent) {
    if (!parent || isStandalone() || $('[data-install-banner]')) return;
    // Aparece toda vez que a pessoa abre o site (até instalar o app); fechar vale só para esta visita
    try { if (sessionStorage.getItem('install-banner-fechado') === '1') return; } catch { /* ignora */ }
    const div = document.createElement('div');
    div.className = 'notice info push-banner';
    div.dataset.installBanner = '';
    div.innerHTML = `<span class="grow"><b>Baixe o app da Acolia</b> (grátis, pelo próprio site) e receba os lembretes das consultas e as mensagens na hora.</span>
      <button class="btn sm" type="button" data-act>Como baixar</button>
      <button class="icon-btn" type="button" aria-label="Fechar aviso" data-close>✕</button>`;
    $('[data-act]', div).addEventListener('click', installGuide);
    $('[data-close]', div).addEventListener('click', () => { div.remove(); try { sessionStorage.setItem('install-banner-fechado', '1'); } catch { /* ignora */ } });
    window.addEventListener('appinstalled', () => div.remove(), { once: true });
    parent.prepend(div);
  }

  // Ao sair da conta, este aparelho para de receber notificações dessa conta
  async function stopPushOnThisDevice() {
    try {
      if (!pushSupported()) return;
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {});
        await sub.unsubscribe();
      }
    } catch { /* ignora */ }
  }

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  }
  document.addEventListener('DOMContentLoaded', () => {
    if (isStandalone()) $$('[data-install], [data-install-card]').forEach((b) => b.classList.add('hidden'));
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-install]');
    if (b) { e.preventDefault(); installGuide(); }
    const n = e.target.closest('[data-enable-push]');
    if (n) { e.preventDefault(); enableNotifications(); }
  });


  // ---------- Redes sociais (Instagram, TikTok, X, YouTube): no perfil só o ícone com a cor da rede ----------
  const SOCIAL = {
    instagram: { name: 'Instagram', ph: '@seu.usuario ou link do perfil',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.3" cy="6.7" r="1.1" fill="currentColor" stroke="none"/></svg>' },
    tiktok: { name: 'TikTok', ph: '@seu.usuario ou link do perfil',
      svg: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16.6 3c.3 2.3 1.6 3.8 3.9 4v2.7c-1.4.1-2.6-.3-3.9-1.1v5.1c0 6.5-7.1 8.5-9.9 3.9-1.8-3-.7-8.2 5.1-8.4v2.9c-.4.1-.9.2-1.3.3-1.3.4-2 1.3-1.8 2.8.4 2.7 5.3 3.5 4.9-1.8V3h3z"/></svg>' },
    x: { name: 'X', ph: '@seu_usuario ou link do perfil',
      svg: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.8 2.5h3.1l-6.8 7.8 8 10.6h-6.3l-4.9-6.4-5.6 6.4H2.2l7.3-8.3L1.8 2.5h6.4l4.4 5.9 5.2-5.9zm-1.1 16.5h1.7L7.4 4.2H5.5L16.7 19z"/></svg>' },
    youtube: { name: 'YouTube', ph: '@seucanal ou link do canal',
      svg: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="1.5" y="5" width="21" height="14" rx="4.2"/><path d="M10 8.9v6.2l5.3-3.1z" fill="#ff0000"/></svg>' },
  };
  // Botões redondos só com o símbolo (o nome fica para leitor de tela e na dica do mouse)
  function socialLinks(list) {
    if (!list || !list.length) return '';
    return `<div class="social-links">${list.map((s) => `<a class="soc soc-${esc(s.net)}" href="${esc(s.url)}" target="_blank" rel="noopener" aria-label="${esc(s.name)}" title="${esc(s.name)}">${SOCIAL[s.net]?.svg || ''}</a>`).join('')}</div>`;
  }
  // Campos do formulário: cada rede no seu campo (o servidor confere se o link é da rede certa)
  function socialFields(values = {}) {
    return `<div class="social-fields">${Object.entries(SOCIAL).map(([k, s]) => `<label class="soc-field"><span class="soc soc-${k}" aria-hidden="true">${s.svg}</span>
      <input name="${k}" value="${esc(values[k] || '')}" maxlength="200" placeholder="${esc(s.ph)}" aria-label="${esc(s.name)}" autocomplete="off" autocapitalize="none" spellcheck="false"></label>`).join('')}</div>`;
  }

  // ---------- Portais (versão 2.0): Acolia Psi, Nutri e Fisio ----------
  // Um app, um banco e três portais, cada um com a sua logo e a sua cor. O paciente usa os três (escolhe e
  // troca); profissional e clínica ficam no portal da conta. O portal atual vai no cookie acolia_portal
  // (o servidor filtra a vitrine, o feed e as clínicas por ele) e no <html data-portal> (cores do CSS).
  const PORTAL_UI = {
    psi: { key: 'psi', name: 'Saúde mental', short: 'Saúde mental', area: 'Saúde mental', symbol: '/img/logo-simbolo.png', logo: '/img/logo-simbolo.png',
      who: 'Psicólogos, psicanalistas, terapeutas e psiquiatras', proHint: 'Psicólogo, psicanalista, psiquiatra…',
      eyebrow: 'Escuta · Equilíbrio · Evolução', title: 'Saúde mental ao seu alcance.',
      lead: 'Encontre psicólogos, psicanalistas e psiquiatras verificados. Converse pelo chat e faça sua consulta online por vídeo, com sigilo.',
      features: [['shield', 'Profissionais verificados', 'Todo profissional informa o seu registro (CRP, CRM…) e passa por aprovação antes de aparecer.'],
        ['chat', 'Chat direto', 'Tire dúvidas e combine sua consulta direto com o profissional, sem precisar de WhatsApp.'],
        ['video', 'Consulta por vídeo', 'Atendimento online por vídeo ou voz, com privacidade, de onde você estiver.'],
        ['pin', 'Perto de você', 'Escolha um profissional perto de você ou de outro lugar.']] },
    nutri: { key: 'nutri', name: 'Nutrição', short: 'Nutrição', area: 'Nutrição e alimentação', symbol: '/img/logo-simbolo.png', logo: '/img/logo-simbolo.png',
      who: 'Nutricionistas, nutrólogos e alimentação saudável', proHint: 'Nutricionista, nutrólogo, chef saudável…',
      eyebrow: 'Sabor · Equilíbrio · Saúde', title: 'Nutrição para uma vida melhor.',
      lead: 'Encontre nutricionistas e nutrólogos verificados. Converse pelo chat e faça sua consulta online ou presencial.',
      features: [['shield', 'Profissionais verificados', 'Registro no CRN ou CRM informado no cadastro e conferido pela equipe.'],
        ['chat', 'Chat direto', 'Tire dúvidas e combine sua consulta direto com o profissional, sem precisar de WhatsApp.'],
        ['video', 'Online ou presencial', 'Consulta por vídeo de onde você estiver ou no consultório.'],
        ['pin', 'Perto de você', 'Escolha um profissional perto de você ou de outro lugar.']] },
    fisio: { key: 'fisio', name: 'Fisioterapia e movimento', short: 'Fisio', area: 'Movimento e reabilitação', symbol: '/img/logo-simbolo.png', logo: '/img/logo-simbolo.png',
      who: 'Fisioterapia, Pilates, yoga e personal', proHint: 'Fisioterapeuta, Pilates, yoga, personal…',
      eyebrow: 'Movimento · Força · Bem-estar', title: 'Movimento para uma vida melhor.',
      lead: 'Encontre fisioterapeutas, instrutores de Pilates e yoga e personal trainers. Converse pelo chat e marque online ou presencial.',
      features: [['shield', 'Profissionais verificados', 'CREFITO, CREF ou CRM informados no cadastro e conferidos pela equipe.'],
        ['chat', 'Chat direto', 'Tire dúvidas e combine o atendimento direto com o profissional, sem precisar de WhatsApp.'],
        ['video', 'Online ou presencial', 'Atendimento por vídeo ou no consultório e estúdio.'],
        ['pin', 'Perto de você', 'Escolha um profissional perto de você ou de outro lugar.']] },
    // Versão 3.4: médicos e dentistas (só com CRM / CRO). Não existe mais "portal" para quem usa o site:
    // são ÁREAS, todas com a logo oficial da Acolia.
    med: { key: 'med', name: 'Medicina', short: 'Medicina', area: 'Medicina', symbol: '/img/logo-simbolo.png', logo: '/img/logo-simbolo.png',
      who: 'Médicos de todas as especialidades, com CRM', proHint: 'Clínico geral, ortopedista, pediatra…',
      eyebrow: 'Cuidado · Confiança · Saúde', title: 'Cuidado médico ao seu alcance.',
      lead: 'Encontre médicos de todas as especialidades, com CRM conferido. Converse pelo chat e marque online ou presencial.',
      features: [['shield', 'Médicos verificados', 'CRM e carteirinha informados no cadastro e conferidos pela equipe.'],
        ['chat', 'Chat direto', 'Tire dúvidas e combine sua consulta direto com o médico, sem precisar de WhatsApp.'],
        ['video', 'Online ou presencial', 'Teleconsulta por vídeo ou no consultório.'],
        ['pin', 'Perto de você', 'Escolha um médico perto de você ou de outro lugar.']] },
    odonto: { key: 'odonto', name: 'Odontologia', short: 'Odonto', area: 'Odontologia', symbol: '/img/logo-simbolo.png', logo: '/img/logo-simbolo.png',
      who: 'Dentistas de todas as especialidades, com CRO', proHint: 'Dentista, ortodontista, implantodontista…',
      eyebrow: 'Sorriso · Cuidado · Saúde', title: 'Seu sorriso bem cuidado.',
      lead: 'Encontre dentistas de todas as especialidades, com CRO conferido. Converse pelo chat e marque a sua consulta.',
      features: [['shield', 'Dentistas verificados', 'CRO e carteirinha informados no cadastro e conferidos pela equipe.'],
        ['chat', 'Chat direto', 'Tire dúvidas e combine sua consulta direto com o dentista, sem precisar de WhatsApp.'],
        ['video', 'Avaliação online', 'Primeira conversa por vídeo e atendimento no consultório.'],
        ['pin', 'Perto de você', 'Escolha um dentista perto de você ou de outro lugar.']] },
  };
  const PORTAL_KEYS = ['psi', 'nutri', 'fisio', 'med', 'odonto'];
  const validPortal = (k) => PORTAL_KEYS.includes(k);
  function readCookiePortal() { const m = document.cookie.match(/(?:^|;\s*)acolia_portal=([a-z]+)/); return m && validPortal(m[1]) ? m[1] : ''; }
  function storedPortal() { try { return localStorage.getItem('acolia.portal') || ''; } catch { return ''; } }
  // Portal atual (sem escolha ainda: '')
  let curPortal = '';
  function portal() {
    if (validPortal(curPortal)) return curPortal;
    const k = readCookiePortal() || storedPortal();
    return validPortal(k) ? k : '';
  }
  // Portal único (versão 2.2): a logo e as cores são sempre as oficiais da Acolia. Os símbolos de Psi, Nutri
  // e Fisio aparecem só no filtro da vitrine e nas conversas.
  function applyPortal(k) {
    curPortal = validPortal(k) ? k : 'psi';
    delete document.documentElement.dataset.portal;
    $$('.portal-tag').forEach((t) => t.remove());
  }
  // Escolhe o portal (guarda no aparelho e no cookie para o servidor)
  function setPortal(k, { persist = true } = {}) {
    if (!validPortal(k)) return;
    if (persist) {
      try { localStorage.setItem('acolia.portal', k); } catch { /* sem armazenamento */ }
      document.cookie = `acolia_portal=${k}; Path=/; Max-Age=31536000; SameSite=Lax`;
    }
    applyPortal(k);
  }
  // Os portais estão ligados? (o admin pode desligar e o site volta a ser só o Psi)
  let portalsOnP = null;
  function portalsOn() {
    return (portalsOnP ||= fetch('/api/config', { cache: 'no-store' }).then((r) => r.json()).then((c) => c.portals_enabled !== false).catch(() => false));
  }
  // Lista dos 3 portais para escolher. mode 'radio': marca um (cadastro); 'link': cada um é um link.
  function portalPicker(el, { selected = '', onPick = null, href = null, notes = {} } = {}) {
    el.classList.add('portal-pick');
    el.innerHTML = PORTAL_KEYS.map((k) => {
      const u = PORTAL_UI[k];
      const inner = `<span><b>${u.name}</b><small>${esc(notes[k] || `${u.area} · ${u.who}`)}</small></span>
        <span class="po-go" aria-hidden="true">${href ? '›' : `<span class="po-dot"></span>`}</span>`;
      return href ? `<a class="portal-opt" data-k="${k}" href="${esc(href(k))}">${inner}</a>`
        : `<button type="button" class="portal-opt${k === selected ? ' on' : ''}" data-k="${k}" aria-pressed="${k === selected}">${inner}</button>`;
    }).join('');
    if (!href) {
      el.addEventListener('click', (e) => {
        const b = e.target.closest('.portal-opt');
        if (!b) return;
        $$('.portal-opt', el).forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
        onPick?.(b.dataset.k);
      });
    } else if (onPick) {
      el.addEventListener('click', (e) => { const a = e.target.closest('.portal-opt'); if (a) onPick(a.dataset.k); });
    }
  }
  // Na abertura de cada página: aplica a cor e a logo do portal (desligados: tudo como antes)
  (function bootPortal() {
    // Logo e cores oficiais sempre (o servidor ainda marca <html data-portal> nas páginas /psi, /nutri e /fisio:
    // a página lê para já abrir com o filtro, e aqui tira para não mudar a cor)
    const d = document.documentElement.dataset.portal;
    if (validPortal(d)) curPortal = d;
    delete document.documentElement.dataset.portal;
  })();

  // ---------- Versão 3.10: aviso de cookies (discreto, uma vez por aparelho) ----------
  // A Acolia só usa cookies essenciais (entrar na conta e lembrar escolhas): o aviso só informa, com o link da política.
  (function cookieNotice() {
    const KEY = 'acolia.cookies.ok';
    try { if (localStorage.getItem(KEY)) return; } catch { return; }
    if (/^\/(atendimento|offline|atualizando)/.test(location.pathname) || window.self !== window.top) return;
    const show = () => {
      if (document.querySelector('.cookie-note')) return;
      const el = document.createElement('div');
      el.className = 'cookie-note';
      el.setAttribute('role', 'region');
      el.setAttribute('aria-label', 'Aviso de cookies');
      el.innerHTML = '<span>Usamos só cookies essenciais para o site funcionar. <a href="/privacidade#s7">Saiba mais</a></span><button type="button" class="btn sm" data-cookie-ok>Entendi</button>';
      if (document.querySelector('.bottom-nav')) el.classList.add('above-nav');
      document.body.appendChild(el);
      el.querySelector('[data-cookie-ok]').addEventListener('click', () => { try { localStorage.setItem(KEY, '1'); } catch { /* nada */ } el.remove(); });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(show, 900)); else setTimeout(show, 900);
  })();

  window.Acolia = {
    $, $$, esc, api, ICONS, avatar, initials, money, fmtTime, fmtDay, fmtShort, fmtDate, parseDate, toast, modal,
    supportLink, pendingProBox, cpfExistsDialog, confirmDialog, copyText, ufOptions, bindUfCity, citiesOf, UFS, maskCpf, maskPhone, fmtPhone, isValidCpf, formData, shrinkImage, cropPhoto, timeAgo, fitChat,
    handleForm, logout, showBlocked, verifiedBadge, ratingHtml, STAR, pixBox, renewPix, platformPixOn, showNeedsCpf, showNeedsPassword, installBanner, namePicker, pauseNote, pauseWhy, renewBanner, deleteAccountFlow, installApp, installGuide, enableNotifications, setupNotifications, isStandalone,
    SOCIAL, socialLinks, socialFields,
    PORTAL_UI, PORTAL_KEYS, portal, setPortal, applyPortal, portalsOn, portalPicker, paymentRequired, lockUnpaid, loggedHome,
  };
})();
