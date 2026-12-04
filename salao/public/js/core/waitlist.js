// Lista de espera: quem pode ser avisado quando um horário abre e em que ordem.
import { addDays, weekday } from './time.js';
import { availableSlots, planFor } from './availability.js';
import { resolveItems } from './pricing.js';

export const PERIODS = { morning: [0, 720], afternoon: [720, 1080], evening: [1080, 1440] };
export const PERIOD_LABEL = { morning: 'Manhã', afternoon: 'Tarde', evening: 'Noite' };

/** Horários concretos que uma entrada da lista consegue hoje (respeitando datas, períodos e flexibilidade). */
export function slotsForEntry(entry, { services, ctx, now }) {
  const items = resolveItems((entry.service_ids || []).map((id) => ({ service_id: id })), services);
  const plan = planFor(items, ctx.settings);
  const out = [];
  const from = entry.date_from < now.date ? now.date : entry.date_from;
  for (let d = from, i = 0; d <= entry.date_to && i < 120; d = addDays(d, 1), i++) {
    if (entry.weekdays?.length && !entry.weekdays.includes(weekday(d))) continue;
    for (const s of availableSlots(d, plan, ctx, now)) {
      const okPeriod = entry.flexible || !entry.periods?.length || entry.periods.some((p) => s.start >= PERIODS[p][0] && s.start < PERIODS[p][1]);
      if (okPeriod) out.push({ date: d, start: s.start, end: s.end });
    }
  }
  return out;
}

/**
 * Entradas elegíveis agora, ordenadas pela regra de prioridade configurada.
 * Nenhuma vaga é reservada: todos os elegíveis são avisados e vence quem concluir o agendamento primeiro.
 */
export function eligibleEntries(entries, { services, ctx, now, clients = [], priority = 'fifo' }) {
  const known = new Set(clients.filter((c) => (c.visits || 0) > 0).map((c) => c.phone));
  return entries
    .filter((e) => e.status === 'waiting')
    .map((e) => ({ entry: e, slots: slotsForEntry(e, { services, ctx, now }) }))
    .filter((x) => x.slots.length)
    .sort((a, b) => {
      if (priority === 'returning_first') { const ra = known.has(a.entry.phone) ? 0 : 1, rb = known.has(b.entry.phone) ? 0 : 1; if (ra !== rb) return ra - rb; }
      return String(a.entry.created_at).localeCompare(String(b.entry.created_at));
    });
}
