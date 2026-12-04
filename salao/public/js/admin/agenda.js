import { html, raw, $, $$, toast, confirmDialog, formData, maskPhone } from '../ui/util.js';
import { addDays, startOfWeek, addMonths, monthOf, daysInMonth, weekday, fmtMin, parseMin, fmtDatePt, fmtDateLong, fmtDur, fmtDateBr, WD_SHORT, MONTHS, WEEKDAYS } from '../core/time.js';
import { workWindows, blockIntervals, blockAppliesTo, planFor, findConflicts, OCCUPYING } from '../core/availability.js';
import { money, totals, resolveItems, priceLabel } from '../core/pricing.js';
import { waLink } from '../core/messages.js';
import { canTransition } from '../core/rules.js';
import { X, STATUS_COLORS, SOURCES, baseUrl } from './ctx.js';

const PX = 1.15; // pixels por minuto
const ag = (X.ag = { mode: 'day', date: null });
const S = () => X.store.state;
const today = () => X.store.now().date;
const dayRange = (dates) => {
  let lo = 1440, hi = 0;
  for (const d of dates) { for (const [s, e] of workWindows(d, { weeklyHours: S().weekly_hours, exceptions: S().exceptions })) { lo = Math.min(lo, s); hi = Math.max(hi, e); } for (const a of S().appointments.filter((x) => x.date === d)) { lo = Math.min(lo, a.start_min); hi = Math.max(hi, a.end_min); } }
  if (lo >= hi) { lo = 480; hi = 1140; } return [Math.floor((lo - 30) / 60) * 60, Math.ceil((hi + 30) / 60) * 60].map((v, i) => Math.max(0, Math.min(1440, v)));
};
const hits = (d) => ({
  appts: S().appointments.filter((a) => a.date === d && a.status !== 'canceled').sort((a, b) => a.start_min - b.start_min),
  blocks: S().blocks.filter((b) => blockAppliesTo(b, d)),
});
function column(d, [r0, r1], compact = false) {
  const wins = workWindows(d, { weeklyHours: S().weekly_hours, exceptions: S().exceptions }); const { appts, blocks } = hits(d); const h = (r1 - r0) * PX;
  const hours = []; for (let m = Math.ceil(r0 / 60) * 60; m < r1; m += 60) hours.push(html`<div class="hr" style="top:${(m - r0) * PX}px">${compact ? '' : fmtMin(m)}</div>`);
  return html`<div class="tl-col" data-date="${d}" data-r0="${r0}" style="position:relative;height:${h}px"><div class="off" style="top:0;height:${h}px"></div>
    ${wins.map(([s, e]) => html`<div class="open" style="top:${(Math.max(s, r0) - r0) * PX}px;height:${(Math.min(e, r1) - Math.max(s, r0)) * PX}px"></div>`)}${hours}
    ${blocks.map((b) => { const s = b.start_min ?? 0, e = b.end_min ?? 1440; const top = (Math.max(s, r0) - r0) * PX, ht = (Math.min(e, r1) - Math.max(s, r0)) * PX; return ht > 0 ? html`<button class="ev block ${compact ? 'small' : ''}" style="top:${top}px;height:${ht}px;${compact ? 'left:2px' : ''}" data-act="open-block" data-id="${b.id}"><b>⛔ ${b.reason || 'Bloqueado'}</b>${compact ? '' : html`<span>${b.start_min == null ? 'dia inteiro' : fmtMin(s) + '–' + fmtMin(e)}${b.weekdays?.length ? ' · recorrente' : ''} · privado</span>`}</button>` : ''; })}
    ${appts.map((a) => html`<button class="ev ${compact ? 'small' : ''}" data-act="open-appt" data-id="${a.id}" style="top:${(a.start_min - r0) * PX}px;height:${Math.max(18, (a.end_min - a.start_min) * PX - 1)}px;background:${STATUS_COLORS[a.status]};${compact ? 'left:2px' : ''}"><b>${fmtMin(a.start_min)} ${a.client_name}</b>${compact || a.end_min - a.start_min < 45 ? '' : html`<span>${a.items.map((i) => i.name).join(' + ')} · ${fmtMin(a.start_min)}–${fmtMin(a.end_min)}${a.estimated_total ? ' · ' + money(a.estimated_total) : ''}</span>`}</button>`)}</div>`;
}
const legend = () => html`<div class="legend mt">${[['confirmed', 'Confirmado'], ['pending', 'Pendente'], ['in_progress', 'Em andamento'], ['completed', 'Concluído'], ['no_show', 'Cliente ausente']].map(([k, l]) => html`<span><i style="background:${STATUS_COLORS[k]}"></i>${l}</span>`)}<span><i style="background:#8a7f85"></i>Bloqueado</span><span><i style="background:#fff;border:1px solid #ccc"></i>Disponível</span><span><i style="background:#f0eae6"></i>Fechado</span><span><i style="background:${STATUS_COLORS.canceled};opacity:.5"></i>Cancelado (oculto; veja no detalhe do dia)</span></div>`;

X.views.agenda = () => {
  ag.date ||= today(); const d = ag.date;
  const nav = (n) => { const unit = ag.mode === 'day' ? 1 : ag.mode === 'week' ? 7 : 0; return unit ? addDays(d, n * unit) : addMonths(monthOf(d), n) + '-01'; };
  const title = ag.mode === 'day' ? fmtDateLong(d) : ag.mode === 'week' ? `${fmtDatePt(startOfWeek(d))} – ${fmtDatePt(addDays(startOfWeek(d), 6))}` : `${MONTHS[Number(d.slice(5, 7)) - 1]} de ${d.slice(0, 4)}`;
  let body;
  if (ag.mode === 'day') { const r = dayRange([d]); body = html`<div class="tl">${column(d, r)}</div>`; }
  else if (ag.mode === 'week') { const ds = Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(d), i)); const r = dayRange(ds); body = html`<div class="tl wk" style="overflow-x:auto">${ds.map((x) => html`<div class="day"><h4 class="${x === today() ? 'today' : ''}" data-act="ag-day" data-d="${x}">${WD_SHORT[weekday(x)]} ${x.slice(8)}</h4>${column(x, r, true)}</div>`)}</div>`; }
  else {
    const first = d.slice(0, 8) + '01'; const n = daysInMonth(monthOf(d));
    body = html`<div class="mcal">${WD_SHORT.map((w) => html`<div class="small muted center">${w}</div>`)}${Array.from({ length: weekday(first) }, () => html`<span></span>`)}${Array.from({ length: n }, (_, i) => { const x = `${monthOf(d)}-${String(i + 1).padStart(2, '0')}`; const { appts, blocks } = hits(x); const closed = !workWindows(x, { weeklyHours: S().weekly_hours, exceptions: S().exceptions }).length;
      return html`<button data-act="ag-day" data-d="${x}" class="${x === today() ? 'today' : ''} ${closed ? 'off' : ''}">${i + 1}${appts.length ? html`<span class="n" style="color:var(--accent)">${appts.length} atend.</span>` : ''}${blocks.length ? html`<span class="n">⛔ bloq.</span>` : ''}${closed && !appts.length ? html`<span class="n">fechado</span>` : ''}</button>`; })}</div>`;
  }
  const canc = ag.mode === 'day' ? S().appointments.filter((a) => a.date === d && ['canceled'].includes(a.status)) : [];
  return html`<div class="row between wrap gap"><h1 style="margin:0;font-size:1.3rem">${title}</h1><div class="seg" role="group" aria-label="Visualização">${[['day', 'Dia'], ['week', 'Semana'], ['month', 'Mês']].map(([k, l]) => html`<button data-act="ag-mode" data-m="${k}" aria-pressed="${ag.mode === k}">${l}</button>`)}</div></div>
  <div class="row between mt mb"><button class="btn ghost small" data-act="ag-nav" data-d="${nav(-1)}">‹ Anterior</button><button class="btn ghost small" data-act="ag-day" data-d="${today()}">Hoje</button><button class="btn ghost small" data-act="ag-nav" data-d="${nav(1)}">Próximo ›</button></div>
  ${body}${legend()}${canc.length ? html`<details class="mt"><summary>${canc.length} cancelado(s) neste dia</summary>${canc.map((a) => html`<button class="list-item" data-act="open-appt" data-id="${a.id}"><span>${fmtMin(a.start_min)} · ${a.client_name}</span><span>›</span></button>`)}</details>` : ''}
  <button class="btn fab" data-act="new-appt" data-date="${ag.mode === 'day' ? d : today()}" aria-label="Novo agendamento">+</button>
  ${ag.mode !== 'month' ? html`<p class="small muted mt">Toque em um espaço vazio da agenda para criar um agendamento ou bloqueio.</p>` : ''}`;
};
// toque em área vazia -> escolher criar agendamento/bloqueio
document.addEventListener('click', (e) => {
  const col = e.target.closest('.tl-col'); if (!col || e.target.closest('.ev') || X.tab !== 'agenda') return;
  const r0 = Number(col.dataset.r0); const y = e.clientY - col.getBoundingClientRect().top; const step = S().settings.slot_step_min || 30;
  const min = Math.floor((r0 + y / PX) / step) * step; const d = col.dataset.date;
  const m = X.modal(html`<p><b>${fmtDateLong(d)}</b> às <b>${fmtMin(min)}</b></p><div class="col"><button class="btn" data-act="new-appt" data-date="${d}" data-start="${min}">➕ Novo agendamento</button><button class="btn ghost" data-act="new-block" data-date="${d}" data-start="${min}">⛔ Bloquear horário</button></div>`, { title: 'O que deseja fazer?' });
});

// --------------------------------------------------- detalhe do agendamento
const wa = (a, text) => waLink(a.client_phone, text);
function apptDetail(id) {
  const a = S().appointments.find((x) => x.id === id); if (!a) return '';
  const client = S().clients.find((c) => c.id === a.client_id); const paid = X.svc.paidOf(a.id); const due = (a.final_total ?? a.estimated_total) - paid;
  const pays = S().payments.filter((p) => p.appointment_id === a.id);
  const T = (to) => canTransition(a.status, to);
  const btn = (act, label, cls = '', extra = '') => html`<button class="btn small ${cls}" data-act="${act}" data-id="${a.id}" ${raw(extra)}>${label}</button>`;
  const link = `${baseUrl()}?r=${a.manage_token}`;
  return html`<div class="row between"><span class="badge" style="background:${STATUS_COLORS[a.status]}">${X.statusLabel(a.status)}</span><span class="chip">${SOURCES[a.source] || a.source}</span></div>
  <h3 class="mt">${a.client_name}</h3><p><a href="tel:+${a.client_phone}">+${a.client_phone}</a> · <a target="_blank" rel="noopener" href="${wa(a, '')}">WhatsApp</a>${client ? html` · <button class="btn ghost small" data-act="open-client" data-id="${client.id}">Ficha</button>` : ''}</p>
  <div class="card"><p><b>${fmtDateLong(a.date)}</b><br>${fmtMin(a.start_min)} às ${fmtMin(a.end_min)} · ${fmtDur(a.duration_min)}</p>
    <table><tbody>${a.items.map((i) => html`<tr><td>${i.name}${i.variant_label ? ` (${i.variant_label})` : ''}</td><td class="num">${i.price == null ? 'a combinar' : money(i.price)}</td></tr>`)}
      ${a.discount ? html`<tr><td>Desconto${a.coupon_code ? ' (' + a.coupon_code + ')' : ''}</td><td class="num">− ${money(a.discount)}</td></tr>` : ''}
      <tr><td><b>Estimado</b></td><td class="num"><b>${money(a.estimated_total)}</b></td></tr>${a.final_total != null ? html`<tr><td><b>Cobrado</b></td><td class="num"><b>${money(a.final_total)}</b></td></tr>` : ''}
      <tr><td>Recebido</td><td class="num">${money(paid)}</td></tr><tr><td>Restante</td><td class="num">${money(Math.max(0, due))}</td></tr>${a.deposit_required ? html`<tr><td>Sinal exigido</td><td class="num">${money(a.deposit_required)}</td></tr>` : ''}</tbody></table>
    ${a.hold_expires_at && a.status === 'pending' ? html`<div class="notice small mt">Horário retido até ${new Date(a.hold_expires_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} aguardando o sinal.</div>` : ''}
    ${a.presence_confirmed_at ? html`<p class="small" style="color:var(--ok)">✔ Cliente confirmou presença</p>` : ''}</div>
  ${a.notes ? html`<div class="card"><b>Observações da cliente</b><p>${a.notes}</p></div>` : ''}
  ${a.reference_photos?.length ? html`<div class="card"><b>Fotos de referência</b><div class="gallery mt">${a.reference_photos.map((p) => /^(data:|https?:)/.test(p) ? html`<img src="${p}" alt="Foto de referência">` : html`<span class="small muted">${p} (arquivo privado no Storage)</span>`)}</div></div>` : ''}
  <label class="f mt">Anotações privadas <textarea id="privnote" data-id="${a.id}">${a.private_notes || ''}</textarea></label><button class="btn ghost small mt" data-act="save-note" data-id="${a.id}">Salvar anotação</button>
  <div class="row gap wrap mt">
    ${a.status === 'pending' ? btn('appt-status', a.approval_required ? 'Aprovar' : 'Confirmar', '', 'data-s="confirmed"') : ''}
    ${a.status === 'pending' && a.approval_required ? btn('appt-status', 'Recusar', 'danger', 'data-s="canceled" data-reject="1"') : ''}
    ${a.status === 'confirmed' ? btn('appt-status', 'Iniciar', '', 'data-s="in_progress"') : ''}
    ${['confirmed', 'in_progress'].includes(a.status) ? btn('complete', 'Concluir', '') : ''}
    ${a.status === 'confirmed' ? btn('appt-status', 'Cliente ausente', 'ghost', 'data-s="no_show"') : ''}
    ${['pending', 'confirmed'].includes(a.status) ? btn('reschedule', 'Reagendar', 'ghost') : ''}
    ${['pending', 'confirmed', 'in_progress'].includes(a.status) ? btn('appt-status', 'Cancelar', 'danger ghost', 'data-s="canceled"') : ''}
    ${['canceled', 'no_show'].includes(a.status) ? btn('appt-status', 'Reativar', 'ghost', 'data-s="confirmed"') : ''}
    ${btn('pay', '💰 Registrar pagamento', 'ghost')}</div>
  ${pays.length ? html`<h3 class="mt">Pagamentos</h3>${pays.map((p) => html`<p class="small">${p.kind === 'refund' ? '−' : ''}${money(p.amount)} · ${p.method} · ${p.status === 'confirmed' ? `confirmado ${p.confirmed_by === 'provider' ? 'pelo provedor' : 'manualmente'}` : p.status}${p.note ? ' · ' + p.note : ''}</p>`)}` : ''}
  <h3 class="mt">Mensagens ao cliente</h3><div class="row gap wrap"><a class="btn wa small" target="_blank" rel="noopener" href="${wa(a, `Olá, ${a.client_name.split(' ')[0]}! Seu horário: ${fmtDatePt(a.date)} às ${fmtMin(a.start_min)}. Gerencie aqui: ${link}`)}">Enviar link do agendamento</a><button class="btn ghost small" data-act="copy" data-v="${link}">Copiar link</button></div>
  ${a.status === 'canceled' ? html`<p class="small muted mt">Cancelado por ${a.canceled_by === 'client' ? 'cliente' : a.canceled_by === 'system' ? 'sistema' : 'você'}${a.cancel_reason ? ': ' + a.cancel_reason : ''}</p>` : ''}`;
}
let detailModal = null;
const showDetail = (id) => { detailModal?.el.isConnected && detailModal.close(); detailModal = X.modal(apptDetail(id), { title: 'Agendamento', wide: true }); };
const refreshDetail = (id) => { if (detailModal?.el.isConnected) { detailModal.body.innerHTML = apptDetail(id).s; } };

Object.assign(X.actions, {
  'ag-mode': (el) => { ag.mode = el.dataset.m; X.render(true); },
  'ag-nav': (el) => { ag.date = el.dataset.d; X.render(); },
  'ag-day': (el) => { ag.date = el.dataset.d; if (ag.mode === 'month' || ag.mode === 'week') ag.mode = 'day'; X.tab = 'agenda'; X.render(); },
  'open-appt': (el) => showDetail(el.dataset.id),
  'open-client': (el, e, m) => { m?.close(); X.actions['client-edit']?.({ dataset: { id: el.dataset.id } }); },
  copy: async (el) => { try { await navigator.clipboard.writeText(el.dataset.v); toast('Copiado!'); } catch { toast('Não foi possível copiar.', 'err'); } },
  'save-note': (el) => X.run(() => X.svc.updateAppointment(el.dataset.id, { private_notes: $('#privnote').value }), 'Anotação salva.'),
  'appt-status': async (el) => {
    const id = el.dataset.id; const s = el.dataset.s; let reason = '', notify = true;
    if (s === 'canceled') {
      const r = await askReason(el.dataset.reject ? 'Recusar solicitação' : 'Cancelar agendamento'); if (!r) return; reason = r.reason; notify = r.notify;
    }
    await X.run(() => X.svc.setStatus(id, s, { reason, notifyClient: notify }), 'Atualizado.'); refreshDetail(id);
    if (s === 'canceled') toast('Horário liberado. Veja a lista de espera.', 'ok');
  },
  complete: (el) => {
    const a = S().appointments.find((x) => x.id === el.dataset.id); const paid = X.svc.paidOf(a.id);
    const m = X.modal(html`<form id="cf" class="col"><label class="f">Valor efetivamente cobrado (R$)<input name="total" type="number" step="0.01" min="0" value="${a.final_total ?? a.estimated_total}" required></label><p class="small muted">Estimado: ${money(a.estimated_total)} · já recebido: ${money(paid)}</p>
      <label class="f">Receber agora (R$) <span class="hint">Opcional: registra pagamento manual</span><input name="pay" type="number" step="0.01" min="0" value="${Math.max(0, a.estimated_total - paid)}"></label>
      <label class="f">Forma de pagamento<select name="method">${[['pix', 'Pix'], ['card', 'Cartão'], ['cash', 'Dinheiro'], ['transfer', 'Transferência'], ['other', 'Outro']].map(([v, l]) => html`<option value="${v}">${l}</option>`)}</select></label>
      <button class="btn block">Concluir atendimento</button></form>`, { title: 'Concluir atendimento' });
    $('#cf', m.el).onsubmit = async (e) => { e.preventDefault(); const f = formData(e.target); m.close(); await X.run(async () => { await X.svc.setStatus(a.id, 'completed', { finalTotal: Number(f.total) }); if (Number(f.pay) > 0) await X.svc.registerPayment(a.id, { amount: f.pay, method: f.method, kind: 'balance' }); }, 'Atendimento concluído.'); refreshDetail(a.id); };
  },
  pay: (el) => {
    const a = S().appointments.find((x) => x.id === el.dataset.id); const left = Math.max(0, (a.final_total ?? a.estimated_total) - X.svc.paidOf(a.id));
    const m = X.modal(html`<form id="pf" class="col"><label class="f">Tipo<select name="kind"><option value="deposit">Sinal</option><option value="balance" selected>Restante / pagamento</option><option value="full">Total</option><option value="refund">Reembolso</option></select></label>
      <label class="f">Valor (R$)<input name="amount" type="number" step="0.01" min="0.01" value="${left || a.deposit_required || ''}" required></label>
      <label class="f">Forma<select name="method">${[['pix', 'Pix'], ['card', 'Cartão'], ['cash', 'Dinheiro'], ['transfer', 'Transferência'], ['giftcard', 'Vale-presente'], ['other', 'Outro']].map(([v, l]) => html`<option value="${v}">${l}</option>`)}</select></label>
      <label class="f" id="gcw" style="display:none">Código do vale-presente<input name="gc"></label><label class="f">Observação<input name="note"></label>
      <div class="notice small">Este registro é <b>manual</b> e ficará identificado como tal. Pagamentos online só são confirmados pelo provedor de pagamento.</div><button class="btn block">Registrar</button></form>`, { title: 'Registrar pagamento' });
    $('select[name=method]', m.el).onchange = (e) => { $('#gcw', m.el).style.display = e.target.value === 'giftcard' ? '' : 'none'; };
    $('#pf', m.el).onsubmit = async (e) => { e.preventDefault(); const f = formData(e.target); m.close(); await X.run(async () => { if (f.method === 'giftcard') await X.svc.redeemGiftcard(f.gc, Number(f.amount)); await X.svc.registerPayment(a.id, { amount: f.amount, method: f.method, kind: f.kind, note: f.note }); }, 'Pagamento registrado.'); refreshDetail(a.id); };
  },
  reschedule: (el) => {
    const a = S().appointments.find((x) => x.id === el.dataset.id);
    const m = X.modal(html`<form id="rf" class="col"><div class="row gap"><label class="f grow">Data<input type="date" name="date" value="${a.date}" required></label><label class="f grow">Hora<input type="time" name="time" value="${fmtMin(a.start_min)}" step="300" required></label></div><div id="rprev" class="small"></div><label class="check"><input type="checkbox" name="notify" checked>Preparar mensagem de aviso para a cliente</label><button class="btn block">Reagendar</button></form>`, { title: 'Reagendar' });
    const prev = () => { const f = formData($('#rf', m.el)); const plan = { duration: a.duration_min, exclusive: [[0, a.duration_min]] }; const c = findConflicts({ date: f.date, start: parseMin(f.time), plan, appointments: S().appointments, blocks: S().blocks, weeklyHours: S().weekly_hours, exceptions: S().exceptions, ignoreId: a.id }); $('#rprev', m.el).innerHTML = c.length ? c.map((x) => `<div class="notice ${x.hard ? 'err' : ''}">${x.message}</div>`).join('') : '<span style="color:var(--ok)">✔ Horário livre</span>'; };
    m.el.addEventListener('input', prev); prev();
    $('#rf', m.el).onsubmit = async (e) => { e.preventDefault(); const f = formData(e.target); const go = async (force) => { try { await X.svc.reschedule(a.id, f.date, parseMin(f.time), { force, notifyClient: f.notify }); m.close(); X.render(true); refreshDetail(a.id); toast('Reagendado.'); } catch (er) { if (er.code === 'soft_conflict' && (await confirmDialog(er.conflicts.map((c) => c.message).join(' ') + ' Reagendar mesmo assim?', { ok: 'Reagendar mesmo assim' }))) return go(true); toast(X.errs[er.code] || er.message, 'err'); } }; go(false); };
  },
});
function askReason(title) {
  return new Promise((res) => {
    const m = X.modal(html`<form id="cr" class="col"><label class="f">Motivo <span class="hint">Opcional</span><input name="reason"></label><label class="check"><input type="checkbox" name="notify" checked>Preparar mensagem para a cliente</label><div class="row end gap"><button type="button" class="btn ghost" data-close>Voltar</button><button class="btn danger">Confirmar</button></div></form>`, { title, onClose: () => res(null) });
    $('#cr', m.el).onsubmit = (e) => { e.preventDefault(); const f = formData(e.target); res({ reason: f.reason, notify: f.notify }); m.el.remove(); document.body.classList.remove('modal-open'); };
  });
}

// -------------------------------------------------------- novo agendamento
Object.assign(X.actions, {
  'new-appt': (el, e, mm) => {
    mm?.close(); const date = el.dataset.date || today(); const start = el.dataset.start ? fmtMin(Number(el.dataset.start)) : '';
    const active = S().services.filter((s) => s.active); const f = S().settings.features || {};
    const m = X.modal(html`<form id="af" class="col">
      <div><label class="f">Cliente <span class="hint">Busque pelo nome/telefone ou cadastre uma nova</span><input id="cq" placeholder="Buscar…" autocomplete="off"></label><div id="cres"></div><input type="hidden" name="client_id"><div id="csel" class="chip hidden"></div></div>
      <div id="newc" class="col"><label class="f">Nome da cliente<input name="name"></label><label class="f">WhatsApp<input name="phone" type="tel" placeholder="(11) 90000-0000"></label></div>
      <fieldset class="card" style="border:1px solid var(--line)"><legend>Serviços</legend>${active.length ? active.map((s) => html`<div style="padding:6px 0"><label class="check"><input type="checkbox" name="svc_${s.id}" data-svc="${s.id}"><span><b>${s.name}</b> <span class="muted small">${fmtDur(s.duration_min)} · ${priceLabel(s)}</span></span></label>
        <div class="row gap wrap svc-opts hidden" data-for="${s.id}" style="margin:6px 0 0 30px">${s.variants?.length ? html`<select name="var_${s.id}">${s.variants.map((v) => html`<option value="${v.id}">${v.label} (${fmtDur(v.duration_min ?? s.duration_min)})</option>`)}</select>` : ''}<input name="dur_${s.id}" type="number" min="5" step="5" placeholder="min (ajustar)" style="width:120px"><input name="price_${s.id}" type="number" min="0" step="0.01" placeholder="R$ (ajustar)" style="width:120px"></div></div>`) : html`<p class="muted">Cadastre serviços primeiro (aba Serviços).</p>`}</fieldset>
      <div class="row gap"><label class="f grow">Data<input type="date" name="date" value="${date}" required></label><label class="f grow">Hora<input type="time" name="time" value="${start}" step="300" required></label></div><div id="aprev" class="small"></div>
      <div class="row gap"><label class="f grow">Origem<select name="source">${[['whatsapp', 'WhatsApp'], ['phone', 'Telefone'], ['in_person', 'Presencial'], ['instagram', 'Instagram'], ['admin', 'Outro']].map(([v, l]) => html`<option value="${v}">${l}</option>`)}</select></label><label class="f grow">Status<select name="status"><option value="confirmed">Confirmado</option><option value="pending">Pendente</option></select></label></div>
      <label class="f">Observações<textarea name="notes"></textarea></label>
      ${f.recurring ? html`<div class="card"><label class="check"><input type="checkbox" name="rec">Repetir</label><div class="row gap mt"><label class="f grow">A cada (semanas)<input type="number" name="every" min="1" max="12" value="1"></label><label class="f grow">Quantidade<input type="number" name="count" min="2" max="26" value="4"></label></div><p class="small muted">Datas com conflito são puladas e listadas; nada é sobreposto.</p></div>` : ''}
      <button class="btn block" ${active.length ? '' : 'disabled'}>Criar agendamento</button></form>`, { title: 'Novo agendamento', wide: true });
    const form = $('#af', m.el); let chosen = null;
    const sel = () => active.filter((s) => form.elements['svc_' + s.id]?.checked).map((s) => ({ service_id: s.id, variant_id: form.elements['var_' + s.id]?.value || null, duration_min: form.elements['dur_' + s.id].value || undefined, price: form.elements['price_' + s.id].value })).map((x) => (x.duration_min ? x : { ...x, duration_min: undefined }));
    const prev = () => {
      const fd = formData(form); const selection = sel(); const box = $('#aprev', m.el);
      for (const s of active) $(`.svc-opts[data-for="${s.id}"]`, m.el).classList.toggle('hidden', !form.elements['svc_' + s.id].checked);
      if (!selection.length || !fd.time) { box.innerHTML = '<span class="muted">Escolha serviços e horário.</span>'; return; }
      const items = X.svc.buildItems(selection); const plan = planFor(items, S().settings); const t = totals(items); const start = parseMin(fd.time);
      const c = findConflicts({ date: fd.date, start, plan, appointments: S().appointments, blocks: S().blocks, weeklyHours: S().weekly_hours, exceptions: S().exceptions });
      box.innerHTML = `<b>${fmtMin(start)} → ${fmtMin(start + plan.duration)}</b> · ${fmtDur(plan.duration)} · ${t.hasUnknownPrice ? 'valor a combinar' : money(t.total)}` + c.map((x) => `<div class="notice ${x.hard ? 'err' : ''} mt">${x.message}${x.hard ? '' : ' (você pode confirmar mesmo assim)'}</div>`).join('');
    };
    m.el.addEventListener('input', prev); m.el.addEventListener('change', prev); prev();
    $('#cq', m.el).addEventListener('input', (e) => { const q = e.target.value.toLowerCase().replace(/\D+$/, ''); const digits = q.replace(/\D/g, ''); const r = q.length < 2 ? [] : S().clients.filter((c) => c.name.toLowerCase().includes(q) || (digits && c.phone.includes(digits))).slice(0, 5); $('#cres', m.el).innerHTML = r.map((c) => `<button type="button" class="list-item" data-pick="${c.id}">${c.name.replace(/</g, '&lt;')} <span class="muted small">+${c.phone}</span></button>`).join(''); });
    $('#cres', m.el).addEventListener('click', (e) => { const b = e.target.closest('[data-pick]'); if (!b) return; chosen = S().clients.find((c) => c.id === b.dataset.pick); form.elements.client_id.value = chosen.id; $('#csel', m.el).textContent = `${chosen.name} · +${chosen.phone}`; $('#csel', m.el).classList.remove('hidden'); $('#newc', m.el).classList.add('hidden'); $('#cres', m.el).innerHTML = ''; $('#cq', m.el).value = ''; });
    form.elements.phone.addEventListener('input', (e) => { e.target.value = maskPhone(e.target.value); });
    form.onsubmit = async (e) => {
      e.preventDefault(); const fd = formData(form); const selection = sel(); if (!selection.length) return toast('Escolha ao menos um serviço.', 'err');
      if (!chosen && (!fd.name.trim() || !fd.phone)) return toast('Informe nome e WhatsApp da cliente ou escolha uma existente.', 'err');
      const base = { client: chosen ? { id: chosen.id } : { name: fd.name.trim(), phone: fd.phone }, selection, date: fd.date, start: parseMin(fd.time), source: fd.source, status: fd.status, notes: fd.notes };
      const create = async (force) => {
        try {
          if (fd.rec) { const r = await X.svc.createRecurring({ ...base, force }, { everyWeeks: Number(fd.every), count: Number(fd.count) }); m.close(); X.render(true); const bad = r.filter((x) => !x.ok); toast(`${r.length - bad.length} criado(s)` + (bad.length ? `; ${bad.length} pulado(s) por conflito: ${bad.map((b) => fmtDateBr(b.date)).join(', ')}` : ''), bad.length ? 'err' : 'ok'); }
          else { await X.svc.createAppointment({ ...base, force }); m.close(); ag.date = fd.date; X.render(true); toast('Agendamento criado. A agenda pública já foi atualizada.'); }
        } catch (er) { if (er.code === 'soft_conflict' && (await confirmDialog(er.conflicts.map((c) => c.message).join(' ') + ' Criar mesmo assim?', { ok: 'Criar mesmo assim' }))) return create(true); toast(er.conflicts?.[0]?.message || X.errs[er.code] || er.message, 'err'); }
      }; create(false);
    };
  },

  // ------------------------------------------------------------ bloqueios
  'new-block': (el, e, mm) => {
    mm?.close(); const d = el?.dataset?.date || today(); const st = el?.dataset?.start ? Number(el.dataset.start) : null;
    const m = X.modal(html`<form id="bf" class="col">
      <label class="f">Motivo <span class="hint">Privado: aparece só para você. Clientes veem apenas "indisponível".</span><input name="reason" list="reasons" placeholder="Almoço, Compromisso pessoal, Descanso, Viagem, Manutenção…"></label><datalist id="reasons">${['Almoço', 'Compromisso pessoal', 'Descanso', 'Viagem', 'Manutenção do salão', 'Feriado', 'Férias'].map((r) => html`<option value="${r}">`)}</datalist>
      <div class="row gap"><label class="f grow">De<input type="date" name="from" value="${d}" required></label><label class="f grow">Até <span class="hint">(dias seguidos)</span><input type="date" name="to" value="${d}" required></label></div>
      <label class="f">Período<select name="mode"><option value="range" ${st != null ? 'selected' : ''}>Intervalo de horas</option><option value="morning">Manhã (até 12h)</option><option value="afternoon">Tarde (a partir de 12h)</option><option value="day" ${st == null ? 'selected' : ''}>Dia inteiro</option></select></label>
      <div class="row gap" id="range"><label class="f grow">Início<input type="time" name="s" value="${st != null ? fmtMin(st) : '12:00'}" step="300"></label><label class="f grow">Fim<input type="time" name="e" value="${st != null ? fmtMin(st + 60) : '13:00'}" step="300"></label></div>
      <div class="card"><label class="check"><input type="checkbox" name="rec">Repetir toda semana</label><div class="row gap wrap mt">${WD_SHORT.map((w, i) => html`<label class="check"><input type="checkbox" name="wd${i}" ${i === weekday(d) ? 'checked' : ''}>${w}</label>`)}</div><label class="f mt">Repetir até <span class="hint">Vazio = sem data final</span><input type="date" name="until"></label></div>
      <div id="impact"></div><button class="btn block" id="bsave">Bloquear</button></form>`, { title: 'Bloquear horário', wide: true });
    const form = $('#bf', m.el);
    const build = () => {
      const f = formData(form); const rec = f.rec; const wds = WD_SHORT.map((_, i) => i).filter((i) => f['wd' + i]);
      let s = null, en = null; if (f.mode === 'range') { s = parseMin(f.s); en = parseMin(f.e); } else if (f.mode === 'morning') { s = 0; en = 720; } else if (f.mode === 'afternoon') { s = 720; en = 1440; }
      return { date_start: f.from, date_end: rec ? (f.until || null) : f.to, weekdays: rec && wds.length ? wds : null, start_min: s, end_min: en, reason: f.reason.trim() };
    };
    let acked = false;
    const prev = () => { acked = $('#ack', m.el)?.checked ?? false; const f = formData(form); $('#range', m.el).classList.toggle('hidden', f.mode !== 'range'); let b; try { b = build(); } catch { return; } const bad = (b.start_min != null && b.end_min <= b.start_min) || b.date_end && b.date_end < b.date_start; const imp = bad ? [] : X.svc.previewBlock(b); $('#impact', m.el).innerHTML = bad ? '<div class="notice err">Confira datas e horários.</div>' : imp.length ? `<div class="notice err" role="alert"><b>Atenção:</b> ${imp.length} agendamento(s) já existem nesse período e <b>continuarão ativos</b> (nada é cancelado automaticamente):<ul>${imp.map((a) => `<li>${fmtDatePt(a.date)} ${fmtMin(a.start_min)} · ${a.client_name.replace(/</g, '&lt;')}</li>`).join('')}</ul><label class="check"><input type="checkbox" id="ack" ${acked ? 'checked' : ''}>Entendo. Quero bloquear mesmo assim e tratar esses atendimentos manualmente.</label></div>` : ''; $('#bsave', m.el).disabled = !!bad; };
    m.el.addEventListener('input', prev); m.el.addEventListener('change', prev); prev();
    form.onsubmit = async (e) => { e.preventDefault(); const ack = !!$('#ack', m.el)?.checked; try { await X.svc.createBlock(build(), { acknowledged: ack }); m.close(); X.render(true); toast('Horário bloqueado. Para o público ele aparece como indisponível.'); } catch (er) { toast(er.code === 'needs_ack' ? 'Marque a confirmação do alerta para bloquear.' : er.message, 'err'); } };
  },
  'open-block': (el) => {
    const b = S().blocks.find((x) => x.id === el.dataset.id);
    const m = X.modal(html`<p><b>${b.reason || 'Bloqueio'}</b> <span class="chip">privado</span></p><p>${fmtDatePt(b.date_start)}${b.date_end && b.date_end !== b.date_start ? ' até ' + fmtDatePt(b.date_end) : b.weekdays?.length ? ' (recorrente)' : ''}<br>${b.start_min == null ? 'Dia inteiro' : fmtMin(b.start_min) + ' – ' + fmtMin(b.end_min)}${b.weekdays?.length ? html`<br>Toda ${b.weekdays.map((w) => WD_SHORT[w]).join(', ')}` : ''}</p><p class="small muted">Clientes veem este horário apenas como indisponível.</p><button class="btn danger block" id="rmb">Remover bloqueio</button>`, { title: 'Bloqueio' });
    $('#rmb', m.el).onclick = async () => { m.close(); await X.run(() => X.svc.removeBlock(b.id), 'Bloqueio removido. Veja se há alguém na lista de espera.'); };
  },
});
