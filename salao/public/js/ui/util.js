export class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (v) => (v instanceof Raw ? v.s : Array.isArray(v) ? v.map(fmt).join('') : v == null || v === false ? '' : esc(v));
/** Template tag com escape automático (XSS-safe); use raw() ou html`` aninhado para HTML confiável. */
export const html = (strings, ...vals) => new Raw(strings.reduce((out, s, i) => out + s + (i < vals.length ? fmt(vals[i]) : ''), ''));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function toast(msg, kind = 'ok') {
  let box = $('#toasts'); if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.append(box); }
  const t = document.createElement('div'); t.className = `toast ${kind}`; t.textContent = msg; box.append(t); setTimeout(() => t.remove(), kind === 'err' ? 6000 : 3500);
}

/** Modal / bottom-sheet. Retorna { el, close }. */
export function openModal(content, { title = '', onClose, wide = false } = {}) {
  const el = document.createElement('div'); el.className = 'modal';
  el.innerHTML = `<div class="sheet ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><header><h2>${esc(title)}</h2><button class="icon-btn" data-close aria-label="Fechar">✕</button></header><div class="sheet-body"></div></div>`;
  $('.sheet-body', el).innerHTML = content instanceof Raw ? content.s : String(content);
  const prev = document.activeElement;
  const close = () => { el.remove(); document.body.classList.remove('modal-open'); onClose?.(); prev?.focus?.(); };
  el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('[data-close]')) close(); });
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  document.body.append(el); document.body.classList.add('modal-open');
  ($('input,select,textarea,button:not([data-close])', el) || $('.sheet', el)).focus?.();
  return { el, close, body: $('.sheet-body', el) };
}
export const confirmDialog = (msg, { ok = 'Confirmar', danger = false } = {}) => new Promise((res) => {
  const m = openModal(html`<p>${msg}</p><div class="row end gap"><button class="btn ghost" data-no>Voltar</button><button class="btn ${danger ? 'danger' : ''}" data-yes>${ok}</button></div>`, { title: 'Confirmar', onClose: () => res(false) });
  $('[data-yes]', m.el).onclick = () => { res(true); m.el.remove(); document.body.classList.remove('modal-open'); };
  $('[data-no]', m.el).onclick = () => m.close();
});

export function formData(form) {
  const o = {}; for (const el of form.elements) { if (!el.name) continue; if (el.type === 'checkbox') o[el.name] = el.checked; else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; } else o[el.name] = el.value; } return o;
}
export function download(name, content, type = 'text/csv;charset=utf-8') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([content], { type })); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
/** Redimensiona e comprime a imagem (data URL JPEG) antes de enviar. */
export function resizeImage(file, max = 1200, quality = 0.8) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return reject(new Error('Formato não suportado (use JPG, PNG ou WebP).'));
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => { const k = Math.min(1, max / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); resolve(c.toDataURL('image/jpeg', quality)); };
    img.onerror = () => reject(new Error('Não foi possível ler a imagem.')); img.src = url;
  });
}
export const debounce = (fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const maskPhone = (v) => { const d = v.replace(/\D/g, '').replace(/^55(?=\d{10,})/, '').slice(0, 11); if (d.length <= 2) return d; if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`; if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`; return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`; };
