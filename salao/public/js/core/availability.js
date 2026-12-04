// Motor de disponibilidade. Funções puras: recebem dados + "agora" e devolvem resultados.
// O MESMO contrato é implementado em SQL (public_busy / book_appointment) para o servidor
// ser a fonte de verdade; aqui ele alimenta o calendário e as validações do painel.
import { weekday, diffDays, absMin, addDays, overlaps, mergeIntervals, subtractIntervals } from './time.js';

/** Status que ocupam a agenda (pendente segura o horário até a aprovação). */
export const OCCUPYING = new Set(['pending', 'confirmed', 'in_progress', 'completed']);

// ---------------------------------------------------------------- expediente
export function workWindows(date, { weeklyHours = [], exceptions = [] }) {
  const ex = exceptions.find((e) => e.date === date);
  let day;
  if (ex && ex.closed) return [];
  if (ex && ex.open_min != null && ex.close_min != null) day = { open_min: ex.open_min, close_min: ex.close_min, breaks: ex.breaks || [] };
  else {
    const w = weeklyHours.find((x) => x.weekday === weekday(date));
    if (!w || !w.open) return [];
    day = w;
  }
  if (day.close_min <= day.open_min) return [];
  return subtractIntervals([[day.open_min, day.close_min]], (day.breaks || []).map((b) => [b.start, b.end]));
}

// ------------------------------------------------------------------ bloqueios
export function blockAppliesTo(b, date) {
  if (date < b.date_start) return false;
  const hasWd = b.weekdays && b.weekdays.length;
  const end = b.date_end ?? (hasWd ? null : b.date_start);
  if (end && date > end) return false;
  if (hasWd && !b.weekdays.includes(weekday(date))) return false;
  return true;
}
export const blockIntervals = (date, blocks = []) =>
  blocks.filter((b) => blockAppliesTo(b, date)).map((b) => [b.start_min ?? 0, b.end_min ?? 1440]);

// -------------------------------------------------------------- ocupação/busy
/** Intervalos ocupados por agendamentos (já com intervalo/buffer embutido) e bloqueios. */
export function buildBusy({ appointments = [], blocks = [], from, to, ignoreId = null, includeBlocks = true, includeAppointments = true }) {
  const byDate = {}; const counts = {};
  const push = (d, iv) => { (byDate[d] ||= []).push(iv); };
  if (includeAppointments) {
    for (const a of appointments) {
      if (!OCCUPYING.has(a.status) || a.id === ignoreId) continue;
      if (from && a.date < from) continue; if (to && a.date > to) continue;
      counts[a.date] = (counts[a.date] || 0) + 1;
      for (const iv of (a.occupancy && a.occupancy.length ? a.occupancy : [[a.start_min, a.end_min]])) push(a.date, iv);
    }
  }
  if (includeBlocks && from && to) {
    for (let d = from, i = 0; d <= to && i < 800; d = addDays(d, 1), i++) for (const iv of blockIntervals(d, blocks)) push(d, iv);
  }
  for (const d of Object.keys(byDate)) byDate[d] = mergeIntervals(byDate[d]);
  return { busy: byDate, counts };
}

// ---------------------------------------------------------------------- plano
/** Converte os itens (serviços resolvidos) em duração total e intervalos que exigem presença. */
export function planFor(items, settings = {}) {
  let t = 0; const excl = [];
  for (const it of items) {
    const sum = (it.stages || []).reduce((s, x) => s + x.minutes, 0);
    const useStages = settings.processing_stages_enabled && it.stages?.length && sum === it.duration_min;
    const stages = useStages ? it.stages : [{ minutes: it.duration_min, exclusive: true }];
    for (const st of stages) { if (st.exclusive !== false) excl.push([t, t + st.minutes]); t += st.minutes; }
  }
  const buffer = Math.max(settings.buffer_min || 0, ...items.map((i) => i.buffer_after_min || 0), 0);
  const exclusive = mergeIntervals(excl);
  if (exclusive.length) exclusive[exclusive.length - 1][1] += buffer;
  return {
    duration: t, buffer, exclusive,
    rules: items.map((i) => ({ weekdays: i.available_weekdays, from: i.available_from_min, to: i.available_to_min })),
  };
}
export const occupancyAt = (plan, start) => plan.exclusive.map(([a, b]) => [start + a, start + b]);

// --------------------------------------------------------------- slots do dia
/**
 * ctx: { settings, weeklyHours, exceptions, busy:{data:[[s,e]]}, counts:{data:n}, minServiceDuration }
 * Retorna a grade completa do dia: { start, end, available, preferred }.
 * Ocupado por cliente, bloqueado e fora do expediente têm representação idêntica (available:false).
 */
export function daySlots(date, plan, ctx, now) {
  const { settings } = ctx; const step = settings.slot_step_min || 30;
  const windows = workWindows(date, ctx); if (!windows.length || !plan.duration) return [];
  const busy = mergeIntervals(ctx.busy?.[date] ?? []);
  const free = subtractIntervals(windows, busy);
  const limit = settings.daily_limit; const dayFull = !!limit && (ctx.counts?.[date] || 0) >= limit;
  const tooFar = diffDays(date, now.date) > (settings.max_advance_days ?? 60);
  const earliest = absMin(now.date, now.min) + (settings.min_advance_hours || 0) * 60;
  const wd = weekday(date); const minDur = ctx.minServiceDuration || 0;
  const span0 = plan.exclusive[0]?.[0] ?? 0; const span1 = plan.exclusive.at(-1)?.[1] ?? plan.duration;
  const out = [];
  for (const [ws, we] of windows) {
    for (let s = ws; s < we; s += step) {
      const e = s + plan.duration;
      let ok = e <= we && !dayFull && !tooFar && date >= now.date && absMin(date, s) >= earliest;
      if (ok) ok = plan.rules.every((r) => (!r.weekdays || !r.weekdays.length || r.weekdays.includes(wd)) && (r.from == null || s >= r.from) && (r.to == null || e <= r.to));
      if (ok) ok = !occupancyAt(plan, s).some((iv) => busy.some((b) => overlaps(iv, b)));
      let preferred = false, wasteful = false;
      if (ok) {
        const seg = free.find(([fs, fe]) => s + span0 >= fs && s + span1 <= fe);
        if (seg) { const lead = s + span0 - seg[0], trail = seg[1] - (s + span1); preferred = lead === 0 || trail === 0; wasteful = (lead > 0 && lead < minDur) || (trail > 0 && trail < minDur); }
      }
      out.push({ start: s, end: e, available: ok, preferred, wasteful });
    }
  }
  if (settings.optimize_agenda && out.some((x) => x.available && !x.wasteful)) for (const x of out) if (x.wasteful) x.available = false;
  return out;
}
export const availableSlots = (date, plan, ctx, now) => daySlots(date, plan, ctx, now).filter((s) => s.available);

/** Mapa data → quantidade de horários livres (para destacar dias no calendário). */
export function availabilityMap(from, to, plan, ctx, now) {
  const map = {};
  for (let d = from, i = 0; d <= to && i < 800; d = addDays(d, 1), i++) map[d] = availableSlots(d, plan, ctx, now).length;
  return map;
}

/** Próximo horário livre a partir de uma data (prefere horários que não deixam buracos). */
export function nextAvailable(fromDate, plan, ctx, now, horizon = null) {
  const last = addDays(now.date, horizon ?? ctx.settings.max_advance_days ?? 60);
  for (let d = fromDate < now.date ? now.date : fromDate; d <= last; d = addDays(d, 1)) {
    const sl = availableSlots(d, plan, ctx, now);
    if (sl.length) { const pick = ctx.settings.optimize_agenda ? (sl.find((x) => x.preferred) || sl[0]) : sl[0]; return { date: d, start: pick.start, end: pick.end }; }
  }
  return null;
}

// ------------------------------------------------- conflitos (lado do painel)
/**
 * Verifica um possível agendamento. Conflito com outro atendimento é "hard" (não permitido);
 * bloqueio e fora do expediente são "soft" (a profissional pode forçar conscientemente).
 */
export function findConflicts({ date, start, plan, appointments, blocks, weeklyHours, exceptions, ignoreId = null }) {
  const out = [];
  const apptBusy = buildBusy({ appointments, from: date, to: date, ignoreId, includeBlocks: false }).busy[date] || [];
  const occ = occupancyAt(plan, start);
  if (occ.some((iv) => apptBusy.some((b) => overlaps(iv, b)))) out.push({ type: 'appointment', hard: true, message: 'Conflita com outro atendimento.' });
  const bl = blockIntervals(date, blocks);
  if (occ.some((iv) => bl.some((b) => overlaps(iv, b)))) out.push({ type: 'block', hard: false, message: 'Cai em um horário bloqueado.' });
  const windows = workWindows(date, { weeklyHours, exceptions });
  if (!windows.some(([s, e]) => start >= s && start + plan.duration <= e)) out.push({ type: 'outside_hours', hard: false, message: 'Fora do horário de funcionamento.' });
  return out;
}

/** Agendamentos ativos que seriam afetados por um bloqueio (nunca cancelados automaticamente). */
export function blockImpact(block, appointments) {
  const hit = [];
  for (const a of appointments) {
    if (!['pending', 'confirmed', 'in_progress'].includes(a.status)) continue;
    if (!blockAppliesTo(block, a.date)) continue;
    if (overlaps([a.start_min, a.end_min], [block.start_min ?? 0, block.end_min ?? 1440])) hit.push(a);
  }
  return hit;
}

// ------------------------------------------------- análise da agenda (otimização)
/** Lacunas livres no período, com serviços que cabem e as que não comportam nada. */
export function analyzeGaps({ from, to, ctx, services, now }) {
  const active = services.filter((s) => s.active !== false);
  const minDur = active.length ? Math.min(...active.map((s) => s.duration_min)) : 0;
  const gaps = [];
  for (let d = from < now.date ? now.date : from, i = 0; d <= to && i < 400; d = addDays(d, 1), i++) {
    const windows = workWindows(d, ctx); if (!windows.length) continue;
    let free = subtractIntervals(windows, mergeIntervals(ctx.busy?.[d] ?? []));
    if (d === now.date) free = subtractIntervals(free, [[0, now.min]]);
    for (const [s, e] of free) {
      const len = e - s; if (len <= 0) continue;
      const fits = active.filter((x) => x.duration_min <= len).map((x) => x.name);
      gaps.push({ date: d, start: s, end: e, length: len, fits, unusable: len < minDur });
    }
  }
  return { minDur, gaps, unusable: gaps.filter((g) => g.unusable), fillable: gaps.filter((g) => !g.unusable) };
}
