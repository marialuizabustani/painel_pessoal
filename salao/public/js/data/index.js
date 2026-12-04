import { CONFIG } from '../config.js';
import { LocalStore } from './local-store.js';
export async function createStore() {
  if (CONFIG.supabaseUrl && CONFIG.supabaseKey) { const { SupabaseStore } = await import('./supabase-store.js'); return new SupabaseStore(CONFIG).init(); }
  return new LocalStore();
}
