#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Gera relatorio.html a partir de resultados/ e figuras/ (rode antes analise_microcredito.py)."""
import base64
import html
import json
from pathlib import Path

import pandas as pd

B = Path(__file__).resolve().parent
R = json.load(open(B / "resultados/resumo.json", encoding="utf-8"))
res = pd.read_csv(B / "resultados/resultados_itt.csv")
idx = pd.read_csv(B / "resultados/indices_familia.csv")
tot = pd.read_csv(B / "resultados/tot_2sls.csv")
rob = pd.read_csv(B / "resultados/robustez_atrito.csv")
bal = pd.read_csv(B / "resultados/balanceamento.csv")
desc = pd.read_csv(B / "resultados/descritivas.csv")
inter = pd.read_csv(B / "resultados/heterogeneidade_interacoes.csv")
het = pd.read_csv(B / "resultados/heterogeneidade_subgrupos.csv")
mde = pd.read_csv(B / "resultados/mde.csv")
aus = pd.read_csv(B / "resultados/ausentes.csv", index_col=0)
code = (B / "analise_microcredito.py").read_text(encoding="utf-8")

A = R["adesao_atrito"]
L = R["log_validacao"]
J = R["balanceamento_conjunto"]
D = {r["lower_window"]: r for r in R["desenho"]}
rr = res.set_index("var")
ii = idx.set_index("familia")


def img(n):
    return "data:image/png;base64," + base64.b64encode((B / "figuras" / n).read_bytes()).decode()


def f(x, d=2, pct=False, sign=False):
    if pd.isna(x):
        return "—"
    if pct:
        return (f"{x:+.{d}%}" if sign else f"{x:.{d}%}").replace(".", ",")
    s = f"{x:+,.{d}f}" if sign else f"{x:,.{d}f}"
    return s.replace(",", "X").replace(".", ",").replace("X", ".")


def n(x):
    return f(x, 0)


def pv(p):
    if pd.isna(p):
        return "—"
    return "<0,001" if p < 0.001 else f(p, 3)


def pill(p_holm, p):
    if p_holm < 0.05:
        return '<span class="pill sig">Significativo (Holm)</span>'
    if p < 0.05:
        return '<span class="pill marg">p &lt; 0,05 só sem correção</span>'
    if p < 0.10:
        return '<span class="pill weak">Indício fraco (p &lt; 0,10)</span>'
    return '<span class="pill ns">Não significativo</span>'


def money_or(v, x, d=2):
    return f(x, 0) if v.endswith("_w") and v not in ("n_emprestimos_w", "n_ativos_comprados_w", "divida_renda_w") else f(x, d)


# ---------------- tabelas
def tab_resultados(sub):
    rows = []
    fam = None
    for _, r in sub.iterrows():
        if r["familia"] != fam:
            fam = r["familia"]
            rows.append(f'<tr class="fam"><td colspan="11">{html.escape(fam)}</td></tr>')
        v = r["var"]
        rows.append(
            "<tr>"
            f'<td class="l">{html.escape(r["rotulo"])}<div class="sub">{pill(r["p_holm"], r["p"])}</div></td>'
            f"<td>{int(r['n'])}</td><td>{money_or(v, r['media_A'])}</td><td>{money_or(v, r['media_B'])}</td>"
            f"<td><b>{money_or(v, r['itt'], 3)}</b></td><td>[{money_or(v, r['ic_inf'], 3)}; {money_or(v, r['ic_sup'], 3)}]</td>"
            f"<td>{pv(r['p'])}</td><td>{pv(r['p_perm'])}</td><td>{pv(r['p_holm'])}</td><td>{pv(r['p_bh_global'])}</td>"
            f"<td>{f(r['d_cohen'], 2, sign=True)}</td></tr>")
    return ('<div class="tw"><table class="num"><thead><tr><th class="l">Resultado</th><th>n</th><th>Média A</th><th>Média B</th>'
            "<th>ITT (B−A)</th><th>IC 95%</th><th>p (EP robusto)</th><th>p (permutação)</th><th>p Holm (família)</th>"
            "<th>q BH (global)</th><th>d</th></tr></thead><tbody>" + "".join(rows) + "</tbody></table></div>")


prim = res[res["familia"] != "Vulnerabilidade financeira"]
sec = res[res["familia"] == "Vulnerabilidade financeira"]

bal_e = bal[bal.amostra == "experimental"].set_index("var")
bal_r = bal[bal.amostra == "respondentes"].set_index("var")
bal_rows = "".join(
    f'<tr><td class="l">{html.escape(r["rotulo"])}</td><td>{f(r["media_A"])}</td><td>{f(r["media_B"])}</td>'
    f'<td>{f(r["dif_ajust"], 3, sign=True)}</td><td>{pv(r["p"])}</td><td>{f(r["dif_padron"], 3, sign=True)}</td>'
    f'<td>{f(bal_r.loc[v, "dif_ajust"], 3, sign=True)}</td><td>{pv(bal_r.loc[v, "p"])}</td></tr>'
    for v, r in bal_e.iterrows())

dw = desc.pivot_table(index=["var", "rotulo", "familia"], columns="grupo", values=["n", "media", "dp", "mediana", "ausentes"], aggfunc="first")
order = {v: i for i, v in enumerate(res["var"])}
dw = dw.reset_index().sort_values("var", key=lambda s: s.map(order))
desc_rows = "".join(
    f'<tr><td class="l">{html.escape(r[("rotulo", "")])}</td>'
    f'<td>{int(r[("n", "A")])}</td><td>{money_or(r[("var", "")], r[("media", "A")])}</td><td>{money_or(r[("var", "")], r[("dp", "A")])}</td><td>{money_or(r[("var", "")], r[("mediana", "A")])}</td>'
    f'<td>{int(r[("n", "B")])}</td><td>{money_or(r[("var", "")], r[("media", "B")])}</td><td>{money_or(r[("var", "")], r[("dp", "B")])}</td><td>{money_or(r[("var", "")], r[("mediana", "B")])}</td>'
    f'<td>{f(aus.loc[r[("var", "")], "prop_ausente"], 1, pct=True)}</td></tr>'
    for _, r in dw.iterrows())

idx_rows = "".join(
    f'<tr><td class="l">{html.escape(fam)}</td><td>{int(r["n"])}</td><td><b>{f(r["itt"], 3, sign=True)}</b></td>'
    f'<td>[{f(r["ic_inf"], 3)}; {f(r["ic_sup"], 3)}]</td><td>{pv(r["p"])}</td><td>{pv(r["p_perm"])}</td><td>{pv(r["p_holm_indices"])}</td></tr>'
    for fam, r in ii.iterrows())

tsel = ["tem_divida", "divida_formal", "n_emprestimos_w", "divida_total_w", "n_negocios", "ajudantes", "lucro_w", "renda_dom_w", "seguro_outro", "satisf_vida"]
tt = tot.set_index("var")
tot_rows = "".join(
    f'<tr><td class="l">{html.escape(tt.loc[v, "rotulo"])}</td><td>{money_or(v, rr.loc[v, "itt"], 3)}</td><td><b>{money_or(v, tt.loc[v, "tot"], 3)}</b></td>'
    f'<td>[{money_or(v, tt.loc[v, "ic_inf"], 3)}; {money_or(v, tt.loc[v, "ic_sup"], 3)}]</td><td>{pv(tt.loc[v, "p"])}</td></tr>' for v in tsel)

rb = rob.set_index("var")
rob_rows = "".join(
    f'<tr><td class="l">{html.escape(rb.loc[v, "rotulo"])}</td><td>{money_or(v, rr.loc[v, "itt"], 3)}</td><td>{money_or(v, rr.loc[v, "itt_cov"], 3)}</td><td>{pv(rr.loc[v, "p_cov"])}</td>'
    f'<td>{money_or(v, rb.loc[v, "itt_ipw"], 3)}</td><td>{pv(rb.loc[v, "p_ipw"])}</td>'
    f'<td>[{money_or(v, rb.loc[v, "lim_inf"], 3)}; {money_or(v, rb.loc[v, "lim_sup"], 3)}]</td></tr>' for v in tsel)

segn = {"female": "Mulher (vs. homem)", "renda_alta": "Fluxo de caixa acima da mediana", "college": "Ensino superior completo",
        "lower_window": "Janela de maior risco (escore ≤45)"}
int_rows = "".join(
    f'<tr><td class="l">{segn[r["segmento"]]}</td><td class="l">{html.escape(r["rotulo"])}</td><td>{f(r["interacao"], 3, sign=True)}</td>'
    f'<td>{f(r["ep"], 3)}</td><td>{pv(r["p_interacao"])}</td><td>{pv(r["p_bh"])}</td></tr>' for _, r in inter.iterrows())

hh = het.set_index(["subgrupo", "var"])


def h(sub, v, k="itt", d=0):
    return f(hh.loc[(sub, v), k], d, sign=(k == "itt"))


md = mde.set_index("var")

dic_rows = "".join(
    f'<tr><td class="l"><code>{v}</code></td><td class="l">{html.escape(lab)}</td><td class="l">{fam}</td><td class="l">{tp}</td></tr>'
    for v, lab, fam, tp in [
        ("css_loandecision", "Decisão de crédito sorteada: 1 = aprovado (B), 0 = rejeitado (A)", "Desenho", "binária"),
        ("lower_window", "Estrato de randomização: 1 = janela inferior (escore ≤45, P(aprov.)≈0,60); 0 = superior (46-64, ≈0,85)", "Desenho", "binária"),
        ("branch, app_month, app_year", "Agência e mês/ano da solicitação (efeitos fixos)", "Desenho", "categóricas"),
        ("sample", "1 = respondeu ao seguimento; 0 = não respondeu ou agência GMA", "Desenho", "binária"),
        ("mbxz_granted", "Empréstimo registrado no sistema do banco (adesão efetiva)", "Adesão", "binária derivada"),
        ("css_creditscorefinal, female, age, married, edhi …", "Covariáveis de linha de base do formulário de crédito", "Linha de base", "mistas"),
        ("loans_any_wmis_dum_m / _before_m / _numb_m", "Empréstimo em aberto, saldo devedor e nº de empréstimos (inclui registros do banco)", "Crédito", "bin. / contínua / contagem"),
        ("loans_form_wmis_dum_m, loans_inform_dum_m", "Dívida formal / informal em aberto", "Crédito", "binárias"),
        ("fu_business_description_k, fu_helpers", "Nº de negócios; nº de ajudantes", "Empreendedorismo", "contagens"),
        ("fu_profit_k, fu_gross_sales_k, fu_inventory_k", "Lucro, vendas e estoque (soma dos negócios, PHP/mês)", "Empreendedorismo", "contínuas"),
        ("fu_last_result_visit = 7", "Respondente encontrado, negócio encerrado", "Empreendedorismo", "binária"),
        ("fu_hh_total_inc, fu_hh_food_costs, fu_hh_food_comp", "Renda domiciliar mensal; gasto alimentar; qualidade da alimentação (1-5)", "Renda e consumo", "contínuas / ordinal"),
        ("fu_asset_pur_num_*, fu_savings", "Bens comprados no último ano; possui poupança", "Investimento", "contagem / binária"),
        ("fu_hh_h_ins_ph, fu_hh_*_ins, fu_theor_loan_fr_fam", "Seguro-saúde; outros seguros; acesso a empréstimo de família/amigos", "Gestão de risco", "binárias"),
        ("fu_happiness_*, fu_optimism_*, fu_worry, fu_ladder_*", "Satisfação com a vida, otimismo (LOT-R), preocupação, estresse, escada social", "Bem-estar", "ordinais / binária"),
        ("fu_hh_spending, fu_dum_loan_use_pay_loans", "Gastos maiores que a renda; uso de empréstimo para pagar outra dívida", "Vulnerabilidade", "binárias"),
    ])

ext_rows = "".join(
    f'<tr><td class="l">{k}</td><td>{v["n"]}</td><td>{f(v["p50"], 0)}</td><td>{f(v["p99"], 0)}</td><td>{f(v["max"], 0)}</td><td>{v["n_acima_p99"]}</td><td>{v["n_negativos"]}</td></tr>'
    for k, v in L["extremos"].items())

# ---------------- números citados no texto
fd, nb, nd, dt = rr.loc["divida_formal"], rr.loc["n_emprestimos_w"], rr.loc["divida_total_w"], rr.loc["tem_divida"]
lu, re_, ne, aj, so = rr.loc["lucro_w"], rr.loc["renda_dom_w"], rr.loc["n_negocios"], rr.loc["ajudantes"], rr.loc["seguro_outro"]
ge, dr = rr.loc["gasto_excede_renda"], rr.loc["divida_renda_w"]
nA = D[0]["A_controle"] + D[1]["A_controle"]
nB = D[0]["B_tratamento"] + D[1]["B_tratamento"]
ic = inter.set_index(["segmento", "var"])

TITLE = "Microcrédito em Teste"
page = f"""<title>{TITLE}</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:ital,wght@0,400;0,500;0,600;1,400&family=IBM+Plex+Serif:wght@500;600&family=IBM+Plex+Mono:wght@400;500&display=swap">
<style>
/* Layout: coluna de leitura de relatório técnico (~72ch), tabelas largas com rolagem própria, figuras em "pranchas" claras */
:root {{
  --bg: #f6f7f9; --paper: #ffffff; --ink: #18202b; --ink-2: #4f5b6b; --rule: #dde2e9;
  --accent: #1f5fae; --ctrl: #257de0; --trt: #f47230; --code-bg: #eef1f5;
  --sig-bg: #e3f1e6; --sig-fg: #1c6b2e; --marg-bg: #fdf1dc; --marg-fg: #8a5a00; --ns-bg: #eceff3; --ns-fg: #4f5b6b;
  --f-display: "IBM Plex Serif", Georgia, "Times New Roman", serif;
  --f-body: "IBM Plex Sans", system-ui, -apple-system, "Segoe UI", sans-serif;
  --f-mono: "IBM Plex Mono", ui-monospace, "SFMono-Regular", Menlo, monospace;
}}
@media (prefers-color-scheme: dark) {{ :root:not([data-theme="light"]) {{
  --bg: #12161c; --paper: #1a2029; --ink: #e8ecf1; --ink-2: #a4afbd; --rule: #2d3643;
  --accent: #7fb2f0; --ctrl: #338ced; --trt: #e76624; --code-bg: #212833;
  --sig-bg: #18361f; --sig-fg: #8fd6a0; --marg-bg: #3a2c10; --marg-fg: #f0c46a; --ns-bg: #262e39; --ns-fg: #a4afbd; color-scheme: dark; }} }}
:root[data-theme="dark"] {{
  --bg: #12161c; --paper: #1a2029; --ink: #e8ecf1; --ink-2: #a4afbd; --rule: #2d3643;
  --accent: #7fb2f0; --ctrl: #338ced; --trt: #e76624; --code-bg: #212833;
  --sig-bg: #18361f; --sig-fg: #8fd6a0; --marg-bg: #3a2c10; --marg-fg: #f0c46a; --ns-bg: #262e39; --ns-fg: #a4afbd; color-scheme: dark; }}
* {{ box-sizing: border-box; }}
body {{ background: var(--bg); color: var(--ink); font: 400 16px/1.62 var(--f-body); }}
.wrap {{ max-width: 980px; margin: 0 auto; padding-block: 40px 80px;
  padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); }}
header.top {{ display: grid; gap: 14px; padding-bottom: 28px; border-bottom: 1px solid var(--rule); }}
.eyebrow {{ font: 500 12px/1.4 var(--f-mono); letter-spacing: .08em; text-transform: uppercase; color: var(--ink-2); }}
h1 {{ font: 600 clamp(30px, 5vw, 44px)/1.1 var(--f-display); margin: 0; text-wrap: balance; }}
.lede {{ font-size: 18px; color: var(--ink-2); max-width: 68ch; margin: 0; }}
.meta {{ display: flex; flex-wrap: wrap; gap: 8px 22px; font: 400 13px/1.5 var(--f-mono); color: var(--ink-2); }}
.key {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 1px; background: var(--rule);
  border: 1px solid var(--rule); border-radius: 8px; overflow: hidden; margin-top: 28px; }}
.key div {{ background: var(--paper); padding: 16px 18px; display: grid; gap: 4px; align-content: start; }}
.key b {{ font: 600 26px/1.1 var(--f-display); font-variant-numeric: tabular-nums; }}
.key span {{ font-size: 13.5px; color: var(--ink-2); }}
nav.toc {{ margin: 32px 0 8px; font-size: 14px; columns: 2 260px; column-gap: 32px; }}
nav.toc a {{ color: var(--ink); text-decoration: none; display: block; padding: 3px 0; border-bottom: 1px dotted var(--rule); }}
nav.toc a:hover, nav.toc a:focus-visible {{ color: var(--accent); }}
nav.toc .n {{ font-family: var(--f-mono); color: var(--ink-2); display: inline-block; width: 2.2em; }}
section {{ padding-top: 44px; }}
h2 {{ font: 600 26px/1.2 var(--f-display); margin: 0 0 14px; display: flex; gap: 12px; align-items: baseline; text-wrap: balance; }}
h2 .n {{ font: 500 14px var(--f-mono); color: var(--ink-2); }}
h3 {{ font: 600 17px/1.35 var(--f-body); margin: 26px 0 8px; }}
p, li {{ max-width: 72ch; }}
a {{ color: var(--accent); }}
code {{ font: 400 .88em var(--f-mono); background: var(--code-bg); padding: 1px 5px; border-radius: 4px; }}
.tw {{ overflow-x: auto; margin: 14px 0 6px; border: 1px solid var(--rule); border-radius: 8px; background: var(--paper); }}
table {{ border-collapse: collapse; width: 100%; font-size: 13.5px; }}
th, td {{ padding: 7px 10px; border-bottom: 1px solid var(--rule); text-align: right; vertical-align: top; }}
th {{ font: 500 11.5px/1.3 var(--f-mono); letter-spacing: .03em; text-transform: uppercase; color: var(--ink-2); background: var(--paper); position: sticky; top: 0; }}
td {{ font-variant-numeric: tabular-nums; white-space: nowrap; }}
td.l, th.l {{ text-align: left; white-space: normal; min-width: 180px; }}
tr.fam td {{ text-align: left; font: 600 12px var(--f-mono); letter-spacing: .05em; text-transform: uppercase; color: var(--accent); background: var(--bg); }}
tbody tr:last-child td {{ border-bottom: 0; }}
.sub {{ margin-top: 3px; }}
.pill {{ display: inline-block; font: 500 11px/1.6 var(--f-body); padding: 0 8px; border-radius: 99px; }}
.pill.sig {{ background: var(--sig-bg); color: var(--sig-fg); }}
.pill.marg, .pill.weak {{ background: var(--marg-bg); color: var(--marg-fg); }}
.pill.ns {{ background: var(--ns-bg); color: var(--ns-fg); }}
.note {{ font-size: 13.5px; color: var(--ink-2); }}
figure {{ margin: 18px 0; }}
figure .plate {{ background: #ffffff; border: 1px solid var(--rule); border-radius: 8px; padding: 10px; overflow-x: auto; }}
figure img {{ display: block; width: 100%; height: auto; min-width: 560px; }}
figcaption {{ font-size: 13.5px; color: var(--ink-2); margin-top: 8px; max-width: 80ch; }}
.formula {{ font: 400 14.5px/1.7 var(--f-mono); background: var(--paper); border: 1px solid var(--rule); border-left: 3px solid var(--accent);
  padding: 12px 16px; border-radius: 6px; overflow-x: auto; white-space: pre; margin: 10px 0; }}
.callout {{ background: var(--paper); border: 1px solid var(--rule); border-radius: 8px; padding: 16px 20px; margin: 18px 0; }}
.callout h3 {{ margin-top: 0; }}
.legend {{ display: flex; gap: 18px; flex-wrap: wrap; font-size: 13.5px; color: var(--ink-2); }}
.sw {{ display: inline-block; width: 12px; height: 12px; border-radius: 3px; vertical-align: -1px; margin-right: 6px; }}
details {{ margin-top: 14px; border: 1px solid var(--rule); border-radius: 8px; background: var(--paper); }}
summary {{ cursor: pointer; padding: 12px 16px; font-weight: 500; }}
summary:focus-visible {{ outline: 2px solid var(--accent); outline-offset: 2px; }}
pre.code {{ margin: 0; padding: 16px; overflow-x: auto; font: 400 12.5px/1.55 var(--f-mono); background: var(--code-bg); border-top: 1px solid var(--rule); max-height: 640px; }}
.answer {{ border-top: 3px solid var(--ink); padding-top: 18px; }}
@media (max-width: 560px) {{ body {{ font-size: 15px; }} .key b {{ font-size: 22px; }} }}
</style>

<div class="wrap">
<header class="top">
  <div class="eyebrow">Relatório analítico · Teste A/B por intenção de tratar</div>
  <h1>O acesso ao microcrédito melhora a vida econômica de quem o recebe?</h1>
  <p class="lede">Reanálise do experimento de crédito randomizado de Karlan &amp; Zinman (2011) com microempreendedores de Manila, Filipinas. A aprovação do empréstimo foi decidida por sorteio entre solicitantes com escore de crédito intermediário, o que permite comparar grupos estatisticamente equivalentes.</p>
  <div class="meta"><span>Fonte: Harvard Dataverse · doi:10.7910/DVN/VOTBOK</span><span>Amostra: {n(L['n_experimental'])} solicitantes · {n(R['n_respondentes'])} entrevistados</span><span>α = 5% · IC 95%</span></div>
  <div class="key">
    <div><b>{f(A['takeup_B'], 0, pct=True)} vs {f(A['takeup_A'], 1, pct=True)}</b><span>receberam o empréstimo no grupo B (aprovado) vs A (rejeitado)</span></div>
    <div><b>{f(fd['itt'] * 100, 1, sign=True)} p.p.</b><span>na chance de ter dívida formal em aberto (p = {pv(fd['p'])}; significativo após Holm)</span></div>
    <div><b>{f(re_['efeito_rel_%'], 0, sign=True)}%</b><span>na renda domiciliar mensal; IC 95% inclui zero (p = {pv(re_['p'])})</span></div>
    <div><b>{f(ii.loc['Bem-estar subjetivo', 'itt'], 2, sign=True)} DP</b><span>no índice de bem-estar subjetivo (p = {pv(ii.loc['Bem-estar subjetivo', 'p'])})</span></div>
  </div>
  <nav class="toc" aria-label="Seções">
    <a href="#s1"><span class="n">1</span>Contextualização do problema</a><a href="#s2"><span class="n">2</span>Base de dados e fonte</a>
    <a href="#s3"><span class="n">3</span>Dicionário de variáveis</a><a href="#s4"><span class="n">4</span>Tratamento e validação</a>
    <a href="#s5"><span class="n">5</span>Estatística descritiva</a><a href="#s6"><span class="n">6</span>Hipóteses</a>
    <a href="#s7"><span class="n">7</span>Metodologia do teste A/B</a><a href="#s8"><span class="n">8</span>Fórmulas e cálculos</a>
    <a href="#s9"><span class="n">9</span>Resultados</a><a href="#s10"><span class="n">10</span>Gráficos comparativos</a>
    <a href="#s11"><span class="n">11</span>Discussão e limitações</a><a href="#s12"><span class="n">12</span>Recomendações</a>
    <a href="#s13"><span class="n">13</span>Conclusão</a><a href="#codigo"><span class="n">+</span>Código Python completo</a>
  </nav>
</header>

<section id="s1"><h2><span class="n">01</span>Contextualização do problema econômico</h2>
<p>O microcrédito ganhou status de política de desenvolvimento a partir da tese de que pobres são excluídos do sistema financeiro por falhas de mercado (assimetria de informação, ausência de garantias, custo de originação de pequenos empréstimos). Se essas falhas forem corrigidas, o crédito financiaria investimentos de alto retorno em microempresas, elevaria renda e consumo e permitiria lidar melhor com choques. Críticos apontam o risco inverso: crédito caro, usado para consumo ou para rolar dívidas, pode gerar superendividamento sem ganho de renda.</p>
<p>Estudos observacionais não resolvem a questão porque quem toma crédito difere de quem não toma (mais empreendedor, mais otimista, mais necessitado). Este experimento contorna o viés de seleção: o First Macro Bank (FMB), em Manila, aprovou ou rejeitou <em>por sorteio</em> solicitantes "marginalmente qualificados". A pergunta deste relatório é se ser sorteado para receber crédito melhora indicadores econômicos, financeiros e de bem-estar 11 a 22 meses depois.</p>
</section>

<section id="s2"><h2><span class="n">02</span>Descrição e fonte da base de dados</h2>
<p><b>Estudo:</b> Karlan, D. &amp; Zinman, J. (2011). <em>Microcredit in Theory and Practice: Using Randomized Credit Scoring for Impact Evaluation</em>. Science, 332(6035), 1278-1284. <b>Dados:</b> Innovations for Poverty Action, Harvard Dataverse, <a href="https://doi.org/10.7910/DVN/VOTBOK">doi:10.7910/DVN/VOTBOK</a> (versão de 2016). Arquivos usados: <code>Microcredit_in_Theory_and_Practice.dta</code> (Stata 12) e o codebook <code>.xls</code>; o questionário de seguimento (PDF, 44 p.) foi consultado para a interpretação das escalas.</p>
<p>A base reúne, por solicitante, três fontes ligadas pelo identificador do cliente: (i) o formulário de crédito no momento da solicitação (prefixo <code>css_</code>, linha de base, 2006-2007); (ii) o sistema administrativo do banco (<code>mbxz_</code>), que registra o empréstimo efetivamente concedido; (iii) a pesquisa domiciliar de seguimento (<code>fu_</code>) e variáveis derivadas pelos autores (<code>loans_*</code>, <code>female</code>, <code>edhi</code> etc.). São {n(L['n_bruto'])} linhas e {n(L['n_colunas'])} colunas.</p>
<p><b>Desenho original.</b> Um software de escore de crédito classificou os solicitantes. Abaixo de um piso, rejeição; acima de um teto, aprovação. Na faixa intermediária, a decisão foi sorteada com probabilidade de aprovação de 0,85 (escore 46-64) ou 0,60 (escore ≤45). Os empréstimos tinham valor médio próximo de US$ 225, prazo curto e responsabilidade individual.</p>
</section>

<section id="s3"><h2><span class="n">03</span>Dicionário de variáveis</h2>
<p>Variáveis de desenho, linha de base e resultados usados na análise. Os resultados foram agrupados em seis famílias de hipóteses, mais uma família secundária de vulnerabilidade financeira. A lista completa de {n(L['n_colunas'])} variáveis está no codebook do Dataverse.</p>
<div class="tw"><table><thead><tr><th class="l">Variável(is) original(is)</th><th class="l">Significado / construção</th><th class="l">Família</th><th class="l">Tipo</th></tr></thead><tbody>{dic_rows}</tbody></table></div>
<p class="note">Valores monetários em pesos filipinos (PHP) correntes de 2008-2009, referentes ao mês anterior à entrevista. O índice de otimismo segue a escala LOT-R: soma dos três itens positivos com os três negativos invertidos (6 a 30).</p>
</section>

<section id="s4"><h2><span class="n">04</span>Tratamento e validação dos dados</h2>
<h3>Integridade e alocação</h3>
<ul>
<li><b>Duplicidades:</b> {L['custid_duplicados']} identificadores de cliente duplicados e {L['fu_survey_id_duplicados']} questionários de seguimento duplicados.</li>
<li><b>Randomização:</b> todas as {n(L['n_bruto'])} observações têm <code>css_randomizetag = 1</code>, ou seja, só estão na base solicitantes cuja decisão foi sorteada.</li>
<li><b>Recorte da amostra:</b> a agência GMA (<code>branch = 6</code>, {L['n_agencia_GMA_excluida']} solicitantes) não entrou na pesquisa de seguimento, como documentado na variável <code>sample</code>. A amostra experimental é de <b>{n(L['n_experimental'])}</b> solicitantes: {n(nB)} no grupo B e {n(nA)} no grupo A. O artigo reporta 1.601; a diferença de 8 casos não é explicada no material público e foi mantida para preservar a alocação original.</li>
<li><b>Alocação preservada:</b> o grupo é definido pela decisão sorteada (<code>css_loandecision</code>), nunca pela contratação efetiva.</li>
<li><b>Erro de digitação:</b> {L['idade_invalida_recodificada']} solicitante com idade registrada de 4 anos teve a idade tratada como ausente.</li>
<li><b>Códigos especiais do Stata</b> (não se aplica, recusa, não sabe) são lidos como ausentes.</li>
</ul>
<h3>Probabilidade de tratamento por estrato</h3>
<div class="tw"><table><thead><tr><th class="l">Estrato</th><th>A · Controle</th><th>B · Tratamento</th><th>P(B) observada</th><th>P(B) do desenho</th></tr></thead><tbody>
<tr><td class="l">Janela superior (escore 46-64)</td><td>{D[0]['A_controle']}</td><td>{D[0]['B_tratamento']}</td><td>{f(D[0]['P(B)'], 1, pct=True)}</td><td>85%</td></tr>
<tr><td class="l">Janela inferior (escore ≤45)</td><td>{D[1]['A_controle']}</td><td>{D[1]['B_tratamento']}</td><td>{f(D[1]['P(B)'], 1, pct=True)}</td><td>60%</td></tr></tbody></table></div>
<p>Como a chance de ser sorteado difere entre janelas e as janelas diferem em risco, uma comparação simples de médias entre A e B seria enviesada. Por isso todos os testes principais controlam o estrato.</p>
<h3>Valores ausentes</h3>
<p>Dados de resultado só existem para quem respondeu ao seguimento ({n(R['n_respondentes'])} pessoas). Entre respondentes, a ausência item a item fica abaixo de 3,5% em 20 dos 29 indicadores; é maior em ajudantes, vendas, lucro, bens comprados, acesso a empréstimo de família e estoque (8% a 13%) e em compra de equipamento ({f(aus.loc['comprou_equip', 'prop_ausente'], 1, pct=True)}). As taxas de ausência são semelhantes entre A e B (tabela <code>resultados/ausentes.csv</code>). Optou-se por análise de casos completos variável a variável, sem imputação.</p>
<h3>Valores extremos</h3>
<p>As variáveis monetárias são muito assimétricas. Foram winsorizadas nos percentis 1 e 99 (sufixo <code>_w</code>); os valores originais permanecem na base. Lucros negativos são legítimos (prejuízo) e foram mantidos.</p>
<div class="tw"><table><thead><tr><th class="l">Variável (respondentes)</th><th>n</th><th>Mediana</th><th>P99</th><th>Máximo</th><th>Casos &gt; P99</th><th>Negativos</th></tr></thead><tbody>{ext_rows}</tbody></table></div>
<h3>Atrito (perda de acompanhamento)</h3>
<p>Responderam ao seguimento {f(A['resp_B'], 1, pct=True)} do grupo B e {f(A['resp_A'], 1, pct=True)} do grupo A. Controlando os estratos, a diferença é de {f(A['atrito_dif'] * 100, 1, sign=True)} p.p. (EP {f(A['atrito_ep'] * 100, 1)}; p = {pv(A['atrito_p'])}). As interações do tratamento com sexo, escolaridade e fluxo de caixa na equação de resposta também não são significativas em conjunto (p = {pv(A['atrito_interacoes_p'])}): não há sinal de atrito seletivo diferente entre os grupos. Mesmo assim, a seção 9 traz limites de Lee e reponderação por probabilidade inversa de resposta.</p>
<h3>Equilíbrio entre os grupos</h3>
<p>Diferenças ajustadas por estrato, agência e mês. O teste conjunto (regressão do tratamento sobre todas as covariáveis) não rejeita o equilíbrio na amostra experimental (F = {f(J['experimental']['F'], 2)}, p = {pv(J['experimental']['p'])}) nem entre respondentes (p = {pv(J['respondentes']['p'])}). A única diferença individual com p &lt; 0,05 é o escore de crédito dentro da janela (0,57 ponto, 0,08 DP), compatível com o acaso entre 15 testes. Ainda assim, a seção 9 repete as estimativas controlando o escore.</p>
<div class="tw"><table><thead><tr><th class="l">Covariável de linha de base</th><th>Média A</th><th>Média B</th><th>Dif. ajustada</th><th>p</th><th>Dif. padron.</th><th>Dif. (respond.)</th><th>p (respond.)</th></tr></thead><tbody>{bal_rows}</tbody></table></div>
<p class="note">Médias brutas de A e B diferem mais do que a diferença ajustada porque o grupo A concentra mais solicitantes da janela inferior, por construção do sorteio.</p>
</section>

<section id="s5"><h2><span class="n">05</span>Análise estatística descritiva</h2>
<p>O perfil típico é de uma mulher (cerca de 83%) na faixa dos 40 anos, casada, dona de uma pequena loja de bairro (<em>sari-sari</em>) ou de varejo, com cerca de seis anos de negócio. No seguimento, a renda domiciliar mediana era de PHP {f(desc[(desc['var'] == 'renda_dom_w')]['mediana'].mean(), 0)} por mês e o lucro mediano do negócio de PHP {f(desc[(desc['var'] == 'lucro_w')]['mediana'].mean(), 0)}. A tabela mostra os respondentes por grupo, sem ajuste por estrato.</p>
<div class="tw"><table><thead><tr><th class="l">Resultado</th><th>n A</th><th>Média A</th><th>DP A</th><th>Mediana A</th><th>n B</th><th>Média B</th><th>DP B</th><th>Mediana B</th><th>Ausente</th></tr></thead><tbody>{desc_rows}</tbody></table></div>
</section>

<section id="s6"><h2><span class="n">06</span>Formulação das hipóteses</h2>
<p>Para cada resultado <i>Y</i>, sendo τ o efeito médio da aprovação sorteada (intenção de tratar):</p>
<div class="formula">H₀: τ = E[Y | B] − E[Y | A] = 0   (condicional ao estrato de randomização)
H₁: τ ≠ 0                          (teste bilateral, α = 0,05)</div>
<p>Exemplo central: <b>H₀</b>: o acesso ao microcrédito não altera a renda domiciliar média; <b>H₁</b>: altera. As mesmas hipóteses são testadas para as famílias:</p>
<ol>
<li><b>Crédito e endividamento</b> (primeiro estágio): o sorteio aumenta o crédito e a dívida?</li>
<li><b>Atividade empreendedora</b>: número de negócios, ajudantes, encerramento, vendas, lucro, estoque.</li>
<li><b>Renda e consumo</b>: renda domiciliar, gasto e qualidade da alimentação.</li>
<li><b>Investimento e poupança</b>: compra de bens e equipamentos, poupança.</li>
<li><b>Gestão de risco</b>: seguros e acesso a ajuda informal.</li>
<li><b>Bem-estar subjetivo</b>: satisfação, otimismo, preocupação, estresse, posição social percebida.</li>
<li><b>Vulnerabilidade financeira</b> (secundária): H₁ unilateral de interesse é dano, mas o teste é bilateral: gastos acima da renda, razão dívida/renda, dívida acima de 3× a renda, empréstimo para pagar dívida.</li>
</ol>
<p>Para heterogeneidade: H₀: τ<sub>subgrupo 1</sub> = τ<sub>subgrupo 0</sub> (termo de interação nulo).</p>
</section>

<section id="s7"><h2><span class="n">07</span>Metodologia do teste A/B</h2>
<ul>
<li><b>Grupo A (controle):</b> solicitantes cujo sorteio resultou em rejeição ({n(nA)}). <b>Grupo B (tratamento):</b> sorteio resultou em aprovação ({n(nB)}).</li>
<li><b>Estimando principal:</b> efeito de intenção de tratar (ITT), que compara grupos pela alocação sorteada, independentemente de o cliente ter contratado o empréstimo. É o efeito de política relevante para um banco que decide ampliar a aprovação.</li>
<li><b>Estimador:</b> regressão linear do resultado sobre o indicador de tratamento, com efeitos fixos de estrato (obrigatórios pelo desenho), de agência e de mês/ano de solicitação (precisão), e erros-padrão robustos à heterocedasticidade (HC1). Para variáveis binárias é um modelo de probabilidade linear, e o coeficiente é a diferença de proporções em pontos percentuais.</li>
<li><b>Testes escolhidos pela natureza da variável:</b> binárias, teste de Cochran-Mantel-Haenszel estratificado pela janela (razão de chances comum); contínuas e ordinais, Welch t e Mann-Whitney como checagens não paramétricas (essas duas não condicionam o estrato e servem só como referência); para todas, <b>teste de permutação</b> (inferência por aleatorização) com 2.000 sorteios do tratamento <em>dentro de cada janela</em>, que é exato sob a hipótese nula forte e não depende de normalidade.</li>
<li><b>Não adesão:</b> {f(A['takeup_B'], 1, pct=True)} dos aprovados receberam o empréstimo e {f(A['takeup_A'], 1, pct=True)} dos rejeitados também (contaminação mínima). O efeito sobre quem efetivamente contratou (LATE/TOT) é estimado por mínimos quadrados em dois estágios, usando o sorteio como instrumento da contratação (primeiro estágio = {f(A['primeiro_estagio'], 3)}, F = {f(A['primeiro_estagio_F'], 0)}).</li>
<li><b>Comparações múltiplas:</b> correção de Holm-Bonferroni dentro de cada família (controle do erro familiar) e Benjamini-Hochberg sobre todos os 25 resultados principais (controle da taxa de falsas descobertas). Também se estimam índices padronizados por família (Kling, Liebman &amp; Katz, 2007), que resumem vários indicadores em um único teste.</li>
<li><b>Atrito:</b> limites de Lee (2009) e reponderação por inverso da probabilidade de resposta (IPW).</li>
<li><b>Poder:</b> efeito mínimo detectável a 80% de poder e 5% de significância ≈ 2,8 × EP; com esta amostra, ≈ 0,19 a 0,27 DP do controle.</li>
</ul>
</section>

<section id="s8"><h2><span class="n">08</span>Fórmulas e cálculos estatísticos</h2>
<h3>Regressão ITT</h3>
<div class="formula">Y_i = α + τ·B_i + Σ_s γ_s·Janela_s + Σ_b δ_b·Agência_b + Σ_m μ_m·Mês_m + ε_i
τ̂ = efeito ITT;  EP(τ̂) robusto HC1 = sqrt{{ [n/(n−k)] · (X'X)⁻¹ X' diag(ê²) X (X'X)⁻¹ }}_ττ
IC 95% = τ̂ ± 1,96 · EP(τ̂)</div>
<h3>Tamanho de efeito e relevância econômica</h3>
<div class="formula">d de Cohen (padronizado pelo controle) = τ̂ / DP(Y | A)
Efeito relativo (%)                    = 100 · τ̂ / Média(Y | A)
A12 de Vargha-Delaney                  = U_MannWhitney / (n_A · n_B)   (P[Y_B &gt; Y_A]; 0,5 = nenhum efeito)</div>
<h3>Teste de permutação estratificado</h3>
<div class="formula">Para r = 1…2000: permutar B dentro de cada janela, recalcular τ̂_r (via Frisch-Waugh-Lovell)
p_perm = [ 1 + #(|τ̂_r| ≥ |τ̂_obs|) ] / (2000 + 1)</div>
<h3>Correções para múltiplos testes</h3>
<div class="formula">Holm:  ordenar p_(1) ≤ … ≤ p_(m);  p̃_(j) = max_{{k≤j}} min{{1, (m−k+1)·p_(k)}}
BH:    q_(j) = min_{{k≥j}} min{{1, m·p_(k)/k}}</div>
<h3>Índice de família (KLK)</h3>
<div class="formula">z_ij = s_j · (Y_ij − Média_A(Y_j)) / DP_A(Y_j)      s_j = +1 se maior é melhor, −1 caso contrário
Índice_i = média_j(z_ij), re-padronizado pelo grupo A</div>
<h3>Efeito sobre quem contratou (2SLS / Wald)</h3>
<div class="formula">1º estágio: Contratou_i = π·B_i + FE + u_i      (π̂ = {f(A['primeiro_estagio'], 3)})
LATE ≈ τ̂_ITT / π̂     (ex.: renda: {f(re_['itt'], 0)} / {f(A['primeiro_estagio'], 3)} ≈ {f(re_['itt'] / A['primeiro_estagio'], 0)} PHP)</div>
<h3>Limites de Lee</h3>
<div class="formula">p_trim = (q_B − q_A) / q_B = ({f(A['resp_B'], 3)} − {f(A['resp_A'], 3)}) / {f(A['resp_B'], 3)} ≈ {f((A['resp_B'] - A['resp_A']) / A['resp_B'], 3)}
Limites = média de B aparando p_trim da cauda superior / inferior − média de A</div>
</section>

<section id="s9"><h2><span class="n">09</span>Resultados: valores-p, intervalos de confiança e tamanhos de efeito</h2>
<p>A tabela traz o efeito ITT com controles de estrato, agência e mês. Valores monetários em PHP/mês; binárias em proporção (0,086 = 8,6 p.p.). A coluna <i>d</i> é o efeito em desvios-padrão do grupo controle.</p>
{tab_resultados(prim)}
<h3>Resumo por família (índices padronizados)</h3>
<div class="tw"><table class="num"><thead><tr><th class="l">Família</th><th>n</th><th>ITT (DP)</th><th>IC 95%</th><th>p</th><th>p (permutação)</th><th>p Holm (6 índices)</th></tr></thead><tbody>{idx_rows}</tbody></table></div>
<h3>O que os números dizem</h3>
<ul>
<li><b>O sorteio funcionou como ampliação de crédito.</b> O grupo B tem {f(fd['itt'] * 100, 1)} p.p. a mais de chance de ter dívida formal em aberto (IC 95%: {f(fd['ic_inf'] * 100, 1)} a {f(fd['ic_sup'] * 100, 1)}; Holm p = {pv(fd['p_holm'])}) e {f(nb['itt'], 2)} empréstimo a mais em aberto ({f(nb['efeito_rel_%'], 0, sign=True)}%; Holm p = {pv(nb['p_holm'])}). O saldo devedor total sobe PHP {f(nd['itt'], 0)} ({f(nd['efeito_rel_%'], 0, sign=True)}%), mas o IC inclui zero (p = {pv(nd['p'])}). Não há substituição significativa de crédito informal.</li>
<li><b>Atividade empreendedora:</b> o lucro mensal é PHP {f(lu['itt'], 0)} maior no grupo B ({f(lu['efeito_rel_%'], 0, sign=True)}%, d = {f(lu['d_cohen'], 2)}), com p = {pv(lu['p'])}; o resultado não sobrevive à correção (Holm p = {pv(lu['p_holm'])}) e o Mann-Whitney não acusa deslocamento da distribuição (p = {pv(lu['p_mann_whitney'])}), sugerindo que a diferença vem de poucos casos na cauda superior. Número de negócios ({f(ne['itt'], 2, sign=True)}) e de ajudantes ({f(aj['itt'], 2, sign=True)}) caem levemente, na mesma direção do artigo original (enxugamento do negócio), sem significância.</li>
<li><b>Renda, consumo, investimento e poupança:</b> nenhum efeito detectável. Os intervalos permitem descartar aumentos de renda domiciliar maiores que PHP {f(re_['ic_sup'], 0)} por mês (≈ {f(100 * re_['ic_sup'] / re_['media_A'], 0)}% da média do controle).</li>
<li><b>Gestão de risco:</b> a posse de seguros que não de saúde cai {f(-so['itt'] * 100, 1)} p.p. (p = {pv(so['p'])}; Holm p = {pv(so['p_holm'])}). É um indício fraco, coerente com o achado do artigo de que o crédito pode funcionar como substituto de seguro formal.</li>
<li><b>Bem-estar subjetivo:</b> efeitos próximos de zero em todas as medidas (índice: {f(ii.loc['Bem-estar subjetivo', 'itt'], 3, sign=True)} DP, IC [{f(ii.loc['Bem-estar subjetivo', 'ic_inf'], 2)}; {f(ii.loc['Bem-estar subjetivo', 'ic_sup'], 2)}]).</li>
</ul>

<h3>Vulnerabilidade financeira: efeitos indesejados?</h3>
{tab_resultados(sec)}
<p>Nenhum indicador de vulnerabilidade piora de forma significativa. A razão dívida/renda sobe {f(dr['efeito_rel_%'], 0)}% (p = {pv(dr['p'])}), e a proporção de domicílios com gastos acima da renda sobe {f(ge['itt'] * 100, 1)} p.p. (p = {pv(ge['p'])}). A dívida cresce em proporção maior que a renda e o lucro em termos pontuais, mas a amostra não permite afirmar que isso seja sistemático.</p>

<h3>Efeito sobre quem efetivamente contratou (2SLS)</h3>
<div class="tw"><table class="num"><thead><tr><th class="l">Resultado</th><th>ITT</th><th>LATE (2SLS)</th><th>IC 95% LATE</th><th>p</th></tr></thead><tbody>{tot_rows}</tbody></table></div>
<p class="note">O LATE é o ITT dividido pela taxa de adesão ({f(A['primeiro_estagio'], 2)}). Ele vale para os "cumpridores" (quem contrata se aprovado e não contrata se rejeitado) e supõe que o sorteio só afeta os resultados via empréstimo do FMB.</p>

<h3>Robustez</h3>
<div class="tw"><table class="num"><thead><tr><th class="l">Resultado</th><th>ITT principal</th><th>ITT + covariáveis</th><th>p</th><th>ITT IPW</th><th>p IPW</th><th>Limites de Lee</th></tr></thead><tbody>{rob_rows}</tbody></table></div>
<p class="note">Covariáveis: escore de crédito, sexo, ensino superior, estado civil, log do fluxo semanal e anos de negócio. IPW: pesos de 1/P(resposta) de um logit com tratamento, covariáveis e efeitos fixos. Os limites de Lee aparam {f((A['resp_B'] - A['resp_A']) / A['resp_B'], 1, pct=True)} do grupo com maior resposta. As conclusões principais não mudam: o aumento de crédito formal e do número de empréstimos se mantém em todas as especificações e seus limites de Lee excluem zero.</p>
</section>

<section id="s10"><h2><span class="n">10</span>Gráficos comparativos entre os grupos</h2>
<div class="legend"><span><i class="sw" style="background:var(--ctrl)"></i>A · Controle (rejeitado por sorteio)</span><span><i class="sw" style="background:var(--trt)"></i>B · Tratamento (aprovado por sorteio)</span></div>
<figure><div class="plate"><img src="{img('fig1_adesao_atrito.png')}" alt="Barras: 72,4% do grupo B e 1,2% do grupo A receberam empréstimo; resposta ao seguimento de 70,0% em B e 65,9% em A."></div>
<figcaption>Figura 1. A aprovação sorteada gerou forte diferença de acesso ao crédito, enquanto a taxa de resposta ao seguimento é parecida nos dois grupos.</figcaption></figure>
<figure><div class="plate"><img src="{img('fig2_efeitos_padronizados.png')}" alt="Gráfico de efeitos padronizados: apenas crédito formal e número de empréstimos aparecem significativos após Holm; demais intervalos cruzam zero."></div>
<figcaption>Figura 2. Efeitos ITT em desvios-padrão do controle, com IC 95%. Marcadores cheios são significativos após a correção de Holm dentro da família. Só as medidas de crédito se afastam de zero.</figcaption></figure>
<figure><div class="plate"><img src="{img('fig3_ecdf_lucro_renda_divida.png')}" alt="Distribuições acumuladas: lucro e renda praticamente sobrepostos entre grupos; saldo devedor deslocado para a direita no grupo B."></div>
<figcaption>Figura 3. Distribuições acumuladas. As curvas de lucro e renda quase se sobrepõem; a de dívida do grupo B está deslocada para a direita, sobretudo pela menor proporção de pessoas sem dívida (ponto em zero).</figcaption></figure>
<figure><div class="plate"><img src="{img('fig5_divida_vs_renda.png')}" alt="Efeitos em porcentagem da média do controle: saldo devedor +27%, número de empréstimos +33%, renda −5%, lucro +21%, gasto alimentar +1%, razão dívida/renda +14%."></div>
<figcaption>Figura 4. Efeitos em % da média do controle. Em pontos estimados, o endividamento cresce mais que a renda domiciliar, mas apenas o número de empréstimos tem intervalo que exclui zero.</figcaption></figure>
<figure><div class="plate"><img src="{img('fig4_heterogeneidade.png')}" alt="Efeitos por subgrupo: aumento de saldo devedor concentrado na janela de maior risco e entre homens; demais diferenças com intervalos amplos."></div>
<figcaption>Figura 5. Efeitos por segmento socioeconômico (em DP do controle de cada subgrupo).</figcaption></figure>
</section>

<section id="s11"><h2><span class="n">11</span>Discussão dos resultados e limitações</h2>
<h3>Heterogeneidade: o crédito beneficia todos igualmente?</h3>
<div class="tw"><table class="num"><thead><tr><th class="l">Segmento (interação com B)</th><th class="l">Resultado</th><th>Diferença de efeito</th><th>EP</th><th>p</th><th>q BH (28 testes)</th></tr></thead><tbody>{int_rows}</tbody></table></div>
<ul>
<li><b>Risco de crédito:</b> na janela de maior risco o saldo devedor sobe PHP {h('Janela de risco maior (escore ≤45)', 'divida_total_w')} (p = {pv(hh.loc[('Janela de risco maior (escore ≤45)', 'divida_total_w'), 'p'])}) contra PHP {h('Janela de risco menor (46-64)', 'divida_total_w')} na janela de menor risco (interação p = {pv(ic.loc[('lower_window', 'divida_total_w'), 'p_interacao'])}, q = {pv(ic.loc[('lower_window', 'divida_total_w'), 'p_bh'])}). Esses tomadores partiam de pouca dívida, então o crédito pesa mais no balanço deles, sem contrapartida significativa de renda.</li>
<li><b>Escolaridade:</b> o efeito sobre "gastos maiores que a renda" muda de sinal: {h('Sem ensino superior', 'gasto_excede_renda', 'itt', 3)} entre quem não tem ensino superior (p = {pv(hh.loc[('Sem ensino superior', 'gasto_excede_renda'), 'p'])}) e {h('Ensino superior', 'gasto_excede_renda', 'itt', 3)} entre graduados (interação p = {pv(ic.loc[('college', 'gasto_excede_renda'), 'p_interacao'])}, q = {pv(ic.loc[('college', 'gasto_excede_renda'), 'p_bh'])}). É o sinal mais claro de efeito indesejado concentrado em um segmento vulnerável, mas não sobrevive à correção de múltiplos testes a 5%.</li>
<li><b>Sexo e fluxo de caixa:</b> os ganhos pontuais de lucro são maiores entre homens (PHP {h('Homem', 'lucro_w')}) e entre negócios com fluxo de caixa acima da mediana (PHP {h('Fluxo de caixa acima da mediana', 'lucro_w')}, p = {pv(hh.loc[('Fluxo de caixa acima da mediana', 'lucro_w'), 'p'])}), o que repete o padrão do artigo original. As interações, porém, não são significativas (p ≥ 0,27).</li>
<li>Nenhuma interação tem q &lt; 0,05 após Benjamini-Hochberg. As diferenças entre segmentos devem ser lidas como hipóteses para estudos futuros, não como achados confirmados.</li>
</ul>
<h3>Significância, magnitude e relevância econômica</h3>
<p>O efeito mais robusto, mais crédito formal, é o próprio mecanismo da intervenção e não um resultado de desenvolvimento. Nos resultados finais, a combinação de estimativas pontuais pequenas com intervalos que cruzam zero indica ausência de evidência de impacto, o que não é o mesmo que evidência de ausência de impacto. Com efeitos mínimos detectáveis de ≈ 0,2-0,27 DP (lucro: PHP {f(md.loc['lucro_w', 'MDE_abs'], 0)}/mês; renda: PHP {f(md.loc['renda_dom_w', 'MDE_abs'], 0)}/mês), o estudo não tem poder para detectar ganhos modestos. O aumento pontual de lucro de PHP {f(lu['itt'], 0)} (≈ {f(lu['efeito_rel_%'], 0)}%) seria economicamente relevante se confirmado, mas é estatisticamente frágil.</p>
<h3>Limitações</h3>
<ul>
<li><b>Validade externa:</b> a população são solicitantes <em>marginais</em> de um banco urbano; o efeito não se generaliza a clientes de melhor escore, a regiões rurais ou a crédito em grupo.</li>
<li><b>Horizonte curto:</b> 11 a 22 meses podem ser pouco para que investimentos maturem ou para que superendividamento se manifeste.</li>
<li><b>Atrito de cerca de 31%:</b> balanceado entre grupos, mas reduz poder e depende de que a não resposta não esteja ligada ao resultado de forma diferente em A e B (os limites de Lee tratam parcialmente disso).</li>
<li><b>Medidas autodeclaradas:</b> lucro e renda são autorrelatados e ruidosos; isso aumenta a variância e reduz poder, mas não enviesa a comparação entre grupos sorteados.</li>
<li><b>Contaminação de crédito:</b> o grupo A pode obter crédito em outras instituições; o ITT mede o efeito de <em>ampliar o acesso no FMB</em>, não de ter crédito versus nunca ter.</li>
<li><b>Escolhas analíticas:</b> as famílias de resultados, a winsorização a 1%/99% e os subgrupos foram definidos nesta reanálise e não em um plano pré-registrado. Os números diferem do artigo original em pontos específicos porque o código dos autores não é público.</li>
<li><b>Amostra:</b> 1.609 casos versus 1.601 no artigo; os 8 casos não foram identificados.</li>
</ul>
</section>

<section id="s12"><h2><span class="n">12</span>Recomendações</h2>
<h3>Para instituições financeiras</h3>
<ul>
<li><b>Expandir com cautela na fronteira de risco.</b> Ampliar a aprovação para solicitantes marginais não gerou dano mensurável à média dos clientes, mas a dívida cresceu mais justamente entre os de maior risco. Expandir com limites iniciais menores e aumentos graduais condicionados ao histórico de pagamento.</li>
<li><b>Monitorar a razão dívida/renda e o uso do crédito</b>, além da inadimplência: incluir no acompanhamento indicadores como gastos acima da renda e refinanciamento de dívidas de terceiros.</li>
<li><b>Atenção a clientes com menor escolaridade:</b> o único sinal (não confirmado) de aperto financeiro aparece nesse grupo. Educação financeira na concessão e comunicação clara de custo total são de baixo custo.</li>
<li><b>Oferecer produtos de proteção</b> junto ao crédito (microsseguro, poupança programada), já que há indício de substituição de seguro por crédito.</li>
</ul>
<h3>Para formuladores de políticas públicas</h3>
<ul>
<li><b>Não tratar microcrédito como política de redução de pobreza por si só.</b> A evidência aqui, e na literatura experimental posterior, mostra efeitos modestos e heterogêneos sobre renda e empreendedorismo. O crédito é melhor entendido como ferramenta de gestão financeira.</li>
<li><b>Combinar crédito com outros instrumentos</b> (poupança, seguro, capacitação) e avaliar programas com experimentos ou desenhos quase-experimentais, com pré-registro e acompanhamento mais longo.</li>
<li><b>Proteção ao consumidor:</b> transparência de custo efetivo, avaliação de capacidade de pagamento e bureaus de crédito positivos reduzem o risco de superendividamento quando o acesso é ampliado.</li>
<li><b>Focalizar segmentos:</b> o retorno parece depender do perfil do tomador; políticas uniformes podem subsidiar quem não precisa e endividar quem não ganha com o crédito.</li>
</ul>
</section>

<section id="s13"><h2><span class="n">13</span>Conclusão</h2>
<p>A aprovação sorteada de microcrédito aumentou de forma robusta o acesso ao crédito formal e o número de empréstimos em aberto. Esse aumento não se traduziu, no horizonte de 1 a 2 anos, em ganhos estatisticamente significativos de renda domiciliar, consumo, investimento, poupança ou bem-estar subjetivo. Também não houve aumento médio significativo de indicadores de vulnerabilidade financeira. Os sinais de heterogeneidade (lucros maiores entre homens e negócios maiores; mais dívida entre tomadores de maior risco; mais aperto entre os menos escolarizados) são consistentes com o artigo original, mas não sobrevivem à correção para múltiplas comparações.</p>
<div class="callout answer">
<h3>Ampliar o acesso ao crédito é ferramenta de desenvolvimento ou fonte de vulnerabilidade?</h3>
<p>Com base nestes dados, nenhuma das duas narrativas extremas se sustenta. O microcrédito não transformou a situação econômica dos tomadores marginais: o efeito sobre renda é estatisticamente nulo e o intervalo de confiança descarta ganhos grandes. Também não produziu, em média, uma crise de endividamento: mais pessoas passaram a dever, mas os indicadores de estresse financeiro e bem-estar não pioraram de forma detectável.</p>
<p>O retrato mais fiel é o de um <b>instrumento financeiro útil, de impacto modesto e desigual</b>. Ele pode ajudar quem tem negócio com capacidade de absorver capital e pode pesar sobre quem já é mais frágil. Ampliar o acesso contribui para o desenvolvimento quando acompanhado de avaliação de capacidade de pagamento, produtos de proteção e monitoramento por segmento; sem isso, o risco de vulnerabilidade se concentra exatamente nos clientes que a política pretende ajudar.</p>
</div>
<p class="note">Este relatório não estabelece relações causais além do que o desenho permite: os efeitos são ITT do sorteio de aprovação no FMB para solicitantes marginais, em 2006-2009.</p>
</section>

<section id="codigo"><h2><span class="n">+</span>Código Python completo e reproduzível</h2>
<p>Dois arquivos, no repositório em <code>analises/microcredito_ab/</code>: <code>analise_microcredito.py</code> (limpeza, testes, gráficos e tabelas em <code>resultados/</code>) e <code>gerar_relatorio.py</code> (esta página). A base não é redistribuída: baixe o <code>.dta</code> no Dataverse (o formulário da IPA é obrigatório) e rode:</p>
<div class="formula">pip install pandas numpy scipy statsmodels linearmodels matplotlib
python analise_microcredito.py --dta dados/Microcredit_in_Theory_and_Practice.dta
python gerar_relatorio.py</div>
<p class="note">Semente aleatória fixa (20110610) para os testes de permutação; versões usadas: Python 3.13, pandas 2.x, statsmodels 0.14.</p>
<details><summary>Ver analise_microcredito.py ({len(code.splitlines())} linhas)</summary><pre class="code">{html.escape(code)}</pre></details>
</section>
</div>
"""
(B / "relatorio.html").write_text(page, encoding="utf-8")
print("ok", len(page) // 1024, "KB")
