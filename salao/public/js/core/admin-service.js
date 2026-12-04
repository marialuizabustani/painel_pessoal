// Regras do painel da cabeleireira. Funciona sobre qualquer "store" (demonstração ou Supabase):
//   store.state  -> cópia viva das tabelas   |   store.repo -> insert/update/remove   |   store.refresh(tabelas)
import { absMin, addDays, diffDays } from './time.js';
import { findConflicts, planFor, occupancyAt, blockImpact, OCCUPYING } from './availability.js';
import { resolveItems, totals, depositFor, loyaltyStatus } from './pricing.js';
import { canTransition } from './rules.js';
import { normPhone, validPhone, SalonError } from './rules.js';
import { eligibleEntries } from './waitlist.js';
import { ctxFromState } from './booking.js';
import { renderKind, waLink } from './messages.js';

export function enqueueReminders(state, now) {
  const st = state.settings; if (!st.reminders_enabled) return 0; let n = 0;
  for (const h of st.reminder_hours || []) {
    const kind = `reminder_${h}h`;
    for (const a of state.appointments) {
      if (!['pending', 'confirmed'].includes(a.status)) continue;
      const left = absMin(a.date, a.start_min) - absMin(now.date, now.min);
      if (left < 0 || left > h * 60) continue;
      if (state.notifications.some((x) => x.audience === 'client' && x.appointment_id === a.id && x.kind === kind)) continue;
      state.notifications.push({ id: crypto.randomUUID?.() || String(Math.random()), audience: 'client', kind, channel: 'whatsapp', appointment_id: a.id, status: 'pending', meta: {}, created_at: new Date().toISOString() }); n++;
    }
  }
  return n;
}

export class AdminService {
  constructor(store) { this.s = store; }
  get st() { return this.s.state; }
  get settings() { return this.st.settings; }
  now() { return this.s.now(); }
  ctx(from, to, ignoreId = null) { return ctxFromState(this.st, from, to, ignoreId); }
  async #r(...tables) { await this.s.refresh?.(tables); }

  // ------------------------------------------------------------ clientes
  async saveClient(c) {
    if (c.phone && !validPhone(c.phone)) throw new SalonError('invalid_phone');
    const row = { ...c, phone: normPhone(c.phone) };
    const dup = this.st.clients.find((x) => x.phone === row.phone && x.id !== row.id);
    if (dup) throw new SalonError('duplicate_phone');
    const saved = row.id ? await this.s.repo.update('clients', row.id, row) : await this.s.repo.insert('clients', { photos: [], marketing_consent: false, birthday: null, ...row });
    await this.#r('clients'); return saved;
  }
  clientStats(id) {
    const all = this.st.appointments.filter((a) => a.client_id === id);
    const done = all.filter((a) => a.status === 'completed').sort((a, b) => a.date.localeCompare(b.date));
    const gaps = done.slice(1).map((a, i) => diffDays(a.date, done[i].date));
    const pay = this.st.payments.filter((p) => all.some((a) => a.id === p.appointment_id) && p.status === 'confirmed');
    return {
      visits: done.length, lastVisit: done.at(-1)?.date || null, avgInterval: gaps.length ? Math.round(gaps.reduce((s, x) => s + x, 0) / gaps.length) : null,
      canceled: all.filter((a) => a.status === 'canceled').length, noShow: all.filter((a) => a.status === 'no_show').length,
      paid: pay.reduce((s, p) => s + (p.kind === 'refund' ? -p.amount : p.amount), 0), history: [...all].sort((a, b) => b.date.localeCompare(a.date) || b.start_min - a.start_min),
      loyalty: loyaltyStatus(done.length, this.settings.loyalty),
    };
  }
  birthdaysSoon(days = 14) {
    const t = this.now().date; const out = [];
    for (const c of this.st.clients) { if (!c.birthday) continue; for (let i = 0; i <= days; i++) { const d = addDays(t, i); if (d.slice(5) === c.birthday.slice(5)) { out.push({ client: c, date: d, inDays: i }); break; } } }
    return out.sort((a, b) => a.inDays - b.inDays);
  }
  /** Clientes cujo serviço recorrente (retoque, corte…) está na hora de renovar. */
  maintenanceDue(window = 7) {
    const t = this.now().date; const out = []; const seen = new Set();
    const done = this.st.appointments.filter((a) => a.status === 'completed').sort((a, b) => b.date.localeCompare(a.date));
    for (const a of done) for (const it of a.items || []) {
      const svc = this.st.services.find((s) => s.id === it.service_id); const key = a.client_id + it.service_id;
      if (!svc?.maintenance_days || seen.has(key)) continue; seen.add(key);
      const due = addDays(a.date, svc.maintenance_days);
      const hasFuture = this.st.appointments.some((x) => x.client_id === a.client_id && x.date >= t && OCCUPYING.has(x.status));
      if (!hasFuture && diffDays(due, t) <= window) out.push({ client: this.st.clients.find((c) => c.id === a.client_id), service: svc, due, last: a.date });
    }
    return out.filter((x) => x.client).sort((a, b) => a.due.localeCompare(b.due));
  }

  // -------------------------------------------------------- agendamentos
  /** selection: [{service_id, variant_id?, price?, duration_min?}] */
  buildItems(selection) {
    const items = resolveItems(selection, this.st.services);
    return items.map((it, i) => ({ ...it, ...(selection[i].duration_min ? { duration_min: Number(selection[i].duration_min), stages: [] } : {}), ...(selection[i].price !== undefined && selection[i].price !== '' ? { price: selection[i].price === null ? null : Number(selection[i].price) } : {}) }));
  }
  async createAppointment({ client, selection, date, start, source = 'phone', status = 'confirmed', notes = '', force = false, discount = 0, notifyClient = true }) {
    const items = this.buildItems(selection); const plan = planFor(items, this.settings);
    const conflicts = findConflicts({ date, start, plan, appointments: this.st.appointments, blocks: this.st.blocks, weeklyHours: this.st.weekly_hours, exceptions: this.st.exceptions });
    if (conflicts.some((c) => c.hard)) throw Object.assign(new SalonError('conflict'), { conflicts });
    if (conflicts.length && !force) throw Object.assign(new SalonError('soft_conflict'), { conflicts });
    let cl = client.id ? this.st.clients.find((c) => c.id === client.id) : this.st.clients.find((c) => c.phone === normPhone(client.phone));
    if (!cl) cl = await this.saveClient({ name: client.name, phone: client.phone, email: client.email || '' });
    const t = totals(items); const total = Math.max(0, t.total - discount);
    const appt = await this.s.repo.insert('appointments', {
      client_id: cl.id, client_name: cl.name, client_phone: cl.phone, date, start_min: start, end_min: start + plan.duration, duration_min: plan.duration, status, approval_required: false,
      items, occupancy: occupancyAt(plan, start), estimated_total: total, discount, final_total: null, deposit_required: 0, payment_status: 'none', hold_expires_at: null,
      source, notes, private_notes: '', reference_photos: [], coupon_code: null, presence_confirmed_at: null, policy_accepted_at: null, canceled_at: null, canceled_by: null,
      cancel_reason: '', reschedule_count: 0, manage_token: [...crypto.getRandomValues(new Uint8Array(18))].map((x) => x.toString(16).padStart(2, '0')).join(''), updated_at: new Date().toISOString(),
    });
    if (notifyClient) await this.s.repo.insert('notifications', { audience: 'client', kind: status === 'confirmed' ? 'booking_confirmed' : 'booking_pending', channel: 'whatsapp', appointment_id: appt.id, status: 'pending', meta: {} });
    await this.#r('appointments', 'clients', 'notifications'); return appt;
  }
  /** Série semanal: cada data é validada; conflitos são pulados e reportados (nada é sobreposto). */
  async createRecurring(base, { everyWeeks = 1, count = 4 }) {
    const out = [];
    for (let i = 0; i < count; i++) {
      const date = addDays(base.date, i * everyWeeks * 7);
      try { const a = await this.createAppointment({ ...base, date, notifyClient: i === 0 }); out.push({ date, ok: true, id: a.id }); }
      catch (e) { out.push({ date, ok: false, error: e.code || e.message, conflicts: e.conflicts }); }
    }
    return out;
  }
  async updateAppointment(id, patch) { const r = await this.s.repo.update('appointments', id, patch); await this.#r('appointments'); return r; }

  async reschedule(id, date, start, { force = false, notifyClient = true } = {}) {
    const a = this.st.appointments.find((x) => x.id === id);
    const plan = { duration: a.duration_min, exclusive: a.occupancy?.length ? a.occupancy.map(([x, y]) => [x - a.start_min, y - a.start_min]) : [[0, a.duration_min]] };
    const conflicts = findConflicts({ date, start, plan, appointments: this.st.appointments, blocks: this.st.blocks, weeklyHours: this.st.weekly_hours, exceptions: this.st.exceptions, ignoreId: id });
    if (conflicts.some((c) => c.hard)) throw Object.assign(new SalonError('conflict'), { conflicts });
    if (conflicts.length && !force) throw Object.assign(new SalonError('soft_conflict'), { conflicts });
    await this.s.repo.update('appointments', id, { date, start_min: start, end_min: start + a.duration_min, occupancy: occupancyAt(plan, start), reschedule_count: a.reschedule_count + 1, presence_confirmed_at: null });
    if (notifyClient) await this.s.repo.insert('notifications', { audience: 'client', kind: 'booking_rescheduled', channel: 'whatsapp', appointment_id: id, status: 'pending', meta: {} });
    await this.#r('appointments', 'notifications');
  }

  async setStatus(id, status, { reason = '', notifyClient = true, finalTotal } = {}) {
    const a = this.st.appointments.find((x) => x.id === id);
    if (!canTransition(a.status, status)) throw new SalonError('invalid_transition');
    const patch = { status };
    let kind = null;
    if (status === 'confirmed') kind = a.status === 'pending' && a.approval_required ? 'booking_approved' : a.status === 'canceled' ? 'booking_confirmed' : 'booking_confirmed';
    if (status === 'canceled') { Object.assign(patch, { canceled_at: new Date().toISOString(), canceled_by: 'admin', cancel_reason: reason }); kind = a.status === 'pending' && a.approval_required ? 'booking_rejected' : 'booking_canceled'; }
    if (status === 'completed') patch.final_total = finalTotal ?? a.final_total ?? a.estimated_total;
    await this.s.repo.update('appointments', id, patch);
    const extra = [];
    if (kind && notifyClient) extra.push(kind);
    if (status === 'completed') { const f = this.settings.features || {}; if (f.satisfaction) extra.push('satisfaction'); if (a.items.some((i) => i.post_notes)) extra.push('post_care'); }
    for (const k of extra) await this.s.repo.insert('notifications', { audience: 'client', kind: k, channel: 'whatsapp', appointment_id: id, status: 'pending', meta: {} });
    await this.#r('appointments', 'notifications');
  }

  // ----------------------------------------------------------- pagamentos
  paidOf(apptId) { return this.st.payments.filter((p) => p.appointment_id === apptId && p.status === 'confirmed').reduce((s, p) => s + (p.kind === 'refund' ? -p.amount : p.amount), 0); }
  /** Registro MANUAL: fica gravado como confirmed_by='manual'. A confirmação do provedor usa outro caminho (service_role). */
  async registerPayment(apptId, { amount, method = 'pix', kind = 'balance', note = '' }) {
    amount = Number(amount); if (!(amount > 0)) throw new SalonError('invalid_amount');
    const a = this.st.appointments.find((x) => x.id === apptId);
    if (kind === 'refund' && amount > this.paidOf(apptId)) throw new SalonError('refund_exceeds_paid');
    await this.s.repo.insert('payments', { appointment_id: apptId, amount, kind, method, status: 'confirmed', confirmed_by: 'manual', provider: null, provider_ref: null, note, confirmed_at: new Date().toISOString() });
    if (method === 'giftcard') note = note || '';
    await this.#r('payments');
    const paid = this.paidOf(apptId); const due = a.final_total ?? a.estimated_total;
    const patch = { payment_status: paid <= 0 ? (kind === 'refund' ? 'refunded' : a.payment_status) : paid >= due ? 'paid' : 'partial', hold_expires_at: null };
    if (a.status === 'pending' && !a.approval_required && paid >= a.deposit_required) { patch.status = 'confirmed'; await this.s.repo.insert('notifications', { audience: 'client', kind: 'booking_confirmed', channel: 'whatsapp', appointment_id: apptId, status: 'pending', meta: {} }); }
    await this.s.repo.update('appointments', apptId, patch); await this.#r('appointments', 'notifications');
  }
  async redeemGiftcard(code, amount) {
    const g = this.st.giftcards.find((x) => x.code.toUpperCase() === String(code).toUpperCase());
    if (!g) throw new SalonError('invalid_giftcard'); if (g.balance < amount) throw new SalonError('insufficient_balance');
    await this.s.repo.update('giftcards', g.id, { balance: g.balance - amount }); await this.#r('giftcards');
  }

  // ------------------------------------------------------------ bloqueios
  previewBlock(block) { return blockImpact(block, this.st.appointments); }
  async createBlock(block, { acknowledged = false } = {}) {
    const impact = this.previewBlock(block);
    if (impact.length && !acknowledged) throw Object.assign(new SalonError('needs_ack'), { impact });
    const r = await this.s.repo.insert('blocks', block); await this.#r('blocks'); return r; // nenhum agendamento é cancelado aqui
  }
  async removeBlock(id) { await this.s.repo.remove('blocks', id); await this.#r('blocks'); }

  // -------------------------------------------------------- lista de espera
  eligible() {
    const now = this.now(); const dates = this.st.waitlist.filter((w) => w.status === 'waiting');
    if (!dates.length) return [];
    const from = dates.reduce((m, w) => (w.date_from < m ? w.date_from : m), dates[0].date_from), to = dates.reduce((m, w) => (w.date_to > m ? w.date_to : m), dates[0].date_to);
    const ctx = ctxFromState(this.st, from < now.date ? now.date : from, to);
    const clients = this.st.clients.map((c) => ({ ...c, visits: this.st.appointments.filter((a) => a.client_id === c.id && a.status === 'completed').length }));
    return eligibleEntries(dates, { services: this.st.services, ctx, now, clients, priority: this.settings.waitlist_priority });
  }
  async notifyWaitlist(entryId, slot) {
    await this.s.repo.insert('notifications', { audience: 'client', kind: 'waitlist_slot', channel: 'whatsapp', waitlist_id: entryId, status: 'pending', meta: { date: slot.date, start_min: slot.start } });
    await this.s.repo.update('waitlist', entryId, { status: 'notified', notified_at: new Date().toISOString() }); await this.#r('notifications', 'waitlist');
  }

  // ---------------------------------------------------------- notificações
  async markNotification(id, status) { await this.s.repo.update('notifications', id, { status, ...(status === 'manual_sent' ? { sent_at: new Date().toISOString() } : {}) }); await this.#r('notifications'); }
  /** Texto/link de uma notificação de cliente — NÃO significa que foi enviada; só "manual_sent" ou "sent" (provedor) indicam envio. */
  describeClientMessage(n, baseUrl) {
    const appt = n.appointment_id ? this.st.appointments.find((a) => a.id === n.appointment_id) : null;
    const w = n.waitlist_id ? this.st.waitlist.find((x) => x.id === n.waitlist_id) : null;
    const byId = n.client_id ? this.st.clients.find((c) => c.id === n.client_id) : null;
    const client = appt ? this.st.clients.find((c) => c.id === appt.client_id) : w ? { name: w.client_name, phone: w.phone } : byId;
    const phone = appt?.client_phone || w?.phone || client?.phone;
    const fake = !appt && w && n.meta?.date ? { date: n.meta.date, start_min: n.meta.start_min, items: [], duration_min: 0, estimated_total: 0 } : appt;
    const text = renderKind(n.kind, { settings: this.settings, appt: fake, client, baseUrl, extra: n.meta?.service ? { servicos: n.meta.service } : {} });
    return { phone, text, link: phone ? waLink(phone, text) : null, client };
  }
}
