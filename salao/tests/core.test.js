import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../public/js/core/defaults.js';
import { buildBusy, planFor, daySlots, availableSlots, nextAvailable, findConflicts, blockImpact, analyzeGaps, blockAppliesTo, workWindows, availabilityMap } from '../public/js/core/availability.js';
import { resolveItems, totals, depositFor, needsApproval, selectionConflicts, applyCoupon } from '../public/js/core/pricing.js';
import { clientCanCancel, clientCanReschedule, canTransition, normPhone } from '../public/js/core/rules.js';
import { eligibleEntries } from '../public/js/core/waitlist.js';
import { kpis, heatmap, toCsv, serviceRanking } from '../public/js/core/analytics.js';
import { render, icsFor } from '../public/js/core/messages.js';

const DAY = '2030-03-12'; // terça-feira
const NOW = { date: '2030-03-01', min: 600 };
const settings = { ...DEFAULT_SETTINGS, slot_step_min: 30, min_advance_hours: 0, max_advance_days: 365 };
const weeklyHours = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, open: true, open_min: 540, close_min: 840, breaks: [] }));
const svc = (id, name, duration_min, extra = {}) => ({ id, name, duration_min, price: 100, price_type: 'fixed', active: true, variants: [], stages: [], ...extra });
const services = [svc('corte', 'Corte', 60), svc('escova', 'Escova', 30), svc('color', 'Coloração', 120), svc('mechas', 'Mechas', 180)];
const appt = (o) => ({ id: o.id || 'a' + Math.random(), status: 'confirmed', date: DAY, ...o });
const mk = (appointments = [], blocks = [], over = {}) => {
  const { busy, counts } = buildBusy({ appointments, blocks, from: DAY, to: DAY });
  return { settings: { ...settings, ...over }, weeklyHours, exceptions: [], busy, counts, minServiceDuration: 30 };
};
const planOf = (id, over = {}) => planFor(resolveItems([{ service_id: id }], services), { ...settings, ...over });
const starts = (slots) => slots.map((s) => s.start);

// Exemplo 1 do enunciado: 09-10 livre, 10-11 ocupado, 11-13 livre, 13-14 almoço (bloqueio)
const ex1 = () => mk([appt({ start_min: 600, end_min: 660, duration_min: 60 })], [{ id: 'b', date_start: DAY, date_end: DAY, start_min: 780, end_min: 840, reason: 'Almoço' }]);

test('exemplo 1: coloração (120 min) só cabe às 11h00', () => {
  assert.deepEqual(starts(availableSlots(DAY, planOf('color'), ex1(), NOW)), [660]);
});
test('exemplo 1: mechas (180 min) não tem nenhum horário', () => {
  assert.deepEqual(availableSlots(DAY, planOf('mechas'), ex1(), NOW), []);
});
test('exemplo 1: corte (60 min) cabe às 9h, 11h e 12h', () => {
  assert.deepEqual(starts(availableSlots(DAY, planOf('corte'), ex1(), NOW)), [540, 660, 690, 720]);
});
test('bloqueio e agendamento são indistinguíveis na grade pública', () => {
  const a = daySlots(DAY, planOf('escova'), mk([appt({ start_min: 540, end_min: 600, duration_min: 60 })]), NOW);
  const b = daySlots(DAY, planOf('escova'), mk([], [{ id: 'x', date_start: DAY, date_end: DAY, start_min: 540, end_min: 600, reason: 'Pessoal' }]), NOW);
  assert.deepEqual(a, b);
});
test('intervalo entre atendimentos (buffer) é respeitado nos dois lados', () => {
  const ctx = mk([appt({ start_min: 600, end_min: 660, duration_min: 60, occupancy: [[600, 675]] })], [], { buffer_min: 15 });
  const s = starts(availableSlots(DAY, planOf('escova', { buffer_min: 15 }), ctx, NOW));
  assert.ok(!s.includes(660)); assert.ok(s.includes(690)); assert.ok(!s.includes(570)); assert.ok(s.includes(540));
});
test('antecedência mínima e máxima', () => {
  const now = { date: DAY, min: 600 };
  const ctx = mk([], [], { min_advance_hours: 2, max_advance_days: 0 });
  assert.equal(Math.min(...starts(availableSlots(DAY, planOf('escova'), ctx, now))), 720);
  assert.deepEqual(availableSlots('2030-03-13', planOf('escova'), ctx, now), []);
});
test('limite diário de atendimentos', () => {
  const ctx = mk([appt({ start_min: 540, end_min: 600, duration_min: 60 })], [], { daily_limit: 1 });
  assert.deepEqual(availableSlots(DAY, planOf('escova'), ctx, NOW), []);
});
test('exceção de data fecha o dia; horário especial substitui o semanal', () => {
  const base = { weeklyHours, exceptions: [{ date: DAY, closed: true }] };
  assert.deepEqual(workWindows(DAY, base), []);
  assert.deepEqual(workWindows(DAY, { weeklyHours, exceptions: [{ date: DAY, closed: false, open_min: 600, close_min: 700, breaks: [] }] }), [[600, 700]]);
});
test('regras de serviço: só em certos dias/horas', () => {
  const sv = [...services, svc('quim', 'Química', 60, { available_weekdays: [4], available_from_min: 600 })];
  const plan = planFor(resolveItems([{ service_id: 'quim' }], sv), settings);
  assert.deepEqual(availableSlots(DAY, plan, mk(), NOW), []); // terça
  assert.ok(availableSlots('2030-03-14', plan, { ...mk(), busy: {} }, NOW).every((s) => s.start >= 600)); // quinta
});
test('recorrência semanal de bloqueios e dias consecutivos', () => {
  const rec = { date_start: '2030-03-01', date_end: null, weekdays: [2], start_min: 780, end_min: 840 };
  assert.ok(blockAppliesTo(rec, DAY)); assert.ok(!blockAppliesTo(rec, '2030-03-13')); assert.ok(blockAppliesTo(rec, '2031-01-07'));
  const vac = { date_start: '2030-07-01', date_end: '2030-07-10', weekdays: null, start_min: null, end_min: null };
  assert.ok(blockAppliesTo(vac, '2030-07-05')); assert.ok(!blockAppliesTo(vac, '2030-07-11'));
});
test('próximo horário disponível pula dia lotado', () => {
  const full = mk([], [{ id: 'z', date_start: DAY, date_end: DAY, start_min: null, end_min: null }]);
  const { busy, counts } = buildBusy({ appointments: [], blocks: full ? [{ id: 'z', date_start: DAY, date_end: DAY }] : [], from: DAY, to: '2030-03-20' });
  const n = nextAvailable(DAY, planOf('corte'), { ...full, busy, counts }, NOW);
  assert.equal(n.date, '2030-03-13'); assert.equal(n.start, 540);
});
test('conflitos: outro atendimento é rígido, bloqueio e fora do expediente são avisos', () => {
  const appointments = [appt({ start_min: 540, end_min: 600, duration_min: 60 })];
  const blocks = [{ id: 'b', date_start: DAY, date_end: DAY, start_min: 660, end_min: 720 }];
  const p = planOf('corte');
  const c = (start, ignoreId) => findConflicts({ date: DAY, start, plan: p, appointments, blocks, weeklyHours, exceptions: [], ignoreId });
  assert.equal(c(570)[0].hard, true);
  assert.equal(c(630).find((x) => x.type === 'block').hard, false);
  assert.equal(c(800).find((x) => x.type === 'outside_hours').hard, false);
  assert.deepEqual(c(600), []);
  assert.deepEqual(c(540, appointments[0].id), []); // editar o próprio horário não conflita
});
test('bloqueio sobre agendamento confirmado devolve o impacto (nunca cancela)', () => {
  const a = appt({ start_min: 840, end_min: 900, duration_min: 60 });
  const hit = blockImpact({ date_start: DAY, date_end: DAY, start_min: 780, end_min: 960 }, [a, appt({ status: 'canceled', start_min: 840, end_min: 900 })]);
  assert.equal(hit.length, 1); assert.equal(a.status, 'confirmed');
});
test('otimização: esconde horários que deixam buracos menores que o menor serviço', () => {
  const appointments = [appt({ start_min: 540, end_min: 600, duration_min: 60 })];
  const on = mk(appointments, [], { optimize_agenda: true, slot_step_min: 15 }); on.minServiceDuration = 30;
  const off = mk(appointments, [], { optimize_agenda: false, slot_step_min: 15 }); off.minServiceDuration = 30;
  const p = planOf('escova', { slot_step_min: 15 });
  assert.ok(starts(availableSlots(DAY, p, off, NOW)).includes(615));
  assert.ok(!starts(availableSlots(DAY, p, on, NOW)).includes(615)); // deixaria 15 min vagos entre 600 e 615
  assert.ok(starts(availableSlots(DAY, p, on, NOW)).includes(600));
});
test('análise de lacunas aponta o que não comporta nenhum serviço', () => {
  const ctx = mk([appt({ start_min: 540, end_min: 600, duration_min: 60 }), appt({ start_min: 615, end_min: 840, duration_min: 225 })]);
  const g = analyzeGaps({ from: DAY, to: DAY, ctx, services, now: NOW });
  assert.equal(g.unusable.length, 1); assert.equal(g.unusable[0].length, 15);
});
test('etapas de processamento: encaixe só quando a presença não conflita (opcional)', () => {
  const color = svc('qcolor', 'Coloração', 120, { stages: [{ name: 'Aplicação', minutes: 30, exclusive: true }, { name: 'Processamento', minutes: 60, exclusive: false }, { name: 'Finalização', minutes: 30, exclusive: true }] });
  const sv = [...services, color];
  const on = { ...settings, processing_stages_enabled: true };
  const pc = planFor(resolveItems([{ service_id: 'qcolor' }], sv), on);
  assert.deepEqual(pc.exclusive, [[0, 30], [90, 120]]);
  const a = appt({ start_min: 540, end_min: 660, duration_min: 120, occupancy: pc.exclusive.map(([x, y]) => [540 + x, 540 + y]) });
  const ctx = mk([a], [], { processing_stages_enabled: true });
  assert.ok(starts(availableSlots(DAY, planOf('escova', { processing_stages_enabled: true }), ctx, NOW)).includes(570)); // encaixa durante o processamento
  // desativado (padrão): a coloração ocupa as 2h inteiras
  const off = planFor(resolveItems([{ service_id: 'qcolor' }], sv), settings);
  assert.deepEqual(off.exclusive, [[0, 120]]);
});
test('preço/duração: snapshot, variantes, sinal e aprovação manual', () => {
  const sv = [svc('esc', 'Escova', 45, { price: 80, variants: [{ id: 'l', label: 'Longo', duration_min: 60, price: 120 }], deposit_type: 'percent', deposit_value: 25 }), svc('m', 'Mechas', 180, { needs_evaluation: true, price_type: 'from' })];
  const items = resolveItems([{ service_id: 'esc', variant_id: 'l' }, { service_id: 'm' }], sv);
  sv[0].price = 999; // mudar o catálogo não altera o snapshot
  assert.equal(items[0].price, 120); assert.equal(totals(items).duration, 240); assert.equal(totals(items).total, 220);
  assert.equal(depositFor(items.slice(0, 1), 120), 30);
  assert.equal(needsApproval(items, settings).required, true);
  assert.equal(needsApproval(items.slice(0, 1), settings).required, false);
  assert.equal(selectionConflicts(['a', 'b'], [{ id: 'a', name: 'A', combinable: false }, { id: 'b', name: 'B' }]).length, 1);
  assert.equal(applyCoupon({ active: true, type: 'percent', value: 10 }, 200, '2030-01-01').discount, 20);
  assert.equal(applyCoupon({ active: true, type: 'fixed', value: 10, valid_until: '2029-01-01' }, 200, '2030-01-01').ok, false);
});
test('política de cancelamento e reagendamento', () => {
  const a = { status: 'confirmed', date: '2030-03-12', start_min: 600, reschedule_count: 0 };
  assert.equal(clientCanCancel(a, settings, { date: '2030-03-10', min: 600 }).ok, true);
  assert.equal(clientCanCancel(a, settings, { date: '2030-03-11', min: 900 }).ok, false);
  assert.equal(clientCanReschedule({ ...a, reschedule_count: 2 }, settings, { date: '2030-03-01', min: 0 }).ok, false);
  assert.ok(canTransition('pending', 'confirmed')); assert.ok(!canTransition('completed', 'canceled'));
  assert.equal(normPhone('(11) 99999-1234'), '5511999991234');
});
test('lista de espera: elegibilidade, períodos e prioridade', () => {
  const ctx = mk([], [], {});
  const base = { status: 'waiting', service_ids: ['corte'], date_from: DAY, date_to: DAY, periods: ['afternoon'], flexible: false };
  const entries = [
    { ...base, id: 1, phone: '551', created_at: '2030-03-02', periods: ['evening'] }, // sem noite -> inelegível
    { ...base, id: 2, phone: '552', created_at: '2030-03-04' },
    { ...base, id: 3, phone: '553', created_at: '2030-03-03' },
  ];
  const r = eligibleEntries(entries, { services, ctx, now: NOW });
  assert.deepEqual(r.map((x) => x.entry.id), [3, 2]);
  const r2 = eligibleEntries(entries, { services, ctx, now: NOW, clients: [{ phone: '552', visits: 3 }], priority: 'returning_first' });
  assert.deepEqual(r2.map((x) => x.entry.id), [2, 3]);
});
test('indicadores: sem dados retornam nulo, com dados calculam', () => {
  const ctx = mk();
  const empty = kpis({ appointments: [], from: DAY, to: DAY, ctx });
  assert.equal(empty.hasData, false); assert.equal(empty.avgTicket, null); assert.equal(heatmap({ appointments: [], from: DAY, to: DAY, ctx }).hasData, false);
  const A = [
    appt({ id: 1, client_id: 'c1', status: 'completed', start_min: 540, end_min: 600, duration_min: 60, estimated_total: 100, final_total: 120, items: [{ name: 'Corte', duration_min: 60, price: 100 }] }),
    appt({ id: 2, client_id: 'c2', status: 'canceled', start_min: 600, end_min: 660, duration_min: 60, estimated_total: 100, items: [] }),
    appt({ id: 3, client_id: 'c3', status: 'no_show', start_min: 660, end_min: 720, duration_min: 60, estimated_total: 100, items: [] }),
    appt({ id: 4, client_id: 'c1', status: 'confirmed', start_min: 720, end_min: 780, duration_min: 60, estimated_total: 50, items: [{ name: 'Escova', duration_min: 60, price: 50 }] }),
  ];
  const k = kpis({ appointments: A, from: DAY, to: DAY, ctx });
  assert.equal(k.revenueRealized, 120); assert.equal(k.avgTicket, 120); assert.equal(k.cancelRate, 0.25); assert.equal(k.noShowRate, 0.25);
  assert.equal(k.revenueEstimated, 150); assert.equal(k.occupancy, 120 / 300); // 2h ocupadas (concluído+confirmado) de 5h
  assert.equal(serviceRanking({ appointments: A, from: DAY, to: DAY }).find((x) => x.name === 'Corte').revenue, 120);
  assert.equal(heatmap({ appointments: A, from: DAY, to: DAY, ctx }).hasData, true);
});
test('CSV neutraliza fórmulas e escapa campos', () => {
  const csv = toCsv([{ a: '=1+1', b: 'x;y' }], [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }]);
  assert.ok(csv.includes("'=1+1")); assert.ok(csv.includes('"x;y"'));
});
test('mensagens e ICS', () => {
  assert.equal(render('Oi {{cliente}}', { cliente: 'Ana' }), 'Oi Ana');
  const ics = icsFor({ id: 'x', date: DAY, start_min: 600, duration_min: 90, items: [{ name: 'Corte' }] }, settings);
  assert.ok(ics.includes('DTSTART;TZID=America/Sao_Paulo:20300312T100000')); assert.ok(ics.includes('DTEND;TZID=America/Sao_Paulo:20300312T113000'));
});
test('mapa de disponibilidade destaca dias com horário', () => {
  const m = availabilityMap(DAY, '2030-03-13', planOf('corte'), mk(), NOW);
  assert.ok(m[DAY] > 0);
});
