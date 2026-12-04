import { createStore } from '../data/index.js';
import { AdminService } from '../core/admin-service.js';
import { html, raw, $, $$, toast, openModal, confirmDialog, formData, debounce } from '../ui/util.js';
import { addDays, startOfWeek, fmtMin, fmtDatePt, fmtDur, fmtDateLong, diffDays, toDate } from '../core/time.js';
import { money } from '../core/pricing.js';
import { kpis, received } from '../core/analytics.js';
import { analyzeGaps, OCCUPYING } from '../core/availability.js';
import { PERIOD_LABEL } from '../core/waitlist.js';
import { errMsg } from '../core/booking.js';
import { X, STATUS_COLORS, SOURCES, baseUrl } from './ctx.js';

const NAV = [['home', '🏠', 'Início'], ['agenda', '📅', 'Agenda'], ['clients', '👩', 'Clientes'], ['services', '✂️', 'Serviços'], ['more', '☰', 'Mais']];
const view = $('#view');

async function boot() {
  X.store = await createStore();
  if (X.store.mode === 'demo') $('#demo').classList.remove('hidden');
  const sess = await X.store.auth.session();
  if (!sess) return loginScreen();
  if (X.store.mode === 'supabase' && !(await X.store.auth.isAdmin())) return deniedScreen();
  await start();
}
// Conta de cliente (ou sem permissão): nunca entra no painel; a sessão NÃO é encerrada (continua valendo no site).
function deniedScreen() {
  $('#shell').classList.add('hidden'); const g = $('#gate'); g.classList.remove('hidden');
  g.innerHTML = html`<div class="login card col"><h1>Sem acesso ao painel</h1><p>Esta conta é de <b>cliente</b>. O painel é exclusivo da profissional.</p>
    <a class="btn block" href="index.html">Ir para minha conta de cliente</a><button class="btn ghost block" id="out">Sair</button>
    <details><summary class="small">Sou a profissional e este é o primeiro acesso</summary><p class="small muted">Só funciona se ainda não existir administradora neste salão.</p><button class="btn small" id="claim">Tornar esta conta a administradora</button></details></div>`.s;
  $('#out').onclick = async () => { await X.store.auth.signOut(); location.reload(); };
  $('#claim').onclick = async () => { try { if (await X.store.auth.claim()) return location.reload(); toast('Já existe uma administradora. Peça acesso a ela.', 'err'); } catch (e) { toast(e.message, 'err'); } };
}
function loginScreen(msg = '') {
  $('#shell').classList.add('hidden'); const g = $('#gate'); g.classList.remove('hidden');
  if (X.store.auth.demoPin) {
    const first = !X.store.auth.hasPin();
    g.innerHTML = html`<form class="login card col" id="loginForm"><h1>Painel do salão</h1><p class="muted">${first ? 'Crie um PIN para proteger o painel (modo demonstração).' : 'Digite seu PIN.'}</p>${msg ? html`<div class="notice err" role="alert">${msg}</div>` : ''}
      <label class="f">${first ? 'Novo PIN (4+ dígitos)' : 'PIN'}<input name="pin" type="password" inputmode="numeric" autocomplete="${first ? 'new-password' : 'current-password'}" required minlength="4"></label><button class="btn block">${first ? 'Criar PIN e entrar' : 'Entrar'}</button>
      <p class="small muted">Demonstração: o PIN fica só neste navegador. Em produção o painel usa login seguro do Supabase.</p><a class="small" href="index.html">← Voltar ao site</a></form>`.s;
    $('#loginForm').onsubmit = async (e) => { e.preventDefault(); try { await X.store.auth.signIn('', formData(e.target).pin); await boot(); } catch (er) { loginScreen(er.message); } };
    return;
  }
  g.innerHTML = html`<form class="login card col" id="loginForm"><h1>Painel do salão</h1><p class="muted">Acesso restrito à profissional.</p>
    ${msg ? html`<div class="notice err" role="alert">${msg}</div>` : ''}
    <label class="f">E-mail<input name="email" type="email" autocomplete="username" required></label>
    <label class="f">Senha<input name="password" type="password" autocomplete="current-password" required minlength="8"></label>
    <button class="btn block">Entrar</button>
    <button class="btn ghost block" type="button" id="signup">Primeiro acesso: criar conta da profissional</button>
    <p class="small muted">Crie a conta da profissional <b>antes</b> de divulgar o site para clientes: a primeira conta vira administradora (depois do e-mail confirmado, use "Tornar administradora" na tela de acesso negado). Clientes usam <a href="index.html">outro login</a>, sem acesso ao painel.</p></form>`.s;
  $('#loginForm').onsubmit = async (e) => { e.preventDefault(); const f = formData(e.target); try { await X.store.auth.signIn(f.email, f.password); await boot(); } catch (er) { loginScreen(er.message.includes('Invalid') ? 'E-mail ou senha incorretos.' : er.message); } };
  $('#signup').onclick = async () => { const f = formData($('#loginForm')); if (!f.email || f.password.length < 8) return toast('Informe e-mail e uma senha com 8+ caracteres.', 'err'); try { const r = await X.store.auth.signUp(f.email, f.password); if (r.needsConfirm) return loginScreen('Conta criada. Confirme o e-mail recebido e depois entre.'); await boot(); } catch (er) { loginScreen(er.message); } };
}
async function start() {
  await X.store.loadAll(); X.svc = new AdminService(X.store);
  $('#gate').classList.add('hidden'); $('#shell').classList.remove('hidden');
  X.store.subscribe(({ remote }) => { if (remote) { X.render(true); } });
  X.render = render; render();
  setInterval(() => { if (document.visibilityState === 'visible' && !document.body.classList.contains('modal-open')) X.store.refresh?.(['appointments', 'notifications', 'waitlist']).then(() => X.render(true)); }, 60000);
}
function render(keep = false) {
  const y = scrollY; const st = X.store.state.settings; $('#brand').textContent = st.salon_name || 'Painel';
  const nav = $('.tabbar'); nav.innerHTML = NAV.map(([k, ic, l]) => `<button data-act="goto" data-tab="${k}" ${X.tab === k || (k === 'more' && !NAV.some((n) => n[0] === X.tab)) ? 'aria-current="page"' : ''}><span class="ic">${ic}</span>${l}</button>`).join('');
  const unread = X.store.state.notifications.filter((n) => n.audience === 'admin' && n.status === 'unread').length;
  const b = $('#bell'); b.textContent = unread > 99 ? '99+' : unread; b.classList.toggle('hidden', !unread);
  const v = X.views[X.tab] || (() => html`<p>Em construção</p>`);
  try { view.innerHTML = v().s; } catch (e) { console.error(e); view.innerHTML = `<div class="notice err">Erro ao exibir esta tela: ${String(e.message).replace(/</g, '&lt;')}</div>`; }
  X.ui.after?.[X.tab]?.(); scrollTo(0, keep ? y : 0);
}
export const rerender = () => X.render(true);
X.rerender = rerender;
const run = async (fn, ok) => { try { const r = await fn(); if (ok) toast(ok); X.render(true); return r; } catch (e) { toast(e.code ? (X.errs[e.code] || errMsg(e)) : errMsg(e), 'err'); console.error(e); } };
X.run = run;
X.errs = { conflict: 'Conflita com outro atendimento.', soft_conflict: 'Há um aviso de horário.', duplicate_phone: 'Já existe cliente com esse telefone.', invalid_phone: 'Telefone inválido (use DDD).', invalid_transition: 'Essa mudança de status não é permitida.', invalid_amount: 'Informe um valor maior que zero.', refund_exceeds_paid: 'O reembolso não pode ser maior que o valor recebido.', needs_ack: 'Confirme o alerta antes de bloquear.' };

// ------------------------------------------------------------------ início
const apptsOn = (d) => X.store.state.appointments.filter((a) => a.date === d && OCCUPYING.has(a.status)).sort((a, b) => a.start_min - b.start_min);
X.views.home = () => {
  const S = X.store.state; const n = X.store.now(); const today = n.date; const wkStart = startOfWeek(today); const wkEnd = addDays(wkStart, 6);
  const todays = apptsOn(today); const next = S.appointments.filter((a) => ['pending', 'confirmed'].includes(a.status) && (a.date > today || (a.date === today && a.end_min > n.min))).sort((a, b) => a.date.localeCompare(b.date) || a.start_min - b.start_min)[0];
  const week = S.appointments.filter((a) => a.date >= wkStart && a.date <= wkEnd && OCCUPYING.has(a.status));
  const k = kpis({ appointments: S.appointments, from: wkStart, to: wkEnd, ctx: X.svc.ctx(wkStart, wkEnd), waitlist: S.waitlist });
  const gaps = analyzeGaps({ from: today, to: today, ctx: X.svc.ctx(today, today), services: S.services, now: n });
  const freeMin = gaps.gaps.reduce((s, g) => s + g.length, 0);
  const pend = S.appointments.filter((a) => a.status === 'pending').sort((a, b) => a.date.localeCompare(b.date));
  const recentCancel = S.appointments.filter((a) => a.status === 'canceled' && a.canceled_at && diffDays(today, a.canceled_at.slice(0, 10)) <= 7).sort((a, b) => b.canceled_at.localeCompare(a.canceled_at));
  const wl = S.waitlist.filter((w) => w.status === 'waiting'); const elig = wl.length ? X.svc.eligible() : [];
  const feats = S.settings.features || {}; const bdays = feats.birthdays ? X.svc.birthdaysSoon(7) : []; const maint = feats.maintenance ? X.svc.maintenanceDue(7) : [];
  const monthFrom = today.slice(0, 8) + '01'; const km = kpis({ appointments: S.appointments, from: monthFrom, to: addDays(monthFrom, 30), ctx: X.svc.ctx(monthFrom, addDays(monthFrom, 30)) });
  const row = (a) => html`<button class="list-item" data-act="open-appt" data-id="${a.id}"><span><b>${fmtMin(a.start_min)}</b> · ${a.client_name}<br><span class="muted small">${a.items.map((i) => i.name).join(' + ')}</span></span><span class="badge" style="background:${STATUS_COLORS[a.status]}">${statusLabel(a.status)}</span></button>`;
  return html`<h1>Olá${S.settings.professional_name ? `, ${S.settings.professional_name.split(' ')[0]}` : ''} 👋</h1><p class="muted">${fmtDateLong(today)}</p>
  <div class="grid c4 mb">
    <div class="kpi"><div class="v">${todays.length}</div><div class="l">Atendimentos hoje</div></div>
    <div class="kpi"><div class="v">${week.length}</div><div class="l">Na semana</div></div>
    <div class="kpi"><div class="v">${fmtDur(freeMin)}</div><div class="l">Livres hoje</div></div>
    <div class="kpi"><div class="v">${k.occupancy == null ? '—' : Math.round(k.occupancy * 100) + '%'}</div><div class="l">Ocupação da semana</div></div>
    <div class="kpi"><div class="v">${pend.length}</div><div class="l">Pendentes</div></div>
    <div class="kpi"><div class="v">${wl.length}</div><div class="l">Na lista de espera${elig.length ? ` (${elig.length} com vaga)` : ''}</div></div>
    <div class="kpi"><div class="v">${money(k.revenueEstimated)}</div><div class="l">Receita estimada (semana)</div></div>
    <div class="kpi"><div class="v">${money(km.revenueRealized)}</div><div class="l">Realizada no mês</div></div></div>
  <div class="grid c3 mb" style="grid-template-columns:repeat(3,1fr)">${[['new-appt', '➕', 'Novo agendamento'], ['new-block', '⛔', 'Bloquear horário'], ['goto:agenda', '📅', 'Agenda'], ['new-client', '👩', 'Cadastrar cliente'], ['goto:services', '✂️', 'Editar serviços'], ['goto:avail', '🕘', 'Horários de funcionamento']].map(([a, ic, l]) => html`<button class="short" data-act="${a.startsWith('goto:') ? 'goto' : a}" ${a.startsWith('goto:') ? raw(`data-tab="${a.slice(5)}"`) : ''}><span class="ic">${ic}</span>${l}</button>`)}</div>
  ${elig.length ? html`<div class="notice ok mb">🔔 <b>${elig.length}</b> pessoa(s) na lista de espera podem ser avisadas agora. <button class="btn small" data-act="goto" data-tab="waitlist">Ver lista</button></div>` : ''}
  ${S.notifications.some((x) => x.audience === 'client' && x.status === 'pending') ? html`<div class="notice mb">✉️ ${S.notifications.filter((x) => x.audience === 'client' && x.status === 'pending').length} mensagem(ns) para clientes aguardando envio. <button class="btn small" data-act="goto" data-tab="notif">Abrir</button></div>` : ''}
  <section class="card"><h2>Próximo atendimento</h2>${next ? html`<button class="list-item" data-act="open-appt" data-id="${next.id}"><span><b>${fmtDatePt(next.date)} às ${fmtMin(next.start_min)}</b><br>${next.client_name} · ${next.items.map((i) => i.name).join(' + ')}</span><span>›</span></button>` : html`<p class="muted">Nenhum atendimento futuro agendado.</p>`}</section>
  <section class="card"><h2>Hoje</h2>${todays.length ? todays.map(row) : html`<p class="muted">Sem atendimentos hoje.</p>`}</section>
  ${pend.length ? html`<section class="card"><h2>Solicitações pendentes</h2>${pend.map((a) => html`<div class="list-item" style="cursor:default"><span><b>${fmtDatePt(a.date)} ${fmtMin(a.start_min)}</b> · ${a.client_name}<br><span class="muted small">${a.items.map((i) => i.name).join(' + ')} · ${a.approval_required ? 'aguarda aprovação' : 'aguarda sinal'}</span></span><span class="row gap"><button class="btn small" data-act="appt-status" data-id="${a.id}" data-s="confirmed">${a.approval_required ? 'Aprovar' : 'Confirmar'}</button><button class="btn small ghost" data-act="open-appt" data-id="${a.id}">Ver</button></span></div>`)}</section>` : ''}
  ${recentCancel.length ? html`<section class="card"><h2>Cancelamentos recentes</h2>${recentCancel.slice(0, 5).map((a) => html`<button class="list-item" data-act="open-appt" data-id="${a.id}"><span>${a.client_name} · ${fmtDatePt(a.date)} ${fmtMin(a.start_min)}<br><span class="muted small">por ${a.canceled_by === 'client' ? 'cliente' : a.canceled_by === 'system' ? 'sistema' : 'você'}${a.cancel_reason ? ' · ' + a.cancel_reason : ''}</span></span><span>›</span></button>`)}</section>` : ''}
  ${bdays.length ? html`<section class="card"><h2>🎂 Aniversários (7 dias)</h2>${bdays.map((b) => html`<p>${b.client.name} · ${fmtDatePt(b.date)}${b.client.marketing_consent ? '' : html` <span class="muted small">(sem autorização para mensagens)</span>`}</p>`)}</section>` : ''}
  ${maint.length ? html`<section class="card"><h2>Hora de renovar</h2>${maint.slice(0, 5).map((m) => html`<p>${m.client.name} · ${m.service.name} <span class="muted small">(último: ${fmtDatePt(m.last)})</span></p>`)}<button class="btn small ghost" data-act="goto" data-tab="clients">Ver clientes</button></section>` : ''}
  ${!S.services.some((s) => s.active) ? html`<div class="notice mt">👉 Comece por <b>Serviços</b>: ative os serviços que você oferece e informe preços e durações. Depois confira <b>Horários</b> e <b>Configurações</b>.</div>` : ''}`;
};
export const statusLabel = (s) => ({ pending: 'Pendente', confirmed: 'Confirmado', in_progress: 'Em andamento', completed: 'Concluído', canceled: 'Cancelado', no_show: 'Ausente' }[s]);
X.statusLabel = statusLabel;

// ------------------------------------------------------- mais (menu)
X.views.more = () => html`<h1>Mais</h1><div class="grid c2">${[['avail', '🕘', 'Disponibilidade e bloqueios'], ['waitlist', '⏳', 'Lista de espera'], ['notif', '🔔', 'Notificações e mensagens'], ['finance', '💰', 'Financeiro'], ['bi', '📊', 'Indicadores'], ['settings', '⚙️', 'Configurações']].map(([k, ic, l]) => html`<button class="short" data-act="goto" data-tab="${k}"><span class="ic">${ic}</span>${l}</button>`)}</div>`;

// ---------------------------------------------------------- notificações
const ADMIN_TEXT = { new_booking: 'Novo agendamento', client_canceled: 'Cliente cancelou', client_rescheduled: 'Cliente reagendou', approval_needed: 'Solicitação aguarda aprovação', presence_confirmed: 'Cliente confirmou presença', payment_confirmed: 'Pagamento confirmado', slot_freed: 'Um horário foi liberado', waitlist_joined: 'Nova pessoa na lista de espera' };
const CLIENT_TEXT = { booking_confirmed: 'Confirmação de agendamento', booking_pending: 'Pedido em análise', booking_approved: 'Aprovação', booking_rejected: 'Recusa', reminder_24h: 'Lembrete 24h', reminder_2h: 'Lembrete 2h', presence_request: 'Confirmar presença', booking_canceled: 'Cancelamento', booking_rescheduled: 'Reagendamento', waitlist_slot: 'Vaga na lista de espera', pre_care: 'Orientações prévias', post_care: 'Cuidados pós-atendimento', birthday: 'Aniversário', maintenance: 'Renovação', satisfaction: 'Pesquisa de satisfação' };
X.CLIENT_TEXT = CLIENT_TEXT;
X.views.notif = () => {
  const S = X.store.state; const adm = S.notifications.filter((n) => n.audience === 'admin' && n.channel === 'inapp').sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 40);
  const out = S.notifications.filter((n) => n.audience === 'client').sort((a, b) => b.created_at.localeCompare(a.created_at));
  const pend = out.filter((n) => n.status === 'pending'); const hist = out.filter((n) => n.status !== 'pending').slice(0, 20);
  const api = S.settings.whatsapp_mode === 'api';
  const msg = (n) => { const d = X.svc.describeClientMessage(n, baseUrl()); return html`<div class="card"><div class="row between"><b>${CLIENT_TEXT[n.kind] || n.kind}</b><span class="chip">${n.status === 'pending' ? (api ? 'na fila do WhatsApp' : 'aguardando envio manual') : n.status === 'manual_sent' ? 'enviada manualmente' : n.status === 'sent' ? 'enviada (provedor)' : n.status === 'failed' ? 'falhou' : 'descartada'}</span></div>
    <p class="small muted">Para: ${d.client?.name || ''} ${d.phone ? '· +' + d.phone : ''}</p><p class="small" style="white-space:pre-line;background:#faf6f3;border-radius:8px;padding:8px">${d.text}</p>
    ${n.error ? html`<div class="notice err small">${n.error}</div>` : ''}
    ${n.status === 'pending' ? html`<div class="row gap wrap">${d.link ? html`<a class="btn wa small" target="_blank" rel="noopener" href="${d.link}">Abrir no WhatsApp</a>` : ''}<button class="btn small ghost" data-act="msg-sent" data-id="${n.id}">Marcar como enviada</button><button class="btn small ghost" data-act="msg-dismiss" data-id="${n.id}">Descartar</button></div>` : ''}</div>`; };
  return html`<div class="row between"><h1>Notificações</h1><button class="btn small ghost" data-act="read-all">Marcar lidas</button></div>
  <h2>Para você</h2>${adm.length ? adm.map((n) => html`<button class="list-item" data-act="open-notif" data-id="${n.id}" style="${n.status === 'unread' ? 'font-weight:700' : ''}"><span>${n.status === 'unread' ? '● ' : ''}${ADMIN_TEXT[n.kind] || n.kind}<br><span class="muted small">${notifDetail(n)} · ${new Date(n.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span></span><span>›</span></button>`) : html`<div class="empty">Nada por aqui ainda.</div>`}
  <h2 class="mt">Mensagens para clientes</h2>
  <div class="notice info small">${api ? 'Integração com a API oficial do WhatsApp Business ativada: as mensagens ficam na fila e só aparecem como "enviada" quando o provedor confirmar.' : 'A integração oficial do WhatsApp ainda não está configurada. As mensagens abaixo <b>não foram enviadas</b>: toque em "Abrir no WhatsApp" (texto já preenchido) e depois marque como enviada.'}</div>
  <div class="mt">${pend.length ? pend.map(msg) : html`<div class="empty">Nenhuma mensagem pendente.</div>`}</div>
  ${hist.length ? html`<details class="mt"><summary>Histórico recente</summary>${hist.map(msg)}</details>` : ''}`;
};
const notifDetail = (n) => { const a = n.appointment_id && X.store.state.appointments.find((x) => x.id === n.appointment_id); const w = n.waitlist_id && X.store.state.waitlist.find((x) => x.id === n.waitlist_id); return a ? `${a.client_name} · ${fmtDatePt(a.date)} ${fmtMin(a.start_min)}` : w ? w.client_name : ''; };
Object.assign(X.actions, {
  goto: (el) => { X.tab = el.dataset.tab; X.render(); },
  'open-notif': async (el) => { const n = X.store.state.notifications.find((x) => x.id === el.dataset.id); if (n.status === 'unread') await X.svc.markNotification(n.id, 'read'); if (n.appointment_id) X.actions['open-appt']({ dataset: { id: n.appointment_id } }); else if (n.waitlist_id) { X.tab = 'waitlist'; } X.render(true); },
  'read-all': () => run(async () => { for (const n of X.store.state.notifications.filter((x) => x.audience === 'admin' && x.status === 'unread')) await X.svc.markNotification(n.id, 'read'); }),
  'msg-sent': (el) => run(() => X.svc.markNotification(el.dataset.id, 'manual_sent'), 'Marcada como enviada.'),
  'msg-dismiss': (el) => run(() => X.svc.markNotification(el.dataset.id, 'dismissed')),
});

// ----------------------------------------------------------- lista de espera
X.views.waitlist = () => {
  const S = X.store.state; const elig = X.svc.eligible(); const ids = new Set(elig.map((e) => e.entry.id));
  const all = [...S.waitlist].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const names = (w) => w.service_ids.map((id) => S.services.find((s) => s.id === id)?.name || '?').join(' + ');
  const LBL = { waiting: 'aguardando', notified: 'avisada', booked: 'agendou', expired: 'expirada', canceled: 'cancelada' };
  return html`<h1>Lista de espera</h1><p class="muted">Quando um horário compatível abre, todas as elegíveis são avisadas e a vaga fica com quem concluir o agendamento primeiro (prioridade: ${S.settings.waitlist_priority === 'fifo' ? 'ordem de chegada' : 'clientes recorrentes primeiro'}).</p>
  <section class="card"><h2>Vagas disponíveis agora</h2>${elig.length ? html`${elig.map(({ entry: w, slots }) => html`<div class="list-item" style="cursor:default"><span><b>${w.client_name}</b> · ${names(w)}<br><span class="muted small">Ex.: ${slots.slice(0, 3).map((s) => `${fmtDatePt(s.date)} ${fmtMin(s.start)}`).join(' · ')}</span></span><button class="btn small" data-act="wl-notify" data-id="${w.id}">Avisar</button></div>`)}<button class="btn block mt" data-act="wl-notify-all">Avisar todas (${elig.length})</button>` : html`<div class="empty">Nenhuma entrada tem horário disponível no momento.</div>`}</section>
  <section class="card"><h2>Todas as solicitações</h2>${all.length ? all.map((w) => html`<div class="list-item" style="cursor:default"><span><b>${w.client_name}</b> <span class="chip">${LBL[w.status]}</span><br><span class="muted small">${names(w)} · ${fmtDatePt(w.date_from)}–${fmtDatePt(w.date_to)} · ${w.flexible ? 'flexível' : (w.periods || []).map((p) => PERIOD_LABEL[p]).join('/')}</span></span>${w.status === 'waiting' ? html`<button class="btn small ghost" data-act="wl-cancel" data-id="${w.id}">Remover</button>` : ''}</div>`) : html`<div class="empty">Ninguém na lista de espera.</div>`}</section>`;
};
Object.assign(X.actions, {
  'wl-notify': (el) => run(async () => { const e = X.svc.eligible().find((x) => x.entry.id === el.dataset.id); if (e) await X.svc.notifyWaitlist(e.entry.id, e.slots[0]); }, 'Mensagem criada em Notificações.'),
  'wl-notify-all': () => run(async () => { for (const e of X.svc.eligible()) await X.svc.notifyWaitlist(e.entry.id, e.slots[0]); }, 'Mensagens criadas em Notificações.'),
  'wl-cancel': (el) => run(async () => { await X.store.repo.update('waitlist', el.dataset.id, { status: 'canceled' }); await X.store.refresh?.(['waitlist']); }),
});

// ------------------------------------------------------------------ eventos
document.addEventListener('click', (e) => { const el = e.target.closest('[data-act]'); if (el && X.actions[el.dataset.act] && !el.closest('.modal')) X.actions[el.dataset.act](el, e); });
X.bindModal = (m) => m.el.addEventListener('click', (e) => { const el = e.target.closest('[data-act]'); if (el && X.actions[el.dataset.act]) X.actions[el.dataset.act](el, e, m); });

await Promise.all([import('./agenda.js'), import('./people.js'), import('./config.js'), import('./bi.js')]);
boot().catch((e) => { $('#gate').innerHTML = `<div class="notice err">Não foi possível carregar o painel.<br><small>${String(e.message).replace(/</g, '&lt;')}</small></div>`; console.error(e); });
