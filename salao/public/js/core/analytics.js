// Indicadores. Tudo é calculado a partir de dados reais; sem dados -> null (a UI mostra estado vazio).
import { addDays, diffDays, weekday, toDate, fmtDate, monthOf } from './time.js';
import { workWindows, OCCUPYING } from './availability.js';

const sum = (a) => a.reduce((s, x) => s + x, 0);
const r2 = (n) => Math.round(n * 100) / 100;
export const received = (a) => sum((a.payments || []).filter((p) => p.status === 'confirmed' && p.kind !== 'refund').map((p) => p.amount)) - sum((a.payments || []).filter((p) => p.status === 'confirmed' && p.kind === 'refund').map((p) => p.amount));

/** Receita "realizada": o que foi efetivamente recebido (pagamentos confirmados) em atendimentos concluídos. */
export const realized = (a) => (a.status === 'completed' ? (a.final_total ?? received(a)) : 0);
export const estimated = (a) => (OCCUPYING.has(a.status) ? (a.estimated_total || 0) : 0);

export function inRange(list, from, to, key = 'date') { return list.filter((x) => x[key] >= from && x[key] <= to); }

export function openMinutes(from, to, ctx) {
  let m = 0; for (let d = from, i = 0; d <= to && i < 800; d = addDays(d, 1), i++) m += sum(workWindows(d, ctx).map(([s, e]) => e - s)); return m;
}

export function kpis({ appointments, from, to, ctx, waitlist = [], services = [] }) {
  const inR = inRange(appointments, from, to);
  const done = inR.filter((a) => a.status === 'completed');
  const canceled = inR.filter((a) => a.status === 'canceled');
  const noShow = inR.filter((a) => a.status === 'no_show');
  const booked = inR.filter((a) => OCCUPYING.has(a.status) || a.status === 'no_show');
  const bookedMin = sum(booked.filter((a) => a.status !== 'no_show').map((a) => a.duration_min));
  const avail = openMinutes(from, to, ctx);
  const rev = sum(done.map(realized));
  const decided = inR.filter((a) => a.status !== 'pending').length;
  const clientVisits = {};
  for (const a of appointments.filter((x) => x.status === 'completed')) (clientVisits[a.client_id] ||= []).push(a.date);
  const clientsInRange = [...new Set(done.map((a) => a.client_id))];
  const returning = clientsInRange.filter((c) => (clientVisits[c] || []).some((d) => d < from) || (clientVisits[c] || []).filter((d) => d >= from && d <= to).length > 1).length;
  const intervals = [];
  for (const dates of Object.values(clientVisits)) { const s = [...dates].sort(); for (let i = 1; i < s.length; i++) intervals.push(diffDays(s[i], s[i - 1])); }
  const wl = waitlist.filter((w) => w.created_at && w.created_at.slice(0, 10) >= from && w.created_at.slice(0, 10) <= to);
  const sources = {}; for (const a of inR) sources[a.source] = (sources[a.source] || 0) + 1;
  const hasData = inR.length > 0;
  return {
    hasData, count: done.length, bookedCount: booked.length,
    revenueRealized: r2(rev), revenueEstimated: r2(sum(booked.map(estimated))),
    avgTicket: done.length ? r2(rev / done.length) : null,
    occupancy: avail ? Math.min(1, bookedMin / avail) : null,
    cancelRate: decided ? canceled.length / decided : null,
    noShowRate: decided ? noShow.length / decided : null,
    returnRate: clientsInRange.length ? returning / clientsInRange.length : null,
    avgVisitInterval: intervals.length ? Math.round(sum(intervals) / intervals.length) : null,
    revenuePerHour: done.length ? r2(rev / (sum(done.map((a) => a.duration_min)) / 60)) : null,
    unusedHours: avail ? Math.max(0, Math.round(((avail - bookedMin) / 60) * 10) / 10) : null,
    bySource: sources,
    waitlist: wl.length ? { total: wl.length, converted: wl.filter((w) => w.status === 'booked').length, rate: wl.filter((w) => w.status === 'booked').length / wl.length } : null,
  };
}

/** Série de receita por dia/semana/mês/ano (agrupamento). */
export function revenueSeries({ appointments, from, to, group = 'day' }) {
  const keyOf = (d) => group === 'day' ? d : group === 'month' ? monthOf(d) : group === 'year' ? d.slice(0, 4) : addDays(d, -weekday(d));
  const m = new Map();
  for (const a of inRange(appointments, from, to).filter((x) => x.status === 'completed')) { const k = keyOf(a.date); const cur = m.get(k) || { key: k, realized: 0, count: 0 }; cur.realized += realized(a); cur.count++; m.set(k, cur); }
  for (const a of inRange(appointments, from, to).filter((x) => OCCUPYING.has(x.status))) { const k = keyOf(a.date); const cur = m.get(k) || { key: k, realized: 0, count: 0 }; cur.estimated = (cur.estimated || 0) + estimated(a); m.set(k, cur); }
  return [...m.values()].sort((a, b) => a.key.localeCompare(b.key)).map((x) => ({ ...x, realized: r2(x.realized), estimated: r2(x.estimated || 0) }));
}

export function serviceRanking({ appointments, from, to }) {
  const m = new Map();
  for (const a of inRange(appointments, from, to).filter((x) => x.status === 'completed' || OCCUPYING.has(x.status))) {
    const share = (a.items || []).length || 1;
    for (const it of a.items || []) {
      const cur = m.get(it.name) || { name: it.name, count: 0, revenue: 0, minutes: 0 };
      cur.count++; cur.minutes += it.duration_min;
      cur.revenue += a.status === 'completed' && a.final_total != null ? (a.final_total / share) : (it.price || 0);
      m.set(it.name, cur);
    }
  }
  return [...m.values()].map((x) => ({ ...x, revenue: r2(x.revenue), perHour: x.minutes ? r2(x.revenue / (x.minutes / 60)) : null }));
}

/** Mapa de calor: dia da semana × hora, com a fração ocupada da capacidade. */
export function heatmap({ appointments, from, to, ctx }) {
  const cells = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ booked: 0, capacity: 0 })));
  for (let d = from, i = 0; d <= to && i < 800; d = addDays(d, 1), i++) {
    const wd = weekday(d);
    for (const [s, e] of workWindows(d, ctx)) for (let h = Math.floor(s / 60); h < Math.ceil(e / 60); h++) cells[wd][h].capacity += Math.min(e, (h + 1) * 60) - Math.max(s, h * 60);
  }
  for (const a of inRange(appointments, from, to).filter((x) => OCCUPYING.has(x.status))) {
    const wd = weekday(a.date);
    for (let h = Math.floor(a.start_min / 60); h < Math.ceil(a.end_min / 60) && h < 24; h++) cells[wd][h].booked += Math.min(a.end_min, (h + 1) * 60) - Math.max(a.start_min, h * 60);
  }
  const hours = cells.flatMap((r, wd) => r.map((c, h) => ({ wd, h, ...c }))).filter((c) => c.capacity > 0);
  return { cells, hasData: hours.some((c) => c.booked > 0), hours };
}
export function demandBy({ appointments, from, to }) {
  const byWd = Array(7).fill(0), byHour = Array(24).fill(0);
  for (const a of inRange(appointments, from, to).filter((x) => OCCUPYING.has(x.status))) { byWd[weekday(a.date)]++; byHour[Math.floor(a.start_min / 60)]++; }
  return { byWd, byHour, total: sum(byWd) };
}

export function previousPeriod(from, to) { const n = diffDays(to, from) + 1; return { from: addDays(from, -n), to: addDays(from, -1) }; }
export const delta = (cur, prev) => (prev ? (cur - prev) / prev : null);

export function toCsv(rows, columns) {
  const q = (v) => { v = v ?? ''; v = String(v); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[",;\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v; };
  return '﻿' + [columns.map((c) => q(c.label)).join(';'), ...rows.map((r) => columns.map((c) => q(typeof c.get === 'function' ? c.get(r) : r[c.key])).join(';'))].join('\r\n');
}
