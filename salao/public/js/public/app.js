import { createStore } from '../data/index.js';
import { html, raw, $, $$, toast, openModal, confirmDialog, formData, resizeImage, maskPhone } from '../ui/util.js';
import { addDays, addMonths, monthOf, daysInMonth, weekday, toDate, fmtMin, fmtDateLong, fmtDatePt, fmtDur, WEEKDAYS, WD_SHORT, MONTHS, diffDays, subtractIntervals } from '../core/time.js';
import { resolveItems, totals, depositFor, needsApproval, selectionConflicts, priceLabel, money } from '../core/pricing.js';
import { planFor, daySlots, availabilityMap, nextAvailable, availableSlots, occupancyAt } from '../core/availability.js';
import { clientCanCancel, clientCanReschedule, clientCanConfirmPresence, validPhone } from '../core/rules.js';
import { waLink, icsFor, googleCalendarUrl } from '../core/messages.js';
import { errMsg } from '../core/booking.js';
import { PERIOD_LABEL } from '../core/waitlist.js';

const root = $('#app');
const S = { store: null, cfg: null, busy: null, view: 'home', step: 'services', sel: [], notes: '', photos: [], photoConsent: false, date: null, start: null, month: null, you: { name: '', phone: '', email: '', marketing: false, coupon: '' }, accepted: false, result: null, manage: null, resched: null, wl: null, loading: false, error: '', acct: null, role: 'anon', authTab: 'in', authMsg: '' };
const params = new URLSearchParams(location.search);
const source = ['instagram', 'whatsapp'].includes(params.get('origem')) ? params.get('origem') : 'online';
const STEPS = ['services', 'details', 'when', 'you', 'review'];
const STEP_LABEL = { services: 'Serviços', details: 'Detalhes', when: 'Data e horário', you: 'Seus dados', review: 'Revisão' };

// ------------------------------------------------------------------ dados
const st = () => S.cfg.settings;
const now = () => S.store.now();
const items = () => resolveItems(S.sel, S.cfg.services);
const plan = (its = items()) => planFor(its, st());
const ctx = () => ({ settings: st(), weeklyHours: S.cfg.weekly_hours, exceptions: S.cfg.exceptions, busy: S.busy?.busy || {}, counts: S.busy?.counts || {}, minServiceDuration: Math.min(...S.cfg.services.map((s) => s.duration_min), 999) });
const horizon = () => addDays(now().date, st().max_advance_days);
async function loadBusy() { try { S.busy = await S.store.pub.getBusy(now().date, addDays(horizon(), 1)); } catch (e) { toast(errMsg(e), 'err'); } }
const accent = () => { const c = st().accent_color; if (/^#[0-9a-f]{6}$/i.test(c)) document.documentElement.style.setProperty('--accent', c); };

// ------------------------------------------------------------------ boot
async function boot() {
  S.store = await createStore();
  S.cfg = await S.store.pub.getConfig();
  document.title = `${st().salon_name} — Agendar horário`; accent();
  if (S.store.mode === 'demo') $('#demo').classList.remove('hidden');
  await loadAccount();
  const token = params.get('r');
  if (token) { S.view = 'manage'; await loadManage(token); }
  S.month = monthOf(now().date);
  S.store.pub.subscribe?.(onRemote);
  setInterval(() => { if (document.visibilityState === 'visible' && (S.step === 'when' || S.view === 'resched') && S.busy) refreshBusy(); }, 20000);
  render();
}
let refreshing = false;
async function refreshBusy() {
  if (refreshing) return; refreshing = true; await loadBusy(); refreshing = false;
  const pl = S.view === 'resched' ? S.resched.plan : (S.sel.length ? plan() : null);
  if (pl && S.start != null && S.date && !availableSlots(S.date, pl, ctxResched(), now()).some((x) => x.start === S.start)) { S.start = null; toast('O horário escolhido acabou de ser ocupado. Escolha outro.', 'err'); }
  if (S.view === 'book' && S.step === 'when' || S.view === 'resched') render(true);
}
const onRemote = async () => { S.cfg = await S.store.pub.getConfig(); accent(); if (S.busy) refreshBusy(); };
async function loadAccount() {
  try {
    const a = S.store.pub.account; S.acct = null; S.role = 'anon';
    if (await a.session()) { S.role = await a.role().catch(() => 'client'); if (S.role !== 'admin') { S.acct = await a.profile().catch(() => null); } }
    if (S.acct) S.you = { ...S.you, name: S.you.name || S.acct.name, phone: S.you.phone || S.acct.phone, email: S.you.email || S.acct.email || '' };
  } catch (e) { console.warn(e); }
}
async function loadManage(token) {
  try { S.manage = { token, ...(await S.store.pub.getBooking(token)) }; S.error = ''; } catch (e) { S.manage = null; S.error = errMsg(e); }
}

// ------------------------------------------------------------------ render
function render(keepScroll = false) {
  const y = scrollY;
  const v = { home: home, book: book, done: done, login: login, account: account, manage: manage, resched: resched, waitlist: waitlist, wldone: wldone }[S.view];
  root.innerHTML = v().s; if (keepScroll) scrollTo(0, y); else scrollTo(0, 0);
  const h = $('h1,h2', root); if (!keepScroll) h?.setAttribute('tabindex', '-1');
}
const hoursLines = () => [1, 2, 3, 4, 5, 6, 0].map((wd) => { const w = S.cfg.weekly_hours.find((x) => x.weekday === wd); return html`<tr><td>${WEEKDAYS[wd]}</td><td class="num">${w?.open ? `${fmtMin(w.open_min)} – ${fmtMin(w.close_min)}` : 'Fechado'}${w?.open && w.breaks?.length ? raw(`<br><span class="muted small">pausa ${w.breaks.map((b) => `${fmtMin(b.start)}–${fmtMin(b.end)}`).join(', ')}</span>`) : ''}</td></tr>`; });
const contactBtns = (msg = 'Olá! Gostaria de agendar um horário.') => html`${st().whatsapp ? html`<a class="btn wa" target="_blank" rel="noopener" href="${waLink(st().whatsapp, msg)}">💬 Falar no WhatsApp</a>` : ''}`;

function home() {
  const s = st(); const cats = [...new Set(S.cfg.services.map((x) => x.category || 'Serviços'))];
  return html`
  <header class="hero">
    ${s.logo_url ? html`<img class="logo" src="${s.logo_url}" alt="Logotipo de ${s.salon_name}">` : ''}
    <h1>${s.salon_name}</h1><p class="tag">${s.tagline}</p>
    <div class="row gap wrap" style="justify-content:center;margin-top:16px">
      <button class="btn" data-act="start">Agendar horário</button>${contactBtns()}
    </div>
    <p style="margin-top:14px"><button class="btn ghost small" data-act="${S.acct || S.role === 'admin' ? 'account' : 'login'}">${S.acct ? '👤 Minha conta' : S.role === 'admin' ? '🔑 Painel da profissional' : 'Entrar / criar conta'}</button></p>
    ${s.hero_url ? html`<img class="hero-img" src="${s.hero_url}" alt="Fotografia do salão">` : ''}
  </header>
  <main class="container">
    ${s.professional_name || s.professional_bio || s.about ? html`<section class="card"><h2>${s.professional_name ? `Olá, eu sou ${s.professional_name}` : 'Sobre o salão'}</h2><p>${s.professional_bio}</p><p>${s.about}</p></section>` : ''}
    ${s.gallery?.length ? html`<section class="mt"><h2>Galeria</h2><div class="gallery">${s.gallery.map((u) => html`<img loading="lazy" src="${u}" alt="Foto do salão ou de um serviço">`)}</div></section>` : ''}
    <section class="mt"><h2>Serviços</h2>
      ${S.cfg.services.length ? cats.map((c) => html`<h3 class="muted">${c}</h3>${S.cfg.services.filter((x) => (x.category || 'Serviços') === c).map((x) => html`<div class="card"><div class="row between gap"><strong>${x.name}</strong><span class="price" style="color:var(--accent);font-weight:700">${priceLabel(x)}</span></div><p class="muted">${x.description}</p><p class="small muted">⏱ ${fmtDur(x.duration_min)}${x.needs_evaluation ? ' · exige avaliação prévia' : ''}${x.deposit_type !== 'none' ? ' · sinal para reservar' : ''}</p></div>`)}`) : html`<div class="notice">Os serviços ainda estão sendo cadastrados. Fale com o salão pelo WhatsApp.</div>`}
    </section>
    <section class="card mt"><h2>Horário de funcionamento</h2><table><tbody>${hoursLines()}</tbody></table></section>
    <section class="card mt"><h2>Onde estamos</h2>${s.address ? html`<p>📍 ${s.address}</p><p><a target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.address)}">Abrir no mapa</a></p>` : ''}
      ${s.phone ? html`<p>📞 <a href="tel:${s.phone.replace(/[^\d+]/g, '')}">${s.phone}</a></p>` : ''}${s.instagram ? html`<p>📷 <a target="_blank" rel="noopener" href="https://instagram.com/${s.instagram.replace('@', '')}">${s.instagram}</a></p>` : ''}
      <div class="row gap wrap mt">${contactBtns()}</div></section>
    <div class="sticky-bar"><button class="btn block" data-act="start">Agendar horário</button></div>
  </main>
  <footer class="site">${s.salon_name} · Agendamento online sem cadastro</footer>`;
}

// -------------------------------------------------------------- assistente
const stepIndex = () => STEPS.indexOf(S.step);
function bar() { return html`<div class="row between"><button class="btn ghost small" data-act="back">← Voltar</button><span class="muted small">Passo ${stepIndex() + 1} de ${STEPS.length}: ${STEP_LABEL[S.step]}</span></div><ol class="steps" aria-hidden="true">${STEPS.map((_, i) => html`<li class="${i < stepIndex() ? 'done' : i === stepIndex() ? 'cur' : ''}"></li>`)}</ol>`; }
function summaryBox() {
  if (!S.sel.length) return '';
  const its = items(); const t = totals(its);
  return html`<div class="card small"><strong>${its.map((i) => i.name + (i.variant_label ? ` (${i.variant_label})` : '')).join(' + ')}</strong><div class="muted">⏱ ${fmtDur(t.duration)} · ${t.hasUnknownPrice ? 'valor a combinar' : (t.isEstimate ? 'estimado ' : '') + money(t.total)}</div></div>`;
}
function book() {
  const body = { services: stepServices, details: stepDetails, when: stepWhen, you: stepYou, review: stepReview }[S.step]();
  return html`<main class="container">${bar()}${body}</main>`;
}
function stepServices() {
  const cats = [...new Set(S.cfg.services.map((x) => x.category || 'Serviços'))]; const ids = S.sel.map((x) => x.service_id);
  return html`<h2>Quais serviços você quer?</h2><p class="muted">Você pode combinar serviços compatíveis no mesmo horário.</p>
  ${!S.cfg.services.length ? html`<div class="notice">Ainda não há serviços disponíveis para agendamento online.</div>` : ''}
  ${cats.map((c) => html`<h3 class="muted mt">${c}</h3><div class="col">${S.cfg.services.filter((x) => (x.category || 'Serviços') === c).map((x) => html`
    <button class="svc" aria-pressed="${ids.includes(x.id)}" data-act="toggle-svc" data-id="${x.id}">
      ${x.photo_url ? html`<img src="${x.photo_url}" alt="">` : ''}
      <span class="grow"><strong>${x.name}</strong><br><span class="muted small">${x.description}</span><br><span class="small muted">⏱ ${fmtDur(x.duration_min)}${x.needs_evaluation ? raw(' · <b>requer avaliação prévia</b>') : ''}${x.deposit_type !== 'none' ? ' · exige sinal' : ''}</span>${x.prep_notes ? html`<br><span class="small">ℹ️ ${x.prep_notes}</span>` : ''}</span>
      <span class="price">${priceLabel(x)}</span></button>`)}</div>`)}
  <div class="sticky-bar">${summaryBox()}<button class="btn block" data-act="next" ${S.sel.length ? '' : 'disabled'}>Continuar</button></div>`;
}
function stepDetails() {
  const withVar = S.sel.map((sel, i) => ({ sel, i, svc: S.cfg.services.find((s) => s.id === sel.service_id) })).filter((x) => x.svc.variants?.length);
  const photoOk = st().features?.reference_photos !== false;
  return html`<h2>Informações complementares</h2>
  ${summaryBox()}
  ${withVar.map(({ svc, sel, i }) => html`<fieldset class="card" style="border:1px solid var(--line)"><legend><strong>${svc.name}</strong>: características do cabelo</legend>
    ${svc.variants.map((v) => html`<label class="check" style="padding:8px 0"><input type="radio" name="v${i}" value="${v.id}" data-act="pick-variant" data-i="${i}" ${sel.variant_id === v.id ? 'checked' : ''}><span>${v.label} <span class="muted small">· ${fmtDur(v.duration_min ?? svc.duration_min)} · ${priceLabel(svc, v)}${v.manual_approval ? ' · será avaliado' : ''}</span></span></label>`)}</fieldset>`)}
  ${items_needsEval() ? html`<div class="notice info">Este pedido inclui um serviço que exige <b>avaliação prévia</b>. Ele será analisado pela profissional e você receberá a resposta por WhatsApp.</div>` : ''}
  <label class="f mt">Observações <span class="hint">Opcional: histórico de química, alergias, referências…</span><textarea id="notes" maxlength="1000">${S.notes}</textarea></label>
  ${photoOk ? html`<div class="card mt"><strong>Fotos de referência</strong> <span class="muted small">(opcional, até 3)</span>
    <label class="check mt"><input type="checkbox" id="photoConsent" ${S.photoConsent ? 'checked' : ''}><span class="small">Autorizo o envio e o uso destas fotos pela profissional apenas para planejar meu atendimento.</span></label>
    ${S.photoConsent ? html`<input type="file" id="photos" accept="image/jpeg,image/png,image/webp" multiple class="mt"><div class="gallery mt">${S.photos.map((p, i) => html`<div style="position:relative"><img src="${p}" alt="Foto de referência ${i + 1}"><button class="btn small danger" style="position:absolute;top:4px;right:4px" data-act="rm-photo" data-i="${i}" aria-label="Remover foto">✕</button></div>`)}</div>` : ''}</div>` : ''}
  <div class="sticky-bar"><button class="btn block" data-act="next" ${detailsOk() ? '' : 'disabled'}>Continuar</button></div>`;
}
const items_needsEval = () => { try { return needsApproval(items(), st()).required; } catch { return false; } };
const detailsOk = () => S.sel.every((sel) => { const svc = S.cfg.services.find((s) => s.id === sel.service_id); return !svc.variants?.length || sel.variant_id; });

// calendário + horários (compartilhado com reagendamento)
const ctxResched = () => { const c = ctx(); if (S.view !== 'resched' || !S.resched) return c; const a = S.resched.appt; const own = occupancyAt(S.resched.plan, a.start_min); const busy = { ...c.busy }; busy[a.date] = subtractIntervals(busy[a.date] || [], own); const counts = { ...c.counts }; if (counts[a.date]) counts[a.date]--; return { ...c, busy, counts }; };
function calendar(pl) {
  const [y, m] = S.month.split('-').map(Number); const first = `${S.month}-01`; const lead = weekday(first); const n = daysInMonth(S.month);
  const today = now().date; const last = horizon(); const c = ctxResched();
  const map = availabilityMap(first < today ? today : first, `${S.month}-${String(n).padStart(2, '0')}` > last ? last : `${S.month}-${String(n).padStart(2, '0')}`, pl, c, now());
  const canPrev = S.month > monthOf(today), canNext = addMonths(S.month, 1) <= monthOf(last);
  return html`<div class="row between mb"><button class="icon-btn" data-act="month" data-d="-1" ${canPrev ? '' : 'disabled'} aria-label="Mês anterior">‹</button><strong>${MONTHS[m - 1][0].toUpperCase() + MONTHS[m - 1].slice(1)} de ${y}</strong><button class="icon-btn" data-act="month" data-d="1" ${canNext ? '' : 'disabled'} aria-label="Próximo mês">›</button></div>
  <div class="cal" role="grid">${WD_SHORT.map((d) => html`<div class="dow">${d}</div>`)}${Array.from({ length: lead }, () => html`<span></span>`)}
  ${Array.from({ length: n }, (_, i) => { const d = `${S.month}-${String(i + 1).padStart(2, '0')}`; const out = d < today || d > last; const av = (map[d] || 0) > 0;
    return html`<button data-act="pick-date" data-d="${d}" class="${av ? 'avail' : ''} ${S.date === d ? 'sel' : ''} ${d === today ? 'today' : ''}" ${out ? 'disabled' : ''} aria-label="${fmtDateLong(d)}${av ? ', com horários' : ', sem horários'}" aria-pressed="${S.date === d}">${i + 1}</button>`; })}</div>
  <p class="small muted mt">● dias com horários disponíveis</p>`;
}
function slotsBox(pl) {
  if (!S.date) return html`<p class="muted mt">Escolha um dia no calendário.</p>`;
  const sl = daySlots(S.date, pl, ctxResched(), now()); const av = sl.filter((x) => x.available);
  const head = html`<h3 class="mt">${fmtDateLong(S.date)}</h3>`;
  if (!av.length) {
    const nx = nextAvailable(addDays(S.date, 1), pl, ctxResched(), now());
    return html`${head}<div class="notice">Não há horários disponíveis nesta data.</div>
      ${nx ? html`<p class="mt">Próximo horário disponível: <b>${fmtDatePt(nx.date)} às ${fmtMin(nx.start)}</b></p><button class="btn block" data-act="goto-next" data-d="${nx.date}" data-s="${nx.start}">Ver ${fmtDatePt(nx.date)}</button>` : html`<p class="mt muted">Nenhum horário disponível nos próximos dias.</p>`}
      ${S.view === 'book' ? html`<button class="btn ghost block mt" data-act="to-waitlist">Entrar na lista de espera</button>` : ''}`;
  }
  const lunch = [[0, 720, 'Manhã'], [720, 1080, 'Tarde'], [1080, 1440, 'Noite']];
  return html`${head}${lunch.map(([a, b, l]) => { const part = sl.filter((x) => x.start >= a && x.start < b); return part.length ? html`<p class="small muted mt">${l}</p><div class="slots">${part.map((x) => html`<button data-act="pick-slot" data-s="${x.start}" class="${S.start === x.start ? 'sel' : ''} ${x.preferred && st().optimize_agenda ? 'pref' : ''}" ${x.available ? '' : 'disabled'} aria-pressed="${S.start === x.start}" aria-label="${fmtMin(x.start)}${x.available ? '' : ', indisponível'}">${fmtMin(x.start)}</button>`)}</div>` : ''; })}
    <p class="small muted mt">Horários riscados estão indisponíveis.</p>`;
}
function stepWhen() {
  if (!S.busy) { loadBusy().then(() => { goFirstMonth(); render(true); }); return html`<p class="center muted" style="padding:40px">Carregando agenda…</p>`; }
  const pl = plan();
  return html`<h2>Escolha data e horário</h2>${summaryBox()}<div class="card">${calendar(pl)}</div>${slotsBox(pl)}
  <div class="sticky-bar"><button class="btn block" data-act="next" ${S.start != null ? '' : 'disabled'}>${S.start != null ? `Continuar · ${fmtDatePt(S.date)} às ${fmtMin(S.start)}` : 'Escolha um horário'}</button></div>`;
}
function goFirstMonth() { if (!S.date) { const nx = nextAvailable(now().date, plan(), ctx(), now()); if (nx) S.month = monthOf(nx.date); } }
function stepYou() {
  return html`<h2>Seus dados</h2><p class="muted">Pedimos só o necessário. Sem criar conta.</p>
  <form id="youForm" class="col" novalidate>
    <label class="f">Nome completo<input name="name" autocomplete="name" required minlength="3" value="${S.you.name}"></label>
    <label class="f">WhatsApp (com DDD)<input name="phone" type="tel" inputmode="tel" autocomplete="tel" required placeholder="(11) 90000-0000" value="${S.you.phone}"></label>
    <label class="f">E-mail <span class="hint">Opcional</span><input name="email" type="email" autocomplete="email" value="${S.you.email}"></label>
    ${st().features?.coupons ? html`<label class="f">Cupom de desconto <span class="hint">Opcional</span><input name="coupon" value="${S.you.coupon}" autocapitalize="characters"></label>` : ''}
    <label class="check"><input type="checkbox" name="marketing" ${S.you.marketing ? 'checked' : ''}><span class="small">Aceito receber novidades e promoções do salão pelo WhatsApp. (Opcional; você pode sair quando quiser.)</span></label>
    <p class="small muted">Usamos seus dados apenas para gerenciar este agendamento e falar com você sobre ele.</p>
    <div id="youErr" class="notice err hidden" role="alert"></div>
    <div class="sticky-bar"><button class="btn block" type="submit">Continuar</button></div></form>`;
}
function stepReview() {
  const its = items(); const t = totals(its); const dep = depositFor(its, t.total); const appr = needsApproval(its, st());
  return html`<h2>Revise seu agendamento</h2>
  <div class="card"><table><tbody>${its.map((i) => html`<tr><td>${i.name}${i.variant_label ? ` (${i.variant_label})` : ''}<br><span class="muted small">⏱ ${fmtDur(i.duration_min)}</span></td><td class="num">${i.price == null ? 'a combinar' : (i.price_type === 'fixed' ? '' : i.price_type === 'from' ? 'a partir de ' : '~ ') + money(i.price)}</td></tr>`)}
    <tr><td><b>Data e horário</b></td><td class="num"><b>${fmtDatePt(S.date)} às ${fmtMin(S.start)}</b></td></tr><tr><td>Duração estimada</td><td class="num">${fmtDur(t.duration)}</td></tr>
    <tr><td><b>Total ${t.isEstimate ? 'estimado' : ''}</b></td><td class="num"><b>${t.hasUnknownPrice ? 'a combinar' : money(t.total)}</b></td></tr>${dep > 0 && !appr.required ? html`<tr><td>Sinal para reservar</td><td class="num">${money(dep)}</td></tr>` : ''}</tbody></table>
    <p class="small muted">${S.you.name} · ${S.you.phone}</p></div>
  ${appr.required ? html`<div class="notice info mt">${appr.reasons.join(' ')} O horário fica <b>reservado como pendente</b> até a profissional aprovar. Você será avisada(o) por WhatsApp.</div>` : ''}
  ${dep > 0 && appr.required ? html`<div class="notice mt">Se aprovado, será solicitado um sinal de ${money(dep)}.</div>` : ''}
  <div class="card mt"><h3>Política de cancelamento</h3><p class="small" style="white-space:pre-line">${st().cancellation_policy}</p>
    <label class="check mt"><input type="checkbox" id="accept" ${S.accepted ? 'checked' : ''}><span>Li e aceito a política de cancelamento.</span></label></div>
  <div class="sticky-bar"><button class="btn block" data-act="confirm" ${S.accepted && !S.loading ? '' : 'disabled'}>${S.loading ? 'Enviando…' : appr.required ? 'Enviar pedido de agendamento' : dep > 0 ? 'Reservar e ver como pagar o sinal' : 'Confirmar agendamento'}</button></div>`;
}

// ---------------------------------------------------------- confirmação
function done() {
  const a = S.result.appointment; const link = `${location.origin}${location.pathname}?r=${S.result.token}`; const waiting = a.status === 'pending';
  const t = totals(a.items); const needsPay = a.deposit_required > 0 && a.payment_status === 'pending' && !a.approval_required;
  return html`<main class="container">
    <div class="center mb"><div style="font-size:3rem" aria-hidden="true">${waiting ? '⏳' : '✅'}</div><h1>${waiting ? (needsPay ? 'Horário reservado' : 'Pedido enviado') : 'Agendamento confirmado!'}</h1>
    <p class="muted">${waiting ? (needsPay ? 'Falta apenas o pagamento do sinal para confirmar.' : 'A profissional vai analisar e responder por WhatsApp.') : 'Enviaremos um lembrete antes do seu horário.'}</p></div>
    <div class="card"><table><tbody>${a.items.map((i) => html`<tr><td>${i.name}${i.variant_label ? ` (${i.variant_label})` : ''}</td><td class="num">${i.price == null ? 'a combinar' : money(i.price)}</td></tr>`)}
      <tr><td><b>Data</b></td><td class="num"><b>${fmtDateLong(a.date)}</b></td></tr><tr><td><b>Horário</b></td><td class="num"><b>${fmtMin(a.start_min)} às ${fmtMin(a.end_min)}</b></td></tr>
      <tr><td>Duração estimada</td><td class="num">${fmtDur(a.duration_min)}</td></tr><tr><td>Valor ${t.isEstimate ? 'estimado' : ''}</td><td class="num">${t.hasUnknownPrice ? 'a combinar' : money(a.estimated_total)}</td></tr></tbody></table>
      ${a.items.some((i) => i.prep_notes) ? html`<div class="notice mt"><b>Orientações:</b><br>${a.items.filter((i) => i.prep_notes).map((i) => html`${i.name}: ${i.prep_notes}<br>`)}</div>` : ''}
      ${st().address ? html`<p class="small mt">📍 ${st().address}</p>` : ''}</div>
    ${needsPay ? payBox(a) : ''}
    <div class="card mt"><h3>Seu link para gerenciar</h3><p class="small muted">Guarde este link: com ele você confirma presença, remarca ou cancela.</p>
      <input readonly value="${link}" id="mlink" aria-label="Link do agendamento"><div class="row gap wrap mt"><button class="btn small" data-act="copy" data-v="${link}">Copiar link</button><a class="btn small ghost" href="?r=${S.result.token}">Abrir meu agendamento</a>
      ${st().whatsapp ? html`<a class="btn small wa" target="_blank" rel="noopener" href="${waLink(st().whatsapp, `Olá! Acabei de agendar (${fmtDatePt(a.date)} às ${fmtMin(a.start_min)}).`)}">Avisar no WhatsApp</a>` : ''}</div></div>
    <div class="row gap wrap mt"><button class="btn ghost" data-act="ics">📅 Adicionar ao calendário</button><a class="btn ghost" target="_blank" rel="noopener" href="${googleCalendarUrl(a, st())}">Google Agenda</a><button class="btn ghost" data-act="home">Voltar ao início</button></div></main>`;
}
function payBox(a) {
  const until = a.hold_expires_at ? new Date(a.hold_expires_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: st().timezone }) : null;
  return html`<div class="card mt"><h3>Pagamento do sinal: ${money(a.deposit_required)}</h3>
    ${st().pix_key ? html`<p>Chave Pix:</p><div class="row gap"><input readonly value="${st().pix_key}" aria-label="Chave Pix"><button class="btn small" data-act="copy" data-v="${st().pix_key}">Copiar</button></div><p class="small muted">${st().pix_instructions}</p>` : html`<p>Combine o pagamento do sinal com o salão pelo WhatsApp.</p>${contactBtns(`Olá! Quero pagar o sinal do meu agendamento de ${fmtDatePt(a.date)} às ${fmtMin(a.start_min)}.`)}`}
    <div class="notice mt">O agendamento só é confirmado depois que o salão <b>confirmar o recebimento</b> do sinal${until ? `; o horário fica reservado até ${until}` : ''}. Esta tela não confirma pagamentos.</div></div>`;
}

// ---------------------------------------------------- meu agendamento
function manage() {
  if (!S.manage) return html`<main class="container center"><h1>Agendamento não encontrado</h1><p class="muted">${S.error || 'Confira o link recebido.'}</p><button class="btn" data-act="home">Ir para o início</button></main>`;
  const a = S.manage.appointment; const n = now(); const STAT = { pending: ['Pendente', '#b7791f'], confirmed: ['Confirmado', '#2f855a'], in_progress: ['Em andamento', '#2b6cb0'], completed: ['Concluído', '#5a5560'], canceled: ['Cancelado', '#c53030'], no_show: ['Não compareceu', '#805ad5'] };
  const cc = clientCanCancel(a, st(), n), rr = clientCanReschedule(a, st(), n); const active = ['pending', 'confirmed'].includes(a.status);
  const msgWa = (txt) => st().whatsapp ? html`<a class="btn small wa" target="_blank" rel="noopener" href="${waLink(st().whatsapp, txt)}">💬 WhatsApp do salão</a>` : '';
  return html`<main class="container"><div class="row between"><h1 style="margin:0">Meu agendamento</h1><span class="badge" style="background:${STAT[a.status][1]}">${STAT[a.status][0]}</span></div>
  <p class="muted">${st().salon_name}</p>
  <div class="card"><p><b>${fmtDateLong(a.date)}</b><br>${fmtMin(a.start_min)} às ${fmtMin(a.end_min)} · ${fmtDur(a.duration_min)}</p>
    <table><tbody>${a.items.map((i) => html`<tr><td>${i.name}${i.variant_label ? ` (${i.variant_label})` : ''}</td><td class="num">${i.price == null ? 'a combinar' : money(i.price)}</td></tr>`)}<tr><td><b>Total estimado</b></td><td class="num"><b>${money(a.estimated_total)}</b></td></tr></tbody></table>
    ${a.status === 'pending' ? html`<div class="notice mt">${a.approval_required ? 'Aguardando aprovação da profissional.' : 'Aguardando confirmação do pagamento do sinal.'}</div>` : ''}
    ${a.presence_confirmed_at ? html`<div class="notice ok mt">Presença confirmada ✔</div>` : ''}</div>
  ${a.status === 'pending' && a.deposit_required > 0 && !a.approval_required ? payBox(a) : ''}
  ${active ? html`<div class="col mt">${clientCanConfirmPresence(a, n) ? html`<button class="btn block" data-act="presence">Confirmar minha presença</button>` : ''}
    <div class="row gap wrap"><button class="btn ghost grow" data-act="start-resched" ${rr.ok ? '' : 'disabled'}>Reagendar</button><button class="btn ghost grow" data-act="cancel" ${cc.ok ? '' : 'disabled'}>Cancelar</button></div>
    ${!rr.ok || !cc.ok ? html`<div class="notice small">${!cc.ok ? cc.reason : rr.reason}<div class="mt">${msgWa(`Olá! Preciso alterar meu agendamento de ${fmtDatePt(a.date)} às ${fmtMin(a.start_min)}.`)}</div></div>` : ''}
    <div class="row gap wrap"><button class="btn ghost small" data-act="ics">📅 Adicionar ao calendário</button><a class="btn ghost small" target="_blank" rel="noopener" href="${googleCalendarUrl(a, st())}">Google Agenda</a></div></div>` : ''}
  ${a.items.some((i) => i.prep_notes || i.post_notes) ? html`<div class="card mt"><h3>Orientações</h3>${a.items.map((i) => (i.prep_notes || i.post_notes) ? html`<p><b>${i.name}</b><br>${a.status === 'completed' ? i.post_notes || i.prep_notes : i.prep_notes}</p>` : '')}</div>` : ''}
  ${a.status === 'completed' && st().features?.satisfaction && !a.rated ? html`<div class="card mt"><h3>Como foi seu atendimento?</h3><div class="row gap" role="radiogroup" aria-label="Nota de 1 a 5">${[1, 2, 3, 4, 5].map((n) => html`<button class="btn ghost" data-act="rate" data-n="${n}" aria-label="${n} estrelas">${'★'.repeat(n)}</button>`)}</div></div>` : ''}
  ${a.rated ? html`<div class="notice ok mt">Obrigada pela avaliação! 💜</div>` : ''}
  ${a.rated && st().features?.reviews && st().review_url ? html`<a class="btn mt" target="_blank" rel="noopener" href="${st().review_url}">Deixar avaliação pública</a>` : ''}
  ${['canceled', 'completed', 'no_show'].includes(a.status) ? html`<button class="btn block mt" data-act="home">Agendar novo horário</button>` : ''}</main>`;
}
function resched() {
  if (!S.busy) { loadBusy().then(() => render(true)); return html`<p class="center muted" style="padding:40px">Carregando agenda…</p>`; }
  const pl = S.resched.plan; const a = S.resched.appt;
  return html`<main class="container"><button class="btn ghost small" data-act="cancel-resched">← Voltar</button><h2 class="mt">Escolha o novo horário</h2><p class="muted">Atual: ${fmtDatePt(a.date)} às ${fmtMin(a.start_min)}</p><div class="card">${calendar(pl)}</div>${slotsBox(pl)}
  <div class="sticky-bar"><button class="btn block" data-act="do-resched" ${S.start != null ? '' : 'disabled'}>${S.start != null ? `Remarcar para ${fmtDatePt(S.date)} às ${fmtMin(S.start)}` : 'Escolha um horário'}</button></div></main>`;
}

// ------------------------------------------------------- lista de espera
function waitlist() {
  const w = S.wl; const svcNames = S.sel.map((s) => S.cfg.services.find((x) => x.id === s.service_id).name).join(' + ');
  return html`<main class="container"><button class="btn ghost small" data-act="back-wl">← Voltar</button><h2 class="mt">Lista de espera</h2>
  <p class="muted">Avisamos por WhatsApp quando abrir um horário compatível. A vaga fica com <b>quem concluir o agendamento primeiro</b>; não é reservada para ninguém.</p>
  <form id="wlForm" class="col card" novalidate>
    <p><b>${svcNames}</b></p>
    <div class="row gap"><label class="f grow">De<input type="date" name="date_from" required min="${now().date}" value="${w.date_from}"></label><label class="f grow">Até<input type="date" name="date_to" required min="${now().date}" value="${w.date_to}"></label></div>
    <fieldset style="border:0;padding:0"><legend class="small"><b>Períodos de preferência</b></legend><div class="row gap wrap">${Object.entries(PERIOD_LABEL).map(([k, l]) => html`<label class="check"><input type="checkbox" name="p_${k}" ${w.periods.includes(k) ? 'checked' : ''}>${l}</label>`)}</div></fieldset>
    <label class="check"><input type="checkbox" name="flexible" ${w.flexible ? 'checked' : ''}><span>Tenho flexibilidade de horário (aceito qualquer período dentro das datas).</span></label>
    <label class="f">Nome completo<input name="name" required value="${S.you.name}"></label><label class="f">WhatsApp (com DDD)<input name="phone" type="tel" required value="${S.you.phone}"></label>
    <div id="wlErr" class="notice err hidden" role="alert"></div><button class="btn block" type="submit">Entrar na lista de espera</button></form></main>`;
}
const wldone = () => html`<main class="container center"><div style="font-size:3rem">🔔</div><h1>Você está na lista!</h1><p class="muted">Se um horário compatível abrir, avisaremos pelo WhatsApp. Quem concluir o agendamento primeiro fica com a vaga.</p><button class="btn" data-act="home">Voltar ao início</button></main>`;

// ------------------------------------------------------------ conta (opcional)
function login() {
  const up = S.authTab === 'up';
  return html`<main class="container"><button class="btn ghost small" data-act="home">← Início</button><h1 class="mt">Minha conta</h1>
  <p class="muted">A conta é <b>opcional</b>: serve para ver seu histórico e agendar mais rápido. Você continua podendo agendar sem cadastro.</p>
  <div class="seg mb" role="tablist"><button data-act="auth-tab" data-t="in" aria-pressed="${!up}">Entrar</button><button data-act="auth-tab" data-t="up" aria-pressed="${up}">Criar conta</button></div>
  <form id="authForm" class="col card" novalidate>
    ${up ? html`<label class="f">Nome completo<input name="name" autocomplete="name" required></label><label class="f">WhatsApp (com DDD)<input name="phone" type="tel" autocomplete="tel" required></label>` : ''}
    <label class="f">E-mail<input name="email" type="email" autocomplete="username" required></label>
    <label class="f">Senha${up ? ' (8+ caracteres)' : ''}<input name="password" type="password" autocomplete="${up ? 'new-password' : 'current-password'}" required minlength="8"></label>
    ${S.authMsg ? html`<div class="notice ${S.authMsg.startsWith('ok:') ? 'ok' : 'err'}" role="alert">${S.authMsg.replace(/^ok:/, '')}</div>` : ''}
    <button class="btn block">${up ? 'Criar conta' : 'Entrar'}</button>
    ${S.store.mode === 'demo' ? html`<p class="small muted">Demonstração: sem confirmação de e-mail. Em produção a conta só vincula seu histórico depois do e-mail confirmado.</p>` : ''}</form>
  <p class="small muted mt">A profissional acessa o painel por <a href="admin.html">outro login</a>, com permissões diferentes.</p></main>`;
}
function account() {
  if (S.role === 'admin') return html`<main class="container center"><h1>Você é a profissional</h1><p class="muted">Esta conta tem acesso ao painel administrativo.</p><a class="btn" href="admin.html">Abrir painel</a> <button class="btn ghost" data-act="logout">Sair</button><p class="mt"><button class="btn ghost small" data-act="home">← Início</button></p></main>`;
  const t = now().date; const list = S.myBookings || []; const up = list.filter((b) => b.date >= t && ['pending', 'confirmed', 'in_progress'].includes(b.status)).sort((a, b) => a.date.localeCompare(b.date)); const past = list.filter((b) => !up.includes(b));
  const row = (b) => html`<a class="list-item" style="text-decoration:none;display:flex;padding:12px 0;border-bottom:1px solid var(--line);color:inherit" href="?r=${b.manage_token}"><span><b>${fmtDatePt(b.date)} às ${fmtMin(b.start_min)}</b><br><span class="muted small">${b.items.map((i) => i.name).join(' + ')} · ${{ pending: 'Pendente', confirmed: 'Confirmado', in_progress: 'Em andamento', completed: 'Concluído', canceled: 'Cancelado', no_show: 'Não compareceu' }[b.status]}</span></span><span>›</span></a>`;
  return html`<main class="container"><div class="row between"><button class="btn ghost small" data-act="home">← Início</button><button class="btn ghost small" data-act="logout">Sair</button></div>
  <h1 class="mt">Olá${S.acct ? ', ' + S.acct.name.split(' ')[0] : ''}</h1><p class="muted small">${S.acct?.email || ''} · ${S.acct ? '+' + S.acct.phone : ''}</p>
  <button class="btn block mb" data-act="start">Novo agendamento</button>
  <section class="card"><h2>Próximos</h2>${up.length ? up.map(row) : html`<p class="muted">Nenhum agendamento futuro.</p>`}</section>
  <section class="card"><h2>Histórico</h2>${past.length ? past.map(row) : html`<p class="muted">Ainda não há histórico.</p>`}</section></main>`;
}

// ---------------------------------------------------------------- ações
const go = (step) => { S.step = step; render(); };
const A = {
  login: () => { S.authMsg = ''; S.view = 'login'; render(); },
  'auth-tab': (el) => { S.authTab = el.dataset.t; S.authMsg = ''; render(); },
  account: async () => { if (S.role === 'admin') { S.view = 'account'; return render(); } try { S.myBookings = await S.store.pub.account.bookings(); } catch (e) { toast(errMsg(e), 'err'); } S.view = 'account'; render(); },
  logout: async () => { await S.store.pub.account.signOut(); S.acct = null; S.role = 'anon'; S.myBookings = null; toast('Você saiu.'); A.home(); },
  start: () => { S.view = 'book'; S.step = 'services'; render(); },
  home: () => { history.replaceState(null, '', location.pathname); Object.assign(S, { view: 'home', sel: [], date: null, start: null, step: 'services', result: null, accepted: false, notes: '', photos: [], manage: null }); render(); },
  back: () => { const i = stepIndex(); if (i <= 0) { S.view = 'home'; render(); } else go(STEPS[i - 1]); },
  next: () => { const i = stepIndex(); if (S.step === 'details') S.notes = $('#notes')?.value ?? S.notes; if (i < STEPS.length - 1) go(STEPS[i + 1]); },
  'toggle-svc': (el) => {
    const id = el.dataset.id; const has = S.sel.find((x) => x.service_id === id); let next;
    if (has) next = S.sel.filter((x) => x.service_id !== id); else { const svc = S.cfg.services.find((s) => s.id === id); const v0 = svc.variants?.length === 1 ? svc.variants[0].id : null; next = [...S.sel, { service_id: id, variant_id: v0 }]; }
    const bad = selectionConflicts(next.map((x) => x.service_id), S.cfg.services); if (bad.length) return toast(bad[0], 'err');
    S.sel = next; S.date = null; S.start = null; render(true);
  },
  'pick-variant': (el) => { S.sel[Number(el.dataset.i)].variant_id = el.value; S.date = null; S.start = null; S.notes = $('#notes')?.value ?? S.notes; render(true); },
  'rm-photo': (el) => { S.photos.splice(Number(el.dataset.i), 1); render(true); },
  month: (el) => { S.month = addMonths(S.month, Number(el.dataset.d)); render(true); },
  'pick-date': (el) => { S.date = el.dataset.d; S.start = null; render(true); $('.slots,.notice', root)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); },
  'pick-slot': (el) => { S.start = Number(el.dataset.s); render(true); },
  'goto-next': (el) => { S.date = el.dataset.d; S.month = monthOf(S.date); S.start = Number(el.dataset.s); render(true); },
  'to-waitlist': () => { S.wl = { date_from: S.date || now().date, date_to: addDays(S.date || now().date, 14), periods: [], flexible: true }; S.view = 'waitlist'; render(); },
  'back-wl': () => { S.view = 'book'; render(); },
  confirm: async () => {
    S.loading = true; render(true);
    try {
      await loadBusy();
      const photos = []; for (const p of S.photoConsent ? S.photos : []) photos.push(await S.store.pub.uploadReference(p));
      const r = await S.store.pub.book({ items: S.sel.map(({ service_id, variant_id }) => ({ service_id, variant_id })), date: S.date, start_min: S.start, name: S.you.name, phone: S.you.phone, email: S.you.email, notes: S.notes, reference_photos: photos, accepted_policy: S.accepted, marketing_consent: S.you.marketing, coupon: S.you.coupon, source });
      S.result = r; S.view = 'done'; localStorage.setItem('salao:last', r.token);
    } catch (e) { toast(errMsg(e), 'err'); if (e.message === 'slot_unavailable') { S.start = null; S.step = 'when'; await loadBusy(); } }
    S.loading = false; render();
  },
  copy: async (el) => { try { await navigator.clipboard.writeText(el.dataset.v); toast('Copiado!'); } catch { $('#mlink')?.select(); toast('Selecione e copie manualmente.'); } },
  ics: () => { const a = (S.result || S.manage).appointment; const url = URL.createObjectURL(new Blob([icsFor(a, st())], { type: 'text/calendar' })); const l = document.createElement('a'); l.href = url; l.download = 'agendamento.ics'; l.click(); },
  presence: async () => { try { S.manage = { ...S.manage, ...(await S.store.pub.act(S.manage.token, 'confirm_presence')) }; toast('Presença confirmada!'); } catch (e) { toast(errMsg(e), 'err'); } render(true); },
  cancel: async () => {
    const m = openModal(html`<p>Tem certeza que deseja cancelar? O horário será liberado.</p><label class="f">Motivo <span class="hint">Opcional</span><input id="reason"></label><div class="row end gap mt"><button class="btn ghost" data-close>Voltar</button><button class="btn danger" id="yes">Cancelar agendamento</button></div>`, { title: 'Cancelar agendamento' });
    $('#yes', m.el).onclick = async () => { try { S.manage = { ...S.manage, ...(await S.store.pub.act(S.manage.token, 'cancel', { reason: $('#reason', m.el).value })) }; m.close(); toast('Agendamento cancelado.'); render(); } catch (e) { toast(errMsg(e), 'err'); } };
  },
  'start-resched': async () => { const a = S.manage.appointment; S.resched = { appt: a, plan: planFor(a.items, st()) }; S.busy = null; S.date = null; S.start = null; S.month = monthOf(now().date); S.view = 'resched'; render(); },
  'cancel-resched': () => { S.view = 'manage'; S.resched = null; S.date = null; S.start = null; render(); },
  'do-resched': async () => { try { S.manage = { ...S.manage, ...(await S.store.pub.act(S.manage.token, 'reschedule', { date: S.date, start_min: S.start })) }; S.view = 'manage'; S.resched = null; S.date = null; S.start = null; toast('Agendamento remarcado!'); } catch (e) { toast(errMsg(e), 'err'); await loadBusy(); } render(); },
  rate: async (el) => { try { S.manage = { ...S.manage, ...(await S.store.pub.act(S.manage.token, 'rate', { rating: Number(el.dataset.n) })) }; } catch (e) { toast(errMsg(e), 'err'); } render(true); },
};
root.addEventListener('click', (e) => { const el = e.target.closest('[data-act]'); if (el && A[el.dataset.act] && el.tagName !== 'INPUT') A[el.dataset.act](el, e); });
root.addEventListener('change', async (e) => {
  const t = e.target;
  if (t.dataset.act === 'pick-variant') return A['pick-variant'](t);
  if (t.id === 'accept') { S.accepted = t.checked; render(true); }
  if (t.id === 'photoConsent') { S.photoConsent = t.checked; S.notes = $('#notes')?.value ?? S.notes; render(true); }
  if (t.id === 'photos') { try { for (const f of [...t.files].slice(0, 3 - S.photos.length)) S.photos.push(await resizeImage(f, 1000, 0.75)); S.notes = $('#notes')?.value ?? S.notes; render(true); } catch (err) { toast(err.message, 'err'); } }
});
root.addEventListener('input', (e) => { if (e.target.name === 'phone') e.target.value = maskPhone(e.target.value); if (e.target.id === 'notes') S.notes = e.target.value; });
root.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (e.target.id === 'youForm') {
    const f = formData(e.target); const err = $('#youErr');
    const msg = f.name.trim().length < 3 ? 'Informe seu nome completo.' : !validPhone(f.phone) ? 'Informe um WhatsApp válido com DDD.' : f.email && !/^\S+@\S+\.\S+$/.test(f.email) ? 'E-mail inválido.' : '';
    if (msg) { err.textContent = msg; err.classList.remove('hidden'); return; }
    S.you = { name: f.name.trim(), phone: f.phone, email: f.email.trim(), marketing: f.marketing, coupon: f.coupon || '' }; go('review');
  }
  if (e.target.id === 'authForm') {
    const f = formData(e.target); const acc = S.store.pub.account;
    try {
      if (S.authTab === 'up') { const r = await acc.signUp({ email: f.email, password: f.password, name: f.name, phone: f.phone }); if (r.needsConfirm) { S.authMsg = 'ok:Conta criada! Confirme o e-mail que enviamos e depois entre.'; S.authTab = 'in'; return render(); } }
      else await acc.signIn(f.email, f.password);
      await loadAccount(); if (!S.acct && S.role !== 'admin') { S.authMsg = 'Não foi possível carregar seu cadastro. Confirme o e-mail e tente de novo.'; return render(); }
      await A.account();
    } catch (er) { S.authMsg = errMsg(er); render(); }
  }
  if (e.target.id === 'wlForm') {
    const f = formData(e.target); const err = $('#wlErr'); const periods = Object.keys(PERIOD_LABEL).filter((k) => f['p_' + k]);
    const msg = !validPhone(f.phone) ? 'Informe um WhatsApp válido com DDD.' : f.name.trim().length < 3 ? 'Informe seu nome completo.' : f.date_to < f.date_from ? 'A data final deve ser depois da inicial.' : !f.flexible && !periods.length ? 'Escolha um período ou marque que tem flexibilidade.' : '';
    if (msg) { err.textContent = msg; err.classList.remove('hidden'); return; }
    try { await S.store.pub.joinWaitlist({ service_ids: S.sel.map((x) => x.service_id), name: f.name.trim(), phone: f.phone, date_from: f.date_from, date_to: f.date_to, periods, flexible: f.flexible }); S.view = 'wldone'; render(); } catch (er) { err.textContent = errMsg(er); err.classList.remove('hidden'); }
  }
});
boot().catch((e) => { root.innerHTML = `<main class="container"><div class="notice err">Não foi possível carregar a agenda. Tente novamente em instantes.<br><small>${String(e.message).replace(/[<>&]/g, '')}</small></div></main>`; console.error(e); });
