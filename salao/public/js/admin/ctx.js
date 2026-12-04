// Contexto compartilhado entre os módulos do painel.
import { openModal } from '../ui/util.js';
export const X = {
  store: null, svc: null, tab: 'home', sub: null, views: {}, actions: {}, ui: {},
  render() {}, // substituído pelo app
  modal(content, opts) { const m = openModal(content, opts); X.bindModal(m); return m; },
};
export const STATUS_COLORS = { pending: '#b7791f', confirmed: '#2f855a', in_progress: '#2b6cb0', completed: '#5a5560', canceled: '#c53030', no_show: '#805ad5' };
export const SOURCES = { online: 'Link online', instagram: 'Instagram', whatsapp: 'WhatsApp', phone: 'Telefone', in_person: 'Presencial', admin: 'Painel' };
export const baseUrl = () => `${location.origin}${location.pathname.replace(/[^/]*$/, '')}index.html`;
