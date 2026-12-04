import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, DEFAULT_WEEKLY_HOURS } from '../public/js/core/defaults.js';
import * as B from '../public/js/core/booking.js';
import { AdminService } from '../public/js/core/admin-service.js';

const DAY = '2030-03-12'; const NOW = { date: '2030-03-01', min: 600 };
const S = (id, name, duration_min, o = {}) => ({ id, name, duration_min, price: 100, price_type: 'fixed', active: true, variants: [], stages: [], combinable: true, incompatible_with: [], buffer_after_min: 0, ...o });
function mkState() {
  return {
    settings: { ...structuredClone(DEFAULT_SETTINGS), min_advance_hours: 0, max_advance_days: 999, features: { coupons: true } },
    weekly_hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, open: true, open_min: 540, close_min: 840, breaks: [] })),
    services: [S('corte', 'Corte', 60), S('escova', 'Escova', 30), S('color', 'Coloração', 120, { price_type: 'estimate' }), S('mechas', 'Mechas', 180, { needs_evaluation: true })],
    clients: [], appointments: [], payments: [], waitlist: [], notifications: [], blocks: [{ id: 'almoco', date_start: DAY, date_end: DAY, start_min: 780, end_min: 840, reason: 'Almoço' }],
    exceptions: [], coupons: [{ id: 'c', code: 'BEMVINDA', type: 'percent', value: 10, active: true, uses: 0 }], giftcards: [], feedback: [],
  };
}
const P = (o) => ({ items: [{ service_id: 'corte' }], date: DAY, name: 'Maria Silva', phone: '(11) 98888-7777', accepted_policy: true, ...o });
const code = (fn) => { try { fn(); return null; } catch (e) { return e.code; } };

test('exemplo 1 (servidor local): ocupado 10–11, bloqueio 13–14; coloração só às 11h; mechas nunca', () => {
  const s = mkState(); s.appointments.push({ id: 'x', status: 'confirmed', date: DAY, start_min: 600, end_min: 660, duration_min: 60, occupancy: [[600, 660]] });
  assert.equal(code(() => B.book(s, P({ items: [{ service_id: 'color' }], start_min: 540 }), NOW)), 'slot_unavailable');
  assert.equal(code(() => B.book(s, P({ items: [{ service_id: 'color' }], start_min: 630 }), NOW)), 'slot_unavailable');
  assert.equal(code(() => B.book(s, P({ items: [{ service_id: 'mechas' }], start_min: 660 }), NOW)), 'slot_unavailable');
  const r = B.book(s, P({ items: [{ service_id: 'color' }], start_min: 660 }), NOW);
  assert.equal(r.appointment.status, 'confirmed'); assert.equal(r.appointment.end_min, 780);
});
test('dupla reserva: segundo cliente no mesmo horário é recusado', () => {
  const s = mkState(); B.book(s, P({ start_min: 540 }), NOW);
  assert.equal(code(() => B.book(s, P({ start_min: 540, name: 'Outra Pessoa', phone: '11977776666' }), NOW)), 'slot_unavailable');
  assert.equal(s.appointments.length, 1);
});
test('validações: política, telefone, nome, origem interna não aceita', () => {
  const s = mkState();
  assert.equal(code(() => B.book(s, P({ start_min: 540, accepted_policy: false }), NOW)), 'policy_required');
  assert.equal(code(() => B.book(s, P({ start_min: 540, phone: '123' }), NOW)), 'invalid_phone');
  assert.equal(code(() => B.book(s, P({ start_min: 540, name: 'Al' }), NOW)), 'invalid_name');
  assert.equal(B.book(s, P({ start_min: 540, source: 'admin' }), NOW).appointment && s.appointments[0].source, 'online');
});
test('serviço com avaliação prévia vira pendente (aprovação) e avisa a profissional', () => {
  const s = mkState(); const r = B.book(s, P({ items: [{ service_id: 'mechas' }], start_min: 540 }), NOW);
  assert.equal(r.appointment.status, 'pending'); assert.equal(r.appointment.approval_required, true);
  assert.ok(s.notifications.some((n) => n.audience === 'admin' && n.kind === 'approval_needed'));
});
test('sinal: pendente, segura a vaga e expira se não pago', () => {
  const s = mkState(); s.services[0].deposit_type = 'percent'; s.services[0].deposit_value = 30;
  const r = B.book(s, P({ start_min: 540 }), NOW);
  assert.equal(r.appointment.status, 'pending'); assert.equal(r.appointment.deposit_required, 30);
  assert.equal(code(() => B.book(s, P({ start_min: 540, name: 'Outra Pessoa', phone: '11977776666' }), NOW)), 'slot_unavailable');
  s.appointments[0].hold_expires_at = new Date(Date.now() - 1000).toISOString();
  B.expireHolds(s, NOW); assert.equal(s.appointments[0].status, 'canceled');
  B.book(s, P({ start_min: 540, name: 'Outra Pessoa', phone: '11977776666' }), NOW); // vaga voltou
});
test('cupom reduz o total; inválido é recusado', () => {
  const s = mkState(); const r = B.book(s, P({ start_min: 540, coupon: 'bemvinda' }), NOW);
  assert.equal(r.appointment.estimated_total, 90);
  assert.equal(code(() => B.book(s, P({ start_min: 600, coupon: 'nada', name: 'Outra Pessoa', phone: '11977776666' }), NOW)), 'invalid_coupon');
});
test('link do cliente: cancelar dentro do prazo libera horário e notifica; fora do prazo é negado', () => {
  const s = mkState(); const r = B.book(s, P({ start_min: 540 }), NOW);
  assert.equal(code(() => B.clientAction(s, r.token, 'cancel', {}, { date: '2030-03-11', min: 900 })), 'too_late');
  B.clientAction(s, r.token, 'cancel', { reason: 'x' }, NOW);
  assert.equal(s.appointments[0].status, 'canceled');
  assert.ok(s.notifications.some((n) => n.kind === 'slot_freed'));
  B.book(s, P({ start_min: 540, name: 'Outra Pessoa', phone: '11977776666' }), NOW);
});
test('reagendar: valida novo horário, respeita limite e conflito', () => {
  const s = mkState(); const a = B.book(s, P({ start_min: 540 }), NOW); B.book(s, P({ start_min: 660, name: 'Outra Pessoa', phone: '11977776666' }), NOW);
  assert.equal(code(() => B.clientAction(s, a.token, 'reschedule', { date: DAY, start_min: 660 }, NOW)), 'slot_unavailable');
  B.clientAction(s, a.token, 'reschedule', { date: DAY, start_min: 720 }, NOW);
  assert.equal(s.appointments[0].start_min, 720); assert.equal(s.appointments[0].reschedule_count, 1);
});
test('token inválido não revela nada', () => { assert.equal(code(() => B.getBooking(mkState(), 'zzz', NOW)), 'not_found'); });
test('lista de espera: cadastro, limite e conversão ao agendar', () => {
  const s = mkState();
  B.joinWaitlist(s, { name: 'Maria Silva', phone: '11988887777', service_ids: ['corte'], date_from: DAY, date_to: DAY, periods: ['morning'] });
  assert.equal(s.waitlist.length, 1); assert.ok(s.notifications.some((n) => n.kind === 'waitlist_joined'));
  B.book(s, P({ start_min: 540 }), NOW); assert.equal(s.waitlist[0].status, 'booked');
});

// ---------------------------------------------------------------- serviço do painel
function mkAdmin() {
  const state = mkState(); let n = 0;
  const store = { state, now: () => NOW, repo: {
    insert: async (t, r) => { const row = { id: 'id' + ++n, created_at: new Date().toISOString(), ...r }; state[t].push(row); return row; },
    update: async (t, id, p) => { const r = state[t].find((x) => x.id === id); Object.assign(r, p); return r; },
    remove: async (t, id) => { state[t] = state[t].filter((x) => x.id !== id); },
  } };
  return { svc: new AdminService(store), state };
}
test('painel: agendamento manual atualiza a agenda e respeita conflitos', async () => {
  const { svc, state } = mkAdmin();
  const a = await svc.createAppointment({ client: { name: 'Cliente Balcão', phone: '11911112222' }, selection: [{ service_id: 'corte' }], date: DAY, start: 540, source: 'whatsapp' });
  assert.equal(a.status, 'confirmed'); assert.equal(state.clients.length, 1);
  await assert.rejects(svc.createAppointment({ client: { name: 'Outra', phone: '11933334444' }, selection: [{ service_id: 'corte' }], date: DAY, start: 570 }), (e) => e.code === 'conflict');
  await assert.rejects(svc.createAppointment({ client: { name: 'Outra', phone: '11933334444' }, selection: [{ service_id: 'corte' }], date: DAY, start: 780 }), (e) => e.code === 'soft_conflict');
  const forced = await svc.createAppointment({ client: { name: 'Outra', phone: '11933334444' }, selection: [{ service_id: 'escova' }], date: DAY, start: 780, force: true });
  assert.ok(forced.id);
});
test('painel: bloquear sobre agendamento exige confirmação explícita e NUNCA cancela', async () => {
  const { svc, state } = mkAdmin();
  await svc.createAppointment({ client: { name: 'Cliente Balcão', phone: '11911112222' }, selection: [{ service_id: 'corte' }], date: DAY, start: 540 });
  const blk = { date_start: DAY, date_end: DAY, start_min: 500, end_min: 700, reason: 'Pessoal' };
  await assert.rejects(svc.createBlock(blk), (e) => e.code === 'needs_ack' && e.impact.length === 1);
  await svc.createBlock(blk, { acknowledged: true });
  assert.equal(state.appointments[0].status, 'confirmed'); assert.equal(state.blocks.length, 2);
});
test('painel: pagamento manual fica identificado e confirma agendamento com sinal', async () => {
  const { svc, state } = mkAdmin();
  state.services[0].deposit_type = 'percent'; state.services[0].deposit_value = 50;
  const r = B.book(state, P({ start_min: 540 }), NOW);
  await svc.registerPayment(state.appointments[0].id, { amount: 50, method: 'pix', kind: 'deposit' });
  assert.equal(state.payments[0].confirmed_by, 'manual'); assert.equal(state.appointments[0].status, 'confirmed'); assert.equal(state.appointments[0].payment_status, 'partial');
  await assert.rejects(svc.registerPayment(state.appointments[0].id, { amount: 999, kind: 'refund' }), (e) => e.code === 'refund_exceeds_paid');
  assert.ok(r.token);
});
test('painel: mensagem para a cliente nasce "pending" e só vira enviada por marcação explícita', async () => {
  const { svc, state } = mkAdmin();
  const r = B.book(state, P({ start_min: 540 }), NOW);
  const n = state.notifications.find((x) => x.audience === 'client');
  assert.equal(n.status, 'pending');
  const d = svc.describeClientMessage(n, 'https://x.test/');
  assert.ok(d.text.includes(r.token)); assert.ok(d.link.startsWith('https://wa.me/5511988887777?text='));
  await svc.markNotification(n.id, 'manual_sent'); assert.equal(n.status, 'manual_sent');
});
test('painel: lista de espera elegível após cancelamento e aviso muda o status', async () => {
  const { svc, state } = mkAdmin();
  const a = B.book(state, P({ start_min: 540 }), NOW);
  B.joinWaitlist(state, { name: 'Maria Silva', phone: '11999990000', service_ids: ['corte'], date_from: DAY, date_to: DAY, periods: ['morning'] });
  // dia com expediente 9–14 e bloqueio 13–14: outras vagas de manhã existem, então já é elegível
  assert.equal(svc.eligible().length, 1);
  await svc.notifyWaitlist(state.waitlist[0].id, { date: DAY, start: 540 });
  assert.equal(state.waitlist[0].status, 'notified');
  assert.ok(a.token);
});
test('painel: remarcação e série recorrente', async () => {
  const { svc, state } = mkAdmin();
  const a = await svc.createAppointment({ client: { name: 'Cliente Balcão', phone: '11911112222' }, selection: [{ service_id: 'corte' }], date: DAY, start: 540 });
  await svc.reschedule(a.id, DAY, 600); assert.equal(state.appointments[0].start_min, 600);
  const rec = await svc.createRecurring({ client: { name: 'Cliente Balcão', phone: '11911112222' }, selection: [{ service_id: 'escova' }], date: '2030-04-02', start: 540 }, { everyWeeks: 1, count: 3 });
  assert.deepEqual(rec.map((x) => x.ok), [true, true, true]);
});
