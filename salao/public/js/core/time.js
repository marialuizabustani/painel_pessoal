// Utilidades de tempo. O salão tem um único fuso; datas são 'AAAA-MM-DD' e horários
// são minutos desde 00:00 (inteiros). Isso elimina bugs de fuso/horário de verão.
export const TZ = 'America/Sao_Paulo';
export const pad = (n) => String(n).padStart(2, '0');
export const fmtMin = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
export const parseMin = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + (m || 0); };
export const toDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d, 12)); };
export const fmtDate = (dt) => dt.toISOString().slice(0, 10);
export const addDays = (s, n) => { const d = toDate(s); d.setUTCDate(d.getUTCDate() + n); return fmtDate(d); };
export const weekday = (s) => toDate(s).getUTCDay();
export const diffDays = (a, b) => Math.round((toDate(a) - toDate(b)) / 864e5);
export const absMin = (date, min) => diffDays(date, '2000-01-01') * 1440 + min;
export const addMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`; };
export const monthOf = (s) => s.slice(0, 7);
export const daysInMonth = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
export const startOfWeek = (s) => addDays(s, -weekday(s)); // domingo
export const WEEKDAYS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
export const WD_SHORT = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
export const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const fmtDatePt = (s) => { const d = toDate(s); return `${WD_SHORT[d.getUTCDay()]}, ${pad(d.getUTCDate())} de ${MONTHS[d.getUTCMonth()].slice(0, 3)}`; };
export const fmtDateLong = (s) => { const d = toDate(s); return `${WEEKDAYS[d.getUTCDay()]}, ${d.getUTCDate()} de ${MONTHS[d.getUTCMonth()]} de ${d.getUTCFullYear()}`; };
export const fmtDateBr = (s) => s ? s.split('-').reverse().join('/') : '';
export const fmtDur = (m) => { const h = Math.floor(m / 60), r = m % 60; return h ? (r ? `${h}h${pad(r)}` : `${h}h`) : `${r} min`; };

/** "Agora" no fuso do salão: { date, min }. */
export function nowInSalon(date = new Date(), tz = TZ) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}

// ---- intervalos [inicio, fim) em minutos -------------------------------------
export const overlaps = (a, b) => a[0] < b[1] && b[0] < a[1];
export function mergeIntervals(list) {
  const s = list.filter((x) => x[1] > x[0]).map((x) => [x[0], x[1]]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const iv of s) { const l = out[out.length - 1]; if (l && iv[0] <= l[1]) l[1] = Math.max(l[1], iv[1]); else out.push(iv); }
  return out;
}
export function subtractIntervals(base, cut) {
  const c = mergeIntervals(cut); const out = [];
  for (const [s0, e0] of base) {
    let s = s0;
    for (const [cs, ce] of c) { if (ce <= s || cs >= e0) continue; if (cs > s) out.push([s, cs]); s = Math.max(s, ce); }
    if (s < e0) out.push([s, e0]);
  }
  return out;
}
