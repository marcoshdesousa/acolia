// Versão 2.8: prontuário eletrônico (profissional). Abre de "Meus pacientes" e da conversa com o paciente.
// Nova anotação (sessão, anamnese, evolução, avaliação, observação, exame/laudo), ligada a uma consulta,
// com anexos (fotos e PDF). Histórico do mais novo para o mais antigo, busca, editar, apagar e baixar em PDF.
(function () {
  const A = () => window.Acolia;
  const esc = (s) => A().esc(s);
  const ic = (name, size = 18) => (A().ICONS[name] || '').replace('<svg', `<svg style="width:${size}px;height:${size}px"`);
  const br = (d) => (d ? d.split('-').reverse().join('/') : '');
  const today = () => { const t = new Date(Date.now() - 3 * 3600e3); return t.toISOString().slice(0, 10); };
  const size = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

  // Termo de sigilo (o mesmo de "Ver dados do paciente"): assinado uma vez
  async function ensureTerms() {
    const t = await A().api('/api/professional/patient-data/terms');
    if (t.accepted) return true;
    return A().modal({
      title: t.title,
      html: `<p class="small" style="margin-top:0">Para usar o prontuário e ver os dados dos seus pacientes, leia e assine o termo. É uma vez só.</p>
        <div class="terms-box" tabindex="0">${t.sections.map((x) => `<h3>${esc(x.title)}</h3><p>${esc(x.text)}</p>`).join('')}</div>
        <label class="check" style="margin:12px 0 6px"><input type="checkbox" data-dt-ok> <span>Li e aceito o Termo de Responsabilidade e Sigilo dos Dados dos Pacientes.</span></label>
        <div class="field" style="margin:0"><label>Assinatura: digite o seu nome completo</label><input data-dt-name autocomplete="off" maxlength="120">
          <div class="hint">Igual ao do cadastro: <b>${esc(t.full_name)}</b></div></div>
        <div class="form-error hidden" data-dt-err></div>`,
      actions: [{ label: 'Cancelar', value: false, class: 'secondary' }, { label: 'Assinar e abrir', handler: async (dlg) => {
        const err = dlg.querySelector('[data-dt-err]');
        try {
          await A().api('/api/professional/patient-data/terms', { method: 'POST', body: { accept: dlg.querySelector('[data-dt-ok]').checked, version: t.version, name: dlg.querySelector('[data-dt-name]').value } });
          return true;
        } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); return false; }
      } }],
    });
  }

  async function open(key, name = '') {
    try { if (!(await ensureTerms())) return; } catch (ex) { A().toast(ex.message, 'error'); return; }
    const el = document.createElement('div');
    el.className = 'rec-page';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Prontuário');
    el.innerHTML = `<div class="rec-top"><button type="button" class="icon-btn" data-rec-close aria-label="Voltar">‹</button><h2>Prontuário${name ? ` · ${esc(name)}` : ''}</h2>
        <a class="btn secondary sm" data-rec-pdf href="/api/professional/records/${encodeURIComponent(key)}/pdf" download>${ic('download', 16)} PDF</a></div>
      <div class="rec-body" data-rec-body><div class="spinner"></div></div>`;
    document.body.appendChild(el);
    document.body.style.overflow = 'hidden';
    const close = () => { el.remove(); document.body.style.overflow = ''; window.removeEventListener('popstate', onPop); };
    const onPop = () => close();
    history.pushState({ rec: 1 }, '');
    window.addEventListener('popstate', onPop);
    el.querySelector('[data-rec-close]').addEventListener('click', () => history.back());
    const body = el.querySelector('[data-rec-body]');
    let data = null;
    let q = '';
    let editing = null; // id da anotação em edição

    async function load() {
      try { data = await A().api(`/api/professional/records/${encodeURIComponent(key)}`); } catch (ex) { body.innerHTML = `<div class="empty">${esc(ex.message)}</div>`; return; }
      render();
    }
    const kindOpts = (sel) => data.kinds.map((k) => `<option value="${k.key}" ${k.key === sel ? 'selected' : ''}>${esc(k.label)}</option>`).join('');
    const apptOpts = (sel) => `<option value="">Sem ligar a uma consulta</option>${data.appointments.map((a) => `<option value="${a.id}" ${String(a.id) === String(sel) ? 'selected' : ''}>${esc(a.when)} · ${a.modality}</option>`).join('')}`;
    function formHtml(e = null) {
      const appt = e ? e.appointment_id : (data.appointments.find((a) => a.date === today()) || {}).id;
      return `<form class="card stack rec-new" data-rec-form="${e ? e.id : ''}">
        <h3 style="margin:0">${e ? 'Editar anotação' : 'Nova anotação'}</h3>
        <div class="rec-row">
          <div class="field" style="margin:0"><label>Tipo</label><select name="kind">${kindOpts(e ? e.kind : 'sessao')}</select></div>
          <div class="field" style="margin:0"><label>Data</label><input type="date" name="entry_date" value="${e ? e.entry_date : today()}" max="${today()}"></div>
        </div>
        ${data.appointments.length ? `<div class="field" style="margin:0"><label>Consulta</label><select name="appointment_id">${apptOpts(appt)}</select></div>` : ''}
        <div class="field" style="margin:0"><label>Título <span class="muted small" style="font-weight:600">(opcional)</span></label><input name="title" maxlength="140" placeholder="Ex.: Sessão 4 — ansiedade no trabalho" value="${esc(e ? e.title : '')}"></div>
        <div class="field" style="margin:0"><label>Anotação</label><textarea name="body" maxlength="20000" placeholder="Queixa, o que foi trabalhado, evolução, conduta e próximos passos.">${esc(e ? e.body : '')}</textarea></div>
        ${e ? '' : `<div class="field" style="margin:0"><label>Anexos <span class="muted small" style="font-weight:600">(opcional: fotos ou PDF, até 10, 15 MB cada)</span></label><input type="file" name="files" multiple accept="image/jpeg,image/png,image/webp,application/pdf"></div>`}
        <div class="form-error hidden" data-rec-err></div>
        <div class="row" style="gap:8px">${e ? '<button type="button" class="btn secondary" data-rec-cancel>Cancelar</button>' : ''}<button class="btn" type="submit">${e ? 'Salvar alterações' : 'Salvar no prontuário'}</button></div>
        <p class="small muted rec-lock" style="margin:0">${ic('lock', 15)} Só você vê o prontuário. ${e ? 'A versão anterior fica guardada.' : 'Cada abertura fica registrada.'}</p>
      </form>`;
    }
    function fileHtml(f) {
      const img = f.mime.startsWith('image/');
      return `<span class="row" style="gap:4px"><a class="rec-file" href="${f.url}" target="_blank" rel="noopener">${img ? `<img src="${f.url}" alt="" loading="lazy">` : ic('doc', 18)}<span>${esc(f.name)}</span><small class="muted">${size(f.size)}</small></a>
        <button type="button" class="icon-btn" data-rec-file-del="${f.id}" aria-label="Tirar o anexo ${esc(f.name)}" title="Tirar o anexo">${ic('trash', 15)}</button></span>`;
    }
    function entryHtml(e) {
      const appt = e.appointment_id ? data.appointments.find((a) => a.id === e.appointment_id) : null;
      return `<article class="rec-entry" data-rec-entry="${e.id}">
        <div class="rec-entry-head"><span class="rec-kind ${e.kind}">${esc(e.kind_label)}</span><b>${br(e.entry_date)}</b>${appt ? `<span class="small muted">· consulta ${esc(appt.when)}</span>` : ''}${e.edited ? '<span class="small muted">· editada</span>' : ''}</div>
        ${e.title ? `<b>${esc(e.title)}</b>` : ''}
        ${e.body ? `<p class="rec-text">${esc(e.body)}</p>` : ''}
        ${e.files.length ? `<div class="rec-files">${e.files.map(fileHtml).join('')}</div>` : ''}
        <div class="row" style="gap:6px;flex-wrap:wrap"><button type="button" class="btn ghost sm" data-rec-edit="${e.id}">${ic('edit', 15)} Editar</button>
          <label class="btn ghost sm" style="margin:0">${ic('clip', 15)} Anexar<input type="file" data-rec-add="${e.id}" multiple accept="image/jpeg,image/png,image/webp,application/pdf" hidden></label>
          <button type="button" class="btn ghost sm danger-text" data-rec-del="${e.id}">${ic('trash', 15)} Apagar</button></div>
      </article>`;
    }
    function render() {
      const p = data.patient;
      const n = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
      const list = data.entries.filter((e) => !q || n(`${e.title} ${e.body} ${e.kind_label}`).includes(n(q)));
      const past = data.appointments.filter((a) => a.status === 'concluida').length;
      body.innerHTML = `<div class="card rec-pat"><b style="font-size:1.1rem">${esc(p.name)}</b>
          <span class="small muted">${[p.cpf && `CPF ${p.cpf}`, p.birth_date && `nascimento ${br(p.birth_date)}`, p.place].filter(Boolean).map(esc).join(' · ')}</span>
          <span class="small muted">${data.entries.length} anotaç${data.entries.length === 1 ? 'ão' : 'ões'}${data.appointments.length ? ` · ${past} consulta${past === 1 ? '' : 's'} realizada${past === 1 ? '' : 's'} pela Acolia` : ''}</span></div>
        ${editing ? '' : formHtml()}
        <div class="row between" style="gap:8px;flex-wrap:wrap"><h3 style="margin:0">Histórico</h3>
          ${data.entries.length > 3 ? `<input type="search" class="rec-search" style="max-width:260px" data-rec-q placeholder="Procurar no prontuário…" value="${esc(q)}" aria-label="Procurar no prontuário">` : ''}</div>
        <div class="rec-tl">${list.length ? list.map((e) => (editing === e.id ? formHtml(e) : entryHtml(e))).join('') : `<p class="muted">${q ? 'Nada encontrado.' : 'Nenhuma anotação ainda. A primeira fica aqui.'}</p>`}</div>`;
      bind();
    }
    function bind() {
      body.querySelectorAll('[data-rec-form]').forEach((form) => form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const err = form.querySelector('[data-rec-err]');
        const btn = form.querySelector('[type=submit]');
        err.classList.add('hidden');
        btn.disabled = true;
        try {
          const id = form.dataset.recForm;
          if (id) {
            const b = Object.fromEntries(['kind', 'entry_date', 'title', 'body', 'appointment_id'].filter((k) => form.elements[k]).map((k) => [k, form.elements[k].value]));
            await A().api(`/api/professional/records/entry/${id}`, { method: 'PUT', body: b });
            editing = null;
            A().toast('Anotação salva ✓');
          } else {
            const fd = new FormData(form);
            if (!form.elements.files?.files.length) fd.delete('files');
            await A().api(`/api/professional/records/${encodeURIComponent(key)}`, { method: 'POST', form: fd });
            A().toast('Salvo no prontuário ✓');
          }
          await load();
        } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); btn.disabled = false; }
      }));
      body.querySelector('[data-rec-cancel]')?.addEventListener('click', () => { editing = null; render(); });
      body.querySelector('[data-rec-q]')?.addEventListener('input', (e) => { q = e.target.value; const pos = e.target.selectionStart; render(); const i = body.querySelector('[data-rec-q]'); i?.focus(); i?.setSelectionRange(pos, pos); });
      body.querySelectorAll('[data-rec-edit]').forEach((b) => b.addEventListener('click', () => { editing = Number(b.dataset.recEdit); render(); body.querySelector(`[data-rec-form="${editing}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }));
      body.querySelectorAll('[data-rec-del]').forEach((b) => b.addEventListener('click', async () => {
        if (!(await A().confirmDialog('Apagar esta anotação do prontuário? Ela sai do histórico (fica guardada só para auditoria).', { okLabel: 'Apagar', danger: true }))) return;
        try { await A().api(`/api/professional/records/entry/${b.dataset.recDel}`, { method: 'DELETE' }); A().toast('Anotação apagada'); load(); } catch (ex) { A().toast(ex.message, 'error'); }
      }));
      body.querySelectorAll('[data-rec-file-del]').forEach((b) => b.addEventListener('click', async () => {
        if (!(await A().confirmDialog('Tirar este anexo da anotação?', { okLabel: 'Tirar', danger: true }))) return;
        try { await A().api(`/api/professional/records/file/${b.dataset.recFileDel}`, { method: 'DELETE' }); load(); } catch (ex) { A().toast(ex.message, 'error'); }
      }));
      body.querySelectorAll('[data-rec-add]').forEach((inp) => inp.addEventListener('change', async () => {
        if (!inp.files.length) return;
        const fd = new FormData();
        [...inp.files].forEach((f) => fd.append('files', f));
        try { await A().api(`/api/professional/records/entry/${inp.dataset.recAdd}/files`, { method: 'POST', form: fd }); A().toast('Anexo salvo ✓'); load(); } catch (ex) { A().toast(ex.message, 'error'); }
      }));
    }
    load();
  }

  window.AcoliaRecords = { open };
})();
