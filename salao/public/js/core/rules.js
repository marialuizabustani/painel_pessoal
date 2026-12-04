// Máquina de estados do atendimento e regras de cancelamento/reagendamento.
import { absMin } from './time.js';

export const STATUS = {
  pending: { label: 'Pendente', color: '#b7791f' },
  confirmed: { label: 'Confirmado', color: '#2f855a' },
  in_progress: { label: 'Em andamento', color: '#2b6cb0' },
  completed: { label: 'Concluído', color: '#5a5560' },
  canceled: { label: 'Cancelado', color: '#c53030' },
  no_show: { label: 'Cliente ausente', color: '#805ad5' },
};
const TRANSITIONS = {
  pending: ['confirmed', 'canceled'],
  confirmed: ['in_progress', 'completed', 'canceled', 'no_show', 'pending'],
  in_progress: ['completed', 'canceled'],
  completed: [],
  canceled: ['confirmed'],
  no_show: ['confirmed'],
};
export const canTransition = (from, to) => (TRANSITIONS[from] || []).includes(to);

export const hoursUntil = (appt, now) => (absMin(appt.date, appt.start_min) - absMin(now.date, now.min)) / 60;

/** Regras da política definida pela administradora (valem para o link do cliente; a admin sempre pode agir). */
export function clientCanCancel(appt, settings, now) {
  if (!['pending', 'confirmed'].includes(appt.status)) return { ok: false, reason: 'Este agendamento não pode mais ser cancelado.' };
  const h = hoursUntil(appt, now);
  if (h < 0) return { ok: false, reason: 'O horário já passou.' };
  if (h < settings.cancel_limit_hours) return { ok: false, late: true, reason: `Cancelamentos online são aceitos até ${settings.cancel_limit_hours}h antes. Fale com o salão pelo WhatsApp.` };
  return { ok: true };
}
export function clientCanReschedule(appt, settings, now) {
  if (!['pending', 'confirmed'].includes(appt.status)) return { ok: false, reason: 'Este agendamento não pode ser remarcado.' };
  const h = hoursUntil(appt, now);
  if (h < 0) return { ok: false, reason: 'O horário já passou.' };
  if (h < settings.reschedule_limit_hours) return { ok: false, reason: `Reagendamentos online são aceitos até ${settings.reschedule_limit_hours}h antes. Fale com o salão pelo WhatsApp.` };
  if ((appt.reschedule_count || 0) >= settings.reschedule_max) return { ok: false, reason: 'Limite de reagendamentos online atingido. Fale com o salão pelo WhatsApp.' };
  return { ok: true };
}
export function clientCanConfirmPresence(appt, now) {
  if (appt.status !== 'confirmed' && appt.status !== 'pending') return false;
  const h = hoursUntil(appt, now);
  return h >= 0 && h <= 72 && !appt.presence_confirmed_at;
}

export const newToken = () => {
  const b = new Uint8Array(18);
  (globalThis.crypto || {}).getRandomValues ? crypto.getRandomValues(b) : b.forEach((_, i) => { b[i] = Math.floor(Math.random() * 256); });
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
};
export const normPhone = (p) => {
  let d = String(p || '').replace(/\D/g, '');
  if (d.length >= 10 && d.length <= 11) d = '55' + d; // DDD + número -> prefixo Brasil
  return d;
};
export const validPhone = (p) => /^55\d{10,11}$/.test(normPhone(p));
