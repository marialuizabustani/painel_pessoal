// Mensagens: renderização de modelos, links wa.me (alternativa manual) e arquivo .ics.
import { fmtMin, fmtDateLong, fmtDur, pad } from './time.js';
import { money, totals } from './pricing.js';
import { normPhone } from './rules.js';

export const render = (tpl, vars) => String(tpl || '').replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] ?? ''));

export function waLink(phone, text) {
  const p = normPhone(phone);
  return `https://wa.me/${p}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

export function messageVars({ settings, appt, client, baseUrl, extra = {} }) {
  const t = appt ? totals(appt.items || []) : null;
  return {
    cliente: (client?.name || appt?.client_name || '').split(' ')[0],
    salao: settings.salon_name,
    endereco: settings.address,
    servicos: appt ? (appt.items || []).map((i) => i.name + (i.variant_label ? ` (${i.variant_label})` : '')).join(' + ') : '',
    data: appt ? fmtDateLong(appt.date) : '',
    hora: appt ? fmtMin(appt.start_min) : '',
    duracao: appt ? fmtDur(appt.duration_min) : '',
    valor: appt ? (t.hasUnknownPrice ? 'a combinar' : money(appt.estimated_total)) : '',
    link: appt?.manage_token ? `${baseUrl}?r=${appt.manage_token}` : baseUrl,
    agendar: baseUrl,
    orientacoes: appt ? (appt.items || []).map((i) => i.prep_notes).filter(Boolean).join(' ') : '',
    ...extra,
  };
}

/** Texto final de uma notificação do cliente (kind -> modelo editável pela profissional). */
export function renderKind(kind, ctx) {
  const tpl = ctx.settings.messages?.[kind];
  return tpl ? render(tpl, messageVars(ctx)) : '';
}

const ics = (d, min) => `${d.replaceAll('-', '')}T${pad(Math.floor(min / 60))}${pad(min % 60)}00`;
const esc = (s) => String(s).replace(/[\;,]/g, (m) => '\\' + m).replace(/\n/g, '\\n');
export function icsFor(appt, settings) {
  const title = `${settings.salon_name}: ${(appt.items || []).map((i) => i.name).join(' + ')}`;
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Salao Agenda//PT-BR', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
    `UID:${appt.id}@salao-agenda`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
    `DTSTART;TZID=${settings.timezone}:${ics(appt.date, appt.start_min)}`, `DTEND;TZID=${settings.timezone}:${ics(appt.date, appt.start_min + appt.duration_min)}`,
    `SUMMARY:${esc(title)}`, `LOCATION:${esc(settings.address || '')}`, 'BEGIN:VALARM', 'TRIGGER:-PT2H', 'ACTION:DISPLAY', 'DESCRIPTION:Lembrete de atendimento', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}
export function googleCalendarUrl(appt, settings) {
  const q = new URLSearchParams({ action: 'TEMPLATE', text: `${settings.salon_name}: ${(appt.items || []).map((i) => i.name).join(' + ')}`, dates: `${ics(appt.date, appt.start_min)}/${ics(appt.date, appt.start_min + appt.duration_min)}`, ctz: settings.timezone, location: settings.address || '' });
  return `https://calendar.google.com/calendar/render?${q}`;
}
