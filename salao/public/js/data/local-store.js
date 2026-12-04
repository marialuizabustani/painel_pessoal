// Armazenamento do MODO DEMONSTRAÇÃO: tudo fica no localStorage deste navegador (sincroniza entre abas
// via BroadcastChannel). Não há segurança real aqui: serve para testar e demonstrar o fluxo completo.
// Em produção use o SupabaseStore (RLS, autenticação e validação no servidor).
import { DEFAULT_SETTINGS, DEFAULT_WEEKLY_HOURS, SERVICE_TEMPLATES } from '../core/defaults.js';
import { uuid, normPhone, validPhone, SalonError } from '../core/rules.js';
import { nowInSalon } from '../core/time.js';
import * as B from '../core/booking.js';
import { enqueueReminders } from '../core/admin-service.js';

const KEY = 'salao:demo:v1';
export const TABLES = ['services', 'clients', 'appointments', 'payments', 'waitlist', 'notifications', 'blocks', 'exceptions', 'coupons', 'giftcards', 'feedback'];
const sha = async (t) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const PRIVATE_SETTINGS = ['notification_prefs', 'messages'];

function fresh() {
  return {
    settings: structuredClone(DEFAULT_SETTINGS), weekly_hours: structuredClone(DEFAULT_WEEKLY_HOURS),
    services: SERVICE_TEMPLATES.map((s, i) => ({ id: uuid(), sort: i, created_at: new Date().toISOString(), ...structuredClone(s), active: false })), // modelos entram INATIVOS
    clients: [], appointments: [], payments: [], waitlist: [], notifications: [], blocks: [], exceptions: [], coupons: [], giftcards: [], feedback: [],
    admin_pin: null, accounts: [],
  };
}

export class LocalStore {
  mode = 'demo';
  constructor() {
    this.listeners = new Set();
    try { this.state = JSON.parse(localStorage.getItem(KEY)) || fresh(); } catch { this.state = fresh(); }
    for (const [k, v] of Object.entries(fresh())) if (!(k in this.state)) this.state[k] = v;
    if (!localStorage.getItem(KEY)) localStorage.setItem(KEY, JSON.stringify(this.state));
    this.ch = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('salao-demo') : null;
    if (this.ch) this.ch.onmessage = () => { this.state = JSON.parse(localStorage.getItem(KEY)); this.emit(true); };
    window.addEventListener('storage', (e) => { if (e.key === KEY) { this.state = JSON.parse(e.newValue); this.emit(true); } });
  }
  save() { localStorage.setItem(KEY, JSON.stringify(this.state)); this.ch?.postMessage('x'); this.emit(); }
  emit(remote = false) { for (const l of this.listeners) l({ remote }); }
  subscribe(cb) { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  now() { return nowInSalon(); }
  reset() { this.state = fresh(); this.save(); }

  // ------------------------------------------------------------ público
  pub = {
    getConfig: async () => {
      B.expireHolds(this.state, this.now());
      const st = Object.fromEntries(Object.entries(this.state.settings).filter(([k]) => !PRIVATE_SETTINGS.includes(k)));
      return { settings: st, services: this.state.services.filter((s) => s.active).sort((a, b) => a.sort - b.sort), weekly_hours: this.state.weekly_hours, exceptions: this.state.exceptions.map(({ note, ...e }) => e), server_now: this.now() };
    },
    getBusy: async (from, to) => { B.expireHolds(this.state, this.now()); const c = B.ctxFromState(this.state, from, to); return { busy: c.busy, counts: c.counts }; },
    book: async (p) => this.#tx(() => B.book(this.state, p, this.now())),
    getBooking: async (token) => { const r = B.getBooking(this.state, token, this.now()); this.save(); return r; },
    act: async (token, action, p) => this.#tx(() => B.clientAction(this.state, token, action, p, this.now())),
    joinWaitlist: async (p) => this.#tx(() => B.joinWaitlist(this.state, p)),
    subscribe: (cb) => this.subscribe(cb),
    uploadReference: async (file) => file, // no demo a imagem já vem como data URL
    // Conta opcional da cliente (DEMO: sem verificação de e-mail e senha só com hash; em produção vale o Supabase Auth)
    account: {
      session: async () => { const e = sessionStorage.getItem('salao:demo:acct'); return e ? { email: e } : null; },
      signUp: async ({ email, password, name, phone }) => {
        email = String(email).trim().toLowerCase(); if (!/^\S+@\S+\.\S+$/.test(email)) throw new SalonError('invalid_email'); if (String(password).length < 8) throw new SalonError('weak_password');
        if (this.state.accounts.some((a) => a.email === email)) throw new SalonError('email_in_use');
        if (String(name || '').trim().length < 3) throw new SalonError('invalid_name'); if (!validPhone(phone)) throw new SalonError('invalid_phone');
        const ph = normPhone(phone); let cl = this.state.clients.find((c) => (c.email || '').toLowerCase() === email && !c.user_id);
        if (!cl) { if (this.state.clients.some((c) => c.phone === ph)) throw new SalonError('phone_in_use'); cl = { id: uuid(), name: name.trim(), phone: ph, email, birthday: null, preferences: '', hair_history: '', products: '', formulas: '', private_notes: '', photos: [], marketing_consent: false, consent_at: null, created_at: new Date().toISOString() }; this.state.clients.push(cl); }
        cl.user_id = email; this.state.accounts.push({ email, hash: await sha(password) }); this.save(); sessionStorage.setItem('salao:demo:acct', email); return { needsConfirm: false };
      },
      signIn: async (email, password) => { email = String(email).trim().toLowerCase(); const a = this.state.accounts.find((x) => x.email === email); if (!a || a.hash !== (await sha(password))) throw new SalonError('bad_credentials'); sessionStorage.setItem('salao:demo:acct', email); },
      signOut: async () => sessionStorage.removeItem('salao:demo:acct'),
      profile: async () => { const e = sessionStorage.getItem('salao:demo:acct'); const c = this.state.clients.find((x) => x.user_id === e); return c ? { name: c.name, phone: c.phone, email: c.email } : null; },
      bookings: async () => { const e = sessionStorage.getItem('salao:demo:acct'); const c = this.state.clients.find((x) => x.user_id === e); return c ? this.state.appointments.filter((a) => a.client_id === c.id).sort((a, b) => b.date.localeCompare(a.date) || b.start_min - a.start_min).map((a) => B.publicView(a, this.state)) : []; },
      role: async () => (sessionStorage.getItem('salao:demo:admin') ? 'admin' : sessionStorage.getItem('salao:demo:acct') ? 'client' : 'anon'),
    },
  };
  #tx(fn) { const backup = JSON.stringify(this.state); try { const r = fn(); this.save(); return r; } catch (e) { this.state = JSON.parse(backup); throw e; } }

  // ------------------------------------------------------------ admin
  auth = {
    // DEMO: PIN da profissional (guardado só como hash neste navegador). Em produção: Supabase Auth + salon_admins.
    demoPin: true,
    hasPin: () => !!this.state.admin_pin,
    session: async () => (sessionStorage.getItem('salao:demo:admin') ? { user: { email: 'demo@local' } } : null),
    signIn: async (_e, pin) => { if (!this.state.admin_pin) { if (String(pin).length < 4) throw new Error('Use um PIN de pelo menos 4 dígitos.'); this.state.admin_pin = await sha(pin); this.save(); } else if (this.state.admin_pin !== (await sha(pin))) throw new Error('PIN incorreto.'); sessionStorage.setItem('salao:demo:admin', '1'); return { ok: true }; },
    signUp: async () => ({ ok: true }),
    signOut: async () => sessionStorage.removeItem('salao:demo:admin'),
    claim: async () => true,
  };
  async loadAll() { B.expireHolds(this.state, this.now()); enqueueReminders(this.state, this.now()); this.save(); return this.state; }
  repo = {
    insert: async (table, row) => { const r = { id: uuid(), created_at: new Date().toISOString(), ...structuredClone(row) }; this.state[table].push(r); this.save(); return r; },
    update: async (table, id, patch, key = 'id') => { const r = this.state[table].find((x) => x[key] === id); if (!r) throw new Error('not_found'); Object.assign(r, structuredClone(patch)); if ('updated_at' in r) r.updated_at = new Date().toISOString(); this.save(); return r; },
    remove: async (table, id, key = 'id') => { this.state[table] = this.state[table].filter((x) => x[key] !== id); this.save(); },
    upsert: async (table, row, key) => { const i = this.state[table].findIndex((x) => x[key] === row[key]); if (i >= 0) Object.assign(this.state[table][i], structuredClone(row)); else this.state[table].push(structuredClone(row)); this.save(); },
    saveSettings: async (patch) => { Object.assign(this.state.settings, structuredClone(patch)); this.save(); },
    saveWeekly: async (rows) => { this.state.weekly_hours = structuredClone(rows); this.save(); },
    // ações que o servidor faria (reutilizam as regras de booking.js)
    mutate: async (fn) => { const r = this.#tx(() => fn(this.state)); return r; },
  };
  async uploadMedia(file) { return file; }
}
