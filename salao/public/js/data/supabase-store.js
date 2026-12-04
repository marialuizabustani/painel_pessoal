// Armazenamento de PRODUÇÃO: Supabase (Postgres + RLS + Auth + Realtime + Storage).
// O público só chama RPCs (salon_*); a cabeleireira lê/escreve as tabelas via RLS após login.
import { nowInSalon } from '../core/time.js';
import { uuid } from '../core/rules.js';

const SDK = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
const T = (t) => `salon_${t}`;
const ALL = ['services', 'clients', 'appointments', 'payments', 'waitlist', 'notifications', 'blocks', 'exceptions', 'coupons', 'giftcards', 'feedback'];
const ORDER = { appointments: 'date', blocks: 'date_start', services: 'sort', notifications: 'created_at', exceptions: 'date' };
const fail = (error) => { if (error) { const e = new Error(error.message); e.code = error.message; throw e; } };

export class SupabaseStore {
  mode = 'supabase';
  constructor(cfg) { this.cfg = cfg; this.state = null; this.listeners = new Set(); }
  async init() {
    const { createClient } = await import(SDK);
    this.sb = createClient(this.cfg.supabaseUrl, this.cfg.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true } });
    return this;
  }
  now() { return nowInSalon(); }
  subscribe(cb) { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  #emit(remote = true) { for (const l of this.listeners) l({ remote }); }
  async #rpc(fn, args) { const { data, error } = await this.sb.rpc(fn, args); fail(error); return data; }

  // ------------------------------------------------------------ público
  pub = {
    getConfig: () => this.#rpc('salon_public_config'),
    getBusy: (from, to) => this.#rpc('salon_public_busy', { p_from: from, p_to: to }),
    book: (p) => this.#rpc('salon_book', { p }),
    getBooking: (token) => this.#rpc('salon_get_booking', { p_token: token }),
    act: (token, action, p = {}) => this.#rpc('salon_client_action', { p_token: token, p_action: action, p }),
    joinWaitlist: (p) => this.#rpc('salon_join_waitlist', { p }),
    subscribe: (cb) => {
      // Aviso de mudança sem dados pessoais; o navegador então recarrega os horários ocupados.
      const ch = this.sb.channel('salon-agenda').on('broadcast', { event: 'changed' }, () => cb({ remote: true })).subscribe();
      return () => this.sb.removeChannel(ch);
    },
    account: {
      session: async () => (await this.sb.auth.getSession()).data.session,
      signUp: async ({ email, password, name, phone }) => { const { data, error } = await this.sb.auth.signUp({ email, password, options: { data: { name, phone } } }); fail(error); return { needsConfirm: !data.session }; },
      signIn: async (email, password) => { const { error } = await this.sb.auth.signInWithPassword({ email, password }); fail(error); },
      signOut: async () => { await this.sb.auth.signOut(); },
      profile: () => this.#rpc('salon_link_account', { p_name: null, p_phone: null }),
      bookings: () => this.#rpc('salon_my_bookings'),
      role: () => this.#rpc('salon_my_role'),
    },
    uploadReference: async (dataUrl) => {
      const blob = await (await fetch(dataUrl)).blob(); const path = `incoming/${uuid()}.jpg`;
      const { error } = await this.sb.storage.from('salon-refs').upload(path, blob, { contentType: blob.type || 'image/jpeg' }); fail(error); return path;
    },
  };

  // ------------------------------------------------------------ admin
  auth = {
    session: async () => (await this.sb.auth.getSession()).data.session,
    signIn: async (email, password) => { const { error } = await this.sb.auth.signInWithPassword({ email, password }); fail(error); return { ok: true }; },
    signUp: async (email, password) => { const { data, error } = await this.sb.auth.signUp({ email, password }); fail(error); return { ok: true, needsConfirm: !data.session }; },
    signOut: async () => { await this.sb.auth.signOut(); },
    claim: async () => this.#rpc('salon_claim_admin'),
    isAdmin: async () => this.#rpc('salon_is_admin'),
  };
  async #fetch(t) {
    let q = this.sb.from(T(t)).select('*'); if (ORDER[t]) q = q.order(ORDER[t], { ascending: t !== 'notifications' });
    const { data, error } = await q.limit(5000); fail(error); return data;
  }
  async loadAll() {
    const [settings, weekly, ...rest] = await Promise.all([this.sb.from(T('settings')).select('*').eq('id', 1).single(), this.sb.from(T('weekly_hours')).select('*').order('weekday'), ...ALL.map((t) => this.#fetch(t))]);
    fail(settings.error); fail(weekly.error);
    this.state = { settings: settings.data, weekly_hours: weekly.data, ...Object.fromEntries(ALL.map((t, i) => [t, rest[i]])) };
    await this.sb.rpc('salon_enqueue_reminders'); // idempotente; em produção o pg_cron também chama
    this.#watch();
    return this.state;
  }
  async refresh(tables) {
    await Promise.all(tables.map(async (t) => { if (t === 'settings') { const r = await this.sb.from(T('settings')).select('*').eq('id', 1).single(); fail(r.error); this.state.settings = r.data; } else this.state[t] = await this.#fetch(t); }));
    this.#emit(false);
  }
  #watch() {
    if (this.watching) return; this.watching = true; let timer;
    const reload = () => { clearTimeout(timer); timer = setTimeout(async () => { await this.refresh(['appointments', 'blocks', 'notifications', 'waitlist', 'clients']); this.#emit(true); }, 400); };
    this.sb.channel('salon-admin').on('postgres_changes', { event: '*', schema: 'public', table: T('appointments') }, reload).on('postgres_changes', { event: '*', schema: 'public', table: T('notifications') }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: T('waitlist') }, reload).on('postgres_changes', { event: '*', schema: 'public', table: T('blocks') }, reload).subscribe();
  }
  repo = {
    insert: async (t, row) => { const { data, error } = await this.sb.from(T(t)).insert(row).select().single(); fail(error); return data; },
    update: async (t, id, patch, key = 'id') => { const { data, error } = await this.sb.from(T(t)).update(patch).eq(key, id).select().single(); fail(error); return data; },
    remove: async (t, id, key = 'id') => { const { error } = await this.sb.from(T(t)).delete().eq(key, id); fail(error); },
    upsert: async (t, row, key) => { const { error } = await this.sb.from(T(t)).upsert(row, { onConflict: key }); fail(error); },
    saveSettings: async (patch) => { const { error } = await this.sb.from(T('settings')).update(patch).eq('id', 1); fail(error); await this.refresh(['settings']); },
    saveWeekly: async (rows) => { const { error } = await this.sb.from(T('weekly_hours')).upsert(rows, { onConflict: 'weekday' }); fail(error); this.state.weekly_hours = rows; },
  };
  async uploadMedia(dataUrl) {
    const blob = await (await fetch(dataUrl)).blob(); const path = `${uuid()}.jpg`;
    const { error } = await this.sb.storage.from('salon-media').upload(path, blob, { contentType: 'image/jpeg' }); fail(error);
    return this.sb.storage.from('salon-media').getPublicUrl(path).data.publicUrl;
  }
}
