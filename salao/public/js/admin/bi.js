import { html, raw, $, download } from '../ui/util.js';
import { addDays, diffDays, fmtDateBr, fmtMin, WD_SHORT, WEEKDAYS, MONTHS } from '../core/time.js';
import { money } from '../core/pricing.js';
import { kpis, revenueSeries, serviceRanking, heatmap, demandBy, previousPeriod, delta, toCsv, realized } from '../core/analytics.js';
import { X, SOURCES } from './ctx.js';

const S = () => X.store.state;
const bi = (X.bi = { preset: '30d', from: null, to: null, group: 'day', compare: true, rank: 'revenue' });
function range() {
  const t = X.store.now().date;
  if (bi.preset === 'custom' && bi.from && bi.to) return { from: bi.from, to: bi.to };
  if (bi.preset === '7d') return { from: addDays(t, -6), to: t }; if (bi.preset === 'month') return { from: t.slice(0, 8) + '01', to: t }; if (bi.preset === 'year') return { from: t.slice(0, 5) + '01-01', to: t };
  return { from: addDays(t, -29), to: t };
}
const pct = (v) => (v == null ? '—' : Math.round(v * 100) + '%');
const dlt = (cur, prev, inv = false) => { const d = delta(cur, prev); if (d == null || !bi.compare) return ''; const good = inv ? d < 0 : d > 0; return html`<div class="d ${d === 0 ? '' : good ? 'up' : 'down'}">${d > 0 ? '▲' : d < 0 ? '▼' : '='} ${Math.abs(Math.round(d * 100))}% vs período anterior</div>`; };
const dlp = (cur, prev) => (cur == null || prev == null || !bi.compare ? '' : html`<div class="d ${cur === prev ? '' : 'up'}" style="color:var(--muted)">antes: ${pct(prev)}</div>`);
const kpi = (v, l, d = '') => html`<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div>${d}</div>`;

function barChart(rows, { w = 640, h = 190, label = (r) => r.key, tip }) {
  const max = Math.max(1, ...rows.map((r) => Math.max(r.realized, r.estimated))); const bw = Math.max(3, Math.min(34, (w - 40) / rows.length - 3)); const step = (w - 40) / rows.length;
  const every = Math.ceil(rows.length / 10);
  return html`<svg class="chart" viewBox="0 0 ${w} ${h + 28}" width="100%" role="img" aria-label="Gráfico de receita por período">
    ${[0, 0.5, 1].map((f) => html`<line x1="36" x2="${w}" y1="${h - f * (h - 10)}" y2="${h - f * (h - 10)}" stroke="#eadfd9"/><text x="0" y="${h - f * (h - 10) + 4}">${Math.round(max * f)}</text>`)}
    ${rows.map((r, i) => { const x = 40 + i * step; const hr = (r.realized / max) * (h - 10), he = (r.estimated / max) * (h - 10); return html`<g><rect class="bar2" x="${x}" y="${h - he}" width="${bw}" height="${he}" rx="2"><title>${tip(r)}</title></rect><rect class="bar" x="${x + bw * 0.25}" y="${h - hr}" width="${bw * 0.5}" height="${hr}" rx="2"><title>${tip(r)}</title></rect>${i % every === 0 ? html`<text x="${x}" y="${h + 16}">${label(r)}</text>` : ''}</g>`; })}</svg>
    <div class="legend"><span><i style="background:color-mix(in srgb,var(--accent) 30%,#fff)"></i>Estimada</span><span><i style="background:var(--accent)"></i>Realizada</span></div>`;
}
const hbars = (rows, fmt, max = Math.max(1, ...rows.map((r) => r.v))) => rows.map((r) => html`<div class="bar-row"><span>${r.l}</span><div class="track"><div class="fill" style="width:${(r.v / max) * 100}%"></div></div><span class="num">${fmt(r.v)}</span></div>`);

X.views.bi = () => {
  const { from, to } = range(); const A = S().appointments; const ctx = X.svc.ctx(from, to); const prev = previousPeriod(from, to); const pctx = X.svc.ctx(prev.from, prev.to);
  const k = kpis({ appointments: A, from, to, ctx, waitlist: S().waitlist }); const p = bi.compare ? kpis({ appointments: A, from: prev.from, to: prev.to, ctx: pctx, waitlist: S().waitlist }) : {};
  const days = diffDays(to, from) + 1; const group = bi.group === 'day' && days > 62 ? 'week' : bi.group;
  const series = revenueSeries({ appointments: A, from, to, group }); const rank = serviceRanking({ appointments: A, from, to }); const hm = heatmap({ appointments: A, from, to, ctx }); const dm = demandBy({ appointments: A, from, to });
  const controls = html`<div class="row gap wrap mb"><div class="seg" role="group" aria-label="Período">${[['7d', '7 dias'], ['30d', '30 dias'], ['month', 'Mês'], ['year', 'Ano'], ['custom', 'Outro']].map(([v, l]) => html`<button data-act="bi-preset" data-v="${v}" aria-pressed="${bi.preset === v}">${l}</button>`)}</div>
    ${bi.preset === 'custom' ? html`<input type="date" id="biFrom" value="${from}" style="width:auto"><input type="date" id="biTo" value="${to}" style="width:auto">` : ''}
    <label class="check" style="align-items:center"><input type="checkbox" id="biCmp" ${bi.compare ? 'checked' : ''}>Comparar com período anterior</label></div>`;
  if (!k.hasData) return html`<h1>Indicadores</h1>${controls}<div class="empty"><h2>Ainda não há dados neste período</h2><p>Os indicadores aparecem automaticamente conforme os agendamentos acontecem. Nada aqui é de exemplo: tudo é calculado a partir da sua agenda real.</p></div>`;
  const hrs = hm.hours.length ? [Math.min(...hm.hours.map((c) => c.h)), Math.max(...hm.hours.map((c) => c.h))] : [8, 18]; const cols = hrs[1] - hrs[0] + 1;
  const maxOcc = 1;
  return html`<div class="row between"><h1>Indicadores</h1><details style="position:relative"><summary class="btn ghost small">⬇ Exportar CSV</summary><div class="card col" style="position:absolute;right:0;z-index:5;width:220px"><button class="btn small ghost" data-act="csv-appts">Agendamentos</button><button class="btn small ghost" data-act="csv-services">Serviços</button><button class="btn small ghost" data-act="csv-clients">Clientes</button></div></details></div>${controls}
  <p class="small muted">${fmtDateBr(from)} a ${fmtDateBr(to)}${bi.compare ? ` · comparando com ${fmtDateBr(prev.from)} a ${fmtDateBr(prev.to)}` : ''}</p>
  <div class="grid c4 mb">
    ${kpi(money(k.revenueRealized), 'Receita realizada', dlt(k.revenueRealized, p.revenueRealized))}${kpi(money(k.revenueEstimated), 'Receita estimada', dlt(k.revenueEstimated, p.revenueEstimated))}
    ${kpi(k.avgTicket == null ? '—' : money(k.avgTicket), 'Ticket médio', k.avgTicket != null ? dlt(k.avgTicket, p.avgTicket) : '')}${kpi(k.count, 'Atendimentos concluídos', dlt(k.count, p.count))}
    ${kpi(pct(k.occupancy), 'Taxa de ocupação', dlp(k.occupancy, p.occupancy))}${kpi(pct(k.cancelRate), 'Cancelamentos', dlp(k.cancelRate, p.cancelRate))}
    ${kpi(pct(k.noShowRate), 'Não comparecimento', dlp(k.noShowRate, p.noShowRate))}${kpi(pct(k.returnRate), 'Retorno de clientes', dlp(k.returnRate, p.returnRate))}
    ${kpi(k.avgVisitInterval == null ? '—' : k.avgVisitInterval + ' dias', 'Frequência média de visitas')}${kpi(k.revenuePerHour == null ? '—' : money(k.revenuePerHour), 'Receita por hora de atendimento')}
    ${kpi(k.unusedHours == null ? '—' : k.unusedHours + ' h', 'Horas disponíveis não utilizadas')}${kpi(k.waitlist ? pct(k.waitlist.rate) : '—', 'Lista de espera → agendamento', k.waitlist ? html`<div class="d" style="color:var(--muted)">${k.waitlist.converted} de ${k.waitlist.total}</div>` : html`<div class="d" style="color:var(--muted)">sem entradas</div>`)}</div>
  <section class="card"><div class="row between wrap gap"><h2>Receita</h2><div class="seg" role="group" aria-label="Agrupar">${[['day', 'Dia'], ['week', 'Semana'], ['month', 'Mês'], ['year', 'Ano']].map(([v, l]) => html`<button data-act="bi-group" data-v="${v}" aria-pressed="${group === v}">${l}</button>`)}</div></div>${series.length ? barChart(series, { label: (r) => (group === 'month' ? MONTHS[Number(r.key.slice(5)) - 1].slice(0, 3) : group === 'year' ? r.key : r.key.slice(8) + '/' + r.key.slice(5, 7)), tip: (r) => `${r.key}: realizada ${money(r.realized)} · estimada ${money(r.estimated)} · ${r.count} atend.` }) : html`<div class="empty">Sem receita no período.</div>`}</section>
  <section class="card"><div class="row between wrap gap"><h2>Serviços</h2><div class="seg" role="group" aria-label="Ordenar serviços">${[['revenue', 'Receita'], ['count', 'Pedidos'], ['perHour', 'R$/hora']].map(([v, l]) => html`<button data-act="bi-rank" data-v="${v}" aria-pressed="${bi.rank === v}">${l}</button>`)}</div></div>${rank.length ? hbars([...rank].sort((a, b) => (b[bi.rank] ?? 0) - (a[bi.rank] ?? 0)).slice(0, 10).map((r) => ({ l: r.name, v: r[bi.rank] ?? 0 })), bi.rank === 'count' ? (v) => v : money) : html`<div class="empty">Sem serviços no período.</div>`}</section>
  <section class="card"><h2>Mapa de calor da agenda</h2><p class="small muted">Fração do tempo de funcionamento ocupada em cada dia da semana e hora.</p>${hm.hasData ? html`<div class="heat" style="grid-template-columns:34px repeat(${cols},1fr)"><span></span>${Array.from({ length: cols }, (_, i) => html`<span class="center muted">${hrs[0] + i}h</span>`)}${[1, 2, 3, 4, 5, 6, 0].map((wd) => html`<span class="muted" style="align-self:center">${WD_SHORT[wd]}</span>${Array.from({ length: cols }, (_, i) => { const c = hm.cells[wd][hrs[0] + i]; const f = c.capacity ? Math.min(1, c.booked / c.capacity) : null; return html`<div class="c" style="background:${f == null ? '#f6f1ee' : `color-mix(in srgb,var(--accent) ${Math.round(8 + f * 92)}%,#fff)`};${f != null && f < 0.5 ? 'color:#5a4a50' : ''}" title="${WEEKDAYS[wd]} ${hrs[0] + i}h: ${f == null ? 'fechado' : Math.round(f * 100) + '% ocupado'}">${f == null || f === 0 ? "" : Math.round(f * 100)}</div>`; })}`)}</div><div class="legend mt"><span><i style="background:#f6f1ee"></i>fechado</span><span><i style="background:color-mix(in srgb,var(--accent) 12%,#fff)"></i>vazio</span><span><i style="background:var(--accent)"></i>cheio</span></div>` : html`<div class="empty">Sem ocupação no período.</div>`}</section>
  <div class="grid c2 stack"><section class="card"><h2>Dias de maior demanda</h2>${hbars([1, 2, 3, 4, 5, 6, 0].map((wd) => ({ l: WEEKDAYS[wd].split('-')[0], v: dm.byWd[wd] })), (v) => v)}</section>
  <section class="card"><h2>Horários de maior demanda</h2>${hbars(dm.byHour.map((v, h) => ({ l: `${h}h`, v })).filter((x) => x.v || (x.l.slice(0, -1) >= hrs[0] && x.l.slice(0, -1) <= hrs[1])), (v) => v)}</section></div>
  <section class="card"><h2>Origem dos agendamentos</h2>${hbars(Object.entries(k.bySource).sort((a, b) => b[1] - a[1]).map(([s, v]) => ({ l: SOURCES[s] || s, v })), (v) => v)}</section>`;
};
Object.assign(X.actions, {
  'bi-preset': (el) => { bi.preset = el.dataset.v; X.render(true); }, 'bi-group': (el) => { bi.group = el.dataset.v; X.render(true); }, 'bi-rank': (el) => { bi.rank = el.dataset.v; X.render(true); },
  'csv-appts': () => { const { from, to } = range(); const rows = S().appointments.filter((a) => a.date >= from && a.date <= to).sort((a, b) => a.date.localeCompare(b.date) || a.start_min - b.start_min); download(`agendamentos_${from}_${to}.csv`, toCsv(rows, [{ label: 'Data', get: (a) => fmtDateBr(a.date) }, { label: 'Início', get: (a) => fmtMin(a.start_min) }, { label: 'Fim', get: (a) => fmtMin(a.end_min) }, { label: 'Cliente', key: 'client_name' }, { label: 'Serviços', get: (a) => a.items.map((i) => i.name).join(' + ') }, { label: 'Status', get: (a) => X.statusLabel(a.status) }, { label: 'Origem', get: (a) => SOURCES[a.source] || a.source }, { label: 'Estimado', get: (a) => a.estimated_total.toFixed(2).replace('.', ',') }, { label: 'Cobrado', get: (a) => (a.final_total ?? '').toString().replace('.', ',') }, { label: 'Pagamento', key: 'payment_status' }])); },
  'csv-services': () => { const { from, to } = range(); download(`servicos_${from}_${to}.csv`, toCsv(serviceRanking({ appointments: S().appointments, from, to }), [{ label: 'Serviço', key: 'name' }, { label: 'Pedidos', key: 'count' }, { label: 'Receita', get: (r) => r.revenue.toFixed(2).replace('.', ',') }, { label: 'Minutos', key: 'minutes' }, { label: 'Receita por hora', get: (r) => (r.perHour ?? '').toString().replace('.', ',') }])); },
  'csv-clients': () => download('clientes.csv', toCsv(S().clients, [{ label: 'Nome', key: 'name' }, { label: 'Telefone', key: 'phone' }, { label: 'E-mail', key: 'email' }, { label: 'Aniversário', get: (c) => fmtDateBr(c.birthday) }, { label: 'Aceita promoções', get: (c) => (c.marketing_consent ? 'sim' : 'não') }, { label: 'Visitas', get: (c) => X.svc.clientStats(c.id).visits }, { label: 'Última visita', get: (c) => fmtDateBr(X.svc.clientStats(c.id).lastVisit) }])),
});
document.addEventListener('change', (e) => { if (e.target.id === 'biCmp') { bi.compare = e.target.checked; X.render(true); } if (e.target.id === 'biFrom') { bi.from = e.target.value; X.render(true); } if (e.target.id === 'biTo') { bi.to = e.target.value; X.render(true); } });
