import { html, raw, $, $$, toast, confirmDialog, formData, maskPhone, resizeImage, debounce } from '../ui/util.js';
import { fmtDatePt, fmtMin, fmtDur, fmtDateBr, diffDays, WD_SHORT } from '../core/time.js';
import { money, priceLabel } from '../core/pricing.js';
import { waLink, render as renderTpl } from '../core/messages.js';
import { X, STATUS_COLORS, SOURCES, baseUrl } from './ctx.js';
import { uuid } from '../core/rules.js';

const S = () => X.store.state;
const cl = (X.cl = { q: '', sort: 'name', filter: 'all' });

// ------------------------------------------------------------------ clientes
X.views.clients = () => {
  const today = X.store.now().date;
  let list = S().clients.map((c) => ({ c, st: X.svc.clientStats(c.id) }));
  const q = cl.q.toLowerCase().trim(), dq = q.replace(/\D/g, '');
  if (q) list = list.filter(({ c }) => c.name.toLowerCase().includes(q) || (dq && c.phone.includes(dq)) || (c.email || '').toLowerCase().includes(q));
  if (cl.filter === 'inactive') list = list.filter(({ st }) => st.lastVisit && diffDays(today, st.lastVisit) > 60);
  if (cl.filter === 'consent') list = list.filter(({ c }) => c.marketing_consent);
  if (cl.filter === 'new') list = list.filter(({ st }) => !st.visits);
  list.sort((a, b) => cl.sort === 'last' ? (b.st.lastVisit || '').localeCompare(a.st.lastVisit || '') : cl.sort === 'visits' ? b.st.visits - a.st.visits : a.c.name.localeCompare(b.c.name));
  const due = (S().settings.features?.maintenance) ? X.svc.maintenanceDue(14) : [];
  return html`<div class="row between"><h1>Clientes</h1><button class="btn small" data-act="new-client">+ Cadastrar</button></div>
  <input id="clientQ" type="search" placeholder="Buscar por nome, telefone ou e-mail" value="${cl.q}" aria-label="Buscar clientes">
  <div class="row gap wrap mt mb"><select id="clientSort" aria-label="Ordenar" style="width:auto"><option value="name" ${cl.sort === 'name' ? 'selected' : ''}>A–Z</option><option value="last" ${cl.sort === 'last' ? 'selected' : ''}>Última visita</option><option value="visits" ${cl.sort === 'visits' ? 'selected' : ''}>Mais visitas</option></select>
    <select id="clientFilter" aria-label="Filtrar" style="width:auto"><option value="all" ${cl.filter === 'all' ? 'selected' : ''}>Todas</option><option value="inactive" ${cl.filter === 'inactive' ? 'selected' : ''}>Sem vir há 60+ dias</option><option value="consent" ${cl.filter === 'consent' ? 'selected' : ''}>Aceitam promoções</option><option value="new" ${cl.filter === 'new' ? 'selected' : ''}>Ainda sem atendimento</option></select></div>
  ${due.length ? html`<section class="card mb"><h3>🔁 Hora de renovar</h3>${due.slice(0, 6).map((d) => html`<div class="list-item" style="cursor:default"><span>${d.client.name}<br><span class="muted small">${d.service.name} · último em ${fmtDatePt(d.last)}</span></span>${d.client.marketing_consent ? html`<button class="btn small" data-act="maint-msg" data-c="${d.client.id}" data-s="${d.service.id}">Criar mensagem</button>` : html`<span class="small muted">sem autorização</span>`}</div>`)}</section>` : ''}
  ${list.length ? list.map(({ c, st }) => html`<button class="list-item" data-act="client-edit" data-id="${c.id}"><span><b>${c.name}</b><br><span class="muted small">+${c.phone} · ${st.visits} visita(s)${st.lastVisit ? ' · última ' + fmtDatePt(st.lastVisit) : ''}</span></span><span>›</span></button>`) : html`<div class="empty">${S().clients.length ? 'Nenhuma cliente encontrada.' : 'Nenhuma cliente cadastrada ainda. Elas aparecem aqui automaticamente quando agendam.'}</div>`}`;
};
X.ui.after = { clients: () => {
  const q = $('#clientQ'); q?.addEventListener('input', debounce((e) => { cl.q = e.target.value; const pos = e.target.selectionStart; X.render(true); const n = $('#clientQ'); n.focus(); n.setSelectionRange(pos, pos); }, 250));
  $('#clientSort')?.addEventListener('change', (e) => { cl.sort = e.target.value; X.render(true); }); $('#clientFilter')?.addEventListener('change', (e) => { cl.filter = e.target.value; X.render(true); });
} };

const clientForm = (c, st) => html`<form id="clf" class="col">
  <label class="f">Nome<input name="name" required value="${c.name || ''}"></label><label class="f">WhatsApp (com DDD)<input name="phone" type="tel" required value="${c.phone ? c.phone.replace(/^55/, '') : ''}"></label>
  <div class="row gap"><label class="f grow">E-mail<input name="email" type="email" value="${c.email || ''}"></label><label class="f grow">Aniversário<input name="birthday" type="date" value="${c.birthday || ''}"></label></div>
  <label class="check"><input type="checkbox" name="marketing_consent" ${c.marketing_consent ? 'checked' : ''}><span>Autorizou receber comunicações promocionais ${c.consent_at ? html`<span class="small muted">(desde ${fmtDateBr(c.consent_at.slice(0, 10))})</span>` : ''}</span></label>
  <h3>Cabelo e preferências <span class="chip">privado</span></h3>
  <label class="f">Preferências<textarea name="preferences">${c.preferences || ''}</textarea></label><label class="f">Histórico de procedimentos capilares<textarea name="hair_history">${c.hair_history || ''}</textarea></label>
  <label class="f">Produtos utilizados<textarea name="products">${c.products || ''}</textarea></label><label class="f">Fórmulas e tonalidades<textarea name="formulas" placeholder="Ex.: 7.1 + 20vol 1:1,5 · 35 min">${c.formulas || ''}</textarea></label>
  <label class="f">Observações privadas<textarea name="private_notes">${c.private_notes || ''}</textarea></label>
  ${c.id ? html`<h3>Fotos antes/depois</h3><label class="check"><input type="checkbox" id="photoOk"><span class="small">A cliente autorizou o registro e o uso interno destas fotos.</span></label><div class="row gap mt"><select id="photoKind" style="width:auto"><option value="antes">Antes</option><option value="depois">Depois</option></select><input type="file" id="photoFile" accept="image/jpeg,image/png,image/webp"></div>
    <div class="gallery mt">${(c.photos || []).map((p, i) => html`<figure style="margin:0"><img src="${p.url}" alt="${p.kind}"><figcaption class="small muted">${p.kind} · ${fmtDateBr(p.date)} <button type="button" class="btn small danger" data-act="rm-cphoto" data-i="${i}" aria-label="Remover foto">✕</button></figcaption></figure>`)}</div>` : ''}
  <button class="btn block">Salvar</button></form>
  ${st ? html`<h3 class="mt">Resumo</h3><div class="grid c3"><div class="kpi"><div class="v">${st.visits}</div><div class="l">Visitas</div></div><div class="kpi"><div class="v">${st.avgInterval ?? '—'}</div><div class="l">Dias entre visitas</div></div><div class="kpi"><div class="v">${money(st.paid)}</div><div class="l">Total pago</div></div></div>
  <p class="small muted mt">${st.canceled} cancelamento(s) · ${st.noShow} ausência(s)${S().settings.features?.loyalty ? ` · Fidelidade: ${st.loyalty.rewardAvailable ? '🎁 benefício disponível!' : `faltam ${st.loyalty.nextRewardIn} visita(s) para ${st.loyalty.percent}% de desconto`}` : ''}</p>
  <h3>Histórico</h3>${st.history.length ? st.history.map((a) => html`<button class="list-item" data-act="open-appt" data-id="${a.id}"><span>${fmtDatePt(a.date)} ${fmtMin(a.start_min)} · ${a.items.map((i) => i.name).join(' + ')}</span><span class="badge" style="background:${STATUS_COLORS[a.status]}">${X.statusLabel(a.status)}</span></button>`) : html`<p class="muted">Sem agendamentos.</p>`}
  <h3 class="mt">Pagamentos</h3>${(() => { const ids = new Set(st.history.map((a) => a.id)); const ps = S().payments.filter((p) => ids.has(p.appointment_id)); return ps.length ? ps.map((p) => html`<p class="small">${fmtDateBr((p.confirmed_at || p.created_at).slice(0, 10))} · ${p.kind === 'refund' ? '−' : ''}${money(p.amount)} · ${p.method} · ${p.status === 'confirmed' ? 'confirmado' : p.status}</p>`) : html`<p class="muted small">Sem pagamentos.</p>`; })()}` : ''}`;
function openClient(c, st) {
  const m = X.modal(clientForm(c, st), { title: c.id ? c.name : 'Nova cliente', wide: true });
  const f = $('#clf', m.el); f.elements.phone.addEventListener('input', (e) => { e.target.value = maskPhone(e.target.value); });
  f.onsubmit = async (e) => { e.preventDefault(); const d = formData(f); const row = { ...c, name: d.name.trim(), phone: d.phone, email: d.email, birthday: d.birthday || null, preferences: d.preferences, hair_history: d.hair_history, products: d.products, formulas: d.formulas, private_notes: d.private_notes, marketing_consent: d.marketing_consent, consent_at: d.marketing_consent ? (c.consent_at || new Date().toISOString()) : null };
    try { await X.svc.saveClient(row); m.close(); X.render(true); toast('Cliente salva.'); } catch (er) { toast(X.errs[er.code] || er.message, 'err'); } };
  $('#photoFile', m.el)?.addEventListener('change', async (e) => { if (!$('#photoOk', m.el).checked) { e.target.value = ''; return toast('Marque a autorização da cliente antes de enviar a foto.', 'err'); }
    try { const data = await resizeImage(e.target.files[0], 1000, 0.75); const url = await X.store.uploadMedia(data); const photos = [...(c.photos || []), { url, kind: $('#photoKind', m.el).value, date: X.store.now().date, consent: true }]; await X.svc.saveClient({ ...c, photos }); m.close(); X.render(true); openClient(S().clients.find((x) => x.id === c.id), X.svc.clientStats(c.id)); } catch (er) { toast(er.message, 'err'); } });
  m.el.addEventListener('click', async (e) => { const b = e.target.closest('[data-act=rm-cphoto]'); if (!b) return; const photos = (c.photos || []).filter((_, i) => i !== Number(b.dataset.i)); await X.svc.saveClient({ ...c, photos }); m.close(); openClient(S().clients.find((x) => x.id === c.id), X.svc.clientStats(c.id)); });
}
Object.assign(X.actions, {
  'new-client': () => openClient({}, null),
  'client-edit': (el) => { const c = S().clients.find((x) => x.id === el.dataset.id); if (c) openClient(c, X.svc.clientStats(c.id)); },
  'maint-msg': (el) => X.run(async () => { const c = S().clients.find((x) => x.id === el.dataset.c); const s = S().services.find((x) => x.id === el.dataset.s); await X.store.repo.insert('notifications', { audience: 'client', kind: 'maintenance', channel: 'whatsapp', client_id: c.id, status: 'pending', meta: { service: s.name, phone: c.phone, name: c.name } }); await X.store.refresh?.(['notifications']); }, 'Mensagem criada em Notificações.'),
});

// ------------------------------------------------------------------ serviços
X.views.services = () => {
  const cats = [...new Set(S().services.map((s) => s.category || 'Sem categoria'))];
  return html`<div class="row between"><h1>Serviços</h1><button class="btn small" data-act="svc-edit">+ Novo serviço</button></div>
  <p class="muted small">Ative apenas o que você oferece. Mudar preço ou duração <b>não altera</b> agendamentos já feitos.</p>
  ${!S().services.some((s) => s.active) ? html`<div class="notice mb">Os serviços abaixo são <b>modelos</b>. Informe preço e duração e ative os que você realiza para que apareçam no site.</div>` : ''}
  ${cats.map((c) => html`<h3 class="muted mt">${c}</h3>${S().services.filter((s) => (s.category || 'Sem categoria') === c).map((s) => html`<div class="list-item" style="cursor:default"><button class="grow" style="all:unset;cursor:pointer;flex:1" data-act="svc-edit" data-id="${s.id}"><b>${s.name}</b> ${s.needs_evaluation ? html`<span class="chip">avaliação</span>` : ''}${s.deposit_type !== 'none' ? html`<span class="chip">sinal</span>` : ''}<br><span class="muted small">${fmtDur(s.duration_min)} · ${priceLabel(s)}${s.variants?.length ? ` · ${s.variants.length} variações` : ''}</span></button>
    <label class="check" style="align-items:center"><input type="checkbox" data-act="svc-toggle" data-id="${s.id}" ${s.active ? 'checked' : ''} aria-label="Ativo: ${s.name}"><span class="small">${s.active ? 'Ativo' : 'Inativo'}</span></label></div>`)}`)}`;
};
document.addEventListener('change', (e) => { const el = e.target.closest('[data-act=svc-toggle]'); if (el) X.run(async () => { const s = S().services.find((x) => x.id === el.dataset.id); if (!el.checked || s.duration_min) { await X.store.repo.update('services', s.id, { active: el.checked }); await X.store.refresh?.(['services']); } }); });
const rowsEd = (kind, rows, cols) => html`<div class="col" data-rows="${kind}">${rows.map((r, i) => html`<div class="row gap wrap" data-row="${i}">${cols.map((c) => c.type === 'check' ? html`<label class="check"><input type="checkbox" data-k="${c.k}" ${r[c.k] !== false && r[c.k] ? 'checked' : ''}>${c.l}</label>` : html`<input data-k="${c.k}" type="${c.type || 'text'}" placeholder="${c.l}" value="${r[c.k] ?? ''}" style="width:${c.w || 130}px" aria-label="${c.l}" ${c.type === 'number' ? 'step="any" min="0"' : ''}>`)}<button type="button" class="btn small danger" data-rm="${kind}" data-i="${i}" aria-label="Remover linha">✕</button></div>`)}<button type="button" class="btn small ghost" data-add="${kind}">+ Adicionar</button></div>`;
Object.assign(X.actions, {
  'svc-edit': (el) => {
    const base = el.dataset.id ? structuredClone(S().services.find((x) => x.id === el.dataset.id)) : { name: '', description: '', category: '', price: null, price_type: 'fixed', duration_min: 60, buffer_after_min: 0, needs_evaluation: false, requires_manual_approval: false, deposit_type: 'none', deposit_value: 0, combinable: true, incompatible_with: [], variants: [], stages: [], available_weekdays: null, available_from_min: null, available_to_min: null, prep_notes: '', post_notes: '', maintenance_days: null, active: true, photo_url: '', sort: S().services.length };
    const s = base; const stagesOn = S().settings.processing_stages_enabled; const others = S().services.filter((x) => x.id !== s.id);
    const draw = () => { m.body.innerHTML = form().s; bind(); };
    const form = () => html`<form id="sf" class="col">
      <label class="f">Nome<input name="name" required value="${s.name}"></label><label class="f">Descrição<textarea name="description">${s.description}</textarea></label><label class="f">Categoria<input name="category" value="${s.category}" list="cats"></label><datalist id="cats">${[...new Set(S().services.map((x) => x.category).filter(Boolean))].map((c) => html`<option value="${c}">`)}</datalist>
      <div class="row gap"><label class="f grow">Tipo de preço<select name="price_type">${[['fixed', 'Fixo'], ['from', 'A partir de'], ['estimate', 'Estimado']].map(([v, l]) => html`<option value="${v}" ${s.price_type === v ? 'selected' : ''}>${l}</option>`)}</select></label><label class="f grow">Preço (R$) <span class="hint">vazio = sob consulta</span><input name="price" type="number" step="0.01" min="0" value="${s.price ?? ''}"></label></div>
      <div class="row gap"><label class="f grow">Duração (min)<input name="duration_min" type="number" min="5" step="5" required value="${s.duration_min}"></label><label class="f grow">Intervalo após (min)<input name="buffer_after_min" type="number" min="0" step="5" value="${s.buffer_after_min}"></label></div>
      <fieldset class="card" style="border:1px solid var(--line)"><legend>Variações por característica do cabelo</legend><p class="small muted">Ex.: curto / médio / longo. Cada uma substitui duração e preço.</p>${rowsEd('variants', s.variants, [{ k: 'label', l: 'Nome', w: 150 }, { k: 'duration_min', l: 'Min', type: 'number', w: 80 }, { k: 'price', l: 'R$', type: 'number', w: 90 }, { k: 'manual_approval', l: 'Aprovação manual', type: 'check' }])}</fieldset>
      ${stagesOn ? html`<fieldset class="card" style="border:1px solid var(--line)"><legend>Etapas (processamento químico)</legend><p class="small muted">A soma deve ser igual à duração. Etapas "só aguardando" liberam sua agenda para encaixes.</p>${rowsEd('stages', s.stages, [{ k: 'name', l: 'Etapa', w: 150 }, { k: 'minutes', l: 'Min', type: 'number', w: 80 }, { k: 'exclusive', l: 'Exige minha presença', type: 'check' }])}</fieldset>` : ''}
      <label class="check"><input type="checkbox" name="needs_evaluation" ${s.needs_evaluation ? 'checked' : ''}>Exige avaliação prévia (pedido vai para aprovação)</label><label class="check"><input type="checkbox" name="requires_manual_approval" ${s.requires_manual_approval ? 'checked' : ''}>Sempre aprovar manualmente</label>
      <div class="row gap"><label class="f grow">Sinal<select name="deposit_type">${[['none', 'Sem sinal'], ['fixed', 'Valor fixo (R$)'], ['percent', 'Percentual (%)']].map(([v, l]) => html`<option value="${v}" ${s.deposit_type === v ? 'selected' : ''}>${l}</option>`)}</select></label><label class="f grow">Valor do sinal<input name="deposit_value" type="number" min="0" step="0.01" value="${s.deposit_value}"></label></div>
      <label class="check"><input type="checkbox" name="combinable" ${s.combinable !== false ? 'checked' : ''}>Pode ser combinado com outros serviços</label>
      ${others.length ? html`<fieldset class="card" style="border:1px solid var(--line)"><legend>Não combina com</legend>${others.map((o) => html`<label class="check"><input type="checkbox" name="inc_${o.id}" ${(s.incompatible_with || []).includes(o.id) ? 'checked' : ''}>${o.name}</label>`)}</fieldset>` : ''}
      <fieldset class="card" style="border:1px solid var(--line)"><legend>Disponibilidade específica <span class="hint">(opcional)</span></legend><div class="row gap wrap">${WD_SHORT.map((w, i) => html`<label class="check"><input type="checkbox" name="wd${i}" ${s.available_weekdays?.includes(i) ? 'checked' : ''}>${w}</label>`)}</div><p class="small muted">Nenhum dia marcado = todos os dias de funcionamento.</p><div class="row gap"><label class="f grow">A partir de<input type="time" name="from" value="${s.available_from_min != null ? fmtMin(s.available_from_min) : ''}"></label><label class="f grow">Terminar até<input type="time" name="to" value="${s.available_to_min != null ? fmtMin(s.available_to_min) : ''}"></label></div></fieldset>
      <label class="f">Orientações antes do atendimento<textarea name="prep_notes">${s.prep_notes}</textarea></label><label class="f">Cuidados após o atendimento<textarea name="post_notes">${s.post_notes}</textarea></label>
      <label class="f">Lembrar renovação a cada (dias) <span class="hint">Opcional: retoque, corte…</span><input name="maintenance_days" type="number" min="1" value="${s.maintenance_days ?? ''}"></label>
      <div class="row gap">${s.photo_url ? html`<img src="${s.photo_url}" alt="" style="width:64px;height:64px;object-fit:cover;border-radius:10px">` : ''}<label class="f grow">Foto<input type="file" id="sphoto" accept="image/jpeg,image/png,image/webp"></label></div>
      <label class="check"><input type="checkbox" name="active" ${s.active ? 'checked' : ''}>Ativo no site</label>
      <button class="btn block">Salvar serviço</button>${s.id ? html`<button type="button" class="btn danger ghost block" id="sdel">Excluir serviço</button>` : ''}</form>`;
    const m = X.modal(form(), { title: s.id ? 'Editar serviço' : 'Novo serviço', wide: true });
    const collect = () => { const f = $('#sf', m.body); for (const kind of ['variants', 'stages']) { const box = $(`[data-rows=${kind}]`, f); if (!box) continue; s[kind] = $$('[data-row]', box).map((r) => { const o = {}; for (const i of $$('[data-k]', r)) o[i.dataset.k] = i.type === 'checkbox' ? i.checked : i.type === 'number' ? (i.value === '' ? null : Number(i.value)) : i.value; if (kind === 'variants') o.id = o.id || (o.label || '').toLowerCase().replace(/[^a-z0-9]+/g, '-') || uuid().slice(0, 6); return o; }); } };
    function bind() {
      const f = $('#sf', m.body);
      m.body.onclick = (e) => { const a = e.target.closest('[data-add]'), r = e.target.closest('[data-rm]'); if (a) { collect(); s[a.dataset.add].push(a.dataset.add === 'variants' ? { id: uuid().slice(0, 6), label: '', duration_min: s.duration_min, price: s.price, manual_approval: false } : { name: '', minutes: 30, exclusive: true }); draw(); } if (r) { collect(); s[r.dataset.rm].splice(Number(r.dataset.i), 1); draw(); } };
      $('#sphoto', m.body).onchange = async (e) => { try { const data = await resizeImage(e.target.files[0], 900, 0.78); s.photo_url = await X.store.uploadMedia(data); collect(); readBasic(); draw(); } catch (er) { toast(er.message, 'err'); } };
      $('#sdel', m.body)?.addEventListener('click', async () => { if (await confirmDialog('Excluir este serviço? Agendamentos antigos continuam com o histórico. Prefira desativar.', { ok: 'Excluir', danger: true })) { m.close(); await X.run(async () => { await X.store.repo.remove('services', s.id); await X.store.refresh?.(['services']); }, 'Serviço excluído.'); } });
      f.onsubmit = async (e) => { e.preventDefault(); collect(); readBasic();
        if (stagesOn && s.stages.length && s.stages.reduce((t, x) => t + (x.minutes || 0), 0) !== s.duration_min) return toast('A soma das etapas deve ser igual à duração.', 'err');
        if (s.variants.some((v) => !v.label || !v.duration_min)) return toast('Preencha nome e minutos de cada variação.', 'err');
        const row = { ...s }; delete row.created_at; try { if (s.id) await X.store.repo.update('services', s.id, row); else await X.store.repo.insert('services', row); await X.store.refresh?.(['services']); m.close(); X.render(true); toast('Serviço salvo.'); } catch (er) { toast(er.message, 'err'); } };
    }
    function readBasic() {
      const d = formData($('#sf', m.body)); const wds = WD_SHORT.map((_, i) => i).filter((i) => d['wd' + i]);
      Object.assign(s, { name: d.name.trim(), description: d.description, category: d.category.trim(), price_type: d.price_type, price: d.price === '' ? null : Number(d.price), duration_min: Number(d.duration_min) || 0, buffer_after_min: Number(d.buffer_after_min) || 0, needs_evaluation: d.needs_evaluation, requires_manual_approval: d.requires_manual_approval, deposit_type: d.deposit_type, deposit_value: Number(d.deposit_value) || 0, combinable: d.combinable, incompatible_with: others.filter((o) => d['inc_' + o.id]).map((o) => o.id), available_weekdays: wds.length ? wds : null, available_from_min: d.from ? parseTime(d.from) : null, available_to_min: d.to ? parseTime(d.to) : null, prep_notes: d.prep_notes, post_notes: d.post_notes, maintenance_days: d.maintenance_days ? Number(d.maintenance_days) : null, active: d.active });
    }
    bind();
  },
});
const parseTime = (t) => { const [h, mi] = t.split(':').map(Number); return h * 60 + mi; };
