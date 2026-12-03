'use strict';
// Versão 2.9: páginas para o Google (SEO).
//
//  • Páginas de busca prontas, montadas no servidor (o Google lê sem precisar rodar o app):
//      /profissionais                                  → todas as profissões
//      /profissionais/psicologo                        → psicólogos do Brasil (todos atendem online)
//      /profissionais/psicologo/sao-paulo-sp           → psicólogos em São Paulo - SP
//      /profissionais/psicologo/especialidade/ansiedade → psicólogos para ansiedade
//      /profissionais/psicologo/plano/unimed            → psicólogos que atendem pela Unimed
//    Cada uma tem título, descrição, a lista de profissionais (com link para o perfil), perguntas
//    frequentes e links para as páginas parecidas. Página sem nenhum profissional não entra no Google
//    (noindex) e não vai para o mapa do site.
//  • Perfil de cada profissional: o conteúdo já sai do servidor, com os dados estruturados
//    (schema.org) — e a nota com estrelas só quando há avaliações de verdade.
//  • sitemap.xml (mapa do site) e robots.txt.
//  • Perfis de demonstração (contas de teste) ficam fora do Google.
const express = require('express');
const { db } = require('./db');
const U = require('./util');

const PO = () => require('./portals');
const SP = () => require('./specialties');
const X = () => require('./profileExtras');

const slugify = (s) => U.norm(String(s || '')).replace(/\(a\)|\(o\)/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const escHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const VISIBLE = "p.status = 'aprovado' AND p.subscription_until IS NOT NULL AND p.subscription_until >= date('now', '-1 day') AND COALESCE(p.is_test, 0) = 0";

// "Psicólogo(a)" → "Psicólogos"; "Instrutor(a) de Pilates" → "Instrutores de Pilates"
const PLURAL_FIX = { 'Terapeuta ocupacional': 'Terapeutas ocupacionais' };
function plural(prof) {
  if (PLURAL_FIX[prof]) return PLURAL_FIX[prof];
  const clean = String(prof).replace(/\(a\)/g, '').replace(/\s+/g, ' ').trim();
  const [first, ...rest] = clean.split(' ');
  let p = first;
  if (/[rz]$/i.test(first)) p = `${first}es`;
  else if (/l$/i.test(first)) p = `${first.slice(0, -1)}is`;
  else if (/m$/i.test(first)) p = `${first.slice(0, -1)}ns`;
  else if (!/s$/i.test(first)) p = `${first}s`;
  // "Profissional de Educação Física" → "Profissionais de Educação Física"; "Técnico em Nutrição" → "Técnicos em Nutrição"
  return [p, ...rest].join(' ');
}
const singular = (prof) => String(prof).replace(/\(a\)/g, '').replace(/\s+/g, ' ').trim();

function professions() {
  return PO().ALL_PROFESSIONS.map((label) => ({ label, slug: slugify(label), plural: plural(label), singular: singular(label), portal: PO().portalOfProfession(label) }));
}
const professionBySlug = (s) => professions().find((p) => p.slug === s) || null;

function prosOf(label) {
  return db.prepare(`SELECT p.* FROM professionals p WHERE ${VISIBLE} AND p.profession = ?`).all(label);
}
const citySlug = (p) => `${slugify(p.city)}-${String(p.state || '').toLowerCase()}`;
const R = () => require('./ratings');

// Ordem: mais bem avaliados, depois quem tem mais conteúdo no perfil (foto, sobre, serviços)
function rank(list) {
  const rat = R().allSummaries();
  const fill = (p) => (p.photo ? 1 : 0) + (String(p.bio || '').length > 80 ? 1 : 0) + (p.services && p.services !== '[]' ? 1 : 0) + (p.verified ? 1 : 0);
  return list.sort((a, b) => R().score(rat.get(b.id)) - R().score(rat.get(a.id)) || fill(b) - fill(a) || a.name.localeCompare(b.name, 'pt-BR'));
}

// ---------- HTML ----------
function layout({ origin, path, title, desc, h1, lead = '', body = '', jsonld = [], noindex = false, crumbs = [] }) {
  const canonical = `${origin}${path}`;
  const ld = [...jsonld];
  if (crumbs.length) {
    ld.push({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: `${origin}${c.path}` })) });
  }
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <title>${escHtml(title)}</title>
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="description" content="${escHtml(desc)}">
  ${noindex ? '<meta name="robots" content="noindex, follow">' : `<link rel="canonical" href="${escHtml(canonical)}">`}
  <meta name="theme-color" content="#2e5a4f">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Acolia">
  <meta property="og:title" content="${escHtml(title)}">
  <meta property="og:description" content="${escHtml(desc)}">
  <meta property="og:url" content="${escHtml(canonical)}">
  <meta property="og:image" content="${escHtml(origin)}/img/acolia-icone.png">
  <meta property="og:locale" content="pt_BR">
  <link rel="icon" href="/img/favicon.png" type="image/png">
  <link rel="apple-touch-icon" href="/img/apple-touch-icon.png">
  <link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Jost:wght@400;500&family=Nunito:wght@400;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/css/app.css">
  ${ld.map((j) => `<script type="application/ld+json">${JSON.stringify(j).replace(/</g, '\\u003c')}</script>`).join('\n  ')}
</head>
<body class="seo-page">
  <header class="topbar"><div class="container">
    <a class="brand" href="/"><img class="brand-mark" src="/img/acolia-icone.png" alt="" width="34" height="34" style="object-fit:contain"><img class="brand-word" src="/img/logo-nome.png" alt="Acolia"></a>
    <nav><a class="btn ghost sm" href="/entrar">Entrar</a></nav>
  </div></header>
  <main class="container seo-main">
    ${crumbs.length > 1 ? `<nav class="seo-crumbs" aria-label="Você está em">${crumbs.map((c, i) => (i < crumbs.length - 1 ? `<a href="${escHtml(c.path)}">${escHtml(c.name)}</a>` : `<span>${escHtml(c.name)}</span>`)).join(' <span aria-hidden="true">›</span> ')}</nav>` : ''}
    <h1 class="seo-h1">${escHtml(h1)}</h1>
    ${lead ? `<p class="seo-lead">${lead}</p>` : ''}
    ${body}
    <section class="seo-cta card">
      <h2>Encontre quem combina com você</h2>
      <p>Na Acolia você conversa com o profissional pelo chat, marca a consulta online ou presencial e paga com segurança. Criar a conta é grátis.</p>
      <div class="row" style="gap:8px;flex-wrap:wrap"><a class="btn" href="/cadastro-paciente">Criar conta grátis</a><a class="btn secondary" href="/">Fazer uma busca</a></div>
    </section>
  </main>
  <footer class="seo-foot container"><p class="small muted">© Acolia · Cuidando de você por inteiro · <a href="/profissionais">Todas as profissões</a> · <a href="/politica-agendamento">Política de agendamento</a></p></footer>
</body>
</html>`;
}

function cardHtml(p, rat) {
  const sp = SP().toList(p.specialties).slice(0, 3);
  const r = rat.get(p.id);
  const plans = p.accepts_insurance ? X().plans(p.insurance_plans) : [];
  return `<article class="seo-card card">
    <a class="seo-card-link" href="/${escHtml(p.slug)}" aria-label="Ver o perfil de ${escHtml(p.name)}"></a>
    ${p.photo ? `<img class="seo-photo" src="${escHtml(p.photo)}" alt="${escHtml(p.name)}" width="88" height="88" loading="lazy">` : `<span class="seo-photo ini">${escHtml(p.name.split(' ').map((w) => w[0]).slice(0, 2).join(''))}</span>`}
    <div class="seo-info">
      <h3><a href="/${escHtml(p.slug)}">${escHtml(p.name)}</a></h3>
      <div class="seo-prof">${escHtml(singular(p.profession))}${p.registry ? ` · ${escHtml(p.registry)}` : ''}</div>
      ${r && r.count ? `<div class="seo-rating"><span aria-hidden="true">★</span> <b>${r.avg.toFixed(1).replace('.', ',')}</b> <span class="muted">(${r.count} ${r.count === 1 ? 'avaliação' : 'avaliações'})</span></div>` : ''}
      ${sp.length ? `<div class="seo-tags">${sp.map((s) => `<span>${escHtml(s)}</span>`).join('')}</div>` : ''}
      <div class="seo-meta small muted">${escHtml(p.city)} - ${escHtml(p.state)} · Atende online${p.has_clinic ? ' e presencial' : ''}${plans.length ? ` · Aceita ${escHtml(plans.slice(0, 3).join(', '))}${plans.length > 3 ? ' e outros' : ''}` : ''}</div>
    </div>
  </article>`;
}

function listSection(list) {
  const rat = R().allSummaries();
  return list.length ? `<section class="seo-list">${list.slice(0, 60).map((p) => cardHtml(p, rat)).join('')}</section>`
    : '<section class="card seo-empty"><p>Ainda não temos profissionais cadastrados aqui. Novos profissionais estão chegando à Acolia todos os dias: <a href="/">faça uma busca</a> ou volte em breve.</p></section>';
}
function linksSection(title, links) {
  if (!links.length) return '';
  return `<section class="seo-links"><h2>${escHtml(title)}</h2><div>${links.map((l) => `<a href="${escHtml(l.path)}">${escHtml(l.name)}${l.n ? ` <small>(${l.n})</small>` : ''}</a>`).join('')}</div></section>`;
}
function faqSection(items) {
  return {
    html: `<section class="seo-faq"><h2>Perguntas frequentes</h2>${items.map((f) => `<details><summary>${escHtml(f.q)}</summary><p>${escHtml(f.a)}</p></details>`).join('')}</section>`,
    ld: { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: items.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) },
  };
}
function itemListLd(origin, list) {
  return { '@context': 'https://schema.org', '@type': 'ItemList', itemListElement: list.slice(0, 30).map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${origin}/${p.slug}`, name: p.name })) };
}
const count = (arr, keyFn) => {
  const m = new Map();
  for (const x of arr) for (const k of [].concat(keyFn(x)).filter(Boolean)) m.set(k, (m.get(k) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), 'pt-BR'));
};

// ---------- Páginas ----------
function professionPage(origin, prof, { city = null, specialty = null, plan = null } = {}) {
  let list = prosOf(prof.label);
  const all = list;
  let where = 'no Brasil';
  let pathName = `/profissionais/${prof.slug}`;
  let h1 = `${prof.plural} online`;
  let crumbLast = null;
  if (city) {
    list = list.filter((p) => citySlug(p) === city);
    const any = list[0] || all.find((p) => citySlug(p) === city);
    if (!any) return null;
    where = `em ${any.city} - ${any.state}`;
    pathName += `/${city}`;
    h1 = `${prof.plural} em ${any.city} - ${any.state}`;
    crumbLast = `${any.city} - ${any.state}`;
  }
  if (specialty) {
    list = list.filter((p) => SP().toList(p.specialties).some((s) => slugify(s) === specialty));
    const name = SP().ALL.find((s) => slugify(s) === specialty);
    if (!name) return null;
    where = `para ${name.toLowerCase()}`;
    pathName += `/especialidade/${specialty}`;
    h1 = `${prof.plural} para ${name.toLowerCase()}`;
    crumbLast = name;
  }
  if (plan) {
    const name = X().allPlans().find((x) => slugify(x) === plan);
    if (!name) return null;
    list = list.filter((p) => p.accepts_insurance && X().plans(p.insurance_plans).some((x) => slugify(x) === plan));
    where = `que atendem pela ${name}`;
    pathName += `/plano/${plan}`;
    h1 = `${prof.plural} que atendem pelo plano ${name}`;
    crumbLast = `Plano ${name}`;
  }
  rank(list);
  const n = list.length;
  const title = `${h1}${n ? ` (${n})` : ''} — agende pela Acolia`;
  const desc = n
    ? `${n} ${n === 1 ? prof.singular.toLowerCase() : prof.plural.toLowerCase()} ${where}. Veja perfis, especialidades e avaliações, converse pelo chat e marque consulta online ou presencial.`
    : `Encontre ${prof.plural.toLowerCase()} ${where} na Acolia: perfis, especialidades e avaliações. Converse pelo chat e marque consulta online ou presencial.`;
  const lead = n
    ? `Encontramos <b>${n}</b> ${n === 1 ? escHtml(prof.singular.toLowerCase()) : escHtml(prof.plural.toLowerCase())} ${escHtml(where)}. Todos atendem online${city ? ', e alguns também no consultório' : ''}. Toque no perfil para ver a formação, os serviços e os horários livres.`
    : `Ainda não temos ${escHtml(prof.plural.toLowerCase())} ${escHtml(where)}.`;

  // Links para páginas parecidas
  const cities = count(all, (p) => (p.city ? citySlug(p) : null)).filter(([k]) => k !== city).slice(0, 16)
    .map(([k, c]) => { const p = all.find((x) => citySlug(x) === k); return { name: `${prof.plural} em ${p.city} - ${p.state}`, path: `/profissionais/${prof.slug}/${k}`, n: c }; });
  const specs = count(all, (p) => SP().toList(p.specialties)).filter(([k]) => slugify(k) !== specialty).slice(0, 16)
    .map(([k, c]) => ({ name: `${prof.plural} para ${k.toLowerCase()}`, path: `/profissionais/${prof.slug}/especialidade/${slugify(k)}`, n: c }));
  const plans = count(all.filter((p) => p.accepts_insurance), (p) => X().plans(p.insurance_plans)).filter(([k]) => slugify(k) !== plan).slice(0, 16)
    .map(([k, c]) => ({ name: `Plano ${k}`, path: `/profissionais/${prof.slug}/plano/${slugify(k)}`, n: c }));
  const others = professions().filter((p) => p.portal === prof.portal && p.slug !== prof.slug)
    .map((p) => ({ name: p.plural, path: `/profissionais/${p.slug}`, n: prosOf(p.label).length })).filter((l) => l.n);

  const faq = faqSection([
    { q: `Como marcar consulta com ${prof.singular.toLowerCase()} ${where}?`, a: `Escolha um perfil, veja os horários livres e toque em "Agendar consulta". Você também pode mandar uma mensagem pelo chat da Acolia para tirar dúvidas antes. Criar a conta é grátis.` },
    { q: 'A consulta pode ser online?', a: 'Sim. Todos os profissionais da Acolia atendem online, por videochamada dentro do aplicativo. Quem tem consultório também atende presencialmente: o endereço aparece no perfil.' },
    { q: 'Os profissionais aceitam plano de saúde?', a: 'Alguns sim. No perfil aparece "Aceita plano de saúde" com a lista dos planos. Na busca, escolha "Plano de saúde" e o seu plano para ver só quem atende por ele.' },
    { q: 'Quanto custa a consulta?', a: 'Cada profissional define o valor da consulta e dos serviços (primeira consulta, retorno). Os valores aparecem no perfil para quem tem conta grátis na Acolia.' },
    { q: 'Os profissionais são verificados?', a: 'Para psicologia e psiquiatria, o registro no conselho é conferido no cadastro. Os perfis com o selo azul foram verificados pela equipe da Acolia.' },
  ]);
  const crumbs = [{ name: 'Acolia', path: '/' }, { name: 'Profissionais', path: '/profissionais' }, { name: prof.plural, path: `/profissionais/${prof.slug}` }];
  if (crumbLast) crumbs.push({ name: crumbLast, path: pathName });
  const body = `${listSection(list)}
    ${faq.html}
    ${city ? '' : linksSection(`${prof.plural} por cidade`, cities)}
    ${city ? linksSection(`${prof.plural} em outras cidades`, cities) : ''}
    ${linksSection(`${prof.plural} por especialidade`, specs)}
    ${linksSection(`${prof.plural} por plano de saúde`, plans)}
    ${linksSection('Outras profissões', others)}`;
  return {
    html: layout({ origin, path: pathName, title, desc, h1, lead, body, crumbs, noindex: n === 0, jsonld: [faq.ld, ...(n ? [itemListLd(origin, list)] : [])] }),
    n,
  };
}

function indexPage(origin) {
  const groups = PO().publicList().map((po) => ({
    area: po.area,
    items: po.professions.map((label) => { const p = professionBySlug(slugify(label)); return { name: p.plural, path: `/profissionais/${p.slug}`, n: prosOf(label).length }; }),
  }));
  const body = groups.map((g) => linksSection(g.area, g.items)).join('');
  return layout({ origin, path: '/profissionais', title: 'Profissionais de saúde: psicólogos, nutricionistas, fisioterapeutas e mais — Acolia',
    desc: 'Encontre psicólogos, nutricionistas, fisioterapeutas, educadores físicos e outros profissionais de saúde. Converse pelo chat e marque consulta online ou presencial.',
    h1: 'Profissionais de saúde na Acolia', lead: 'Mente, alimentação e movimento: escolha a profissão para ver os profissionais, por cidade, especialidade e plano de saúde.',
    body, crumbs: [{ name: 'Acolia', path: '/' }, { name: 'Profissionais', path: '/profissionais' }] });
}

// ---------- Perfil: conteúdo no servidor + dados estruturados ----------
function profileSeo(p, origin) {
  if (!p || p.status !== 'aprovado') return { head: '', body: '' };
  const url = `${origin}/${p.slug}`;
  if (p.is_test) return { head: '<meta name="robots" content="noindex, nofollow">', body: '' };
  const sp = SP().toList(p.specialties);
  const r = R().summary(p.id);
  const plans = p.accepts_insurance ? X().plans(p.insurance_plans) : [];
  const services = X().services(p.services);
  const ld = {
    '@context': 'https://schema.org',
    '@type': ['Person'],
    name: p.name,
    jobTitle: singular(p.profession),
    url,
    ...(p.photo ? { image: `${origin}${p.photo}` } : {}),
    ...(p.bio ? { description: U.cleanText(p.bio, 300) } : {}),
    knowsAbout: sp,
    address: { '@type': 'PostalAddress', addressLocality: p.city, addressRegion: p.state, addressCountry: 'BR' },
    ...(p.registry ? { identifier: p.registry } : {}),
    worksFor: { '@type': 'Organization', name: 'Acolia', url: origin },
  };
  // A nota só vai para o Google quando é de verdade (pacientes que fizeram consulta pela Acolia)
  const business = {
    '@context': 'https://schema.org', '@type': 'MedicalBusiness', name: `${p.name} — ${singular(p.profession)}`, url,
    ...(p.photo ? { image: `${origin}${p.photo}` } : {}),
    address: { '@type': 'PostalAddress', addressLocality: p.city, addressRegion: p.state, addressCountry: 'BR', ...(p.has_clinic && p.clinic_address ? { streetAddress: p.clinic_address } : {}) },
    ...(r && r.count ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: r.avg.toFixed(1), reviewCount: r.count, bestRating: 5, worstRating: 1 } } : {}),
    ...(plans.length ? { paymentAccepted: ['Particular', ...plans].join(', ') } : {}),
  };
  const head = `<link rel="canonical" href="${escHtml(url)}">
  <meta property="og:url" content="${escHtml(url)}">
  ${p.photo ? `<meta property="og:image" content="${escHtml(origin + p.photo)}">` : ''}
  <script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
  <script type="application/ld+json">${JSON.stringify(business).replace(/</g, '\\u003c')}</script>`;
  const prof = professionBySlug(slugify(p.profession));
  // Conteúdo lido pelo Google (o app troca por o perfil completo assim que carrega)
  const body = `<article class="seo-profile card" data-ssr>
      ${p.photo ? `<img src="${escHtml(p.photo)}" alt="${escHtml(p.name)}" width="96" height="96" style="border-radius:50%;object-fit:cover">` : ''}
      <h1>${escHtml(p.name)}</h1>
      <p><b>${escHtml(singular(p.profession))}</b>${p.registry ? ` · ${escHtml(p.registry)}` : ''} · ${escHtml(p.city)} - ${escHtml(p.state)}</p>
      ${r && r.count ? `<p>★ ${r.avg.toFixed(1).replace('.', ',')} (${r.count} ${r.count === 1 ? 'avaliação' : 'avaliações'})</p>` : ''}
      ${sp.length ? `<h2>Especialidades</h2><p>${escHtml(sp.join(', '))}</p>` : ''}
      ${p.bio ? `<h2>Sobre</h2><p>${escHtml(p.bio)}</p>` : ''}
      ${p.curriculum ? `<h2>Formação e experiência</h2><p>${escHtml(p.curriculum)}</p>` : ''}
      ${services.length ? `<h2>Serviços</h2><ul>${services.map((s) => `<li>${escHtml(s.name)}</li>`).join('')}</ul>` : ''}
      <p>Atende online${p.has_clinic ? ` e presencial${p.clinic_address ? ` (${escHtml(p.clinic_address)})` : ''}` : ''}.${plans.length ? ` Aceita os planos: ${escHtml(plans.join(', '))}.` : ''}</p>
      ${prof ? `<p><a href="/profissionais/${prof.slug}/${citySlug(p)}">${escHtml(prof.plural)} em ${escHtml(p.city)} - ${escHtml(p.state)}</a></p>` : ''}
    </article>`;
  return { head, body, description: `${singular(p.profession)}${p.registry ? ` (${p.registry})` : ''} em ${p.city} - ${p.state}${sp.length ? `. ${sp.slice(0, 4).join(', ')}` : ''}${r && r.count ? `. Nota ${r.avg.toFixed(1).replace('.', ',')} em ${r.count} avaliação(ões)` : ''}. Agende pela Acolia: online ou presencial.` };
}

// ---------- Mapa do site e robots ----------
function sitemap(origin) {
  const urls = [{ loc: '/', pr: '1.0' }, { loc: '/profissionais', pr: '0.8' }];
  for (const prof of professions()) {
    const all = prosOf(prof.label);
    if (!all.length) continue;
    urls.push({ loc: `/profissionais/${prof.slug}`, pr: '0.8' });
    for (const [k] of count(all, (p) => (p.city ? citySlug(p) : null))) urls.push({ loc: `/profissionais/${prof.slug}/${k}`, pr: '0.7' });
    for (const [k] of count(all, (p) => SP().toList(p.specialties))) urls.push({ loc: `/profissionais/${prof.slug}/especialidade/${slugify(k)}`, pr: '0.6' });
    for (const [k] of count(all.filter((p) => p.accepts_insurance), (p) => X().plans(p.insurance_plans))) urls.push({ loc: `/profissionais/${prof.slug}/plano/${slugify(k)}`, pr: '0.6' });
  }
  for (const p of db.prepare(`SELECT slug, created_at FROM professionals p WHERE ${VISIBLE} AND p.slug IS NOT NULL`).all()) {
    urls.push({ loc: `/${p.slug}`, pr: '0.7', mod: String(p.created_at || '').slice(0, 10) });
  }
  const today = new Date().toISOString().slice(0, 10);
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${escHtml(origin + u.loc)}</loc><lastmod>${u.mod || today}</lastmod><priority>${u.pr}</priority></url>`).join('\n')}
</urlset>
`;
}

const router = express.Router();
const originOf = (req) => `${req.get('x-forwarded-proto') || req.protocol}://${req.get('host')}`;
const send = (res, html, status = 200) => { res.set('Cache-Control', 'public, max-age=600'); res.status(status).type('html').send(html); };

router.get('/robots.txt', (req, res) => {
  res.type('text/plain').send(`User-agent: *
Allow: /
Disallow: /api/
Disallow: /app
Disallow: /painel
Disallow: /admin
Disallow: /agenda/
Disallow: /entrar
Disallow: /chamada
Disallow: /atendimento

Sitemap: ${originOf(req)}/sitemap.xml
`);
});
router.get('/sitemap.xml', (req, res) => {
  res.set('Cache-Control', 'public, max-age=3600');
  res.type('application/xml').send(sitemap(originOf(req)));
});
router.get('/profissionais', (req, res) => send(res, indexPage(originOf(req))));
router.get('/profissionais/:prof', (req, res, next) => {
  const prof = professionBySlug(req.params.prof);
  if (!prof) return next();
  send(res, professionPage(originOf(req), prof).html);
});
router.get('/profissionais/:prof/especialidade/:sp', (req, res, next) => {
  const prof = professionBySlug(req.params.prof);
  const page = prof && professionPage(originOf(req), prof, { specialty: req.params.sp });
  if (!page) return next();
  send(res, page.html);
});
router.get('/profissionais/:prof/plano/:plan', (req, res, next) => {
  const prof = professionBySlug(req.params.prof);
  const page = prof && professionPage(originOf(req), prof, { plan: req.params.plan });
  if (!page) return next();
  send(res, page.html);
});
router.get('/profissionais/:prof/:city', (req, res, next) => {
  const prof = professionBySlug(req.params.prof);
  if (!prof || !/^[a-z0-9-]+-[a-z]{2}$/.test(req.params.city)) return next();
  const page = professionPage(originOf(req), prof, { city: req.params.city });
  if (!page) return next();
  send(res, page.html);
});

module.exports = { router, profileSeo, sitemap, professions, slugify, plural };
