'use strict';
const { todayISO, addDaysISO } = require('./util');
const maps = require('./maps');

// Valores (versão 1.2.1): online e presencial (a presencial pode ser o mesmo valor da online)
function prices(p) {
  const online = p.price_cents;
  const pres = p.has_clinic ? (p.price_presencial_cents != null ? p.price_presencial_cents : online) : null;
  const all = [online, pres].filter((v) => v != null);
  return { price_cents: online, price_presencial_cents: pres, price_min_cents: all.length ? Math.min(...all) : null,
    price_same: pres == null || pres === online };
}

// Mapa da clínica (só para quem tem conta): usa o link do Google Maps ou, sem link, o endereço
function clinicMap(p) {
  if (!p.has_clinic) return { maps_url: '', map_embed: '' };
  const address = [p.clinic_address, p.city && `${p.city} - ${p.state}`].filter(Boolean).join(', ');
  const query = p.maps_query || maps.mapQuery(p.maps_url, p.clinic_address ? address : '');
  return { maps_url: p.maps_url || (query ? maps.searchUrl(query) : ''), map_embed: maps.embedUrl(query) };
}

// Profissional aparece na vitrine se estiver aprovado e com a mensalidade em dia.
// A assinatura vale até o dia do vencimento e mais 1 dia (no outro dia a conta é bloqueada).
const VISIBLE_SQL = "p.status = 'aprovado' AND p.subscription_until IS NOT NULL AND p.subscription_until >= date('now', '-1 day')";

function isVisible(p) {
  return p.status === 'aprovado' && !!p.subscription_until && p.subscription_until >= addDaysISO(todayISO(), -1);
}

function parsePackages(json) {
  try {
    const arr = JSON.parse(json || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

const GALLERY_SLOTS = 6;
const PROFILE_POSTS = 4; // publicações que aparecem no perfil

// Fotos do perfil (sem feed): até 4, na ordem em que o profissional colocou
const PHOTO_SLOTS = 4;
function parsePhotos(json) {
  let arr;
  try { arr = JSON.parse(json || '[]'); } catch { arr = []; }
  return (Array.isArray(arr) ? arr : []).filter((u) => typeof u === 'string' && u.startsWith('/uploads/')).slice(0, PHOTO_SLOTS);
}
// Galeria: 6 posições fixas (Foto 1 a Foto 6); posição vazia = null
function parseGallery(json) {
  let arr;
  try { arr = JSON.parse(json || '[]'); } catch { arr = []; }
  if (!Array.isArray(arr)) arr = [];
  return Array.from({ length: GALLERY_SLOTS }, (_, i) => (typeof arr[i] === 'string' && arr[i].startsWith('/uploads/') ? arr[i] : null));
}

// Visitante sem conta vê: nome, profissão, registro, especialidades, o "Sobre", Instagram, se aceita
// plano de saúde, se atende presencial, seguidores e até 2 fotos da galeria (sem ampliar).
// Valores, sessões (duração e pacotes), localização (cidade, estado, endereço e mapa) e o resto da
// galeria ficam para quem cria a conta grátis.
// Fotos abertas para o visitante: 1 foto → 0, 2 ou 3 fotos → 1, 4 ou mais → 2 (vídeos/Reels: nenhum)
function freeGalleryCount(n) {
  if (n <= 1) return 0;
  if (n <= 3) return 1;
  return 2;
}
// Visitante: "Sobre" resumido (o "Ler mais" pede conta) — o texto inteiro nem sai do servidor
const BIO_FREE = 260;
function shortBio(bio) {
  const text = String(bio || '');
  const lines = text.split('\n');
  let cut = lines.length > 4 ? lines.slice(0, 4).join('\n') : text;
  if (cut.length > BIO_FREE) cut = cut.slice(0, BIO_FREE).replace(/\s+\S*$/, '');
  return cut.length < text.length ? { bio: `${cut.trimEnd()}…`, bio_more: true } : { bio: text, bio_more: false };
}

// viewerTest: quem está vendo é a conta de teste (o "dia disponível" de conta de teste só aparece
// para conta de teste, e vice-versa: consultas de teste nunca se misturam com as de verdade)
function publicProfessional(p, { loggedIn = false, favorite = false, viewerTest = false, viewerPatientId = null } = {}) {
  const base = {
    id: p.id,
    slug: p.slug,
    name: p.name,
    profession: p.profession,
    registry: p.registry,
    bio: p.bio,
    specialties: p.specialties,
    photo: p.photo,
    verified: !!p.verified, // selo azul (a equipe conferiu os dados)
    portal: p.portal || 'psi',
    photos: parsePhotos(p.profile_photos), // até 4 fotos do perfil
    rating: require('./ratings').summary(p.id), // { avg, count } ou null
  };
  const { db } = require('./db');
  const { recent, recentReels, photosCount, reelsCount, gallery, social: socialCounts } = postsSummary(p.id);
  const social = {
    ...socialCounts,
    following_count: db.prepare("SELECT COUNT(*) n FROM follows WHERE follower_role = 'professional' AND follower_id = ?").get(p.id).n + 1,
  };
  const common = {
    state: p.state,
    city: p.city,
    has_clinic: !!p.has_clinic,
    accepts_insurance: !!p.accepts_insurance,
    // "Aceitar mensagens e agendamentos" desligado: o perfil aparece, mas não recebe mensagens nem marcações
    accepts_messages: p.accepts_messages !== 0,
    instagram: p.instagram || '',
    social: require('./social').list(p), // Instagram, TikTok, X, YouTube: no perfil só o ícone
    // Próximo dia com horário livre na agenda (aparece para todos, até sem conta)
    // (paciente logado: pula o dia em que ele já tem consulta — uma por dia)
    next_available: !!p.is_test === !!viewerTest ? require('./agenda').nextAvailableFor(p, viewerPatientId) : null,
    // Profissional Teste visto por conta de verdade: a agenda só abre para o Paciente Teste
    test_only: !!p.is_test && !viewerTest,
    // Marca pelo app (calendário) só quem tem recebimento automático; sem ele, combina pela conversa
    // Versão 2.6: online pelo app só com recebimento automático; presencial marca e paga no consultório
    ...(({ online, presencial }) => ({ books_online: online, books_presencial: presencial }))(require('./booking').bookable(p)),
    // Versão 3.2: clínicas em que atende
    clinics: (() => { try { return require('./clinicTeam').clinicsOfPro(p.id).map((c) => ({ name: c.name, slug: c.slug, logo: c.logo })); } catch { return []; } })(),
    // Conta de teste vista por conta real: só o dia para o cartão da vitrine (marcar continua só para o Paciente Teste)
    next_hint: p.is_test && !viewerTest ? (({ date, label } = {}) => (date ? { date, label } : null))(require('./agenda').nextAvailable(p) || undefined) : null,
  };
  Object.assign(common, require('./profileExtras').publicFields(p, { locked: !loggedIn }));
  if (!loggedIn) {
    const { state, city, ...visible } = common; // localização só com conta
    const free = freeGalleryCount(gallery.length);
    // Especialidades: só as 2 primeiras (o "+N" pede conta)
    const sp = require('./specialties').toList(p.specialties);
    return {
      ...base,
      ...shortBio(p.bio),
      specialties: sp.slice(0, 2).join(', '),
      specialties_total: sp.length,
      ...visible,
      ...social,
      locked: true,
      has_price: p.price_cents != null,
      has_session_minutes: !!p.session_minutes,
      gallery: gallery.slice(0, free),
      gallery_hidden: photosCount - free,
      reels: [],
      reels_hidden: reelsCount,
    };
  }
  return {
    ...base,
    locked: false,
    favorite: !!favorite,
    ...common,
    ...social,
    session_minutes: p.session_minutes || null,
    ...prices(p),
    clinic_name: p.has_clinic ? p.clinic_name : '',
    clinic_address: p.has_clinic ? p.clinic_address : '',
    ...clinicMap(p),
    addresses: require('./booking').addresses(p), // todos os endereços de atendimento presencial
    gallery,
    gallery_posts: recent.map((r) => ({ ...r, count: Math.max(1, db.prepare('SELECT COUNT(*) n FROM post_images WHERE post_id = ?').get(r.id).n) })),
    reels_posts: recentReels.map((r) => ({ ...r, kind: 'reel', count: 1 })),
    gallery_hidden: 0,
  };
}

// Publicações do perfil (profissional ou clínica): aba "Publicações" (fotos e textos) e aba "Vídeos", 4 de cada;
// contagens e seguidores (+1: a Acolia Brasil segue todo mundo)
function postsSummary(authorId) {
  const { db } = require('./db');
  const recent = db.prepare(`SELECT id, image, thumb, kind, caption, font FROM posts WHERE professional_id = ? AND kind <> 'reel' ORDER BY id DESC LIMIT ${PROFILE_POSTS}`).all(authorId)
    .map((r) => (r.kind === 'text' ? { id: r.id, kind: 'text', caption: r.caption.slice(0, 300), font: r.font || 'padrao' } : { id: r.id, image: r.image, thumb: r.thumb, kind: 'photo' }));
  const recentReels = db.prepare(`SELECT id, image, thumb FROM posts WHERE professional_id = ? AND kind = 'reel' ORDER BY id DESC LIMIT ${PROFILE_POSTS}`).all(authorId);
  const postsCount = db.prepare('SELECT COUNT(*) n FROM posts WHERE professional_id = ?').get(authorId).n;
  const reelsCount = db.prepare("SELECT COUNT(*) n FROM posts WHERE professional_id = ? AND kind = 'reel'").get(authorId).n;
  const photosCount = postsCount - reelsCount; // fotos + textos
  // Visitante: foto vira a miniatura (600 px); texto vai como texto
  const gallery = recent.map((r) => (r.kind === 'text' ? { kind: 'text', caption: r.caption, font: r.font } : r.thumb || r.image));
  return {
    recent, recentReels, photosCount, reelsCount, gallery,
    social: {
      posts_count: postsCount, photos_count: photosCount, reels_count: reelsCount,
      followers_count: db.prepare('SELECT COUNT(*) n FROM follows WHERE professional_id = ?').get(authorId).n + 1,
    },
  };
}
// Parte das publicações no perfil: visitante vê 1 ou 2 e o resto pede conta; com conta, as 4 mais recentes de cada aba
function postsForProfile(authorId, loggedIn) {
  const { db } = require('./db');
  const S = postsSummary(authorId);
  if (!loggedIn) {
    const free = freeGalleryCount(S.gallery.length);
    return { ...S.social, gallery: S.gallery.slice(0, free), gallery_hidden: S.photosCount - free, reels: [], reels_hidden: S.reelsCount };
  }
  return {
    ...S.social, gallery: S.gallery, gallery_hidden: 0,
    gallery_posts: S.recent.map((r) => ({ ...r, count: Math.max(1, db.prepare('SELECT COUNT(*) n FROM post_images WHERE post_id = ?').get(r.id).n) })),
    reels_posts: S.recentReels.map((r) => ({ ...r, kind: 'reel', count: 1 })),
  };
}

function ownProfessional(p) {
  return {
    id: p.id,
    slug: p.slug,
    code: p.code,
    name: p.name,
    legal_name: p.legal_name || p.name, // nome completo (vai nos documentos)
    profession: p.profession,
    registry: p.registry,
    email: require('./portals').plainEmail(p.email),
    portal: p.portal || 'psi',
    phone: p.phone,
    status: p.status,
    bio: p.bio,
    specialties: p.specialties,
    photo: p.photo,
    price_cents: p.price_cents,
    price_presencial_cents: p.price_presencial_cents,
    presencial_price: p.price_presencial_cents != null ? 'diff' : 'same',
    state: p.state,
    city: p.city,
    has_clinic: !!p.has_clinic,
    accepts_insurance: !!p.accepts_insurance,
    accepts_messages: p.accepts_messages !== 0,
    plan: p.plan || 'mensal-30',
    clinic_name: p.clinic_name,
    clinic_address: p.clinic_address,
    maps_url: p.maps_url || '',
    map_embed: clinicMap(p).map_embed,
    extra_addresses: require('./booking').parseExtra(p.extra_addresses).map(({ name, address, city, state, maps_url }) => ({ name, address, city, state, maps_url })),
    pix_key: p.pix_key,
    session_minutes: p.session_minutes || null,
    instagram: p.instagram || '',
    social: require('./social').list(p),
    social_values: require('./social').values(p),
    gallery: parseGallery(p.gallery),
    photos: parsePhotos(p.profile_photos),
    subscription_until: p.subscription_until,
    visible: isVisible(p),
    created_at: p.created_at,
    verified: !!p.verified,
    verified_seen: p.verified_seen !== 0,
    trial: !!p.trial,
    rating: require('./ratings').summary(p.id),
    gender: p.gender || '',
    insurance_plans: require('./profileExtras').plans(p.insurance_plans),
    services: require('./profileExtras').services(p.services),
    curriculum: p.curriculum || '',
  };
}

function ownPatient(p) {
  return {
    id: p.id,
    name: p.name,
    display_name: '', // não existe mais "nome exibido": aparece o nome registrado
    handle: p.handle || '',
    cpf_masked: `***.${p.cpf.slice(3, 6)}.${p.cpf.slice(6, 9)}-**`,
    birth_date: p.birth_date || '',
    phone: p.phone || '',
    state: p.state,
    city: p.city,
    photo: p.photo,
    last_portal: p.last_portal || '',
  };
}

module.exports = { postsSummary, postsForProfile, prices, clinicMap, PROFILE_POSTS, freeGalleryCount, VISIBLE_SQL, isVisible, parsePackages, parseGallery, GALLERY_SLOTS, parsePhotos, PHOTO_SLOTS, publicProfessional, ownProfessional, ownPatient };
