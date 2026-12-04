// Armazenamento do MODO DEMONSTRAÇÃO: tudo fica no localStorage deste navegador (sincroniza entre abas
// via BroadcastChannel). Não há segurança real aqui: serve para testar e demonstrar o fluxo completo.
// Em produção use o SupabaseStore (RLS, autenticação e validação no servidor).
import { DEFAULT_SETTINGS, DEFAULT_WEEKLY_HOURS, SERVICE_TEMPLATES } from '../core/defaults.js';
import { uuid } from '../core/rules.js';
import { nowInSalon } from '../core/time.js';
import * as B from '../core/booking.js';
import { enqueueReminders } from '../core/admin-service.js';

const KEY = 'salao:demo:v1';
export const TABLES = ['services', 'clients', 'appointments', 'payments', 'waitlist', 'notifications', 'blocks', 'exceptions', 'coupons', 'giftcards', 'feedback'];
const PRIVATE_SETTINGS = ['notification_prefs', 'messages'];

function fresh() {
  return {
    settings: structuredClone(DEFAULT_SETTINGS), weekly_hours: structuredClone(DEFAULT_WEEKLY_HOURS),
    services: SERVICE_TEMPLATES.map((s, i) => ({ id: uuid(), sort: i, created_at: new Date().toISOString(), ...structuredClone(s), active: false })), // modelos entram INATIVOS
    clients: [], appointments: [], payments: [], waitlist: [], notifications: [], blocks: [], exceptions: [], coupons: [], giftcards: [], feedback: [],
    admin_pin: null,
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
  };
  #tx(fn) { const backup = JSON.stringify(this.state); try { const r = fn(); this.save(); return r; } catch (e) { this.state = JSON.parse(backup); throw e; } }

  // ------------------------------------------------------------ admin
  auth = {
    session: async () => ({ user: { email: 'demo@local' } }),
    signIn: async () => ({ ok: true }),
    signUp: async () => ({ ok: true }),
    signOut: async () => {},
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
