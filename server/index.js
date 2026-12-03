'use strict';
const http = require('node:http');
const path = require('node:path');
const express = require('express');
const U = require('./util');
const cloud = require('./cloud');
// Os módulos que abrem o banco são carregados só depois de restaurá-lo da nuvem (ver start()).

// Cria o administrador geral na primeira execução
function ensureAdmin() {
  const { db } = require('./db');
  const username = process.env.ADMIN_USER || 'admin';
  if (db.prepare('SELECT 1 FROM admins').get()) return;
  const password = process.env.ADMIN_PASSWORD || U.randomPassword(12);
  db.prepare('INSERT INTO admins (username, password_hash) VALUES (?, ?)').run(username, U.hashPassword(password));
  console.log('\n==============================================');
  console.log(' Administrador geral criado');
  console.log(`   usuário: ${username}`);
  console.log(`   senha:   ${process.env.ADMIN_PASSWORD ? '(a definida em ADMIN_PASSWORD)' : password}`);
  console.log(' Troque a senha no painel /admin após entrar.');
  console.log('==============================================\n');
}

function createApp() {
  const { attachSession } = require('./auth');
  require('./trial'); // 7 dias grátis e selo de verificado (colunas e tabela)
  require('./ratings'); // avaliações das consultas (tabela)
  require('./reviews'); // avaliações com comentário (colunas)
  require('./stats'); // estatísticas do perfil (tabela)
  require('./qa'); // perguntas e respostas (tabelas)
  require('./clinicTeam'); // clínicas: convites, recepção, agenda e financeiro (versão 3.2)
  require('./booking'); // vários endereços e formas de pagamento das consultas (colunas)
  require('./profileExtras'); // gênero, planos de saúde, serviços e currículo (colunas)
  const { UPLOAD_DIR } = require('./upload');
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? 1 : process.env.TRUST_PROXY);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
    next();
  });
  app.use(express.json({ limit: '100kb' }));
  // Menos internet: JSON da API compactado
  app.use('/api', require('./compress').compressJson);
  // Depois de qualquer alteração bem-sucedida, agenda uma cópia do banco na nuvem
  app.use((req, res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      res.on('finish', () => { if (res.statusCode < 400) cloud.scheduleBackup(); });
    }
    next();
  });
  app.use(attachSession);

  // Bloqueia requisições de outros sites que tentem usar o cookie (CSRF)
  app.use('/api', (req, _res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) return next(new U.HttpError(403, 'Origem não permitida.'));
    next();
  });

  // Respostas da API nunca ficam guardadas no navegador (ex.: depois de sair, não mostra a conta antiga)
  app.use('/api', (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  // Conta bloqueada: só consegue ver quem é (tela de bloqueio), sair e excluir a própria conta
  const BLOCKED_OK = ['/auth/me', '/auth/logout', '/config', '/professional/delete', '/patient/delete', '/clinic/delete', '/push/unsubscribe'];
  app.use('/api', (req, _res, next) => {
    // Mensalidade vencida: pode pagar o Pix da renovação (e a conta volta na hora)
    if (req.auth?.blocked === 'vencido' && req.path.startsWith('/plataforma/pagamento/renovar')) return next();
    // Mensalidade vencida (não é bloqueio do admin): entra e VÊ o painel, mas não muda nada até pagar
    if (req.auth?.blocked === 'vencido' && req.method === 'GET') return next();
    if (req.auth?.blocked === 'vencido' && !BLOCKED_OK.includes(req.path)) {
      return next(Object.assign(new U.HttpError(402, 'Sua mensalidade está pendente. Pague para voltar a usar a Acolia.'), { extra: { needs_payment: true } }));
    }
    if (req.auth?.blocked && !BLOCKED_OK.includes(req.path)) {
      return next(Object.assign(new U.HttpError(423, 'Perfil bloqueado. Fale com a administração.'), { blocked: true }));
    }
    next();
  });
  // Senha de acesso único (gerada pelo admin): só vê a tela "Crie a sua senha" até criar a própria.
  // A secretária não é barrada (a senha é do profissional).
  const FIRST_PW_OK = [...BLOCKED_OK, '/professional/first-password', '/clinic/first-password'];
  app.use('/api', (req, _res, next) => {
    const r = req.auth?.role;
    if ((r === 'professional' || r === 'clinic') && !req.auth.secretary && require('./accountState').needsPassword(req.auth.user) && !FIRST_PW_OK.includes(req.path)) {
      return next(Object.assign(new U.HttpError(428, 'Crie a sua senha para continuar.'), { extra: { needs_password: true } }));
    }
    next();
  });
  // Profissional sem CPF (conta antiga): só vê a tela "Coloque seu CPF" até informar
  const NEEDS_CPF_OK = [...BLOCKED_OK, '/professional/cpf', '/professional/first-password'];
  app.use('/api', (req, _res, next) => {
    if (req.auth?.role === 'professional' && require('./accountState').needsCpf(req.auth.user) && !NEEDS_CPF_OK.includes(req.path)) {
      return next(Object.assign(new U.HttpError(428, 'Informe o seu CPF para liberar a plataforma.'), { extra: { needs_cpf: true } }));
    }
    next();
  });
  // Secretária (versão 1.1.3): o que ela não pode fazer é barrado aqui; e as mensagens que ela manda
  // ficam marcadas (o pedido inteiro "sabe" que foi ela)
  const SEC = require('./secretary');
  app.use(SEC.guard);
  app.use(SEC.logger); // versão 3.1: o que a secretária faz fica registrado
  app.use((req, _res, next) => SEC.ctx.run({ secretaryId: req.auth?.secretary?.id || null }, next));
  require('./clinics'); // tabela das clínicas (versão 1.3)
  require('./blocklist'); // lista de bloqueados (cria a tabela e inclui quem já estava bloqueado)
  app.use('/api/auth', require('./routes/auth').router);
  app.use('/api/plataforma', require('./routes/platformPay').router); // mensalidade da Acolia pelo Pix (SyncPay)
  app.use('/api', require('./routes/public').router);
  app.use('/api/patient', require('./routes/patient').router);
  app.use('/api/clinic', require('./routes/clinic').router); // painel da clínica (versão 1.3)
  app.use('/api/professional/finance', require('./routes/finance').router); // Financeiro (só o profissional)
  app.use(require('./calendarFeed').publicRouter); // Google Agenda: link de assinatura (versão 2.8)
  app.use('/api/calendar-feed', require('./calendarFeed').router);
  app.use('/api/qa', require('./qa').router); // perguntas e respostas (versão 3.0)
  app.use('/api/meus-dados', require('./myData').router); // baixar meus dados (LGPD, versão 3.10)
  app.use('/api/secretaria', require('./routes/secretary').router); // convite e troca de profissional (versão 3.1)
  app.use('/api/clinica', require('./routes/clinicInvite').router); // convite da clínica para o profissional (versão 3.2)
  app.get('/clinica/convite/:token', (_req, res) => res.sendFile(path.join(pub, 'clinica-convite.html')));
  app.get('/secretaria/:token', (_req, res) => res.sendFile(path.join(pub, 'secretaria.html')));
  app.use('/api/professional/records', require('./records').router); // prontuário eletrônico (versão 2.8)
  app.use('/api/professional', require('./routes/professional').router);
  app.use('/api/chat', require('./routes/chat').router);
  app.use('/api/support', require('./routes/support').router); // Suporte Acolia (conversa fixa no topo)
  app.use('/api/social', require('./routes/social').router);
  app.use('/api/push', require('./routes/push').router);
  app.use('/api/calls', require('./routes/calls').router);
  app.use('/api/agenda', require('./routes/agenda').router); // agenda, consultas e pagamento por Pix
  app.use('/api/admin', require('./routes/admin').router);
  app.use('/api/docs', require('./routes/docs').router);
  app.use('/api/plans', require('./routes/plans').router); // planos e evolução (Nutri e Fisio) // atestado, receita e encaminhamento
  app.use('/api', (_req, _res, next) => next(new U.HttpError(404, 'Rota não encontrada.')));

  // Fotos: se não estiverem no disco (servidor reiniciou), baixa da nuvem
  app.get('/uploads/:name', async (req, _res, next) => {
    await cloud.ensureLocalFile('uploads', path.join(UPLOAD_DIR, path.basename(req.params.name)));
    next();
  });
  app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d', immutable: true }));
  const pub = path.join(__dirname, '..', 'public');
  // Portais (versão 2.0): com os portais ligados, a página inicial é a da Acolia (leva aos 3 portais),
  // cada portal tem a sua (site.com/psi, /nutri, /fisio) e o ícone do app é a logo oficial nova.
  // Desligados, tudo volta a ser como antes (a página inicial é a do Psi e os ícones antigos).
  const PO = require('./portals');
  const fsx = require('node:fs');
  const indexHtml = fsx.readFileSync(path.join(pub, 'index.html'), 'utf8');
  app.get('/', (req, res, next) => (PO.enabled() ? res.sendFile(path.join(pub, 'inicio.html')) : next()));
  app.get(/^\/(psi|nutri|fisio|med|odonto)\/?$/, (req, res, next) => {
    if (!PO.enabled()) return next();
    const k = req.params[0];
    res.setHeader('Set-Cookie', `${PO.COOKIE}=${k}; Path=/; Max-Age=31536000; SameSite=Lax`);
    res.type('html').send(indexHtml.replace('<html lang="pt-BR">', `<html lang="pt-BR" data-portal="${k}">`));
  });
  const NEW_ICONS = new Set(['/img/app-icon-192.png', '/img/app-icon-512.png', '/img/app-icon-maskable-512.png', '/img/apple-touch-icon.png', '/img/favicon.png']);
  app.use((req, res, next) => {
    // Ícones: sempre confere de novo (ao ligar/desligar os portais o ícone muda no mesmo endereço)
    if (NEW_ICONS.has(req.path)) res.setHeader('Cache-Control', 'no-cache');
    if (NEW_ICONS.has(req.path)) req.url = req.url.replace('/img/', '/img/v3/'); // ícone oficial (quadrado verde com o símbolo)
    next();
  });
  // Manifesto do app: com os portais ligados, o app instalado usa a logo oficial nova (endereço próprio
  // /img/v2/, para o celular não reaproveitar o ícone antigo) e o nome "Saúde ao seu alcance"
  const manifest = JSON.parse(fsx.readFileSync(path.join(pub, 'manifest.webmanifest'), 'utf8'));
  app.get('/manifest.webmanifest', (_req, res, next) => {
    if (!PO.enabled()) return next();
    const v2 = (x) => ({ ...x, src: x.src.replace('/img/', '/img/v3/') }); // ícone oficial novo (quadrado verde)
    res.setHeader('Cache-Control', 'no-cache');
    res.type('application/manifest+json').send(JSON.stringify({
      ...manifest, name: 'Acolia — Saúde ao seu alcance',
      description: 'Psicologia, nutrição, fisioterapia, medicina e odontologia num só aplicativo: profissionais verificados, chat, agenda e consulta online ou presencial.',
      icons: manifest.icons.map(v2), shortcuts: manifest.shortcuts.map((s) => ({ ...s, icons: s.icons.map(v2) })),
    }));
  });
  // Páginas, CSS e JS já compactados (Brotli/gzip) e imagens com cache no aparelho
  app.use(require('./seo').router); // páginas para o Google, sitemap.xml e robots.txt (versão 2.9)
  app.use(require('./compress').staticCompressed(pub));
  app.use(express.static(pub, { extensions: ['html'], maxAge: '1d' }));
  // Publicação compartilhada (aviãozinho): qualquer pessoa vê. A página já sai com a prévia
  // (foto, nome e descrição) para aparecer bonita no WhatsApp e em outras redes.
  const postHtml = require('node:fs').readFileSync(path.join(pub, 'post.html'), 'utf8');
  app.get('/p/:id', (req, res) => {
    const { db } = require('./db');
    const safe = (t, n) => U.cleanText(t, n).replace(/[<>&"]/g, '');
    const post = db.prepare('SELECT po.*, p.name, p.profession FROM posts po JOIN professionals p ON p.id = po.professional_id WHERE po.id = ?').get(Number(req.params.id));
    let html = postHtml;
    if (post && require('./routes/social').socialPro(post.professional_id)) {
      const origin = `${req.get('x-forwarded-proto') || req.protocol}://${req.get('host')}`;
      const title = safe(`${post.name} na Acolia`, 120);
      const desc = safe(post.caption || `Veja a publicação de ${post.name} (${post.profession}) na Acolia.`, 200);
      const img = `${origin}${post.thumb || post.image || '/img/app-icon-512.png'}`; // texto: usa o ícone da Acolia
      html = html
        .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
        .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${desc}">`)
        .replace(/<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${title}">`)
        .replace(/<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${desc}">`)
        .replace(/<meta property="og:image"[^>]*>/, `<meta property="og:image" content="${img}">
  <meta property="og:type" content="article">
  <meta property="og:url" content="${origin}/p/${post.id}">
  <meta name="twitter:card" content="summary_large_image">`);
    }
    res.type('html').send(html);
  });
  // Verificação pública de documento (QR Code do atestado/receita/encaminhamento)
  app.get('/v/:code', (_req, res) => res.sendFile(path.join(pub, 'verificar.html')));
  // Link próprio do profissional: site.com/<slug> abre o perfil dele
  const profileHtml = require('node:fs').readFileSync(path.join(pub, 'profissional.html'), 'utf8');
  const clinicHtml = require('node:fs').readFileSync(path.join(pub, 'clinica-perfil.html'), 'utf8');
  app.get(/^\/([a-zA-Z0-9-]{3,40})\/?$/, (req, res, next) => {
    const { db } = require('./db');
    const slug = req.params[0].toLowerCase();
    const p = db.prepare("SELECT * FROM professionals WHERE slug = ? AND status <> 'excluido'").get(slug);
    if (!p) {
      // Clínica: site.com/<slug> abre o perfil da clínica
      const c = db.prepare("SELECT name, city, state FROM clinics WHERE slug = ? AND status <> 'excluido'").get(slug);
      if (!c) return next();
      const title = U.cleanText(`${c.name} — clínica em ${c.city} - ${c.state} | Acolia`, 160).replace(/[<>&"]/g, '');
      return res.type('html').send(clinicHtml.replace(/<title>[^<]*<\/title>/, `<title>${title}</title>
  <meta property="og:title" content="${title}">
  <meta property="og:image" content="/img/app-icon-512.png">`).replace('<body>', `<body data-slug="${slug}">`));
    }
    const official = p.status === 'oficial';
    const title = U.cleanText(official ? `${p.name} — perfil oficial | Acolia` : `${p.name} — ${p.profession} | Acolia`, 160).replace(/[<>&"]/g, '');
    // Versão 2.9: conteúdo e dados estruturados para o Google (perfis de demonstração ficam fora)
    const seo = official ? { head: '', body: '' } : require('./seo').profileSeo(p, `${req.get('x-forwarded-proto') || req.protocol}://${req.get('host')}`);
    const desc = U.cleanText(official ? 'Perfil oficial da Acolia: saúde mental ao seu alcance. Veja as publicações.'
      : seo.description || `${p.profession}${p.registry ? ` (${p.registry})` : ''}. Veja o perfil e agende sua consulta online pela Acolia.`, 300).replace(/[<>&"]/g, '');
    const html = profileHtml
      .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>
  <meta name="description" content="${desc}">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${desc}">
  <meta property="og:image" content="/img/app-icon-512.png">
  <meta property="og:type" content="profile">
  ${seo.head}`)
      .replace('<div data-profile><div class="spinner"></div></div>', `<div data-profile>${seo.body || '<div class="spinner"></div>'}</div>`)
      .replace('<body>', `<body data-slug="${slug}">`);
    res.type('html').send(html);
  });

  app.use((_req, res) => res.status(404).sendFile(path.join(pub, '404.html')));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    const status = err.status || err.statusCode || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Erro interno. Tente novamente.' : err.message, ...(err.blocked ? { blocked: true } : {}), ...(status < 500 && err.extra ? err.extra : {}) });
  });
  return app;
}

async function start(port = Number(process.env.PORT) || 3000) {
  const paths = require('./paths');
  await cloud.restoreDb(paths.DB_FILE);
  const st = paths.storageStatus();
  console.log(`[dados] ${st.label}${st.permanent ? '' : ' — ATENÇÃO: não é permanente, adicione um disco no Render'}`);
  const { setupSocket } = require('./socket');
  ensureAdmin();
  require('./launchReset').runOnce(); // início oficial: zera as contas de teste/antigas (uma vez só)
  require('./official').officialId(); // cria o perfil oficial Acolia Brasil (uma vez só)
  // Contas de teste (Profissional Teste, Paciente Teste e a secretária de teste): apagadas a pedido do
  // dono, uma vez. Não são mais criadas sozinhas na subida do servidor: só pelos botões do admin
  // ("Recriar contas de teste" / "Preparar o teste de novo").
  require('./testAccounts').removeTestAccountsOnce();
  // …e recriadas depois, a pedido do dono (uma vez), com a agenda e o Asaas simulado de antes
  if (process.env.TEST_ACCOUNTS !== '0') require('./testAgenda').recreateOnce();
  if (process.env.TEST_ACCOUNTS !== '0') require('./testAgenda').reactivateOnce(); // pedido do dono: contas de teste ativas de novo
  // Pedido do dono (depois de testar): apaga de novo, UMA vez, o Profissional Teste e o Paciente Teste (com a secretária
  // de teste, conversas, consultas e o Asaas simulado). Voltam só pelo botão do admin "Preparar o teste de novo".
  require('./testAccounts').removeTestAccountsOnce('test_accounts_removed_v2');
  // Pedido do dono: recria UMA vez as contas de teste, com a agenda e o Asaas simulado, para testar o pagamento
  if (process.env.TEST_ACCOUNTS !== '0') require('./testAgenda').recreateAgainOnce('test_accounts_recreated_v3');
  // Pedido do dono (depois de testar o pagamento): apaga de novo, UMA vez, as contas de teste
  require('./testAccounts').removeTestAccountsOnce('test_accounts_removed_v3');
  // Pedido do dono: 24 profissionais de demonstração (contas de teste, PSI01…FIS08), criados uma vez
  if (process.env.TEST_ACCOUNTS !== '0') { require('./demoPros').createOnce(); require('./demoPros').clearRegistriesOnce(); require('./demoPros').onlineNoAgendaOnce(); require('./demoPros').realPhotosOnce(); require('./demoPros').extrasOnce(); }
  require('./demoPros').removeAllTestOnce(); // pedido do dono: apaga todas as contas de teste (uma vez)
  require('./handles').backfill(); // todo paciente tem um @ (o Paciente Teste é @pacienteteste)
  // Pedido do dono (uma vez): quem já tinha conta de profissional cria a própria senha no próximo acesso
  require('./accountState').requireNewPasswordOnce();
  // Stories somem depois de 24 h
  const { cleanupStories } = require('./routes/social');
  cleanupStories();
  setInterval(cleanupStories, 60 * 60 * 1000).unref();
  // Agenda: prazos do Pix, chamada automática, ausência do profissional, consultas concluídas
  const agenda = require('./agenda');
  setInterval(() => agenda.sweep(), 20 * 1000).unref();
  // Mensalidade da Acolia (SyncPay): confere os Pix que ainda estão esperando
  setInterval(() => require('./platformPay').sweep().catch((e) => console.warn('[syncpay]', e.message)), 2 * 60 * 1000).unref();
  // Fotos antigas: grava o formato do feed (4:5, 1:1 ou 1,91:1) para aparecerem recortadas certinho
  require('./routes/social').fixOldAspects().catch((e) => console.error('[formatos]', e.message));
  const app = createApp();
  const server = http.createServer(app);
  setupSocket(server);
  return new Promise((resolve) => server.listen(port, () => {
    console.log(`Acolia rodando em http://localhost:${server.address().port}`);
    resolve(server);
  }));
}

// Ao desligar (atualização ou o servidor "dormindo"), salva a última cópia na nuvem
let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`[${signal}] salvando dados e desligando…`);
  await cloud.flush().catch((e) => console.error(e));
  process.exit(0);
}

if (require.main === module) {
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  start().catch((e) => {
    console.error('Não foi possível iniciar:', e.message);
    process.exit(1);
  });
}

module.exports = { createApp, start };
