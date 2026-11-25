#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Teste A/B — Impacto do acesso ao microcrédito (Karlan & Zinman, 2011, Science)
===========================================================================

Base: "Microcredit in Theory and Practice: Using Randomized Credit Scoring for
Impact Evaluation" — Harvard Dataverse, doi:10.7910/DVN/VOTBOK (IPA).
Arquivo usado: Microcredit_in_Theory_and_Practice.dta (Stata 12).

O download exige o preenchimento do "Guestbook" da IPA no Dataverse; por isso a
base NÃO é versionada neste repositório. Baixe-a e informe o caminho:

    python analise_microcredito.py --dta dados/Microcredit_in_Theory_and_Practice.dta

Dependências: pandas, numpy, scipy, statsmodels, linearmodels, matplotlib.

Desenho (conforme o estudo original)
------------------------------------
* Solicitantes "marginais" de crédito do First Macro Bank (Manila, 2006-2007)
  com escore de crédito em uma janela intermediária tiveram a decisão de
  crédito sorteada pelo software:
    - janela superior (escore 46-64): P(aprovação) = 0,85
    - janela inferior (escore ≤45):   P(aprovação) = 0,60  -> `lower_window`
* Tratamento (B) = `css_loandecision == 1` (aprovação sorteada).
  Controle   (A) = `css_loandecision == 0` (rejeição sorteada).
* Como a probabilidade de tratamento difere entre janelas, TODA comparação é
  condicional ao estrato `lower_window` (efeitos fixos). Incluem-se também
  efeitos fixos de agência e de mês/ano de solicitação (precisão).
* Agência 6 (GMA) foi excluída da pesquisa de seguimento (variável `sample`).
* Pesquisa de seguimento: 11-22 meses após a solicitação.
"""
from __future__ import annotations

import argparse
import json
import warnings
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import statsmodels.formula.api as smf
from linearmodels.iv import IV2SLS
from scipy import stats
from statsmodels.stats.multitest import multipletests

warnings.filterwarnings("ignore")
SEED = 20110610
ALPHA = 0.05
N_PERM = 2000

# Paleta categórica validada (slot 1 = Controle, slot 2 = Tratamento)
COR_A = "#257de0"   # Controle
COR_B = "#f47230"   # Tratamento
COR_TXT = "#191919"
COR_TXT2 = "#666666"
COR_GRID = "#e6e6e6"

FE = "C(lower_window) + C(branch) + C(app_ym)"


def slug(fam: str) -> str:
    import unicodedata
    t = unicodedata.normalize("NFKD", fam).encode("ascii", "ignore").decode()
    return "idx_" + "_".join(t.lower().replace("-", "_").split())


# ---------------------------------------------------------------------------
# 1. Carregamento e construção da amostra
# ---------------------------------------------------------------------------
def carregar(dta: Path) -> pd.DataFrame:
    df = pd.read_stata(dta, convert_categoricals=False)
    return df


def rsum(d: pd.DataFrame, prefix: str, n: int = 8) -> pd.Series:
    cols = [f"{prefix}{i}" for i in range(1, n + 1) if f"{prefix}{i}" in d]
    return d[cols].sum(axis=1, min_count=1)


def winsor(s: pd.Series, p: float = 0.99) -> pd.Series:
    hi = s.quantile(p)
    lo = s.quantile(1 - p) if (s < 0).any() else s.min()
    return s.clip(lower=lo, upper=hi)


def construir(df: pd.DataFrame) -> tuple[pd.DataFrame, dict]:
    log = {"n_bruto": int(len(df)), "n_colunas": int(df.shape[1])}

    # --- validações estruturais
    log["custid_duplicados"] = int(df["custid"].duplicated().sum())
    log["fu_survey_id_duplicados"] = int(df["fu_survey_id"].dropna().duplicated().sum())
    log["todos_randomizados"] = bool((df["css_randomizetag"] == 1).all())
    log["n_agencia_GMA_excluida"] = int((df["branch"] == 6).sum())

    d = df[df["branch"] != 6].copy()           # amostra experimental com seguimento
    log["n_experimental"] = int(len(d))

    d["treat"] = d["css_loandecision"].astype(int)
    d["app_ym"] = d["app_year"].astype(int).astype(str) + "-" + d["app_month"].astype(int).astype(str).str.zfill(2)
    d["respondeu"] = d["sample"].astype(int)    # 1 = respondeu ao seguimento
    # Adesão (take-up): empréstimo FMB registrado no sistema do banco (dado administrativo)
    d["takeup"] = d["mbxz_granted"].notna().astype(int)

    # --- covariáveis de linha de base (formulário de crédito)
    d.loc[d["age"] < 18, "age"] = np.nan        # erro de digitação (idade = 4)
    log["idade_invalida_recodificada"] = int((df.loc[df.branch != 6, "age"] < 18).sum())
    d["college"] = (d["edhi"] == 1).astype(float)
    d["sari_sari"] = (d["biztype"] == 2).astype(float)
    d["casa_propria"] = (d["css_homeownership"] == 1).astype(float)
    d["log_fluxo_semanal"] = np.log1p(d["css_netweeklyamt"].clip(lower=0))
    d["log_ativos_base"] = np.log1p(d["css_assetvalue"])
    d["log_estoque_base"] = np.log1p(d["css_stockvalue"])
    d["log_poupanca_base"] = np.log1p(d["css_amthouseholdsavings"])
    d["renda_alta"] = (d["css_netweeklyamt"] > d["css_netweeklyamt"].median()).astype(float)

    # --- resultados (somente respondentes têm dados de seguimento)
    R = d["respondeu"] == 1
    desc = [f"fu_business_description_{i}" for i in range(1, 9)]
    d["n_negocios"] = d[desc].astype(str).apply(lambda s: s.str.strip() != "").sum(axis=1).astype(float)
    d["lucro"] = rsum(d, "fu_profit_")
    d["vendas"] = rsum(d, "fu_gross_sales_")
    d["estoque"] = rsum(d, "fu_inventory_")
    d["ajudantes"] = d["fu_helpers"]
    d["negocio_fechou"] = d["fu_last_result_visit"].isin([7]).astype(float)
    d["renda_dom"] = d["fu_hh_total_inc"]
    d["gasto_alim"] = d["fu_hh_food_costs"]
    d["alim_melhorou"] = (d["fu_hh_food_comp"] >= 4).astype(float).where(d["fu_hh_food_comp"].notna())
    d["gasto_excede_renda"] = (d["fu_hh_spending"] == 1).astype(float).where(d["fu_hh_spending"].notna())
    pur = [c for c in d if c.startswith("fu_asset_pur_num_")]
    d["n_ativos_comprados"] = d[pur].sum(axis=1, min_count=1)
    d["comprou_equip"] = (d["fu_asset_pur_num_bus_equip"] > 0).astype(float).where(d["fu_asset_pur_num_bus_equip"].notna())
    d["poupanca"] = d["fu_savings"]
    d["divida_total"] = d["loans_any_wmis_before_m"]
    d["tem_divida"] = d["loans_any_wmis_dum_m"]
    d["divida_formal"] = d["loans_form_wmis_dum_m"]
    d["divida_informal"] = d["loans_inform_dum_m"]
    d["n_emprestimos"] = d["loans_any_wmis_numb_m"]
    d["emprest_p_pagar_divida"] = d["fu_dum_loan_use_pay_loans"]
    d["seguro_saude"] = d["fu_hh_h_ins_ph"]
    ins = ["fu_hh_life_ins", "fu_hh_fire_ins", "fu_hh_home_ins", "fu_hh_business_ins", "fu_hh_prop_ins", "fu_hh_car_ins"]
    d["seguro_outro"] = d[ins].max(axis=1, skipna=True).where(d[ins].notna().any(axis=1))
    d["ajuda_familia"] = d["fu_theor_loan_fr_fam"]
    d["satisf_vida"] = d["fu_happiness_satisfied_life"]
    pos = ["fu_optimism_expect_best", "fu_optimism_optimist", "fu_optimism_more_good_than_bad"]
    neg = ["fu_optimism_go_wrong", "fu_optimism_never_expect", "fu_optimism_good_things"]
    d["otimismo"] = d[pos].sum(axis=1, min_count=3) + (6 - d[neg]).sum(axis=1, min_count=3)
    d["preocupacao"] = d["fu_worry"]
    d["estresse_trab"] = d["fu_happiness_job_stressful"]
    d["escada_social"] = d["fu_ladder_self_barangay"]

    # Endividamento relativo à renda (efeito indesejado)
    d["divida_renda"] = (d["divida_total"] / d["renda_dom"].where(d["renda_dom"] > 0))

    # --- extremos: winsorização a 1%/99% das variáveis monetárias (reportada)
    monet = ["lucro", "vendas", "estoque", "renda_dom", "gasto_alim", "divida_total", "divida_renda", "n_ativos_comprados", "n_emprestimos"]
    ext = {}
    for v in monet:
        s = d.loc[R, v]
        q99 = s.quantile(0.99)
        ext[v] = {"n": int(s.notna().sum()), "p50": float(s.median()), "p99": float(q99), "max": float(s.max()),
                  "n_acima_p99": int((s > q99).sum()), "n_negativos": int((s < 0).sum())}
        d[v + "_w"] = np.nan
        d.loc[R, v + "_w"] = winsor(s)
    log["extremos"] = ext
    d["dividaw_maior_3x_renda"] = (d["divida_renda"] > 3).astype(float).where(d["divida_renda"].notna())
    return d, log


# ---------------------------------------------------------------------------
# 2. Dicionário de resultados (famílias de hipóteses)
# ---------------------------------------------------------------------------
# (variável, rótulo, família, tipo, sentido "bom" para o índice: +1/-1)
OUTCOMES = [
    ("tem_divida", "Possui empréstimo em aberto", "Crédito e endividamento", "bin", 0),
    ("divida_formal", "Empréstimo formal em aberto", "Crédito e endividamento", "bin", 0),
    ("divida_informal", "Empréstimo informal em aberto", "Crédito e endividamento", "bin", 0),
    ("n_emprestimos_w", "Nº de empréstimos em aberto", "Crédito e endividamento", "cont", 0),
    ("divida_total_w", "Saldo devedor total (PHP)", "Crédito e endividamento", "cont", 0),
    ("n_negocios", "Nº de negócios", "Atividade empreendedora", "cont", +1),
    ("ajudantes", "Nº de ajudantes/empregados", "Atividade empreendedora", "cont", +1),
    ("negocio_fechou", "Negócio encerrado", "Atividade empreendedora", "bin", -1),
    ("vendas_w", "Vendas brutas no mês (PHP)", "Atividade empreendedora", "cont", +1),
    ("lucro_w", "Lucro no mês (PHP)", "Atividade empreendedora", "cont", +1),
    ("estoque_w", "Valor do estoque (PHP)", "Atividade empreendedora", "cont", +1),
    ("renda_dom_w", "Renda domiciliar no mês (PHP)", "Renda e consumo", "cont", +1),
    ("gasto_alim_w", "Gasto com alimentação no mês (PHP)", "Renda e consumo", "cont", +1),
    ("alim_melhorou", "Qualidade da alimentação melhorou", "Renda e consumo", "bin", +1),
    ("n_ativos_comprados_w", "Nº de bens comprados no ano", "Investimento e poupança", "cont", +1),
    ("comprou_equip", "Comprou equipamento do negócio", "Investimento e poupança", "bin", +1),
    ("poupanca", "Possui poupança", "Investimento e poupança", "bin", +1),
    ("seguro_saude", "Seguro-saúde (PhilHealth)", "Gestão de risco", "bin", +1),
    ("seguro_outro", "Outro seguro (vida, casa, negócio…)", "Gestão de risco", "bin", +1),
    ("ajuda_familia", "Conseguiria empréstimo de família/amigos", "Gestão de risco", "bin", +1),
    ("satisf_vida", "Satisfação com a vida (1-4)", "Bem-estar subjetivo", "ord", +1),
    ("otimismo", "Índice de otimismo LOT-R (6-30)", "Bem-estar subjetivo", "ord", +1),
    ("preocupacao", "Sentiu preocupação/ansiedade no ano", "Bem-estar subjetivo", "bin", -1),
    ("estresse_trab", "Estresse no trabalho (1-5)", "Bem-estar subjetivo", "ord", -1),
    ("escada_social", "Posição social percebida (1-10)", "Bem-estar subjetivo", "ord", +1),
]
SECUNDARIOS = [
    ("gasto_excede_renda", "Gastos superaram a renda no ano", "Vulnerabilidade financeira", "bin", -1),
    ("divida_renda_w", "Razão saldo devedor / renda mensal", "Vulnerabilidade financeira", "cont", -1),
    ("dividaw_maior_3x_renda", "Dívida > 3× renda mensal", "Vulnerabilidade financeira", "bin", -1),
    ("emprest_p_pagar_divida", "Usou empréstimo p/ pagar outra dívida", "Vulnerabilidade financeira", "bin", -1),
]
BALANCE = [
    ("female", "Mulher"), ("age", "Idade"), ("married", "Casado(a)"), ("college", "Ensino superior completo"),
    ("css_dependents", "Nº de dependentes"), ("css_yearsinbusiness1", "Anos no negócio"),
    ("css_noofbusiness", "Nº de negócios"), ("sari_sari", "Negócio sari-sari"), ("casa_propria", "Casa e terreno próprios"),
    ("log_fluxo_semanal", "log fluxo líquido semanal"), ("log_ativos_base", "log ativos não-estoque"),
    ("log_estoque_base", "log estoque"), ("log_poupanca_base", "log poupança fora do FMB"),
    ("css_finalloanamt", "Valor do empréstimo calculado (PHP)"), ("css_creditscorefinal", "Escore de crédito"),
]


# ---------------------------------------------------------------------------
# 3. Ferramentas estatísticas
# ---------------------------------------------------------------------------
def ols_itt(d: pd.DataFrame, y: str, extra: str = "") -> dict:
    s = d[list(dict.fromkeys([y, "treat", "lower_window", "branch", "app_ym"] + ([extra] if extra else [])))].dropna()
    m = smf.ols(f"{y} ~ treat + {FE}", data=s).fit(cov_type="HC1")
    b, se = m.params["treat"], m.bse["treat"]
    ci = m.conf_int(alpha=ALPHA).loc["treat"].tolist()
    c = s[s.treat == 0][y]
    t = s[s.treat == 1][y]
    sd_c = c.std(ddof=1)
    return {"n": int(len(s)), "n_A": int(len(c)), "n_B": int(len(t)), "media_A": float(c.mean()), "media_B": float(t.mean()),
            "dp_A": float(sd_c), "itt": float(b), "ep": float(se), "ic_inf": float(ci[0]), "ic_sup": float(ci[1]),
            "p": float(m.pvalues["treat"]), "d_cohen": float(b / sd_c) if sd_c > 0 else np.nan,
            "d_ic_inf": float(ci[0] / sd_c) if sd_c > 0 else np.nan, "d_ic_sup": float(ci[1] / sd_c) if sd_c > 0 else np.nan,
            "efeito_rel_%": float(100 * b / c.mean()) if c.mean() != 0 else np.nan}


def design_matrix(s: pd.DataFrame) -> np.ndarray:
    X = pd.get_dummies(s[["lower_window", "branch", "app_ym"]].astype(str), drop_first=True).astype(float)
    X.insert(0, "const", 1.0)
    return X.to_numpy()


def perm_test(d: pd.DataFrame, y: str, rng: np.random.Generator, n_perm: int = N_PERM) -> float:
    """Inferência por aleatorização: permuta o tratamento DENTRO de cada janela
    (respeitando o desenho estratificado) e recalcula o coeficiente via FWL."""
    s = d[[y, "treat", "lower_window", "branch", "app_ym"]].dropna().reset_index(drop=True)
    X = design_matrix(s)
    Q, _ = np.linalg.qr(X)
    yv = s[y].to_numpy(float)
    ry = yv - Q @ (Q.T @ yv)

    def coef(tv):
        rt = tv - Q @ (Q.T @ tv)
        return (rt @ ry) / (rt @ rt)

    t0 = s["treat"].to_numpy(float)
    b0 = coef(t0)
    strata = s["lower_window"].to_numpy()
    idx = [np.where(strata == k)[0] for k in np.unique(strata)]
    bs = np.empty(n_perm)
    for i in range(n_perm):
        tp = t0.copy()
        for ix in idx:
            tp[ix] = rng.permutation(t0[ix])
        bs[i] = coef(tp)
    return float((np.sum(np.abs(bs) >= abs(b0)) + 1) / (n_perm + 1))


def teste_bivariado(d: pd.DataFrame, y: str, tipo: str) -> dict:
    """Testes clássicos A vs B, estratificados por janela quando aplicável."""
    s = d[[y, "treat", "lower_window"]].dropna()
    a, b = s[s.treat == 0][y], s[s.treat == 1][y]
    out = {}
    if tipo == "bin":
        # Cochran-Mantel-Haenszel (2x2 estratificado por janela)
        tabs = []
        for _, g in s.groupby("lower_window"):
            t = pd.crosstab(g["treat"], g[y]).reindex(index=[0, 1], columns=[0, 1], fill_value=0).to_numpy()
            tabs.append(t)
        from statsmodels.stats.contingency_tables import StratifiedTable
        st = StratifiedTable(tabs)
        r = st.test_null_odds(correction=False)
        out = {"teste": "Cochran-Mantel-Haenszel", "estat": float(r.statistic), "p_teste": float(r.pvalue),
               "OR_MH": float(st.oddsratio_pooled)}
    else:
        # Welch (diferença de médias) e Mann-Whitney / van Elteren simplificado
        tw = stats.ttest_ind(b, a, equal_var=False)
        mw = stats.mannwhitneyu(b, a, alternative="two-sided")
        # efeito de probabilidade de superioridade (A12 de Vargha-Delaney)
        a12 = mw.statistic / (len(a) * len(b))
        out = {"teste": "Welch t / Mann-Whitney", "estat": float(tw.statistic), "p_teste": float(tw.pvalue),
               "p_mann_whitney": float(mw.pvalue), "A12": float(a12)}
    return out


def indice_familia(d: pd.DataFrame, itens: list[tuple]) -> pd.Series:
    """Índice padronizado (Kling, Liebman & Katz 2007): média dos z-escores
    padronizados pela média/DP do grupo controle, orientados no sentido "bom"."""
    zs = []
    for v, *_rest, sinal in itens:
        s = d[v]
        c = s[d.treat == 0]
        z = (s - c.mean()) / c.std(ddof=1)
        zs.append(z * (sinal if sinal != 0 else 1))
    Z = pd.concat(zs, axis=1)
    idx = Z.mean(axis=1, skipna=True).where(Z.notna().sum(axis=1) >= max(1, len(itens) // 2))
    c = idx[d.treat == 0]
    return (idx - c.mean()) / c.std(ddof=1)


def lee_bounds(d: pd.DataFrame, y: str) -> dict:
    """Limites de Lee (2009) para atrito diferencial (versão não condicional)."""
    s = d[["treat", "respondeu", y]].copy()
    q = {g: s[s.treat == g]["respondeu"].mean() for g in (0, 1)}
    more = 1 if q[1] >= q[0] else 0
    less = 1 - more
    p_trim = (q[more] - q[less]) / q[more]
    ym = s[(s.treat == more) & s[y].notna()][y].sort_values().to_numpy()
    yl = s[(s.treat == less) & s[y].notna()][y].mean()
    k = int(np.floor(p_trim * len(ym)))
    low_mean = ym[: len(ym) - k].mean() if k > 0 else ym.mean()
    high_mean = ym[k:].mean() if k > 0 else ym.mean()
    sgn = 1 if more == 1 else -1
    bounds = sorted([sgn * (low_mean - yl), sgn * (high_mean - yl)])
    return {"taxa_resp_A": float(q[0]), "taxa_resp_B": float(q[1]), "prop_aparada": float(p_trim),
            "lim_inf": float(bounds[0]), "lim_sup": float(bounds[1])}


# ---------------------------------------------------------------------------
# 4. Gráficos
# ---------------------------------------------------------------------------
def _estilo(ax):
    for sp in ("top", "right"):
        ax.spines[sp].set_visible(False)
    for sp in ("left", "bottom"):
        ax.spines[sp].set_color("#bdbdbd")
    ax.tick_params(colors=COR_TXT2, labelsize=9)
    ax.grid(axis="x", color=COR_GRID, lw=0.8)
    ax.set_axisbelow(True)


def fig_adesao_atrito(d, outdir):
    fig, ax = plt.subplots(figsize=(7.2, 3.6), dpi=150)
    cats = ["Recebeu empréstimo FMB\n(adesão, dado administrativo)", "Respondeu ao seguimento\n(taxa de resposta)"]
    va = [d[d.treat == 0].takeup.mean(), d[d.treat == 0].respondeu.mean()]
    vb = [d[d.treat == 1].takeup.mean(), d[d.treat == 1].respondeu.mean()]
    y = np.arange(len(cats))
    h = 0.36
    ax.barh(y + h / 2 + 0.01, va, height=h, color=COR_A, label="A · Controle", edgecolor="white", lw=2)
    ax.barh(y - h / 2 - 0.01, vb, height=h, color=COR_B, label="B · Tratamento", edgecolor="white", lw=2)
    for i in range(len(cats)):
        ax.text(va[i] + 0.01, y[i] + h / 2, f"{va[i]:.1%}", va="center", fontsize=9, color=COR_TXT)
        ax.text(vb[i] + 0.01, y[i] - h / 2, f"{vb[i]:.1%}", va="center", fontsize=9, color=COR_TXT)
    ax.set_yticks(y, cats, fontsize=9, color=COR_TXT)
    ax.set_xlim(0, 1.08)
    ax.xaxis.set_major_formatter(matplotlib.ticker.PercentFormatter(1.0))
    _estilo(ax)
    ax.legend(frameon=False, fontsize=9, loc="lower right")
    ax.set_title("Adesão ao crédito e resposta ao seguimento por grupo", fontsize=11, color=COR_TXT, loc="left")
    fig.tight_layout()
    fig.savefig(outdir / "fig1_adesao_atrito.png")
    plt.close(fig)


def fig_forest(res: pd.DataFrame, outdir, nome="fig2_efeitos_padronizados.png", titulo=None):
    r = res.iloc[::-1].reset_index(drop=True)
    fig, ax = plt.subplots(figsize=(8, 0.32 * len(r) + 1.4), dpi=150)
    y = np.arange(len(r))
    sig = r["p_holm"] < ALPHA
    ax.axvline(0, color="#9c9c9c", lw=1)
    ax.hlines(y, r["d_ic_inf"], r["d_ic_sup"], color=COR_B, lw=2)
    ax.scatter(r["d_cohen"][~sig], y[~sig], s=40, facecolor="white", edgecolor=COR_B, lw=2, zorder=3, label="IC 95% inclui zero após Holm")
    ax.scatter(r["d_cohen"][sig], y[sig], s=48, color=COR_B, edgecolor="white", lw=1.5, zorder=3, label="Significativo (Holm, 5%)")
    ax.set_yticks(y, r["rotulo"], fontsize=8.5, color=COR_TXT)
    ax.set_xlabel("Efeito ITT em desvios-padrão do grupo controle (IC 95%)", fontsize=9, color=COR_TXT2)
    # separadores de família
    fam = r["familia"].tolist()
    for i in range(1, len(fam)):
        if fam[i] != fam[i - 1]:
            ax.axhline(i - 0.5, color=COR_GRID, lw=1)
    _estilo(ax)
    ax.legend(frameon=False, fontsize=8, loc="lower right")
    ax.set_title(titulo or "Efeitos da aprovação sorteada (ITT), padronizados", fontsize=11, color=COR_TXT, loc="left")
    fig.tight_layout()
    fig.savefig(outdir / nome)
    plt.close(fig)


def fig_ecdf(d, outdir):
    R = d[d.respondeu == 1]
    fig, axes = plt.subplots(1, 3, figsize=(11, 3.6), dpi=150)
    for ax, (v, lab) in zip(axes, [("lucro_w", "Lucro mensal (PHP, winsorizado)"), ("renda_dom_w", "Renda domiciliar mensal (PHP, winsorizada)"),
                                   ("divida_total_w", "Saldo devedor total (PHP, winsorizado)")]):
        for g, cor, nm in [(0, COR_A, "A · Controle"), (1, COR_B, "B · Tratamento")]:
            x = np.sort(R[R.treat == g][v].dropna().to_numpy())
            ax.step(x, np.arange(1, len(x) + 1) / len(x), where="post", color=cor, lw=2, label=nm)
        ax.set_xscale("symlog", linthresh=1000)
        ax.set_xticks([0, 1e3, 1e4, 1e5], ["0", "1 mil", "10 mil", "100 mil"])
        ax.xaxis.set_minor_locator(matplotlib.ticker.NullLocator())
        ax.set_title(lab, fontsize=9.5, color=COR_TXT, loc="left")
        ax.set_ylabel("Proporção acumulada", fontsize=8.5, color=COR_TXT2)
        _estilo(ax)
        ax.grid(axis="y", color=COR_GRID, lw=0.8)
    axes[0].legend(frameon=False, fontsize=8.5, loc="upper left")
    fig.suptitle("Distribuições acumuladas por grupo (escala log simétrica)", fontsize=11, color=COR_TXT, x=0.01, ha="left")
    fig.tight_layout()
    fig.savefig(outdir / "fig3_ecdf_lucro_renda_divida.png")
    plt.close(fig)


def fig_hetero(het: pd.DataFrame, outdir):
    outs = het["rotulo"].unique().tolist()
    fig, axes = plt.subplots(1, len(outs), figsize=(3.0 * len(outs), 3.9), dpi=150, sharey=True)
    for ax, o in zip(np.atleast_1d(axes), outs):
        h = het[het.rotulo == o].reset_index(drop=True)
        y = np.arange(len(h))[::-1]
        ax.axvline(0, color="#9c9c9c", lw=1)
        ax.hlines(y, h["d_ic_inf"], h["d_ic_sup"], color=COR_B, lw=2)
        ax.scatter(h["d_cohen"], y, s=30, color=COR_B, edgecolor="white", lw=1.5, zorder=3)
        ax.set_yticks(y, h["subgrupo"], fontsize=8, color=COR_TXT)
        ax.set_title(o, fontsize=9, color=COR_TXT, loc="left")
        _estilo(ax)
    fig.supxlabel("Efeito ITT em DP do controle do subgrupo (IC 95%)", fontsize=9, color=COR_TXT2)
    fig.suptitle("Heterogeneidade do efeito por segmento socioeconômico", fontsize=11, color=COR_TXT, x=0.01, ha="left")
    fig.tight_layout()
    fig.savefig(outdir / "fig4_heterogeneidade.png")
    plt.close(fig)


def fig_divida_vs_renda(res_all: pd.DataFrame, outdir):
    sel = ["divida_total_w", "n_emprestimos_w", "renda_dom_w", "lucro_w", "gasto_alim_w", "divida_renda_w"]
    r = res_all.set_index("var").loc[sel].reset_index()
    fig, ax = plt.subplots(figsize=(7.6, 3.4), dpi=150)
    y = np.arange(len(r))[::-1]
    rel = r["efeito_rel_%"]
    lo = 100 * r["ic_inf"] / r["media_A"]
    hi = 100 * r["ic_sup"] / r["media_A"]
    ax.axvline(0, color="#9c9c9c", lw=1)
    ax.hlines(y, lo, hi, color=COR_B, lw=2)
    ax.scatter(rel, y, s=34, color=COR_B, edgecolor="white", lw=1.5, zorder=3)
    for yi, v in zip(y, rel):
        ax.text(v, yi + 0.22, f"{v:+.0f}%", ha="center", fontsize=8, color=COR_TXT)
    ax.set_yticks(y, r["rotulo"], fontsize=8.5, color=COR_TXT)
    ax.set_xlabel("Efeito ITT em % da média do controle (IC 95%)", fontsize=9, color=COR_TXT2)
    _estilo(ax)
    ax.set_title("Endividamento cresce mais do que renda e lucro?", fontsize=11, color=COR_TXT, loc="left", pad=16)
    fig.tight_layout()
    fig.savefig(outdir / "fig5_divida_vs_renda.png")
    plt.close(fig)


# ---------------------------------------------------------------------------
# 5. Pipeline principal
# ---------------------------------------------------------------------------
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dta", default="dados/Microcredit_in_Theory_and_Practice.dta")
    ap.add_argument("--out", default=".")
    ap.add_argument("--nperm", type=int, default=N_PERM)
    a = ap.parse_args()
    out = Path(a.out)
    (out / "figuras").mkdir(parents=True, exist_ok=True)
    (out / "resultados").mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(SEED)

    d, log = construir(carregar(Path(a.dta)))
    R = d[d.respondeu == 1].copy()

    # ---------------- 5.1 Desenho, adesão e atrito
    desenho = (d.groupby(["lower_window", "treat"]).size().unstack().rename(columns={0: "A_controle", 1: "B_tratamento"}))
    desenho["P(B)"] = desenho["B_tratamento"] / desenho.sum(axis=1)
    desenho.to_csv(out / "resultados/desenho_estratos.csv")

    fs = smf.ols(f"takeup ~ treat + {FE}", data=d).fit(cov_type="HC1")
    att = smf.ols(f"respondeu ~ treat + {FE}", data=d).fit(cov_type="HC1")
    att_int = smf.ols(f"respondeu ~ treat*female + treat*college + treat*renda_alta + {FE}", data=d).fit(cov_type="HC1")
    terms = [t for t in att_int.params.index if t.startswith("treat:")]
    w_att = att_int.wald_test(" , ".join(f"{t} = 0" for t in terms), scalar=True)
    adesao = {
        "takeup_A": float(d[d.treat == 0].takeup.mean()), "takeup_B": float(d[d.treat == 1].takeup.mean()),
        "primeiro_estagio": float(fs.params["treat"]), "primeiro_estagio_ep": float(fs.bse["treat"]),
        "primeiro_estagio_F": float((fs.params["treat"] / fs.bse["treat"]) ** 2),
        "resp_A": float(d[d.treat == 0].respondeu.mean()), "resp_B": float(d[d.treat == 1].respondeu.mean()),
        "atrito_dif": float(att.params["treat"]), "atrito_ep": float(att.bse["treat"]), "atrito_p": float(att.pvalues["treat"]),
        "atrito_interacoes_p": float(w_att.pvalue),
    }

    # ---------------- 5.2 Balanceamento (amostra experimental e respondentes)
    bal_rows = []
    for nome, base in [("experimental", d), ("respondentes", R)]:
        for v, lab in BALANCE:
            r = ols_itt(base, v)
            bal_rows.append({"amostra": nome, "var": v, "rotulo": lab, "media_A": r["media_A"], "media_B": r["media_B"],
                             "dif_ajust": r["itt"], "p": r["p"], "dif_padron": r["d_cohen"], "n": r["n"]})
    bal = pd.DataFrame(bal_rows)
    joint = {}
    for nome, base in [("experimental", d), ("respondentes", R)]:
        cv = [v for v, _ in BALANCE if v != "css_creditscorefinal"]
        s = base[["treat", "lower_window", "branch", "app_ym"] + cv].dropna()
        m = smf.ols(f"treat ~ {' + '.join(cv)} + {FE}", data=s).fit(cov_type="HC1")
        w = m.wald_test(" , ".join(f"{v} = 0" for v in cv), scalar=True)
        joint[nome] = {"F": float(w.statistic), "p": float(w.pvalue), "n": int(len(s))}
    bal.to_csv(out / "resultados/balanceamento.csv", index=False)

    # ---------------- 5.3 Descritivas
    desc_rows = []
    for v, lab, fam, tipo, _ in OUTCOMES + SECUNDARIOS:
        for g in (0, 1):
            s = R[R.treat == g][v]
            desc_rows.append({"var": v, "rotulo": lab, "familia": fam, "grupo": "A" if g == 0 else "B",
                              "n": int(s.notna().sum()), "ausentes": int(s.isna().sum()), "media": s.mean(),
                              "dp": s.std(), "p25": s.quantile(.25), "mediana": s.median(), "p75": s.quantile(.75)})
    descr = pd.DataFrame(desc_rows)
    descr.to_csv(out / "resultados/descritivas.csv", index=False)
    miss = R[[v for v, *_ in OUTCOMES + SECUNDARIOS]].isna().mean().rename("prop_ausente")
    miss_t = R[[v for v, *_ in OUTCOMES + SECUNDARIOS]].isna().groupby(R.treat).mean().T
    miss_t.columns = ["ausente_A", "ausente_B"]
    pd.concat([miss, miss_t], axis=1).to_csv(out / "resultados/ausentes.csv")

    # ---------------- 5.4 Índices por família
    fams = {}
    for v, lab, fam, tipo, sg in OUTCOMES:
        fams.setdefault(fam, []).append((v, lab, fam, tipo, sg))
    for fam, itens in fams.items():
        if fam == "Crédito e endividamento":
            itens = [(v, l, f, t, 1) for v, l, f, t, _ in itens]   # sentido = "mais crédito"
        R[slug(fam)] = indice_familia(R, itens)
    d = d.join(R[[c for c in R if c.startswith("idx_")]])

    # ---------------- 5.5 Testes: ITT + testes clássicos + permutação
    rows = []
    for v, lab, fam, tipo, sg in OUTCOMES + SECUNDARIOS:
        r = ols_itt(R, v)
        r.update(teste_bivariado(R, v, tipo))
        # Robustez: ANCOVA com covariáveis de linha de base (inclui escore de crédito)
        cov = ["css_creditscorefinal", "female", "college", "married", "log_fluxo_semanal", "css_yearsinbusiness1"]
        sc = R[[v, "treat", "lower_window", "branch", "app_ym"] + cov].dropna()
        mc = smf.ols(f"{v} ~ treat + {' + '.join(cov)} + {FE}", data=sc).fit(cov_type="HC1")
        r["itt_cov"], r["p_cov"] = float(mc.params["treat"]), float(mc.pvalues["treat"])
        r["p_perm"] = perm_test(R, v, rng, a.nperm)
        rows.append({"var": v, "rotulo": lab, "familia": fam, "tipo": tipo, **r})
    res = pd.DataFrame(rows)
    prim = res["familia"] != "Vulnerabilidade financeira"
    res["p_holm"] = np.nan
    for fam, g in res.groupby("familia"):
        res.loc[g.index, "p_holm"] = multipletests(g["p"], method="holm")[1]
    res.loc[prim, "p_bh_global"] = multipletests(res.loc[prim, "p"], method="fdr_bh")[1]
    res.loc[~prim, "p_bh_global"] = multipletests(res.loc[~prim, "p"], method="fdr_bh")[1]
    res.to_csv(out / "resultados/resultados_itt.csv", index=False)

    idx_rows = []
    for fam in fams:
        r = ols_itt(R, slug(fam))
        r["p_perm"] = perm_test(R, slug(fam), rng, a.nperm)
        idx_rows.append({"familia": fam, **r})
    idx = pd.DataFrame(idx_rows)
    idx["p_holm_indices"] = multipletests(idx["p"], method="holm")[1]
    idx.to_csv(out / "resultados/indices_familia.csv", index=False)

    # ---------------- 5.6 TOT / LATE (2SLS): efeito de efetivamente receber o crédito
    tot_rows = []
    for v, lab, fam, tipo, _ in OUTCOMES + SECUNDARIOS:
        s = R[[v, "treat", "takeup", "lower_window", "branch", "app_ym"]].dropna()
        ex = pd.get_dummies(s[["lower_window", "branch", "app_ym"]].astype(str), drop_first=True).astype(float)
        ex.insert(0, "const", 1.0)
        m = IV2SLS(s[v], ex, s[["takeup"]], s[["treat"]]).fit(cov_type="robust")
        ci = m.conf_int().loc["takeup"]
        tot_rows.append({"var": v, "rotulo": lab, "tot": float(m.params["takeup"]), "ep": float(m.std_errors["takeup"]),
                         "ic_inf": float(ci["lower"]), "ic_sup": float(ci["upper"]), "p": float(m.pvalues["takeup"])})
    tot = pd.DataFrame(tot_rows)
    tot.to_csv(out / "resultados/tot_2sls.csv", index=False)

    # ---------------- 5.7 Robustez ao atrito: IPW e limites de Lee
    pm = smf.logit(f"respondeu ~ treat + female + college + married + css_yearsinbusiness1 + log_fluxo_semanal + C(lower_window) + C(branch)",
                   data=d.dropna(subset=["female", "college", "married", "css_yearsinbusiness1", "log_fluxo_semanal"])).fit(disp=0)
    d["p_resp"] = pm.predict(d)
    R["w_ipw"] = 1 / d.loc[R.index, "p_resp"]
    rob_rows = []
    for v, lab, *_ in OUTCOMES + SECUNDARIOS:
        s = R[[v, "treat", "lower_window", "branch", "app_ym", "w_ipw"]].dropna()
        m = smf.wls(f"{v} ~ treat + {FE}", data=s, weights=s["w_ipw"]).fit(cov_type="HC1")
        lb = lee_bounds(d, v)
        rob_rows.append({"var": v, "rotulo": lab, "itt_ipw": float(m.params["treat"]), "p_ipw": float(m.pvalues["treat"]), **lb})
    rob = pd.DataFrame(rob_rows)
    rob.to_csv(out / "resultados/robustez_atrito.csv", index=False)

    # ---------------- 5.8 Heterogeneidade
    segs = [("female", "Mulher", "Homem"), ("renda_alta", "Fluxo de caixa acima da mediana", "Fluxo de caixa abaixo da mediana"),
            ("college", "Ensino superior", "Sem ensino superior"), ("lower_window", "Janela de risco maior (escore ≤45)", "Janela de risco menor (46-64)")]
    het_out = [("lucro_w", "Lucro mensal"), ("renda_dom_w", "Renda domiciliar"), ("divida_total_w", "Saldo devedor"),
               ("n_negocios", "Nº de negócios"), ("ajudantes", "Nº de ajudantes"), ("idx_bem_estar_subjetivo", "Índice de bem-estar"),
               ("gasto_excede_renda", "Gastos > renda")]
    het_rows, int_rows = [], []
    for seg, l1, l0 in segs:
        for v, lab in het_out:
            for val, nm in [(1, l1), (0, l0)]:
                sub = R[R[seg] == val]
                r = ols_itt(sub, v)
                het_rows.append({"segmento": seg, "subgrupo": nm, "var": v, "rotulo": lab, **r})
            s = R[list(dict.fromkeys([v, "treat", seg, "lower_window", "branch", "app_ym"]))].dropna()
            fe = FE if seg != "lower_window" else "C(branch) + C(app_ym)"
            m = smf.ols(f"{v} ~ treat*{seg} + {fe}", data=s).fit(cov_type="HC1")
            term = f"treat:{seg}"
            int_rows.append({"segmento": seg, "var": v, "rotulo": lab, "interacao": float(m.params[term]),
                             "ep": float(m.bse[term]), "p_interacao": float(m.pvalues[term])})
    het = pd.DataFrame(het_rows)
    inter = pd.DataFrame(int_rows)
    inter["p_bh"] = multipletests(inter["p_interacao"], method="fdr_bh")[1]
    het.to_csv(out / "resultados/heterogeneidade_subgrupos.csv", index=False)
    inter.to_csv(out / "resultados/heterogeneidade_interacoes.csv", index=False)

    # ---------------- 5.9 Poder estatístico: efeito mínimo detectável (80%, 5%)
    mde = []
    for _, r in res.iterrows():
        mde.append({"var": r["var"], "rotulo": r["rotulo"], "MDE_abs": 2.8 * r["ep"], "MDE_dp": 2.8 * r["ep"] / r["dp_A"] if r["dp_A"] > 0 else np.nan})
    pd.DataFrame(mde).to_csv(out / "resultados/mde.csv", index=False)

    # ---------------- 5.10 Gráficos
    fo = out / "figuras"
    fig_adesao_atrito(d, fo)
    fig_forest(res[prim].reset_index(drop=True), fo)
    fig_ecdf(R, fo)
    hsel = het[het["var"].isin(["lucro_w", "divida_total_w", "n_negocios", "idx_bem_estar_subjetivo"])
               & het["segmento"].isin(["female", "renda_alta", "college", "lower_window"])].copy()
    fig_hetero(hsel, fo)
    fig_divida_vs_renda(res, fo)

    # ---------------- 5.11 Exporta resumo JSON
    resumo = {"log_validacao": log, "adesao_atrito": adesao, "balanceamento_conjunto": joint,
              "desenho": desenho.reset_index().to_dict(orient="records"),
              "resultados": res.to_dict(orient="records"), "indices": idx.to_dict(orient="records"),
              "tot": tot.to_dict(orient="records"), "robustez": rob.to_dict(orient="records"),
              "heterogeneidade": het.to_dict(orient="records"), "interacoes": inter.to_dict(orient="records"),
              "balanceamento": bal.to_dict(orient="records"), "descritivas": descr.to_dict(orient="records"),
              "mde": mde, "n_respondentes": int(len(R))}
    with open(out / "resultados/resumo.json", "w", encoding="utf-8") as f:
        json.dump(resumo, f, ensure_ascii=False, indent=1, default=lambda o: None if (isinstance(o, float) and np.isnan(o)) else o)

    # ---------------- 5.12 Impressão
    pd.set_option("display.width", 220)
    print("== Validação ==", json.dumps({k: v for k, v in log.items() if k != "extremos"}, ensure_ascii=False))
    print("== Desenho ==\n", desenho)
    print("== Adesão/atrito ==", json.dumps(adesao, indent=1))
    print("== Balanceamento conjunto ==", joint)
    print(bal.round(3).to_string())
    print("== ITT ==")
    print(res[["rotulo", "n", "media_A", "media_B", "itt", "ic_inf", "ic_sup", "p", "p_perm", "itt_cov", "p_cov", "p_holm", "p_bh_global", "d_cohen", "efeito_rel_%"]].round(3).to_string())
    print("== Índices ==\n", idx[["familia", "n", "itt", "ic_inf", "ic_sup", "p", "p_perm", "p_holm_indices"]].round(3).to_string())
    print("== TOT ==\n", tot.round(3).to_string())
    print("== Robustez ==\n", rob.round(3).to_string())
    print("== Interações ==\n", inter.round(3).to_string())


if __name__ == "__main__":
    main()
