// Regras de reserva do lado "servidor" do modo demonstração (estado local). Espelha as funções SQL
// salon_book / salon_client_action / salon_join_waitlist: valida TUDO de novo, nunca confia no navegador.
import { addDays, absMin } from './time.js';
import { buildBusy, planFor, daySlots, occupancyAt, OCCUPYING } from './availability.js';
import { resolveItems, selectionConflicts, totals, depositFor, needsApproval, applyCoupon } from './pricing.js';
import { clientCanCancel, clientCanReschedule, clientCanConfirmPresence, newToken, normPhone, validPhone, uuid, SalonError } from './rules.js';

export const ctxFromState = (state, from, to, ignoreId = null) => {
  const { busy, counts } = buildBusy({ appointments: state.appointments, blocks: state.blocks, from, to, ignoreId });
  const active = state.services.filter((s) => s.active);
  return { settings: state.settings, weeklyHours: state.weekly_hours, exceptions: state.exceptions, busy, counts, minServiceDuration: active.length ? Math.min(...active.map((s) => s.duration_min)) : 0 };
};

export function expireHolds(state, now) {
  for (const a of state.appointments) {
    if (a.status === 'pending' && a.payment_status === 'pending' && !a.approval_required && a.hold_expires_at && a.hold_expires_at < new Date().toISOString()) {
      Object.assign(a, { status: 'canceled', canceled_at: new Date().toISOString(), canceled_by: 'system', cancel_reason: 'Sinal não confirmado a tempo' });
    }
  }
}

export const notifyAdmin = (state, kind, appointment_id = null, extra = {}) => {
  const pref = state.settings.notification_prefs?.[kind] ?? { inapp: true };
  const base = { audience: 'admin', kind, appointment_id, created_at: new Date().toISOString(), meta: {}, ...extra };
  if (pref.inapp !== false) state.notifications.push({ id: uuid(), channel: 'inapp', status: 'unread', ...base });
  if (pref.whatsapp && state.settings.whatsapp_mode === 'api') state.notifications.push({ id: uuid(), channel: 'whatsapp', status: 'pending', ...base });
};
export const queueClient = (state, kind, appointment_id, extra = {}) => {
  if (state.notifications.some((n) => n.audience === 'client' && n.appointment_id === appointment_id && n.kind === kind && ['reminder_24h', 'reminder_2h', 'satisfaction', 'post_care', 'pre_care'].includes(kind))) return;
  state.notifications.push({ id: uuid(), audience: 'client', kind, channel: 'whatsapp', appointment_id, status: 'pending', meta: {}, created_at: new Date().toISOString(), ...extra });
};

export const publicView = (a, state) => ({
  id: a.id, status: a.status, date: a.date, start_min: a.start_min, end_min: a.end_min, duration_min: a.duration_min, items: a.items,
  estimated_total: a.estimated_total, discount: a.discount, deposit_required: a.deposit_required, payment_status: a.payment_status,
  approval_required: a.approval_required, client_name: a.client_name, presence_confirmed_at: a.presence_confirmed_at, reschedule_count: a.reschedule_count,
  manage_token: a.manage_token, hold_expires_at: a.hold_expires_at, notes: a.notes, rated: state.feedback.some((f) => f.appointment_id === a.id),
});

function checkSlot(state, date, start, plan, items, now, ignoreId = null) {
  const ctx = ctxFromState(state, date, date, ignoreId);
  const ok = daySlots(date, plan, ctx, now).some((s) => s.start === start && s.available);
  // a otimização oculta horários; a validação do servidor ignora esse filtro (só regras de segurança)
  if (!ok) {
    const raw = daySlots(date, plan, { ...ctx, settings: { ...ctx.settings, optimize_agenda: false } }, now).some((s) => s.start === start && s.available);
    if (!raw) throw new SalonError('slot_unavailable');
  }
}

export function book(state, p, now) {
  expireHolds(state, now);
  const st = state.settings;
  if (!p.accepted_policy) throw new SalonError('policy_required');
  const name = String(p.name || '').trim();
  if (name.length < 3 || name.length > 120) throw new SalonError('invalid_name');
  if (!validPhone(p.phone)) throw new SalonError('invalid_phone');
  const source = ['online', 'instagram', 'whatsapp'].includes(p.source) ? p.source : 'online';
  if ((p.reference_photos || []).length > 3) throw new SalonError('too_many_photos');
  const svcs = state.services.filter((s) => s.active);
  let items;
  try { items = resolveItems(p.items, svcs); } catch { throw new SalonError('service_unavailable'); }
  if (!items.length || items.length > 8) throw new SalonError('invalid_services');
  for (const it of items) { const sv = svcs.find((s) => s.id === it.service_id); if (sv.variants?.length && !it.variant_id) throw new SalonError('variant_required'); }
  if (selectionConflicts(items.map((i) => i.service_id), svcs).length) throw new SalonError('not_combinable');
  const plan = planFor(items, st);
  checkSlot(state, p.date, p.start_min, plan, items, now);

  const t = totals(items); let discount = 0, couponCode = null;
  if (p.coupon && st.features?.coupons) {
    const cp = state.coupons.find((c) => c.code.toUpperCase() === String(p.coupon).toUpperCase());
    const r = applyCoupon(cp, t.total, now.date); if (!r.ok) throw new SalonError('invalid_coupon');
    discount = r.discount; cp.uses = (cp.uses || 0) + 1; couponCode = cp.code;
  }
  const total = t.total - discount; const dep = depositFor(items, total);
  const appr = needsApproval(items, st).required;
  const status = appr || dep > 0 ? 'pending' : 'confirmed';
  const hold = dep > 0 && !appr ? new Date(Date.now() + (st.deposit_hold_minutes || 120) * 60000).toISOString() : null;

  const phone = normPhone(p.phone);
  let cl = state.clients.find((c) => c.phone === phone);
  const consent = !!p.marketing_consent;
  if (!cl) { cl = { id: uuid(), name, phone, email: p.email || '', birthday: null, preferences: '', hair_history: '', products: '', formulas: '', private_notes: '', photos: [], marketing_consent: consent, consent_at: consent ? new Date().toISOString() : null, created_at: new Date().toISOString() }; state.clients.push(cl); }
  else { if (p.email) cl.email = p.email; if (consent && !cl.marketing_consent) { cl.marketing_consent = true; cl.consent_at = new Date().toISOString(); } }

  const a = {
    id: uuid(), client_id: cl.id, client_name: cl.name, client_phone: cl.phone, date: p.date, start_min: p.start_min, end_min: p.start_min + plan.duration, duration_min: plan.duration,
    status, approval_required: appr, items, occupancy: occupancyAt(plan, p.start_min), estimated_total: total, discount, final_total: null,
    deposit_required: dep, payment_status: dep > 0 ? 'pending' : 'none', hold_expires_at: hold, source, notes: String(p.notes || '').slice(0, 1000), private_notes: '',
    reference_photos: p.reference_photos || [], coupon_code: couponCode, manage_token: newToken(), presence_confirmed_at: null, policy_accepted_at: new Date().toISOString(),
    canceled_at: null, canceled_by: null, cancel_reason: '', reschedule_count: 0, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  };
  state.appointments.push(a);
  for (const w of state.waitlist) if (['waiting', 'notified'].includes(w.status) && w.phone === phone) { w.status = 'booked'; w.booked_appointment_id = a.id; }
  notifyAdmin(state, appr ? 'approval_needed' : 'new_booking', a.id);
  queueClient(state, status === 'confirmed' ? 'booking_confirmed' : 'booking_pending', a.id);
  return { appointment: publicView(a, state), token: a.manage_token };
}

export function getBooking(state, token, now) {
  expireHolds(state, now);
  const a = state.appointments.find((x) => x.manage_token === token);
  if (!a) throw new SalonError('not_found');
  return { appointment: publicView(a, state), server_now: now };
}

export function clientAction(state, token, action, p, now) {
  const a = state.appointments.find((x) => x.manage_token === token);
  if (!a) throw new SalonError('not_found');
  const st = state.settings;
  if (action === 'confirm_presence') {
    if (!['pending', 'confirmed'].includes(a.status) || absMin(a.date, a.start_min) < absMin(now.date, now.min)) throw new SalonError('not_allowed');
    a.presence_confirmed_at = new Date().toISOString(); notifyAdmin(state, 'presence_confirmed', a.id);
  } else if (action === 'cancel') {
    const r = clientCanCancel(a, st, now); if (!r.ok) throw new SalonError(r.code);
    Object.assign(a, { status: 'canceled', canceled_at: new Date().toISOString(), canceled_by: 'client', cancel_reason: String(p?.reason || '').slice(0, 300) });
    notifyAdmin(state, 'client_canceled', a.id); notifyAdmin(state, 'slot_freed', a.id); queueClient(state, 'booking_canceled', a.id);
  } else if (action === 'reschedule') {
    const r = clientCanReschedule(a, st, now); if (!r.ok) throw new SalonError(r.code);
    const plan = { duration: a.duration_min, exclusive: a.occupancy.length ? a.occupancy.map(([x, y]) => [x - a.start_min, y - a.start_min]) : [[0, a.duration_min]], rules: [] };
    checkSlot(state, p.date, p.start_min, plan, a.items, now, a.id);
    Object.assign(a, { date: p.date, start_min: p.start_min, end_min: p.start_min + a.duration_min, occupancy: occupancyAt(plan, p.start_min), reschedule_count: a.reschedule_count + 1, presence_confirmed_at: null });
    notifyAdmin(state, 'client_rescheduled', a.id); notifyAdmin(state, 'slot_freed', a.id); queueClient(state, 'booking_rescheduled', a.id);
  } else if (action === 'rate') {
    if (a.status !== 'completed') throw new SalonError('not_allowed');
    const rating = Number(p?.rating); if (!(rating >= 1 && rating <= 5)) throw new SalonError('invalid_rating');
    if (!state.feedback.some((f) => f.appointment_id === a.id)) state.feedback.push({ id: uuid(), appointment_id: a.id, rating, comment: String(p.comment || '').slice(0, 500), created_at: new Date().toISOString() });
  } else throw new SalonError('invalid_action');
  a.updated_at = new Date().toISOString();
  return { appointment: publicView(a, state) };
}

export function joinWaitlist(state, p) {
  if (!validPhone(p.phone)) throw new SalonError('invalid_phone');
  if (String(p.name || '').trim().length < 3) throw new SalonError('invalid_name');
  const ids = p.service_ids || [];
  if (!ids.length || !ids.every((id) => state.services.some((s) => s.id === id && s.active))) throw new SalonError('service_unavailable');
  if (p.date_to < p.date_from || (new Date(p.date_to) - new Date(p.date_from)) / 864e5 > 120) throw new SalonError('invalid_dates');
  const phone = normPhone(p.phone);
  if (state.waitlist.filter((w) => w.phone === phone && w.status === 'waiting').length >= 5) throw new SalonError('too_many_requests');
  const w = { id: uuid(), client_name: p.name.trim(), phone, service_ids: ids, date_from: p.date_from, date_to: p.date_to, periods: (p.periods || []).filter((x) => ['morning', 'afternoon', 'evening'].includes(x)), weekdays: p.weekdays?.length ? p.weekdays : null, flexible: !!p.flexible, notes: String(p.notes || '').slice(0, 300), status: 'waiting', notified_at: null, booked_appointment_id: null, created_at: new Date().toISOString() };
  state.waitlist.push(w);
  state.notifications.push({ id: uuid(), audience: 'admin', kind: 'waitlist_joined', channel: 'inapp', waitlist_id: w.id, status: 'unread', meta: {}, created_at: new Date().toISOString() });
  return w.id;
}

export const ERRORS_PT = {
  slot_unavailable: 'Esse horário acabou de ser ocupado. Escolha outro, por favor.', policy_required: 'É preciso aceitar a política de cancelamento.',
  invalid_name: 'Informe seu nome completo.', invalid_phone: 'Informe um WhatsApp válido com DDD.', service_unavailable: 'Um dos serviços não está mais disponível.',
  variant_required: 'Escolha as características do cabelo para cada serviço.', not_combinable: 'Esses serviços não podem ser combinados.', invalid_coupon: 'Cupom inválido ou expirado.',
  too_late: 'O prazo para essa alteração online terminou. Fale com o salão pelo WhatsApp.', not_allowed: 'Essa ação não está disponível para este agendamento.', not_found: 'Agendamento não encontrado.',
  invalid_email: 'E-mail inválido.', weak_password: 'Use uma senha com 8 ou mais caracteres.', email_in_use: 'Já existe uma conta com esse e-mail. Entre nela.', phone_in_use: 'Esse WhatsApp já está cadastrado com outro e-mail. Fale com o salão para atualizar seu cadastro.', bad_credentials: 'E-mail ou senha incorretos.', email_not_confirmed: 'Confirme seu e-mail (veja a caixa de entrada) e entre novamente.',
  'Invalid login credentials': 'E-mail ou senha incorretos.', 'User already registered': 'Já existe uma conta com esse e-mail. Entre nela.', 'Email not confirmed': 'Confirme seu e-mail (veja a caixa de entrada) e entre novamente.',
  too_many_photos: 'Envie no máximo 3 fotos.', too_many_requests: 'Você já tem pedidos demais na lista de espera.', invalid_dates: 'Período inválido.', invalid_rating: 'Escolha de 1 a 5.',
};
export const errMsg = (e) => ERRORS_PT[e?.code || e?.message] || ERRORS_PT[String(e?.message || '').replace(/^.*?(\w+)$/, '$1')] || 'Não foi possível concluir. Tente novamente.';
