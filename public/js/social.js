/* Acolia 1.2 — Início estilo Instagram (só para quem tem conta).
   - Stories no topo (foto ou vídeo de até 20 s). Profissional posta; todos que seguem veem e curtem.
   - Feed com as publicações de quem a pessoa segue: primeiro as que ela ainda não viu.
   - Curtir (símbolo da Acolia, fica vermelho), comentar (só texto) e compartilhar (aviãozinho).
   - Sininho com as notificações (seguiu você, curtiu, comentou, curtiu seu story). */
(function () {
  'use strict';
  const { $, $$, esc, api, ICONS, avatar, toast, modal, confirmDialog, timeAgo, shrinkImage } = window.Acolia;
  const ic = (name, s = 22) => ICONS[name].replace('<svg', `<svg style="width:${s}px;height:${s}px"`);
  const MAX_STORY_SECS = 20;

  let ctx = { role: null, me: null, onMessage: null, onOpenProfile: null };
  // Quem é a conta neste aparelho (envios em segundo plano): clínica com "c" na frente para não confundir com profissional
  const meKey = () => (ctx.me?.id ? (ctx.role === 'clinic' ? `c${ctx.me.id}` : ctx.me.id) : null);

  // ---------- Peças ----------
  const likeBtn = (liked, attr) => `<button type="button" class="like-btn ${liked ? 'on' : ''}" ${attr} aria-pressed="${liked}" aria-label="${liked ? 'Descurtir' : 'Curtir'}"><span class="mind" aria-hidden="true"></span></button>`;

  // Selo do perfil oficial (Acolia Brasil)
  const officialBadge = '<span class="official-badge" title="Perfil oficial da Acolia" aria-label="Perfil oficial"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1.5l2.6 1.9 3.2-.1 1 3 2.6 1.9-1 3.1 1 3.1-2.6 1.9-1 3-3.2-.1L12 22.5l-2.6-1.9-3.2.1-1-3-2.6-1.9 1-3.1-1-3.1 2.6-1.9 1-3 3.2.1z"/><path d="M8 12.2l2.7 2.7L16.2 9.4" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';

  function authorLink(a, extra = '') {
    const inner = `${avatar(a.name, a.photo, 'sm')}<span class="who"><b>${esc(a.name)}${a.official ? officialBadge : a.verified ? Acolia.verifiedBadge : ''}</b>${a.subtitle ? `<small>${esc(a.subtitle)}</small>` : ''}${extra}</span>`;
    return a.clinic
      ? `<a class="post-author" href="#" data-open-clinic="${esc(a.clinic)}">${inner}</a>`
      : a.role === 'professional'
      ? `<a class="post-author" href="#" data-open-pro="${a.id}">${inner}</a>`
      : `<span class="post-author">${inner}</span>`;
  }

  // Uma foto, ou carrossel (arrastar para o lado) com as bolinhas e o contador "1/5"
  // Resumo com "Ler mais": textão aparece cortado no feed; tocar em Ler mais abre o texto todo
  const LONG = { text: [300, 6], photo: [180, 4], reel: [90, 2] };
  function isLong(text, kind) {
    const [chars, lines] = LONG[kind] || LONG.photo;
    return text.length > chars || text.split('\n').length > lines;
  }
  const moreBtn = '<button type="button" class="link-btn more-btn" data-more>Ler mais</button>';
  function mediaHtml(p) {
    if (p.kind === 'text') {
      const long = isLong(p.caption || '', 'text');
      return `<div class="text-post font-${esc(p.font || 'padrao')}" data-dbl-like="${p.id}"><div class="tp-body${long ? ' clamp' : ''}" data-clamp>${esc(p.caption || '')}</div>${long ? moreBtn : ''}</div>`;
    }
    // Reel no feed: toca sozinho sem som quando aparece na tela; tocar no vídeo liga/desliga o som
    if (p.kind === 'reel') {
      return `<div class="post-img reel-media" data-dbl-like="${p.id}">
        <video src="${esc(p.video)}" poster="${esc(p.image)}" playsinline muted loop preload="none" data-autoplay data-feed-video></video>
        <button type="button" class="reel-tag" data-reel-open="${p.id}" aria-label="Abrir nos Reels">${ic('reel', 16)} Reels</button>
        <button type="button" class="reel-sound" data-sound aria-label="Ligar ou desligar o som">${ic(feedSound ? 'volume' : 'volumeOff', 18)}</button>
      </div>`;
    }
    const imgs = p.images?.length ? p.images : [p.image];
    const alt = `Publicação de ${esc(p.author.name)}`;
    const asp = p.aspect ? ` data-aspect="${esc(p.aspect)}"` : '';
    if (imgs.length === 1) return `<div class="post-img"${asp} data-dbl-like="${p.id}"><img src="${esc(imgs[0])}" alt="${alt}" loading="lazy"></div>`;
    return `<div class="post-img carousel"${asp} data-dbl-like="${p.id}" data-carousel>
        <div class="car-track" data-track>${imgs.map((src, i) => `<img src="${esc(src)}" alt="${alt} — foto ${i + 1} de ${imgs.length}" loading="lazy">`).join('')}</div>
        <span class="car-count" data-count>1/${imgs.length}</span>
        <button type="button" class="car-arrow prev" data-car="-1" aria-label="Foto anterior" hidden>‹</button>
        <button type="button" class="car-arrow next" data-car="1" aria-label="Próxima foto">›</button>
      </div>
      <div class="car-dots" data-dots>${imgs.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('')}</div>`;
  }

  // Garantia: foto sem formato gravado ganha o formato mais próximo assim que carrega
  // (4:5, 1:1 ou 1,91:1) e aparece recortada pelo centro, nunca gigante
  document.addEventListener('load', (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement)) return;
    const box = img.closest('.post-img');
    if (!box || box.dataset.aspect || box.classList.contains('reel-media') || !img.naturalWidth) return;
    const r = img.naturalWidth / img.naturalHeight;
    box.dataset.aspect = r >= 1.4 ? '1.91:1' : r >= 0.9 ? '1:1' : '4:5';
  }, true);

  // Atualiza bolinhas, contador e setas conforme a pessoa arrasta
  function syncCarousel(car) {
    const track = car.querySelector('[data-track]');
    const n = track.children.length;
    const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    car.querySelector('[data-count]').textContent = `${i + 1}/${n}`;
    car.nextElementSibling?.querySelectorAll('i').forEach((d, k) => d.classList.toggle('on', k === i));
    car.querySelector('.prev').hidden = i === 0;
    car.querySelector('.next').hidden = i === n - 1;
  }
  document.addEventListener('scroll', (e) => {
    const t = e.target;
    if (t instanceof Element && t.matches('[data-track]')) syncCarousel(t.closest('[data-carousel]'));
  }, true);
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-car]');
    if (!b) return;
    const track = b.closest('[data-carousel]').querySelector('[data-track]');
    track.scrollBy({ left: Number(b.dataset.car) * track.clientWidth, behavior: 'smooth' });
  });

  // Ícone de "várias fotos" na grade do perfil
  const multiIcon = '<span class="multi-ic" aria-label="Várias fotos"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 3h11a3 3 0 0 1 3 3v11a1 1 0 0 1-1 1h-1V6a1 1 0 0 0-1-1H6V4a1 1 0 0 1 1-1z"/><rect x="3" y="7" width="13" height="14" rx="2.5"/></svg></span>';
  const reelIcon = `<span class="multi-ic" aria-label="Vídeo">${ICONS.play}</span>`;
  // Texto: quadrinho com o começo do texto, na fonte escolhida
  const textTile = (x) => `<button type="button" class="gallery-item text-tile font-${esc(x.font || 'padrao')}" data-post-open="${x.id}" aria-label="Abrir texto"><span>${esc((x.caption || '').slice(0, 160))}</span></button>`;
  const gridTile = (x) => x.kind === 'text' ? textTile(x) : `<button type="button" class="gallery-item ${x.kind === 'reel' ? 'is-reel' : ''}" data-post-open="${x.id}" aria-label="${x.kind === 'reel' ? 'Abrir vídeo' : `Abrir publicação${x.count > 1 ? ` (${x.count} fotos)` : ''}`}"><img src="${esc(x.thumb || x.image)}" alt="" loading="lazy" decoding="async">${x.kind === 'reel' ? reelIcon : x.count > 1 ? multiIcon : ''}</button>`;

  // ---------- Vídeos: tocam sozinhos quando aparecem na tela ----------
  let feedSound = false; // no feed começam sem som (tocar no vídeo liga)
  let reelSound = true;  // na aba Reels começam com som
  const videoIO = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      const v = en.target;
      if (en.isIntersecting && en.intersectionRatio >= 0.6) {
        v.muted = !feedSound;
        v.play().catch(() => { v.muted = true; v.play().catch(() => {}); });
      } else v.pause();
    });
  }, { threshold: [0, 0.6] }) : null;
  function watchVideos(root) {
    $$('video[data-autoplay]:not([data-watched])', root).forEach((v) => { v.dataset.watched = '1'; videoIO?.observe(v); });
  }
  function syncSoundIcons() {
    $$('[data-feed-video]').forEach((v) => { v.muted = !feedSound; });
    $$('[data-sound]').forEach((b) => { b.innerHTML = ic(feedSound ? 'volume' : 'volumeOff', 18); });
  }

  // Só paciente (ou visitante, que é levado a criar conta) manda mensagem; profissional não manda para profissional
  const canMsg = (p) => !p.mine && !p.author.official && !p.author.clinic && ctx.role !== 'professional' && ctx.role !== 'clinic';
  // A partir de um post: a conversa abre com aquela publicação anexada para enviar junto
  // Botão "Mensagem" num post (paciente): a publicação já vai para o profissional que publicou,
  // aparece o aviso no topo e a pessoa continua vendo o feed/vídeo. A resposta chega no chat (numerozinho).
  const sentPosts = new Set();
  async function sendMessage(proId, postId) {
    if (!postId || ctx.role !== 'patient') {
      if (ctx.onMessage) ctx.onMessage(proId);
      else location.href = `/app#conversar/${proId}`;
      return;
    }
    if (sentPosts.has(postId)) { toast('Mensagem já enviada para este profissional ✓', '', { top: true }); return; }
    sentPosts.add(postId);
    try {
      const c = await api('/api/chat/conversations', { method: 'POST', body: { professional_id: proId } });
      const m = await api(`/api/chat/conversations/${c.id}/messages`, { method: 'POST', body: { kind: 'post', post_id: postId } });
      toast(m.already ? 'Mensagem já enviada para este profissional ✓' : 'Mensagem enviada para este profissional ✓', '', { top: true });
    } catch (e) {
      sentPosts.delete(postId);
      if (e.data?.paused) Acolia.pauseWhy('msg'); // profissional pausou as mensagens: explica o motivo
      else toast(e.message, 'error', { top: true });
    }
  }

  // Seguir / Seguindo no canto da publicação (não aparece na própria publicação — lá fica o ⋮)
  function followChip(p) {
    if (p.follow === 'official') return '<button type="button" class="follow-chip following" data-follow-official>Seguindo</button>';
    if (p.follow !== true && p.follow !== false) return '';
    return `<button type="button" class="follow-chip ${p.follow ? 'following' : ''}" data-follow-pro="${p.author.id}">${p.follow ? 'Seguindo' : 'Seguir'}</button>`;
  }

  function postCard(p) {
    return `<article class="post-card" data-post="${p.id}">
      <header>${authorLink(p.author, `<small class="muted">· ${esc(timeAgo(p.created_at))}</small>`)}
        ${followChip(p)}
        ${p.mine ? `<button type="button" class="icon-btn" data-post-menu="${p.id}" aria-label="Opções">⋮</button>` : ''}</header>
      ${mediaHtml(p)}
      <div class="post-actions">
        ${likeBtn(p.liked, `data-like="${p.id}"`)}
        <button type="button" class="icon-btn" data-comments="${p.id}" aria-label="Comentários">${ic('comment')}<span class="cnt" data-ccount="${p.id}">${p.comments || ''}</span></button>
        <button type="button" class="icon-btn" data-share="${p.id}" aria-label="Compartilhar">${ic('plane')}</button>
        ${p.mine ? `<button type="button" class="icon-btn to-story" data-to-story="${p.id}" aria-label="Colocar no meu story" title="Colocar no meu story">${ic('storyAdd')}</button>` : ''}
        ${canMsg(p) ? `<button type="button" class="msg-pill" data-msg-pro="${p.author.id}" data-msg-post="${p.id}" title="Enviar mensagem sobre esta publicação">${ic('send', 16)} Mensagem</button>` : ''}
      </div>
      ${p.likes ? `<div class="post-likes" data-lcount="${p.id}">${p.likes} ${p.likes === 1 ? 'curtida' : 'curtidas'}</div>` : `<div class="post-likes" data-lcount="${p.id}"></div>`}
      ${p.caption && p.kind !== 'text' ? (() => {
        const long = isLong(p.caption, p.kind === 'reel' ? 'reel' : 'photo');
        return `<div class="post-caption-wrap"><p class="post-caption${long ? ` clamp clamp-${p.kind === 'reel' ? 2 : 4}` : ''}" data-clamp><b>${esc(p.author.name)}</b> ${esc(p.caption)}</p>${long ? moreBtn : ''}</div>`;
      })() : ''}
    </article>`;
  }

  function updateLikes(root, p) {
    $$(`[data-like="${p.id}"]`, root).forEach((b) => { b.classList.toggle('on', p.liked); b.setAttribute('aria-pressed', String(p.liked)); });
    $$(`[data-lcount="${p.id}"]`, root).forEach((el) => { el.textContent = p.likes ? `${p.likes} ${p.likes === 1 ? 'curtida' : 'curtidas'}` : ''; });
    $$(`[data-lnum="${p.id}"]`, root).forEach((el) => { el.textContent = p.likes || ''; });
  }

  // ---------- Ações (curtir, comentar, compartilhar, apagar) ----------
  async function toggleLike(id, btn) {
    const on = btn.classList.contains('on');
    btn.classList.toggle('on', !on); // responde na hora
    if (!on) { btn.classList.remove('pop'); void btn.offsetWidth; btn.classList.add('pop'); }
    try {
      const p = await api(`/api/social/posts/${id}/like`, { method: on ? 'DELETE' : 'POST' });
      updateLikes(document, p);
    } catch (e) { btn.classList.toggle('on', on); toast(e.message, 'error'); }
  }

  async function share(id) {
    const url = `${location.origin}/p/${id}`;
    const text = 'Veja esta publicação na Acolia:';
    if (navigator.share) {
      try { await navigator.share({ title: 'Acolia', text, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`, '_blank', 'noopener');
  }

  // Versão 1.1.2: o servidor diz em quem dá para tocar — perfil de profissional (can_open_profile) ou,
  // para o dono da publicação, a conversa com o paciente que comentou (can_message)
  function commentHtml(c) {
    const link = c.can_open_profile ? (c.author.clinic ? `data-open-clinic="${esc(c.author.clinic)}"` : `data-open-pro="${c.author.id}"`) : c.can_message ? `data-msg-patient="${c.id}" title="Mandar mensagem para ${esc(c.author.name)}"` : '';
    const wrap = (inner) => (link ? `<a href="#" ${link}>${inner}</a>` : inner);
    return `<li class="comment" data-comment="${c.id}">
      ${wrap(avatar(c.author.name, c.author.photo, 'sm'))}
      <div class="grow">
        <div class="c-head">${wrap(`<b>${esc(c.author.name)}</b>`)}
          ${c.author.subtitle ? `<small class="muted">${esc(c.author.subtitle)}</small>` : ''}
          ${c.can_message ? `<a href="#" class="c-msg" data-msg-patient="${c.id}">${ic('chat', 14)} Mensagem</a>` : ''}</div>
        <div class="c-body">${esc(c.body)}</div>
        <small class="muted">${esc(timeAgo(c.created_at))}</small>
      </div>
      ${c.can_delete ? `<button type="button" class="icon-btn" data-del-comment="${c.id}" aria-label="Apagar comentário" title="Apagar">${ic('trash', 18)}</button>` : ''}
    </li>`;
  }

  async function openComments(postId) {
    let items = [];
    try { items = (await api(`/api/social/posts/${postId}/comments`)).items; } catch (e) { toast(e.message, 'error'); return; }
    const setCount = () => $$(`[data-ccount="${postId}"]`).forEach((el) => { el.textContent = items.length || ''; });
    await modal({
      title: 'Comentários',
      html: `<ul class="comments" data-list>${items.length ? items.map(commentHtml).join('') : '<li class="muted small" data-empty>Seja o primeiro a comentar.</li>'}</ul>
        <form class="comment-form" data-form><input maxlength="500" placeholder="Escreva um comentário…" aria-label="Comentário" required>
          <button class="btn sm" type="submit" aria-label="Publicar comentário">${ic('send', 18)}</button></form>`,
      actions: [],
      onOpen: (dlg) => {
        dlg.classList.add('sheet');
        const list = $('[data-list]', dlg);
        $('[data-form]', dlg).addEventListener('submit', async (e) => {
          e.preventDefault();
          const input = $('input', e.target);
          const body = input.value.trim();
          if (!body) return;
          input.value = '';
          try {
            const c = await api(`/api/social/posts/${postId}/comments`, { method: 'POST', body: { body } });
            items.push(c);
            $('[data-empty]', list)?.remove();
            list.insertAdjacentHTML('beforeend', commentHtml(c));
            list.lastElementChild.scrollIntoView({ block: 'nearest' });
            setCount();
          } catch (ex) { input.value = body; toast(ex.message, 'error'); }
        });
        list.addEventListener('click', async (e) => {
          const b = e.target.closest('[data-del-comment]');
          if (b) {
            if (!await confirmDialog('Apagar este comentário?', { okLabel: 'Apagar', danger: true, title: 'Apagar comentário' })) return;
            try {
              await api(`/api/social/comments/${b.dataset.delComment}`, { method: 'DELETE' });
              items = items.filter((c) => c.id !== Number(b.dataset.delComment));
              b.closest('li').remove();
              setCount();
            } catch (ex) { toast(ex.message, 'error'); }
            return;
          }
          const pro = e.target.closest('[data-open-pro]');
          if (pro) { e.preventDefault(); dlg.close(); dlg.remove(); openProfile(Number(pro.dataset.openPro)); return; }
          const cl = e.target.closest('[data-open-clinic]');
          if (cl) { e.preventDefault(); dlg.close(); dlg.remove(); openClinicProfile(cl.dataset.openClinic); return; }
          const mp = e.target.closest('[data-msg-patient]');
          if (mp) {
            e.preventDefault();
            try {
              const conv = await api('/api/chat/conversations', { method: 'POST', body: { comment_id: Number(mp.dataset.msgPatient) } });
              dlg.close(); dlg.remove();
              await closeOverlays();
              if (location.pathname === '/painel') location.hash = `conversas/${conv.id}`;
              else location.href = `/painel#conversas/${conv.id}`;
            } catch (ex) { toast(ex.message, 'error'); }
          }
        });
      },
    });
  }

  // Fecha publicação aberta e Reels antes de ir para a conversa
  async function closeOverlays() {
    $$('dialog[open]').forEach((d) => { try { d.close(); } catch { /* já fechado */ } d.remove(); });
    const rv = $('.reels-view');
    if (rv) {
      $$('video', rv).forEach((v) => v.pause());
      $('[data-rv-close]', rv)?.click();
      await new Promise((ok) => setTimeout(ok, 350));
    }
  }

  // Perfil de clínica (publicação ou comentário de clínica)
  function openClinicProfile(key) {
    if (window.AcoliaClinics) AcoliaClinics.openByKey(key);
    else location.href = /^\d+$/.test(String(key)) ? `/clinica-perfil.html?id=${key}` : `/${key}`;
  }

  function openProfile(id) {
    if (ctx.onOpenProfile) ctx.onOpenProfile(id);
    else location.href = `/profissional.html?id=${id}`;
  }

  // Aviso antes de publicar (foto, reel, texto ou story): a Acolia é só da área da mente / saúde mental.
  // "Estou ciente" publica; o X (Cancelar publicação) desiste. O perfil oficial da Acolia (admin) não vê.
  async function contentPledge(official = false) {
    if (official) return true;
    const ok = await modal({
      title: 'Antes de publicar',
      // Portais (versão 2.0): o texto fala da área do portal (Psi: mente; Nutri: alimentação; Fisio: movimento)
      html: (() => {
        const k = document.documentElement.dataset.portal;
        const area = { nutri: 'da nutrição, da alimentação e da saúde', fisio: 'do movimento, da reabilitação e da saúde', med: 'da medicina e da saúde', odonto: 'da odontologia e da saúde bucal' }[k];
        const name = 'A Acolia';
        return area ? `<p style="margin-top:0">${name} é um portal <b>só da área ${area}</b>.</p>
        <p>Publique apenas conteúdos dessa área. <b>Não é permitido</b> fazer propaganda de outros produtos, serviços ou assuntos fora dela, nem prometer resultados.</p>`
          : `<p style="margin-top:0">A Acolia é uma plataforma <b>só da área da mente e da saúde mental</b>.</p>
        <p>Publique apenas conteúdos dessa área. <b>Não é permitido</b> fazer propaganda de outros produtos, serviços ou assuntos que não sejam de saúde mental.</p>`;
      })() + `
        <p class="small muted" style="margin-bottom:0">Conteúdo fora do tema pode ser removido pela administração.</p>`,
      actions: [{ label: '✕ Cancelar publicação', value: false, class: 'secondary' }, { label: 'Estou ciente', value: true }],
    });
    if (!ok) toast('Publicação cancelada.');
    return ok === true;
  }

  // Só o dono: coloca a publicação no próprio story (quem vê o story toca e abre a publicação)
  async function postToStory(id, btn) {
    if (!await contentPledge()) return;
    btn.disabled = true;
    try {
      await api(`/api/social/posts/${id}/story`, { method: 'POST' });
      toast('Publicação adicionada ao seu story!');
      window.dispatchEvent(new Event('acolia:stories'));
    } catch (e) { toast(e.message, 'error'); }
    btn.disabled = false;
  }

  async function deletePost(id, root) {
    if (!await confirmDialog('Apagar esta publicação? Ela some do seu perfil e do feed.', { okLabel: 'Apagar', danger: true, title: 'Apagar publicação' })) return false;
    try {
      await api(`/api/social/posts/${id}`, { method: 'DELETE' });
      $$(`[data-post="${id}"]`, root || document).forEach((el) => el.remove());
      toast('Publicação apagada');
      return true;
    } catch (e) { toast(e.message, 'error'); return false; }
  }

  // Botão "Seguir" em cima da publicação de quem a pessoa ainda não segue
  async function followFromPost(btn) {
    const id = Number(btn.dataset.followPro);
    const on = btn.classList.contains('following');
    const all = $$(`[data-follow-pro="${id}"]`);
    all.forEach((b) => { b.disabled = true; });
    try {
      const r = await api(`/api/social/follow/${id}`, { method: on ? 'DELETE' : 'POST' });
      all.forEach((b) => { b.classList.toggle('following', r.following); b.textContent = r.following ? 'Seguindo' : 'Seguir'; });
      toast(r.following ? 'Agora você segue este profissional' : 'Você deixou de seguir este profissional');
      window.dispatchEvent(new Event('acolia:follow-changed'));
    } catch (e) { toast(e.message, 'error'); }
    all.forEach((b) => { b.disabled = false; });
  }

  // Um único "ouvinte" de cliques para feed, publicação aberta e perfil
  function bindActions(root) {
    if (root._socialBound) return;
    root._socialBound = true;
    watchVideos(root);
    if ('MutationObserver' in window) new MutationObserver(() => watchVideos(root)).observe(root, { childList: true, subtree: true });
    root.addEventListener('click', (e) => {
      const like = e.target.closest('[data-like]');
      const com = e.target.closest('[data-comments]');
      // Sem conta: vê a publicação e compartilha, mas curtir e comentar pedem conta
      if (ctx.anon && (like || com)) return ctx.onNeedAccount?.();
      if (like) return toggleLike(Number(like.dataset.like), like);
      if (com) return openComments(Number(com.dataset.comments));
      const sh = e.target.closest('[data-share]');
      if (sh) return share(Number(sh.dataset.share));
      const msg = e.target.closest('[data-msg-pro]');
      if (msg) return ctx.anon ? ctx.onNeedAccount?.() : sendMessage(Number(msg.dataset.msgPro), Number(msg.dataset.msgPost) || null);
      const ro = e.target.closest('[data-reel-open]');
      if (ro) return openPost(Number(ro.dataset.reelOpen));
      if (e.target.closest('[data-sound]') || e.target.closest('[data-feed-video]')) {
        feedSound = !feedSound;
        syncSoundIcons();
        const v = e.target.closest('.reel-media')?.querySelector('video');
        if (v && v.paused) v.play().catch(() => {});
        return;
      }
      const fol = e.target.closest('[data-follow-pro]');
      if (fol) return ctx.anon ? ctx.onNeedAccount?.() : followFromPost(fol);
      if (e.target.closest('[data-follow-official]')) return toast('Todos seguem a Acolia Brasil ');
      const cl = e.target.closest('[data-open-clinic]');
      if (cl) { e.preventDefault(); return openClinicProfile(cl.dataset.openClinic); }
      const pro = e.target.closest('[data-open-pro]');
      if (pro) { e.preventDefault(); return openProfile(Number(pro.dataset.openPro)); }
      const menu = e.target.closest('[data-post-menu]');
      if (menu) return deletePost(Number(menu.dataset.postMenu), root);
      const ts = e.target.closest('[data-to-story]');
      if (ts) return postToStory(Number(ts.dataset.toStory), ts);
    });
    // Toque duplo na foto curte (como no Instagram)
    root.addEventListener('dblclick', (e) => {
      const img = e.target.closest('[data-dbl-like]');
      if (!img) return;
      if (ctx.anon) return ctx.onNeedAccount?.();
      const btn = $(`[data-like="${img.dataset.dblLike}"]`, img.closest('.post-card, .rv-slide'));
      if (btn && !btn.classList.contains('on')) toggleLike(Number(img.dataset.dblLike), btn);
    });
  }

  // Publicação aberta (a partir da grade do perfil ou de uma notificação)
  async function openPost(id) {
    let p;
    try { p = await api(`/api/social/posts/${id}`); } catch (e) { toast(e.message, 'error'); return; }
    if (p.kind === 'reel' && !p.locked) return openReels({ start: p });
    await modal({
      html: postCard(p),
      actions: [],
      onOpen: (dlg) => {
        dlg.classList.add('post-dialog');
        bindActions(dlg);
        dlg.addEventListener('click', (e) => {
          if (e.target.closest('[data-open-pro], [data-open-clinic]')) { dlg.close(); dlg.remove(); }
        }, true);
      },
    });
  }

  // ---------- Nova publicação (profissional) ----------
  // Uma publicação com 1 a 10 fotos (carrossel) e uma descrição para todas
  const MAX_PHOTOS = 10;
  // ---------- Formatos das fotos do feed ----------
  // Todas as fotos de uma publicação saem no mesmo formato, com 1080 px de largura:
  //   Retrato 4:5 → 1080 × 1350 (recomendado, ocupa mais a tela) · Quadrado 1:1 → 1080 × 1080 ·
  //   Paisagem 1,91:1 → 1080 × 566. Foto maior/diferente é recortada sozinha (pelo centro) e a
  //   pessoa pode arrastar e dar zoom para escolher o recorte. Foto pequena demais não é esticada:
  //   fica no meio com faixas pretas.
  const FORMATS = {
    '4:5': { w: 1080, h: 1350, label: 'Retrato', hint: '1080 × 1350' },
    '1:1': { w: 1080, h: 1080, label: 'Quadrado', hint: '1080 × 1080' },
    '1.91:1': { w: 1080, h: 566, label: 'Paisagem', hint: '1080 × 566' },
  };
  const bestFormat = (w, h) => { const r = w / h; return r >= 1.4 ? '1.91:1' : r >= 0.9 ? '1:1' : '4:5'; };
  function loadImg(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = URL.createObjectURL(file);
    });
  }
  // Escala "cobrir" (sem faixas) e "caber" (foto inteira, com faixas) para o formato
  const scales = (img, f) => {
    const cover = Math.max(f.w / img.naturalWidth, f.h / img.naturalHeight);
    const fit = Math.min(f.w / img.naturalWidth, f.h / img.naturalHeight);
    // Menor tamanho permitido: a foto inteira; se ela for muito pequena, no máximo 2× o original
    return { cover, fit, min: cover > 2 ? Math.min(fit, 2) : fit };
  };
  function defaultCrop(img, f) {
    const { cover, min } = scales(img, f);
    // Foto muito pequena: não estica (fica borrada) — 2× no máximo e o resto em preto
    const zoom = cover > 2 ? min / cover : 1;
    return { zoom, cx: 0.5, cy: 0.5 };
  }
  function clampCrop(img, f, c) {
    const { cover, min } = scales(img, f);
    c.zoom = Math.min(3, Math.max(min / cover, c.zoom));
    const s = cover * c.zoom;
    const w = img.naturalWidth * s;
    const h = img.naturalHeight * s;
    const hw = f.w / (2 * w);
    const hh = f.h / (2 * h);
    c.cx = w <= f.w ? 0.5 : Math.min(1 - hw, Math.max(hw, c.cx));
    c.cy = h <= f.h ? 0.5 : Math.min(1 - hh, Math.max(hh, c.cy));
    return c;
  }
  // Posição/tamanho da foto dentro de um quadro de largura W (em px)
  function placement(img, f, c, W) {
    const k = W / f.w;
    const s = scales(img, f).cover * c.zoom * k;
    const w = img.naturalWidth * s;
    const h = img.naturalHeight * s;
    return { x: W / 2 - c.cx * w, y: (f.h * k) / 2 - c.cy * h, w, h };
  }
  async function renderCropped(img, f, c) {
    const cv = document.createElement('canvas');
    cv.width = f.w; cv.height = f.h;
    const g = cv.getContext('2d');
    g.fillStyle = '#000';
    g.fillRect(0, 0, f.w, f.h);
    g.imageSmoothingQuality = 'high';
    const p = placement(img, f, c, f.w);
    g.drawImage(img, p.x, p.y, p.w, p.h);
    const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.88));
    return new File([blob], 'foto.jpg', { type: 'image/jpeg' });
  }

  // Aviso do limite: "Você tem 15 de 15 publicações de fotos — ao publicar, a mais antiga sai"
  async function limitNote(el, kind) {
    try {
      const l = (await api('/api/social/limits'))[kind];
      if (!l || !l.max) { el.classList.add('hidden'); return; } // sem limite: não aparece nenhum aviso
      const word = kind === 'reel' ? ['vídeo', 'vídeos'] : ['publicação de fotos', 'publicações de fotos'];
      el.innerHTML = l.used >= l.max
        ? `${ic('image', 14)} Você já tem <b>${l.used} de ${l.max}</b> ${word[1]}. Ao publicar, ${kind === 'reel' ? 'o vídeo mais antigo é apagado' : 'a publicação mais antiga é apagada'} para ${kind === 'reel' ? 'este entrar' : 'esta entrar'}.`
        : `Você pode ter até <b>${l.max}</b> ${word[1]} (tem ${l.used}). Depois disso, ${kind === 'reel' ? 'o mais antigo sai' : 'a mais antiga sai'} para ${kind === 'reel' ? 'o novo entrar' : 'a nova entrar'}.`;
      el.classList.toggle('full', l.used >= l.max);
      el.classList.remove('hidden');
    } catch { /* sem aviso */ }
  }

  async function newPost(onDone, { base = '/api/social/posts', title = 'Nova publicação' } = {}) {
    let items = []; // { file, img, crop }
    let format = null;
    let cur = 0;
    await modal({
      title,
      html: `<p class="limit-note hidden" data-limit-note></p>
        <label class="pick-media" data-pick><input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden data-file>
          <span data-empty-pick>${ic('image', 40)}<b>Escolher fotos</b><small class="muted">Até ${MAX_PHOTOS} fotos numa publicação</small></span></label>
        <p class="fmt-help muted small" data-fmt-help>Formatos: <b>Retrato 4:5</b> (1080 × 1350, recomendado) · <b>Quadrado 1:1</b> (1080 × 1080) · <b>Paisagem 1,91:1</b> (1080 × 566). Foto diferente é recortada sozinha — você pode ajustar.</p>
        <div class="crop-area hidden" data-crop-area>
          <div class="fmt-pick" role="radiogroup" aria-label="Formato das fotos">${Object.entries(FORMATS).map(([k, f]) => `
            <button type="button" role="radio" data-fmt="${k}"><span class="fmt-box" style="aspect-ratio:${f.w}/${f.h}"></span><b>${f.label}</b><small>${k.replace('.', ',')}</small></button>`).join('')}</div>
          <div class="crop-frame" data-frame><img alt="" data-crop-img draggable="false"></div>
          <div class="crop-tools"><span class="muted small">${ic('image', 16)} Arraste para ajustar</span>
            <label class="crop-zoom">Zoom <input type="range" min="0" max="100" value="0" data-zoom aria-label="Zoom da foto"></label></div>
          <small class="muted" data-fmt-size></small>
        </div>
        <div class="pick-strip hidden" data-strip></div>
        <div class="field" style="margin-top:12px"><label for="cap">Descrição (opcional)</label><textarea id="cap" rows="3" placeholder="Escreva algo sobre esta publicação…" data-cap></textarea></div>`,
      actions: [{ label: 'Cancelar', value: null, class: 'secondary' }, {
        label: 'Publicar',
        handler: async (dlg) => {
          if (!items.length) { toast('Escolha pelo menos uma foto.', 'error'); return false; }
          if (!await contentPledge(base !== '/api/social/posts')) return true; // cancelou: fecha sem publicar
          const btn = $$('.dlg-actions .btn', dlg).at(-1);
          btn.disabled = true;
          btn.textContent = 'Preparando…';
          const f = FORMATS[format];
          const files = [];
          for (const it of items) files.push(await renderCropped(it.img, f, it.crop));
          Uploads.add({ type: 'photos', label: 'Publicação', files, aspect: format, caption: $('[data-cap]', dlg).value, base: base === '/api/social/posts' ? null : base, onDone });
          return true;
        },
      }],
      onOpen: (dlg) => {
        charCount($('[data-cap]', dlg), CAPTION_MAX);
        if (base === '/api/social/posts') limitNote($('[data-limit-note]', dlg), 'photo');
        const strip = $('[data-strip]', dlg);
        const frame = $('[data-frame]', dlg);
        const cimg = $('[data-crop-img]', dlg);
        const zoom = $('[data-zoom]', dlg);
        // Zoom: 0 = foto inteira (com faixas se precisar) … 100 = 3× o recorte
        const zoomRange = (it) => { const { cover, min } = scales(it.img, FORMATS[format]); return { min: Math.min(1, min / cover), max: 3 }; };
        const toSlider = (it) => { const r = zoomRange(it); return Math.round(((it.crop.zoom - r.min) / (r.max - r.min)) * 100); };
        const fromSlider = (it, v) => { const r = zoomRange(it); return r.min + (v / 100) * (r.max - r.min); };
        function drawCrop() {
          const it = items[cur];
          if (!it) return;
          const f = FORMATS[format];
          frame.style.aspectRatio = `${f.w} / ${f.h}`;
          frame.style.setProperty('--ar', String(f.w / f.h));
          const W = frame.clientWidth || 300;
          const p = placement(it.img, f, it.crop, W);
          cimg.src = it.img.src;
          Object.assign(cimg.style, { left: `${p.x}px`, top: `${p.y}px`, width: `${p.w}px`, height: `${p.h}px` });
          zoom.value = String(toSlider(it));
          $$('[data-fmt]', dlg).forEach((b) => { b.classList.toggle('active', b.dataset.fmt === format); b.setAttribute('aria-checked', String(b.dataset.fmt === format)); });
          $('[data-fmt-size]', dlg).textContent = `${FORMATS[format].label} ${format.replace('.', ',')} — sai em ${FORMATS[format].hint} px${items.length > 1 ? ` · todas as ${items.length} fotos no mesmo formato` : ''}`;
        }
        function thumbs() {
          const f = FORMATS[format];
          strip.innerHTML = items.map((it, i) => `<div class="pick-thumb ${i === cur ? 'current' : ''}" data-sel="${i}" style="aspect-ratio:${f.w}/${f.h}">
            <canvas data-th="${i}"></canvas><span class="n">${i + 1}</span>
            <button type="button" data-rm="${i}" aria-label="Tirar foto ${i + 1}">${ic('close', 14)}</button></div>`).join('');
          items.forEach((it, i) => {
            const cv = $(`[data-th="${i}"]`, strip);
            const W = 160;
            cv.width = W; cv.height = Math.round((W * f.h) / f.w);
            const g = cv.getContext('2d');
            g.fillStyle = '#000'; g.fillRect(0, 0, cv.width, cv.height);
            const pl = placement(it.img, f, it.crop, W);
            g.drawImage(it.img, pl.x, pl.y, pl.w, pl.h);
          });
        }
        function render() {
          const n = items.length;
          strip.classList.toggle('hidden', !n);
          $('[data-crop-area]', dlg).classList.toggle('hidden', !n);
          $('[data-fmt-help]', dlg).classList.toggle('hidden', n > 0); // com fotos, o tamanho aparece embaixo do recorte
          $('[data-empty-pick]', dlg).innerHTML = n
            ? `${ic('plus', 28)}<b>Adicionar mais fotos</b><small class="muted">${n} de ${MAX_PHOTOS}</small>`
            : `${ic('image', 40)}<b>Escolher fotos</b><small class="muted">Até ${MAX_PHOTOS} fotos numa publicação</small>`;
          $('[data-pick]', dlg).classList.toggle('compact', n > 0);
          $('[data-pick]', dlg).classList.toggle('hidden', n >= MAX_PHOTOS);
          if (!n) return;
          cur = Math.min(cur, n - 1);
          drawCrop();
          thumbs();
        }
        function setFormat(k) {
          format = k;
          items.forEach((it) => { it.crop = clampCrop(it.img, FORMATS[k], defaultCrop(it.img, FORMATS[k])); });
          render();
        }
        $('[data-file]', dlg).addEventListener('change', async (e) => {
          const picked = [...e.target.files];
          e.target.value = '';
          if (items.length + picked.length > MAX_PHOTOS) toast(`No máximo ${MAX_PHOTOS} fotos por publicação.`, 'error');
          for (const file of picked.slice(0, MAX_PHOTOS - items.length)) {
            try {
              const img = await loadImg(file);
              if (!format) format = bestFormat(img.naturalWidth, img.naturalHeight); // a 1ª foto escolhe o formato
              items.push({ file, img, crop: clampCrop(img, FORMATS[format], defaultCrop(img, FORMATS[format])) });
            } catch { toast('Não foi possível abrir uma das fotos.', 'error'); }
          }
          render();
        });
        $$('[data-fmt]', dlg).forEach((b) => b.addEventListener('click', () => setFormat(b.dataset.fmt)));
        strip.addEventListener('click', (e) => {
          const rm = e.target.closest('[data-rm]');
          if (rm) { items.splice(Number(rm.dataset.rm), 1); if (!items.length) format = null; render(); return; }
          const sel = e.target.closest('[data-sel]');
          if (sel) { cur = Number(sel.dataset.sel); render(); }
        });
        zoom.addEventListener('input', () => {
          const it = items[cur];
          if (!it) return;
          it.crop.zoom = fromSlider(it, Number(zoom.value));
          clampCrop(it.img, FORMATS[format], it.crop);
          drawCrop();
        });
        zoom.addEventListener('change', thumbs);
        // Arrastar a foto dentro do quadro
        let drag = null;
        frame.addEventListener('pointerdown', (e) => {
          const it = items[cur];
          if (!it) return;
          frame.setPointerCapture(e.pointerId);
          drag = { x: e.clientX, y: e.clientY, cx: it.crop.cx, cy: it.crop.cy };
        });
        frame.addEventListener('pointermove', (e) => {
          if (!drag) return;
          const it = items[cur];
          const p = placement(it.img, FORMATS[format], it.crop, frame.clientWidth);
          it.crop.cx = drag.cx - (e.clientX - drag.x) / p.w;
          it.crop.cy = drag.cy - (e.clientY - drag.y) / p.h;
          clampCrop(it.img, FORMATS[format], it.crop);
          drawCrop();
        });
        const endDrag = () => { if (drag) { drag = null; thumbs(); } };
        frame.addEventListener('pointerup', endDrag);
        frame.addEventListener('pointercancel', endDrag);
      },
    });
  }


  // Cruz do Início: publicar fotos, reel ou texto (story sai das publicações, pela estrela +)
  function createMenu(onPost, onReel, onText) {
    modal({
      title: 'Criar',
      html: `<div class="create-menu">
        <button type="button" data-v="post">${ic('image', 30)}<b>Publicar fotos</b><small>No feed e no seu perfil (até ${MAX_PHOTOS} fotos)</small></button>
        <button type="button" data-v="text">${ic('text', 30)}<b>Publicar texto</b><small>Reflexões, dicas e avisos — escolha entre 4 fontes</small></button>
        </div>
        <p class="small muted" style="margin:12px 4px 0">Para colocar no seu story, toque na estrela ${ic('storyAdd', 16)} em uma publicação sua (foto ou texto). O story some em 24 h.</p>`,
      actions: [],
      onOpen: (dlg) => {
        dlg.classList.add('sheet');
        $$('[data-v]', dlg).forEach((b) => b.addEventListener('click', () => {
          dlg.close();
          dlg.remove();
          if (b.dataset.v === 'post') onPost(); else if (b.dataset.v === 'reel') onReel?.(); else if (b.dataset.v === 'text') onText?.();
        }));
      },
    });
  }

  // ---------- Stories ----------
  const SEEN_KEY = 'acolia-stories-vistos';
  const seenSet = () => { try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]')); } catch { return new Set(); } };
  function markSeen(id) {
    try { const s = seenSet(); s.add(id); localStorage.setItem(SEEN_KEY, JSON.stringify([...s].slice(-500))); } catch { /* ignora */ }
  }

  // Visualizador em tela cheia: barrinhas de progresso, toque à direita/esquerda para avançar/voltar
  function openStories(groups, gi, onClose) {
    let g = gi;
    let i = 0;
    let timer = null;
    const el = document.createElement('div');
    el.className = 'story-viewer';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Stories');
    document.body.appendChild(el);
    document.body.style.overflow = 'hidden';
    const first = groups[g].items.findIndex((s) => !seenSet().has(s.id));
    i = first >= 0 ? first : 0;

    const close = () => { clearTimeout(timer); el.remove(); document.body.style.overflow = ''; onClose?.(); };
    const next = () => { clearTimeout(timer); if (i < groups[g].items.length - 1) i++; else if (g < groups.length - 1) { g++; i = 0; } else return close(); show(); };
    const prev = () => { clearTimeout(timer); if (i > 0) i--; else if (g > 0) { g--; i = groups[g].items.length - 1; } show(); };

    function show() {
      const grp = groups[g];
      const s = grp.items[i];
      markSeen(s.id);
      const pro = grp.professional;
      el.innerHTML = `
        <div class="sv-bars">${grp.items.map((_, k) => `<i class="${k < i ? 'done' : ''}"><b></b></i>`).join('')}</div>
        <div class="sv-head">${avatar(pro.name, pro.photo, 'sm')}<b>${esc(pro.name)}</b><small>${esc(timeAgo(s.created_at))}</small>
          <button type="button" class="sv-close" aria-label="Fechar">${ic('close', 26)}</button></div>
        <div class="sv-media">${s.kind === 'post' && s.post && s.post.kind === 'text'
          ? `<div class="sv-post sv-post-textbg">
              <button type="button" class="sv-post-card" data-sv-open-post="${s.post.id}" aria-label="Abrir publicação">
                <span class="sv-post-head">${avatar(pro.name, pro.photo, 'sm')}<b>${esc(pro.name)}</b></span>
                <span class="sv-post-text text-post font-${esc(s.post.font || 'padrao')}">${esc(s.post.caption.slice(0, 420))}${s.post.caption.length > 420 ? '…' : ''}</span>
              </button>
              <span class="sv-post-hint">Toque no texto para ler inteiro</span></div>`
          : s.kind === 'post' && s.post
          ? `<div class="sv-post" style="--bg:url('${esc(s.post.image)}')">
              <button type="button" class="sv-post-card" data-sv-open-post="${s.post.id}" aria-label="Abrir publicação">
                <span class="sv-post-head">${avatar(pro.name, pro.photo, 'sm')}<b>${esc(pro.name)}</b></span>
                <span class="sv-post-img"><img src="${esc(s.post.image)}" alt="Publicação de ${esc(pro.name)}">${s.post.count > 1 ? `<span class="car-count">1/${s.post.count}</span>` : ''}</span>
                ${s.post.caption ? `<span class="sv-post-cap">${esc(s.post.caption.slice(0, 120))}${s.post.caption.length > 120 ? '…' : ''}</span>` : ''}
              </button>
              <span class="sv-post-hint">Toque na publicação para abrir</span></div>`
          : s.kind === 'video'
            ? `<video src="${esc(s.media)}" playsinline autoplay></video>`
            : `<img src="${esc(s.media)}" alt="Story de ${esc(pro.name)}">`}</div>
        <button type="button" class="sv-nav prev" aria-label="Anterior"></button>
        <button type="button" class="sv-nav next" aria-label="Próximo"></button>
        <div class="sv-foot">
          ${grp.mine
            ? `<span class="sv-likes">${likeBtn(false, 'disabled')} ${s.likes || 0} ${s.likes === 1 ? 'curtida' : 'curtidas'}</span>
               <button type="button" class="btn sm secondary" data-sv-del>${ic('trash', 16)} Apagar</button>`
            : `${likeBtn(s.liked, 'data-sv-like')}
               ${ctx.role === 'patient' ? `<button type="button" class="btn sm" data-sv-msg>${ic('chat', 18)} Enviar mensagem</button>` : ''}`}
        </div>`;
      const bar = $$('.sv-bars i', el)[i].querySelector('b');
      const run = (secs) => {
        bar.style.transition = 'none';
        bar.style.width = '0';
        requestAnimationFrame(() => { bar.style.transition = `width ${secs}s linear`; bar.style.width = '100%'; });
        timer = setTimeout(next, secs * 1000);
      };
      const v = $('video', el);
      if (v) {
        v.addEventListener('loadedmetadata', () => run(Math.min(MAX_STORY_SECS, v.duration || MAX_STORY_SECS)));
        v.addEventListener('error', () => run(5));
        v.play().catch(() => { v.muted = true; v.play().catch(() => {}); });
      } else run(5);

      $('[data-sv-open-post]', el)?.addEventListener('click', () => { const pid = s.post.id; close(); openPost(pid); });
      $('.sv-close', el).onclick = close;
      $('.sv-nav.next', el).onclick = next;
      $('.sv-nav.prev', el).onclick = prev;
      $('[data-sv-like]', el)?.addEventListener('click', async (e) => {
        const b = e.currentTarget;
        const on = b.classList.contains('on');
        b.classList.toggle('on', !on);
        if (!on) b.classList.add('pop');
        try { const r = await api(`/api/social/stories/${s.id}/like`, { method: on ? 'DELETE' : 'POST' }); s.liked = r.liked; } catch (ex) { b.classList.toggle('on', on); toast(ex.message, 'error'); }
      });
      $('[data-sv-msg]', el)?.addEventListener('click', () => { close(); ctx.onMessage?.(pro.id); });
      $('[data-sv-del]', el)?.addEventListener('click', async () => {
        clearTimeout(timer);
        v?.pause();
        if (!await confirmDialog('Apagar este story?', { okLabel: 'Apagar', danger: true, title: 'Apagar story' })) { next(); return; }
        try {
          await api(`/api/social/stories/${s.id}`, { method: 'DELETE' });
          grp.items.splice(i, 1);
          if (!grp.items.length) return close();
          if (i >= grp.items.length) i = grp.items.length - 1;
          show();
        } catch (ex) { toast(ex.message, 'error'); }
      });
    }
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); if (e.key === 'ArrowRight') next(); if (e.key === 'ArrowLeft') prev(); });
    el.tabIndex = -1;
    show();
    el.focus();
  }

  // ---------- Notificações ----------
  async function openNotifications(onRead) {
    let data;
    try { data = await api('/api/social/notifications'); } catch (e) { toast(e.message, 'error'); return; }
    api('/api/social/notifications/read', { method: 'POST' }).then(onRead).catch(() => {});
    await modal({
      title: 'Notificações',
      html: data.items.length ? `<ul class="notifs">${data.items.map((n) => (n.type === 'aviso' ? `
        <li class="${n.read ? '' : 'unread'} aviso" data-aviso="${n.id}">
          <span class="avatar sm notif-ic aviso-ic"><img src="/img/acolia-icone.png" alt=""></span>
          <div class="grow"><div><b>Aviso da Acolia</b></div><div class="aviso-txt">${esc(n.text)}</div><small class="muted">${esc(timeAgo(n.created_at))}</small></div>
          ${n.notice?.image ? `<img src="${esc(n.notice.image)}" alt="" class="notif-thumb">` : ''}
        </li>` : `
        <li class="${n.read ? '' : 'unread'}" ${n.post ? `data-open-post="${n.post.id}"` : ''} ${n.url ? `data-open-url="${esc(n.url)}"` : ''}>
          ${n.actor ? avatar(n.actor.name, n.actor.photo, 'sm') : `<span class="avatar sm notif-ic">${n.type === 'follow' ? ic('userPlus', 18) : '<span class="like-btn on" style="padding:0"><span class="mind" style="width:22px;height:22px"></span></span>'}</span>`}
          <div class="grow"><div>${esc(n.text)}</div><small class="muted">${esc(timeAgo(n.created_at))}</small></div>
          ${n.post ? `<img src="${esc(n.post.image)}" alt="" class="notif-thumb">` : ''}
        </li>`)).join('')}</ul>` : '<p class="muted">Nenhuma notificação ainda.</p>',
      actions: [],
      onOpen: (dlg) => {
        dlg.classList.add('sheet');
        dlg.addEventListener('click', (e) => {
          const av = e.target.closest('[data-aviso]');
          if (av) {
            const n = data.items.find((x) => String(x.id) === av.dataset.aviso);
            modal({ title: 'Aviso da Acolia', html: `${n.notice?.image ? `<img src="${esc(n.notice.image)}" alt="" style="width:100%;border-radius:12px;margin-bottom:10px">` : ''}<p style="white-space:pre-wrap;margin:0">${esc(n.text)}</p><p class="small muted">${esc(timeAgo(n.created_at))}</p>`, actions: [{ label: 'Ok' }] });
            return;
          }
          const go = e.target.closest('[data-open-url]');
          if (go) { dlg.querySelector('[data-dlg-close]')?.click(); location.href = go.dataset.openUrl; return; }
          const li = e.target.closest('[data-open-post]');
          if (li) { dlg.close(); dlg.remove(); openPost(Number(li.dataset.openPost)); }
        });
      },
    });
  }

  // Sininho solto (sem feed, versão 2.2): avisos da Acolia e notificações ficam no topo do app/painel
  function mountBell(btn, { socket, onUnread } = {}) {
    btn.innerHTML = ic('bell', 20) + '<span class="nav-badge" data-bell-count></span>';
    const refresh = async () => {
      try {
        const { unread } = await api('/api/social/notifications/unread');
        btn.querySelector('[data-bell-count]').textContent = unread ? String(unread) : '';
        onUnread?.(unread);
      } catch { /* ignora */ }
    };
    btn.addEventListener('click', () => openNotifications(refresh));
    socket?.on('social:notification', refresh);
    refresh();
    return { refresh };
  }

  // ---------- Envios em segundo plano ----------
  // Tocou em Publicar: a janela fecha na hora e o envio segue sozinho, com a barrinha no topo.
  // A pessoa continua usando o app (feed, Reels, mensagens…). Se a internet cair ou o app for
  // para o fundo (WhatsApp, Instagram…), o envio pausa e continua de onde parou ao voltar.
  // O vídeo do reel vai em pedaços e fica guardado no aparelho: mesmo fechando a aba, ao abrir
  // o painel de novo ele continua. Quando termina, aparece "Publicado! Ver".
  const Uploads = (() => {
    const CHUNK = 1.5 * 1024 * 1024;
    const jobs = new Map();
    let dbp = null;
    function idb() {
      if (dbp) return dbp;
      dbp = new Promise((resolve) => {
        try {
          const r = indexedDB.open('acolia-envios', 1);
          r.onupgradeneeded = () => r.result.createObjectStore('jobs', { keyPath: 'lid' });
          r.onsuccess = () => resolve(r.result);
          r.onerror = () => resolve(null);
        } catch { resolve(null); }
      });
      return dbp;
    }
    async function store(op, val) {
      try {
        const d = await idb();
        if (!d) return null;
        return await new Promise((resolve, reject) => {
          const tx = d.transaction('jobs', op === 'all' ? 'readonly' : 'readwrite');
          const st = tx.objectStore('jobs');
          const rq = op === 'put' ? st.put(val) : op === 'del' ? st.delete(val) : st.getAll();
          rq.onsuccess = () => resolve(rq.result);
          rq.onerror = () => reject(rq.error);
        });
      } catch { return null; }
    }
    const saved = (j) => ({ lid: j.lid, type: j.type, base: j.base, label: j.label, caption: j.caption, duration: j.duration,
      files: j.files, file: j.file, poster: j.poster, serverId: j.serverId, meId: j.meId, created: j.created, aspect: j.aspect });

    function dock() {
      let b = document.querySelector('.up-dock');
      if (!b) { b = document.createElement('div'); b.className = 'up-dock'; b.setAttribute('role', 'status'); document.body.appendChild(b); }
      return b;
    }
    function chip(j) {
      let el = document.querySelector(`[data-up="${j.lid}"]`);
      if (!el) {
        el = document.createElement('div');
        el.className = 'up-chip';
        el.dataset.up = j.lid;
        const thumb = j.poster || j.files?.[0] || (j.file && j.file.type.startsWith('image/') ? j.file : null);
        el.innerHTML = `${thumb ? `<img alt="" src="${URL.createObjectURL(thumb)}">` : `<span class="up-ic">${ic(j.type === 'reel' ? 'reel' : 'image', 20)}</span>`}
          <div class="grow"><b data-up-txt></b><div class="up-track"><i data-up-fill></i></div></div>
          <button type="button" class="up-x" data-up-cancel aria-label="Cancelar envio" title="Cancelar envio">×</button>`;
        el.querySelector('[data-up-cancel]').onclick = () => cancel(j);
        dock().appendChild(el);
      }
      return el;
    }
    function render(j) {
      const el = chip(j);
      const pct = Math.round((j.progress || 0) * 100);
      el.classList.toggle('waiting', j.state === 'wait');
      el.querySelector('[data-up-txt]').textContent = j.state === 'wait' ? `${j.label}: aguardando a internet… (continua sozinho)`
        : pct >= 100 ? `${j.label}: finalizando…` : `Enviando ${j.label.toLowerCase()}… ${pct}%`;
      el.querySelector('[data-up-fill]').style.width = `${Math.max(3, pct)}%`;
    }
    function finished(j, post) {
      jobs.delete(j.lid);
      store('del', j.lid);
      const el = chip(j);
      el.classList.add('done');
      el.querySelector('.grow').innerHTML = `<b>${j.type === 'reel' ? 'Seu reel foi publicado!' : j.type === 'story' ? 'Seu story foi publicado!' : 'Sua publicação está no ar!'}</b>`;
      const x = el.querySelector('[data-up-cancel]');
      x.onclick = () => el.remove();
      x.setAttribute('aria-label', 'Fechar');
      if (post?.id && !j.base) {
        const ver = document.createElement('button');
        ver.type = 'button';
        ver.className = 'btn sm';
        ver.textContent = 'Ver';
        ver.onclick = () => { el.remove(); openPost(post.id); };
        x.before(ver);
      }
      setTimeout(() => el.remove(), 12000);
      j.onDone?.(post);
      window.dispatchEvent(new CustomEvent('acolia:posted', { detail: { type: j.type, post } }));
      if (j.type === 'story') window.dispatchEvent(new Event('acolia:stories'));
    }
    function failed(j, msg) {
      jobs.delete(j.lid);
      store('del', j.lid);
      if (j.serverId) api(`/api/social/uploads/${j.serverId}`, { method: 'DELETE' }).catch(() => {});
      document.querySelector(`[data-up="${j.lid}"]`)?.remove();
      toast(`${j.label} não foi publicado: ${msg}`, 'error');
    }
    function cancel(j) {
      j.cancelled = true;
      j.xhr?.abort();
      jobs.delete(j.lid);
      store('del', j.lid);
      if (j.serverId) api(`/api/social/uploads/${j.serverId}`, { method: 'DELETE' }).catch(() => {});
      document.querySelector(`[data-up="${j.lid}"]`)?.remove();
      toast('Envio cancelado.');
    }
    // Sem internet (ou servidor reiniciando): espera e tenta de novo sozinho
    const retryable = (e) => !e.status || e.status >= 500 || e.status === 408 || e.status === 429;
    function later(j) {
      j.state = 'wait';
      j.tries = (j.tries || 0) + 1;
      render(j);
      clearTimeout(j.timer);
      j.timer = setTimeout(() => run(j), Math.min(30000, 2000 * 2 ** Math.min(j.tries, 4)));
    }

    function xhrSend(j, url, method, body, headers, onProgress) {
      return new Promise((resolve, reject) => {
        const x = new XMLHttpRequest();
        j.xhr = x;
        x.open(method, url);
        Object.entries(headers || {}).forEach(([k, v]) => x.setRequestHeader(k, v));
        if (onProgress) x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
        x.onload = () => {
          let d = {};
          try { d = JSON.parse(x.responseText); } catch { /* ignora */ }
          if (x.status < 400) resolve(d); else reject(Object.assign(new Error(d.error || 'Não foi possível enviar.'), { status: x.status, data: d }));
        };
        x.onerror = () => reject(Object.assign(new Error('Sem conexão.'), { status: 0 }));
        x.onabort = () => reject(Object.assign(new Error('Cancelado.'), { status: -1 }));
        x.send(body);
      });
    }

    async function runReel(j) {
      if (!j.serverId) {
        const s0 = await api('/api/social/uploads', { method: 'POST', body: { mime: j.file.type || 'video/mp4', size: j.file.size } });
        j.serverId = s0.id;
        await store('put', saved(j));
      }
      let { received } = await api(`/api/social/uploads/${j.serverId}`);
      while (received < j.file.size) {
        if (j.cancelled) return;
        j.state = 'send';
        const part = j.file.slice(received, received + CHUNK);
        const base = received;
        try {
          const d = await xhrSend(j, `/api/social/uploads/${j.serverId}?offset=${received}`, 'PUT', part, { 'Content-Type': 'application/octet-stream' },
            (f) => { j.progress = (base + f * part.size) / j.file.size; render(j); });
          received = d.received;
        } catch (e) {
          if (e.status === 409) { received = e.data.received; continue; }
          throw e;
        }
        j.progress = received / j.file.size;
        j.tries = 0;
        render(j);
      }
      j.progress = 1;
      render(j);
      const fd = new FormData();
      fd.append('caption', j.caption || '');
      if (j.duration) fd.append('duration', String(j.duration));
      fd.append('photo', j.poster, 'capa.jpg');
      return api(`/api/social/uploads/${j.serverId}/finish`, { method: 'POST', form: fd });
    }

    async function runPhotos(j) {
      const base = j.base || '/api/social/posts';
      const fd = new FormData();
      fd.append('caption', j.caption || '');
      if (j.aspect) fd.append('aspect', j.aspect);
      for (const f of j.files) fd.append('photos', await shrinkImage(f, 1600));
      const p = await xhrSend(j, base, 'POST', fd, null, (f) => { j.progress = f * 0.98; render(j); });
      // Miniatura leve (da 1ª foto) para a prévia do link no WhatsApp
      const tf = new FormData();
      tf.append('photo', await shrinkImage(j.files[0], 600));
      api(`${base}/${p.id}/thumb`, { method: 'POST', form: tf }).catch(() => {});
      return p;
    }

    async function runStory(j) {
      const fd = new FormData();
      fd.append('duration', String(j.duration || 0));
      fd.append('media', j.file.type.startsWith('image/') ? await shrinkImage(j.file, 1600) : j.file);
      return xhrSend(j, '/api/social/stories', 'POST', fd, null, (f) => { j.progress = f * 0.98; render(j); });
    }

    async function run(j) {
      if (j.running || j.cancelled) return;
      j.running = true;
      clearTimeout(j.timer);
      j.state = 'send';
      render(j);
      try {
        const post = j.type === 'reel' ? await runReel(j) : j.type === 'story' ? await runStory(j) : await runPhotos(j);
        j.running = false;
        if (!j.cancelled) finished(j, post);
      } catch (e) {
        j.running = false;
        if (j.cancelled || e.status === -1) return;
        if (e.status === 404 && j.type === 'reel') { j.serverId = null; store('put', saved(j)); later(j); return; } // envio vencido: recomeça
        if (retryable(e)) later(j); else failed(j, e.message);
      }
    }

    function add(job) {
      const j = { lid: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, created: Date.now(), meId: meKey(), progress: 0, ...job };
      jobs.set(j.lid, j);
      if (!j.base) store('put', saved(j)); // publicação do admin (perfil oficial) não fica guardada no aparelho
      else j.noPersist = true;
      render(j);
      run(j);
      toast('Enviando em segundo plano — pode continuar usando o app.');
      return j;
    }

    // Voltou para o app / a internet voltou: continua na hora
    const wake = () => jobs.forEach((j) => { if (!j.running) run(j); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });
    window.addEventListener('online', wake);
    window.addEventListener('pageshow', wake);

    // Abriu o painel de novo: continua os envios que ficaram guardados no aparelho
    let resumed = false;
    async function resume() {
      if (resumed) return;
      resumed = true;
      const list = (await store('all')) || [];
      for (const s0 of list) {
        if (jobs.has(s0.lid)) continue;
        if (s0.meId && meKey() && s0.meId !== meKey()) continue; // de outra conta neste aparelho
        if (Date.now() - (s0.created || 0) > 3 * 864e5) { store('del', s0.lid); continue; }
        const j = { ...s0, progress: 0 };
        jobs.set(j.lid, j);
        render(j);
        run(j);
      }
    }
    window.addEventListener('beforeunload', (e) => {
      // Aviso só se algo não puder continuar depois (sem guardar no aparelho)
      if ([...jobs.values()].some((j) => j.noPersist)) { e.preventDefault(); e.returnValue = ''; }
    });
    return { add, resume };
  })();

  // ---------- Novo reel (profissional): vídeo de até 1 minuto e 30 segundos (qualquer tamanho) ----------
  const REEL_MAX_SECS = 90;
  // Lê a duração e tira a capa (um quadro do começo do vídeo). Se o aparelho não conseguir
  // abrir o vídeo aqui (formato), usa uma capa com as cores da Acolia.
  function readVideo(file) {
    return new Promise((resolve) => {
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.preload = 'metadata';
      const url = URL.createObjectURL(file);
      let done = false;
      const finish = (duration, canvas) => {
        if (done) return;
        done = true;
        const c = canvas || fallbackPoster();
        c.toBlob((blob) => {
          URL.revokeObjectURL(url);
          if (blob) return resolve({ duration, poster: blob });
          fallbackPoster().toBlob((b2) => resolve({ duration, poster: b2 }), 'image/jpeg', 0.82); // capa não saiu: usa a padrão
        }, 'image/jpeg', 0.82);
      };
      setTimeout(() => finish(Number.isFinite(v.duration) ? v.duration : null, null), 8000);
      v.addEventListener('loadedmetadata', () => {
        const d = Number.isFinite(v.duration) ? v.duration : null;
        if (!v.videoWidth) return finish(d, null);
        v.addEventListener('seeked', () => {
          const scale = Math.min(1, 720 / v.videoWidth);
          const c = document.createElement('canvas');
          c.width = Math.round(v.videoWidth * scale); c.height = Math.round(v.videoHeight * scale);
          try { c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); finish(d, c); } catch { finish(d, null); }
        }, { once: true });
        v.currentTime = Math.min(1, (d || 2) * 0.1);
      }, { once: true });
      v.addEventListener('error', () => finish(null, null), { once: true });
      v.src = url;
    });
  }
  function fallbackPoster() {
    const c = document.createElement('canvas');
    c.width = 720; c.height = 1280;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 720, 1280);
    grad.addColorStop(0, '#3f5550'); grad.addColorStop(1, '#8a7362');
    g.fillStyle = grad; g.fillRect(0, 0, 720, 1280);
    g.fillStyle = 'rgba(255,255,255,.9)';
    g.beginPath(); g.moveTo(300, 540); g.lineTo(300, 740); g.lineTo(460, 640); g.closePath(); g.fill();
    return c;
  }
  const fmtSecs = (t) => `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`;

  async function newReel(onDone) {
    let file = null;
    let meta = null;
    let pending = null;
    await modal({
      title: 'Novo reel',
      html: `<p class="limit-note hidden" data-limit-note></p>
        <label class="pick-media" data-pick><input type="file" accept="video/mp4,video/quicktime,video/webm,video/*" hidden data-file>
          <span data-empty-pick>${ic('reel', 40)}<b>Escolher vídeo</b><small class="muted">Até 1 min e 30 s · ideal: em pé, 1080 × 1920 (9:16)</small></span></label>
        <div class="reel-preview hidden" data-prev><video playsinline muted controls data-pv></video><small class="muted" data-dur></small></div>
        <div class="field" style="margin-top:12px"><label for="rcap">Descrição (opcional)</label><textarea id="rcap" rows="3" placeholder="Escreva algo sobre este vídeo…" data-cap></textarea></div>
        <p class="muted small" style="margin:10px 0 0">Depois de tocar em Publicar, o vídeo envia em segundo plano — você pode continuar usando o app.</p>`,
      actions: [{ label: 'Cancelar', value: null, class: 'secondary' }, {
        label: 'Publicar',
        handler: async (dlg) => {
          if (pending) meta = await pending; // tocou em Publicar enquanto o vídeo ainda era preparado
          if (!file || !meta) { toast('Escolha um vídeo.', 'error'); return false; }
          if (meta.duration && meta.duration > REEL_MAX_SECS + 1) { toast(`O vídeo pode ter no máximo 1 minuto e 30 segundos. Este tem ${fmtSecs(meta.duration)}.`, 'error'); return false; }
          if (!await contentPledge()) return true; // cancelou: fecha sem publicar
          Uploads.add({ type: 'reel', label: 'Reel', file, poster: meta.poster, caption: $('[data-cap]', dlg).value,
            duration: meta.duration ? Math.round(meta.duration * 10) / 10 : null, onDone });
          return true;
        },
      }],
      onOpen: (dlg) => {
        charCount($('[data-cap]', dlg), CAPTION_MAX);
        limitNote($('[data-limit-note]', dlg), 'reel');
        $('[data-file]', dlg).addEventListener('change', async (e) => {
          const f = e.target.files[0];
          e.target.value = '';
          if (!f) return;
          $('[data-empty-pick]', dlg).innerHTML = `<span class="spinner"></span><small class="muted">Preparando o vídeo…</small>`;
          file = f; meta = null;
          pending = readVideo(f);
          const m = await pending;
          pending = null;
          if (file !== f) return;
          if (m.duration && m.duration > REEL_MAX_SECS + 1) {
            file = null;
            toast(`O vídeo pode ter no máximo 1 minuto e 30 segundos. Este tem ${fmtSecs(m.duration)}.`, 'error');
            $('[data-empty-pick]', dlg).innerHTML = `${ic('reel', 40)}<b>Escolher outro vídeo</b><small class="muted">Até 1 min e 30 s</small>`;
            return;
          }
          file = f; meta = m;
          $('[data-empty-pick]', dlg).innerHTML = `${ic('reel', 28)}<b>Trocar vídeo</b>`;
          $('[data-pick]', dlg).classList.add('compact');
          $('[data-prev]', dlg).classList.remove('hidden');
          $('[data-pv]', dlg).src = URL.createObjectURL(f);
          $('[data-dur]', dlg).textContent = m.duration ? `Duração: ${fmtSecs(m.duration)}` : '';
        });
      },
    });
  }

  // ---------- Reels: vídeos em tela cheia, um por vez (arrasta para cima) ----------
  // Ordem aleatória, de todos os profissionais. Curtir, comentar, compartilhar, Seguir e
  // Mensagem (paciente). O dono do vídeo tem + (colocar no story) e ⋮ (apagar).
  function reelSlide(p) {
    return `<section class="rv-slide" data-slide="${p.id}" data-post="${p.id}">
      <div class="rv-media" data-dbl-like="${p.id}" data-rv-tap>
        <video src="${esc(p.video)}" poster="${esc(p.image)}" playsinline loop preload="metadata" data-rv-video></video>
        <span class="rv-paused" aria-hidden="true">${ic('play', 72)}</span>
      </div>
      <button type="button" class="rv-sound" data-rv-sound aria-label="Ligar ou desligar o som">${ic(reelSound ? 'volume' : 'volumeOff', 20)}</button>
      <div class="rv-side">
        <div class="rv-act">${likeBtn(p.liked, `data-like="${p.id}"`)}<span data-lnum="${p.id}">${p.likes || ''}</span></div>
        <button type="button" class="rv-act" data-comments="${p.id}" aria-label="Comentários">${ic('comment', 30)}<span data-ccount="${p.id}">${p.comments || ''}</span></button>
        <button type="button" class="rv-act" data-share="${p.id}" aria-label="Compartilhar">${ic('plane', 30)}</button>
        ${canMsg(p) ? `<button type="button" class="rv-act rv-msg" data-msg-pro="${p.author.id}" data-msg-post="${p.id}" aria-label="Enviar mensagem sobre este vídeo">${ic('send', 26)}<span>Mensagem</span></button>` : ''}
        ${p.mine ? `<button type="button" class="rv-act" data-to-story="${p.id}" aria-label="Colocar no meu story">${ic('storyAdd', 30)}</button>
          <button type="button" class="rv-act" data-post-menu="${p.id}" aria-label="Opções"><span style="font-size:1.6rem;line-height:1">⋮</span></button>` : ''}
      </div>
      <div class="rv-info">
        <div class="rv-author">${authorLink(p.author)}${followChip(p)}</div>
        ${p.caption ? `<p class="rv-cap" data-rv-cap>${esc(p.caption)}</p>${isLong(p.caption, 'reel') ? '<button type="button" class="link-btn rv-more" data-rv-more>Ler mais</button>' : ''}` : ''}
      </div>
    </section>`;
  }

  function openReels({ start = null } = {}) {
    return new Promise((resolve) => {
      $$('video[data-feed-video]').forEach((v) => v.pause());
      const el = document.createElement('div');
      el.className = 'reels-view';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-label', 'Reels');
      // No topo: "Reels" (de todo mundo, aleatório) e "Seguindo" (só de quem a pessoa segue).
      // Tocar na aba que já está aberta atualiza e volta para o começo.
      el.innerHTML = `<div class="rv-top"><button type="button" class="rv-close" data-rv-close aria-label="Voltar">${ic('back', 26)}</button>
          <div class="rv-tabs" role="tablist">
            <button type="button" role="tab" class="active" data-rv-scope="all">Reels</button>
            <button type="button" role="tab" data-rv-scope="following">Seguindo<span class="rv-avs" data-rv-avs></span></button>
          </div><span></span></div>
        <div class="rv-list" data-rv-list></div>`;
      document.body.appendChild(el);
      document.documentElement.classList.add('rv-open');
      bindActions(el);
      const list = $('[data-rv-list]', el);
      let shown = [];
      let more = true;
      let busy = false;
      let closed = false;
      let scope = 'all';
      let gen = 0; // muda a cada troca de aba (ignora respostas antigas)
      const seenIds = new Set();

      const io = new IntersectionObserver((entries) => {
        entries.forEach((en) => {
          const slide = en.target;
          const v = $('video', slide);
          if (en.isIntersecting && en.intersectionRatio >= 0.7) {
            v.muted = !reelSound;
            v.play().then(() => slide.classList.remove('paused')).catch(() => {
              v.muted = true; reelSound = false; syncReelSound();
              v.play().catch(() => slide.classList.add('paused'));
            });
            const id = Number(slide.dataset.slide);
            if (!seenIds.has(id)) { seenIds.add(id); api('/api/social/seen', { method: 'POST', body: { ids: [id] } }).catch(() => {}); }
            if (!slide.nextElementSibling || !slide.nextElementSibling.nextElementSibling) load();
          } else { v.pause(); }
        });
      }, { root: list, threshold: [0, 0.7] });

      function syncReelSound() {
        $$('[data-rv-video]', el).forEach((v) => { v.muted = !reelSound; });
        $$('[data-rv-sound]', el).forEach((b) => { b.innerHTML = ic(reelSound ? 'volume' : 'volumeOff', 20); });
      }
      function add(items) {
        items = items.filter((p) => !shown.includes(p.id));
        shown.push(...items.map((p) => p.id));
        list.insertAdjacentHTML('beforeend', items.map(reelSlide).join(''));
        items.forEach((p) => {
          const slide = $(`[data-slide="${p.id}"]`, list);
          const v = $('video', slide);
          // vídeo deitado aparece inteiro; em pé ocupa a tela toda
          v.addEventListener('loadedmetadata', () => slide.classList.toggle('landscape', v.videoWidth > v.videoHeight), { once: true });
          io.observe(slide);
        });
      }
      async function load() {
        if (busy || !more || closed) return;
        busy = true;
        const g = gen;
        try {
          const d = await api(`/api/social/reels?scope=${scope}&avatars=1&sug=${shown.slice(-400).join(',')}`);
          if (g !== gen) { busy = false; return; }
          const avs = $('[data-rv-avs]', el);
          if (d.following_avatars) avs.innerHTML = d.following_avatars.map((a) => avatar(a.name, a.photo, 'sm')).join('');
          add(d.items);
          more = d.has_more;
          if (!shown.length) {
            list.innerHTML = `<div class="rv-empty">${ic('reel', 56)}<p>${scope === 'following'
              ? 'Quem você segue ainda não publicou vídeos. Veja os Reels de todos os profissionais.'
              : 'Ainda não há vídeos. Quando os profissionais publicarem, eles aparecem aqui.'}</p>
              ${scope === 'following' ? '<button type="button" class="btn sm" data-rv-scope="all">Ver todos os Reels</button>' : ''}</div>`;
          } else if (!more) {
            // Chegou ao fim
            list.insertAdjacentHTML('beforeend', `<section class="rv-slide rv-end"><div class="rv-empty">
              <span class="rv-end-ic">${ICONS.check}</span>
              <h2>${scope === 'following' ? 'Você viu todos os reels de quem você segue' : 'Você assistiu todos os reels'}</h2>
              <p>${scope === 'following' ? 'Quando alguém que você segue publicar um vídeo novo, ele aparece aqui.' : 'Por enquanto é isso! Volte mais tarde para ver vídeos novos.'}</p>
              <div class="row" style="justify-content:center">
                <button type="button" class="btn secondary sm" data-rv-again>Ver de novo</button>
                ${scope === 'following' ? '<button type="button" class="btn sm" data-rv-scope="all">Ver todos os Reels</button>' : ''}
              </div></div></section>`);
          }
        } catch (e) { toast(e.message, 'error'); more = false; }
        busy = false;
      }
      // Troca de aba ou toque na aba aberta: recomeça do topo com o que tiver de novo
      function restart(next) {
        gen += 1;
        scope = next;
        $$('[data-rv-scope]', $('.rv-top', el)).forEach((b) => b.classList.toggle('active', b.dataset.rvScope === scope));
        $$('video', list).forEach((v) => v.pause());
        io.disconnect();
        list.innerHTML = '';
        list.scrollTop = 0;
        shown = [];
        more = true;
        busy = false;
        load();
      }

      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-rv-close]')) { history.state?.acoliaReels ? history.back() : close(); return; }
        if (e.target.closest('[data-rv-sound]')) { reelSound = !reelSound; syncReelSound(); return; }
        const sc = e.target.closest('[data-rv-scope]');
        if (sc) { restart(sc.dataset.rvScope); return; }
        if (e.target.closest('[data-rv-again]')) { restart(scope); return; }
        const cap = e.target.closest('[data-rv-cap]');
        if (cap) { cap.classList.toggle('open'); const m = cap.nextElementSibling; if (m?.matches('[data-rv-more]')) m.hidden = cap.classList.contains('open'); return; }
        const rm = e.target.closest('[data-rv-more]');
        if (rm) { rm.previousElementSibling?.classList.add('open'); rm.hidden = true; return; }
        const tap = e.target.closest('[data-rv-tap]');
        if (tap) {
          const slide = tap.closest('.rv-slide');
          const v = $('video', slide);
          if (v.paused) { v.muted = !reelSound; v.play().catch(() => {}); slide.classList.remove('paused'); } else { v.pause(); slide.classList.add('paused'); }
        }
      });
      const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) close(); };
      const onPop = () => close();
      const onHash = () => close();
      function close() {
        if (closed) return;
        closed = true;
        io.disconnect();
        $$('video', el).forEach((v) => { v.pause(); v.removeAttribute('src'); v.load(); });
        el.remove();
        document.documentElement.classList.remove('rv-open');
        document.removeEventListener('keydown', onKey);
        window.removeEventListener('popstate', onPop);
        window.removeEventListener('hashchange', onHash);
        resolve();
      }
      history.pushState({ acoliaReels: 1 }, '');
      document.addEventListener('keydown', onKey);
      window.addEventListener('popstate', onPop);
      window.addEventListener('hashchange', onHash);
      if (start) add([start]);
      load();
    });
  }

  // ---------- Início ----------
  function mountHome(root, opts) {
    ctx = { ...ctx, ...opts };
    const isPro = opts.role === 'professional' || opts.role === 'clinic'; // quem publica (profissional ou clínica)
    root.innerHTML = `
      <div class="home">
        <div class="home-top">
          <div class="ht-side left">${isPro ? `<button type="button" class="icon-btn create-btn" data-create aria-label="Criar: publicar fotos ou story" title="Publicar fotos ou story">${ic('plus', 28)}</button>` : ''}</div>
          <h1 class="ht-title"><button type="button" class="feed-logo" data-home-top title="Acolia Feed — voltar ao topo e atualizar">
            <span class="fl-words"><img class="fl-name brand-word" src="/img/logo-nome.png" alt="Acolia"><span class="fl-feed">Feed</span></span></button></h1>
          <div class="ht-side right"><button type="button" class="icon-btn bell" data-bell aria-label="Notificações" title="Notificações">${ic('bell', 27)}<span class="nav-badge" data-bell-count></span></button></div>
        </div>
        <div class="stories-bar" data-stories></div>
        <div class="feed" data-feed></div>
        <div data-sentinel style="height:1px"></div>
      </div>`;
    bindActions(root);
    const feed = $('[data-feed]', root);
    let offset = 0;
    let more = true;
    let loading = false;
    let groups = [];
    let sugIds = []; // sugestões já mostradas (o servidor não repete)

    async function loadStories() {
      try {
        const data = await api('/api/social/stories');
        groups = data.groups;
      } catch { groups = []; }
      const seen = seenSet();
      const own = groups.find((x) => x.mine);
      const others = groups.filter((x) => !x.mine);
      const bubble = (grp, idx) => {
        const unseen = grp.items.some((s) => !seen.has(s.id));
        return `<button type="button" class="story-bubble ${unseen ? 'unseen' : ''}" data-story-group="${idx}">
          <span class="ring">${avatar(grp.professional.name, grp.professional.photo, 'lg')}</span><small>${esc(grp.mine ? 'Seu story' : grp.professional.name.split(' ')[0])}</small></button>`;
      };
      const ordered = own ? [own, ...others] : others;
      groups = ordered;
      const addOwn = '';
      $('[data-stories]', root).innerHTML = addOwn + ordered.map(bubble).join('');
      $('[data-stories]', root).classList.toggle('hidden', !addOwn && !ordered.length);
    }

    const seenQueue = new Set();
    let seenTimer = null;
    let feedSeed = 0, feedSnap = 0;
    const io = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (en.isIntersecting && en.intersectionRatio >= 0.6) {
          seenQueue.add(Number(en.target.dataset.post));
          io.unobserve(en.target);
        }
      });
      clearTimeout(seenTimer);
      seenTimer = setTimeout(() => {
        const ids = [...seenQueue];
        seenQueue.clear();
        if (ids.length) api('/api/social/seen', { method: 'POST', body: { ids } }).catch(() => {});
      }, 1200);
    }, { threshold: [0.6] }) : null;

    async function loadFeed(reset) {
      if (loading || (!more && !reset)) return;
      loading = true;
      if (reset) { offset = 0; more = true; sugIds = []; feedSeed = 0; feedSnap = 0; feed.innerHTML = '<div class="spinner"></div>'; }
      try {
        const data = await api(`/api/social/feed?offset=${offset}&seed=${feedSeed}&snap=${feedSnap}&sug=${sugIds.slice(-400).join(',')}`);
        feedSeed = data.seed || 0; feedSnap = data.snap || 0; // mesma mistura enquanto rola esta lista
        if (reset) feed.innerHTML = '';
        if (!data.items.length && offset === 0) {
          feed.innerHTML = `<div class="empty">${ic('home', 48)}<p>${data.following
            ? 'Quem você segue ainda não publicou nada.'
            : 'Siga profissionais para ver as publicações e os stories deles aqui.'}</p>
            <button type="button" class="btn secondary sm" data-go-pros>Ver profissionais</button></div>`;
          $('[data-go-pros]', feed).onclick = () => opts.onFindPros?.();
        }
        data.items = data.items.filter((p) => !$(`[data-post="${p.id}"]`, feed)); // sem repetir no feed
        feed.insertAdjacentHTML('beforeend', data.items.map(postCard).join(''));
        data.items.forEach((p) => { if (!p.seen && io) io.observe($(`[data-post="${p.id}"]`, feed)); });
        offset += data.main_count ?? data.items.length;
        sugIds.push(...data.items.filter((p) => p.suggested).map((p) => p.id));
        more = data.has_more;
      } catch (e) { if (reset) feed.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
      loading = false;
    }

    async function refreshBell() {
      try {
        const { unread } = await api('/api/social/notifications/unread');
        $('[data-bell-count]', root).textContent = unread ? String(unread) : '';
        opts.onUnread?.(unread);
      } catch { /* ignora */ }
    }

    root.addEventListener('click', (e) => {
      const sb = e.target.closest('[data-story-group]');
      if (sb) return openStories(groups, Number(sb.dataset.storyGroup), loadStories);
      if (e.target.closest('[data-create]')) return createMenu(() => newPost(() => loadFeed(true)), () => newReel(() => loadFeed(true)), () => newText(() => loadFeed(true)));
      if (e.target.closest('[data-home-tab="reels"]')) return openReels();
      if (e.target.closest('[data-bell]')) return openNotifications(refreshBell);
      if (e.target.closest('[data-home-top]') || e.target.closest('[data-home-tab="feed"]')) return toTop();
    });

    if ('IntersectionObserver' in window) {
      new IntersectionObserver((en) => { if (en[0].isIntersecting) loadFeed(false); }, { rootMargin: '600px' }).observe($('[data-sentinel]', root));
    }
    opts.socket?.on('social:notification', refreshBell);
    window.addEventListener('acolia:stories', loadStories);
    window.addEventListener('acolia:posted', () => loadFeed(true));
    // Seguiu ou deixou de seguir alguém: os stories atualizam na hora e o feed quando voltar ao Início
    let stale = false;
    window.addEventListener('acolia:follow-changed', () => { stale = true; loadStories(); });
    if (isPro) Uploads.resume();

    const topBar = $('.home-top', root);
    window.addEventListener('scroll', () => { topBar.classList.toggle('stuck', window.scrollY > 40); }, { passive: true });
    const reload = () => { loadStories(); loadFeed(true); refreshBell(); };
    // Tocar na casinha (ou no título "Início") já estando no Início: sobe e atualiza
    const toTop = () => { window.scrollTo({ top: 0, behavior: 'smooth' }); reload(); };
    reload();
    const refreshIfStale = () => { if (stale) { stale = false; reload(); } };
    return { reload, refreshBell, toTop, refreshIfStale };
  }

  // ---------- Perfil: grade de publicações e botão Seguir ----------
  // Primeiras 6 fotos; "Ver todas as fotos" carrega o resto (só com conta). Visitante não abre.
  function bindProfile(container, p, { onNeedAccount } = {}) {
    bindActions(container);
    if (p.official) return bindOfficial(container, p, { onNeedAccount });
    $$('[data-all-posts]', container).forEach((moreBtn) => {
      moreBtn.addEventListener('click', () => {
        if (p.locked || !p.viewer_role) return onNeedAccount?.();
        const kind = moreBtn.dataset.allPosts === 'reel' ? 'reel' : 'photo';
        if (ctx.onAllPosts) ctx.onAllPosts(p.id, kind);
        else location.href = `${ctx.role === 'professional' ? '/painel' : ctx.role === 'clinic' ? '/clinica' : '/app'}#posts/${p.id}/${kind}`;
      });
    });
    container.addEventListener('click', (e) => {
      const open = e.target.closest('[data-post-open]');
      if (open) return openPost(Number(open.dataset.postOpen));
    });
    const fb = $('[data-follow]', container);
    if (fb) {
      fb.addEventListener('click', async () => {
        if (p.locked || !p.viewer_role) return onNeedAccount?.();
        const on = fb.classList.contains('following');
        try {
          const r = await api(`/api/social/follow/${p.id}`, { method: on ? 'DELETE' : 'POST' });
          fb.classList.toggle('following', r.following);
          fb.textContent = r.following ? 'Seguindo' : 'Seguir';
          $$('[data-followers]', container).forEach((el) => { el.textContent = r.followers; });
          window.dispatchEvent(new Event('acolia:follow-changed'));
        } catch (ex) { toast(ex.message, 'error'); }
      });
    }
  }

  // ---------- Perfil oficial Acolia Brasil ----------
  // Todas as publicações direto no perfil, com rolagem sem fim. Visitante sem conta vê só
  // as primeiras (mesma regra dos profissionais) e o resto pede conta. Não dá para deixar de seguir.
  function bindOfficial(container, p, { onNeedAccount } = {}) {
    const grid = $('[data-official-grid]', container);
    const end = $('[data-official-end]', container);
    const spin = $('[data-official-loading]', container);
    container.addEventListener('click', (e) => {
      const open = e.target.closest('[data-post-open]');
      if (open) return openPost(Number(open.dataset.postOpen));
      if (e.target.closest('[data-follow]')) {
        if (p.locked || !p.viewer_role) return onNeedAccount?.();
        toast('Todos seguem a Acolia Brasil ');
      }
    });
    let offset = 0;
    let more = true;
    let busy = false;
    let kind = 'photo';
    container.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-of-tab]');
      if (!tab || tab.dataset.ofTab === kind) return;
      kind = tab.dataset.ofTab;
      $$('[data-of-tab]', container).forEach((b) => b.classList.toggle('active', b === tab));
      grid.innerHTML = ''; offset = 0; more = true; busy = false;
      load();
    });
    async function load() {
      if (busy || !more) return;
      busy = true;
      try {
        const want = kind;
        const data = await api(`/api/social/professionals/${p.id}/posts?offset=${offset}&limit=24&kind=${want}`);
        if (want !== kind) { busy = false; return; }
        if (data.locked) {
          const next = location.pathname + location.search;
          const lockedTiles = Math.min(data.hidden || 0, 4 - data.items.length);
          grid.innerHTML = data.items.map((x, i) => (x.kind === 'text'
            ? `<button type="button" class="gallery-item text-tile font-${esc(x.font || 'padrao')}" data-gallery-need-account="${esc(next)}" aria-label="Crie conta para ler"><span>${esc(x.caption || '')}</span></button>`
            : `<button type="button" class="gallery-item" data-gallery-need-account="${esc(next)}" aria-label="Crie conta para ampliar"><img src="${esc(x.image)}" alt="Publicação ${i + 1} da Acolia Brasil" loading="lazy"></button>`)).join('')
            + Array.from({ length: lockedTiles }, () => `<a class="gallery-item gallery-locked" href="/cadastro-paciente?next=${encodeURIComponent(next)}">${ic('lock', 20)}<span>Crie conta para ver</span></a>`).join('');
          more = false;
        } else {
          grid.insertAdjacentHTML('beforeend', data.items.map(gridTile).join(''));
          offset += data.items.length;
          more = data.has_more;
        }
        if (!grid.children.length) grid.innerHTML = `<p class="muted" style="grid-column:1/-1">${kind === 'reel' ? 'Nenhum vídeo ainda.' : 'Nenhuma publicação ainda.'}</p>`;
      } catch (e) { toast(e.message, 'error'); more = false; }
      spin?.classList.toggle('hidden', !more);
      busy = false;
    }
    if ('IntersectionObserver' in window && end) {
      new IntersectionObserver((en) => { if (en[0].isIntersecting) load(); }, { rootMargin: '400px' }).observe(end);
    }
    load();
  }

  // ---------- Página "Todas as publicações" de um profissional ----------
  // Grade com rolagem infinita; tocar abre a publicação. Botão para voltar ao perfil.
  function mountPostsPage(root, proId, { onBack, kind } = {}) {
    kind = kind || (location.hash.split('/')[2] === 'reel' ? 'reel' : 'photo');
    root.innerHTML = `<div class="posts-page">
        <div class="posts-top"><button type="button" class="btn ghost sm" data-back-profile>← Voltar para o perfil</button></div>
        <div class="posts-head" data-head></div>
        <div class="pv-tabs" role="tablist">
          <button type="button" role="tab" data-pp-tab="photo" class="${kind === 'photo' ? 'active' : ''}">${ic('grid', 20)} Publicações</button>
          <button type="button" role="tab" data-pp-tab="reel" class="${kind === 'reel' ? 'active' : ''}">${ic('reel', 20)} Vídeos</button>
        </div>
        <div class="gallery-grid posts-grid" data-grid></div>
        <div class="spinner" data-loading></div>
        <div data-end style="height:1px"></div>
      </div>`;
    bindActions(root);
    let backToClinic = null; // publicações de uma clínica: o voltar abre o perfil da clínica
    $('[data-back-profile]', root).addEventListener('click', () => (backToClinic ? openClinicProfile(backToClinic) : onBack?.(proId)));
    const grid = $('[data-grid]', root);
    let offset = 0;
    let more = true;
    let busy = false;
    // Clínica: o nome e a logo vêm do autor (não é um profissional da vitrine)
    api(`/api/professionals/${proId}`).catch(() => api(`/api/social/authors/${proId}`)).then((p) => {
      if (p.clinic) backToClinic = p.clinic;
      $('[data-head]', root).innerHTML = `<div class="row" style="gap:12px">${avatar(p.name, p.photo)}<div><b>${esc(p.name)}</b>
        <div class="muted small">${p.posts_count != null ? `${p.posts_count} ${p.posts_count === 1 ? 'publicação' : 'publicações'}` : esc(p.subtitle || '')}</div></div></div>`;
    }).catch(() => {});
    async function load() {
      if (busy || !more) return;
      busy = true;
      try {
        const want = kind;
        const data = await api(`/api/social/professionals/${proId}/posts?offset=${offset}&limit=24&kind=${want}`);
        if (want !== kind) { busy = false; return; } // trocou de aba no meio
        grid.insertAdjacentHTML('beforeend', data.items.map(gridTile).join(''));
        offset += data.items.length;
        more = data.has_more;
        if (!offset) grid.innerHTML = `<p class="muted" style="grid-column:1/-1">${kind === 'reel' ? 'Nenhum vídeo ainda.' : 'Nenhuma publicação ainda.'}</p>`;
      } catch (e) { toast(e.message, 'error'); more = false; }
      $('[data-loading]', root).classList.toggle('hidden', !more);
      busy = false;
    }
    root.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-pp-tab]');
      if (tab && tab.dataset.ppTab !== kind) {
        kind = tab.dataset.ppTab;
        $$('[data-pp-tab]', root).forEach((b) => b.classList.toggle('active', b === tab));
        const parts = location.hash.split('/');
        if (parts[0] === '#posts') history.replaceState(history.state, '', `#posts/${proId}/${kind}`);
        grid.innerHTML = ''; offset = 0; more = true; busy = false;
        $('[data-loading]', root).classList.remove('hidden');
        load();
        return;
      }
      const open = e.target.closest('[data-post-open]');
      if (open) openPost(Number(open.dataset.postOpen));
    });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((en) => { if (en[0].isIntersecting) load(); }, { rootMargin: '400px' }).observe($('[data-end]', root));
    }
    load();
  }

  // Contador de caracteres embaixo do campo (ex.: 120 / 1.700); o campo não deixa passar do limite
  const CAPTION_MAX = 1700;
  const TEXT_MAX = 3000;
  function charCount(ta, max) {
    ta.maxLength = max;
    const c = document.createElement('small');
    c.className = 'muted char-count';
    const upd = () => { c.textContent = `${ta.value.length.toLocaleString('pt-BR')} / ${max.toLocaleString('pt-BR')}`; c.classList.toggle('full', ta.value.length >= max); };
    ta.addEventListener('input', upd);
    ta.insertAdjacentElement('afterend', c);
    upd();
  }

  // ---------- Nova publicação de texto (sem foto), com 4 fontes ----------
  const FONTS = [['padrao', 'Padrão'], ['classica', 'Clássica'], ['manuscrita', 'Manuscrita'], ['destaque', 'Destaque']];
  function newText(onDone, { base = '/api/social/texts', title = 'Publicar texto' } = {}) {
    let font = 'padrao';
    modal({
      title,
      html: `<div class="form-error hidden" data-err></div>
        <div class="font-pick" role="radiogroup" aria-label="Fonte">${FONTS.map(([k, n], i) => `<button type="button" role="radio" aria-checked="${i === 0}" class="font-${k}${i === 0 ? ' on' : ''}" data-font="${k}">${n}</button>`).join('')}</div>
        <div class="text-post font-padrao text-compose" data-box><textarea data-text rows="6" placeholder="Escreva sua reflexão, dica ou aviso…" aria-label="Texto da publicação"></textarea></div>
        <small class="muted">Até 3.000 caracteres. No feed aparecem as primeiras linhas, com "Ler mais".</small>`,
      actions: [{ label: 'Cancelar', value: null, class: 'secondary' }, {
        label: 'Publicar',
        handler: async (dlg) => {
          const text = $('[data-text]', dlg).value.trim();
          const err = $('[data-err]', dlg);
          if (!text) { err.textContent = 'Escreva o texto da publicação.'; err.classList.remove('hidden'); return false; }
          if (!await contentPledge(base !== '/api/social/texts')) return true; // cancelou: fecha sem publicar
          try { await api(base, { method: 'POST', body: { text, font } }); } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); return false; }
          toast('Texto publicado!');
          onDone?.();
          return true;
        },
      }],
      onOpen: (dlg) => {
        const ta = $('[data-text]', dlg);
        charCount(ta, TEXT_MAX);
        const grow = () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, 420)}px`; };
        ta.addEventListener('input', grow);
        $$('[data-font]', dlg).forEach((b) => b.addEventListener('click', () => {
          font = b.dataset.font;
          $$('[data-font]', dlg).forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); });
          $('[data-box]', dlg).className = `text-post font-${font} text-compose`;
          grow();
        }));
        ta.focus();
      },
    });
  }

  // "Ler mais" no feed e nas publicações abertas
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-more]');
    if (!b) return;
    const box = b.parentElement.querySelector('[data-clamp]');
    box?.classList.remove('clamp', 'clamp-2', 'clamp-4');
    b.remove();
  });

  window.AcoliaSocial = { mountBell, openNotifications, contentPledge, readVideo, charCount, CAPTION_MAX, openNewText: newText, resumeUploads: () => Uploads.resume(), openReels, openNewReel: newReel, officialBadge, mountPostsPage, gridTile, mountHome, openNewPost: newPost, openPost, openComments, bindProfile, postCard, bindActions, setContext: (o) => { ctx = { ...ctx, ...o }; } };
})();
