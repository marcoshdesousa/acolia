'use strict';
// PDF de texto (sem biblioteca): A4 em pé, logo da Acolia no topo, título, subtítulo e seções
// (um título e o texto com quebra de linha automática), numeração de páginas e rodapé.
// Usado no prontuário. Fonte Helvetica (acentos via WinAnsi). Montado na memória.
const fs = require('node:fs');
const path = require('node:path');

const LOGO = fs.readFileSync(path.join(__dirname, 'assets', 'logo-pdf.jpg'));
const LOGO_W = 409, LOGO_H = 120;
const PAGE_W = 595, PAGE_H = 842, M = 48;
const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const latin1 = (s) => Buffer.from(String(s ?? '').replace(/[^\x20-\x7e\xa0-\xff]/g, (c) => ({ '–': '-', '—': '-', '“': '"', '”': '"', '’': "'", '‘': "'", '…': '...', '•': '-', '\t': '    ' }[c] || '?')), 'latin1').toString('latin1');

// Larguras aproximadas da Helvetica (em milésimos do tamanho da fonte)
const NARROW = 'iljtfI.,;:!|\'"()[] ';
const WIDE = 'mwMW@%';
const charW = (c, bold) => (NARROW.includes(c) ? 0.28 : WIDE.includes(c) ? 0.85 : /[A-Z0-9]/.test(c) ? 0.64 : 0.52) * (bold ? 1.06 : 1);
const textW = (s, size, bold = false) => [...s].reduce((a, c) => a + charW(c, bold), 0) * size;
// Quebra o texto em linhas que cabem na largura (respeitando as quebras de linha do texto)
function wrap(s, width, size, bold = false) {
  const out = [];
  for (const para of latin1(s).split('\n')) {
    if (!para.trim()) { out.push(''); continue; }
    let line = '';
    for (const word of para.split(/ +/)) {
      const tryLine = line ? `${line} ${word}` : word;
      if (textW(tryLine, size, bold) <= width) { line = tryLine; continue; }
      if (line) out.push(line);
      // palavra maior que a linha: corta
      let w = word;
      while (textW(w, size, bold) > width) {
        let k = w.length;
        while (k > 1 && textW(w.slice(0, k), size, bold) > width) k--;
        out.push(w.slice(0, k));
        w = w.slice(k);
      }
      line = w;
    }
    out.push(line);
  }
  return out;
}

function makeTextPdf({ title, subtitle = '', meta = '', sections = [], empty = '', footer = '' }) {
  const W = PAGE_W - 2 * M;
  const pages = [];
  let out = null;
  let y = 0;
  const text = (x, yy, s, sz = 10, font = 'F1', rgb = '0.15 0.2 0.18') => out.push(`BT ${rgb} rg /${font} ${sz} Tf ${x.toFixed(1)} ${yy.toFixed(1)} Td (${esc(s)}) Tj ET`);
  function newPage() {
    out = [];
    pages.push(out);
    const lh = 30, lw = (LOGO_W / LOGO_H) * lh;
    out.push(`q ${lw.toFixed(1)} 0 0 ${lh} ${M} ${PAGE_H - M - lh} cm /Logo Do Q`);
    text(M + lw + 16, PAGE_H - M - 12, latin1(title), 15, 'F2');
    if (subtitle) text(M + lw + 16, PAGE_H - M - 27, latin1(subtitle).slice(0, 95), 9, 'F1', '0.38 0.43 0.41');
    y = PAGE_H - M - 50;
    if (pages.length === 1 && meta) {
      for (const l of wrap(meta, W, 8.5)) { text(M, y, l, 8.5, 'F1', '0.38 0.43 0.41'); y -= 12; }
      y -= 6;
    }
    out.push(`0.85 0.88 0.86 RG 0.6 w ${M} ${y + 4} m ${PAGE_W - M} ${y + 4} l S`);
    y -= 14;
  }
  const need = (h) => { if (y - h < M + 30) newPage(); };
  newPage();
  if (!sections.length && empty) text(M, y, latin1(empty), 10, 'F1', '0.38 0.43 0.41');
  for (const s of sections) {
    const head = wrap(s.heading, W - 16, 11, true);
    need(18 * head.length + 30);
    out.push(`0.925 0.945 0.937 rg ${M} ${y - 6 - (head.length - 1) * 14} ${W} ${14 * head.length + 8} re f`);
    for (const l of head) { text(M + 8, y - 1, l, 11, 'F2', '0.18 0.29 0.26'); y -= 14; }
    y -= 8;
    for (const l of wrap(s.body || '', W, 10)) {
      need(14);
      if (l) text(M, y, l, 10);
      y -= 14;
    }
    if (s.note) {
      for (const l of wrap(s.note, W, 8.5)) { need(12); text(M, y, l, 8.5, 'F1', '0.38 0.43 0.41'); y -= 12; }
    }
    y -= 12;
  }
  // rodapé e número das páginas
  pages.forEach((p, i) => {
    p.push(`0.89 0.886 0.863 RG 0.5 w ${M} ${M + 8} m ${PAGE_W - M} ${M + 8} l S`);
    if (footer) p.push(`BT 0.38 0.43 0.41 rg /F1 7.5 Tf ${M} ${M - 4} Td (${esc(latin1(footer).slice(0, 120))}) Tj ET`);
    p.push(`BT 0.38 0.43 0.41 rg /F1 7.5 Tf ${PAGE_W - M - 62} ${M - 4} Td (${esc(latin1(`Página ${i + 1} de ${pages.length}`))}) Tj ET`);
  });
  const streams = pages.map((p) => Buffer.from(p.join('\n'), 'latin1'));

  const objs = [];
  const add = (body) => { objs.push(body); return objs.length; };
  const catalog = add(null);
  const pagesObj = add(null);
  const f1 = add(Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'));
  const f2 = add(Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'));
  const logo = add(Buffer.concat([
    Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${LOGO_W} /Height ${LOGO_H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${LOGO.length} >>\nstream\n`),
    LOGO, Buffer.from('\nendstream'),
  ]));
  const kids = [];
  for (const st of streams) {
    const content = add(Buffer.concat([Buffer.from(`<< /Length ${st.length} >>\nstream\n`), st, Buffer.from('\nendstream')]));
    kids.push(add(Buffer.from(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Contents ${content} 0 R /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> /XObject << /Logo ${logo} 0 R >> >> >>`)));
  }
  objs[catalog - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pagesObj} 0 R >>`);
  objs[pagesObj - 1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`);
  const parts = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  let offset = parts[0].length;
  const xref = [];
  objs.forEach((body, i) => {
    const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')]);
    xref.push(offset);
    offset += chunk.length;
    parts.push(chunk);
  });
  const xrefStr = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${xref.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  parts.push(Buffer.from(`${xrefStr}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${offset}\n%%EOF\n`));
  return Buffer.concat(parts);
}

module.exports = { makeTextPdf, wrap };
