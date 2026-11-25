"""Etapa 05 - Lei de Benford (mede o afastamento; não explica a causa).

Uso: .venv/bin/python analise/05_benford.py
"""
import sys
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from scipy.stats import chisquare

RAIZ = Path(__file__).resolve().parent.parent
SAIDAS = RAIZ / "saidas"

VALOR_MIN = 10.00        # só valores de R$ 10 ou mais
FORN_MIN_PAG = 50        # fornecedores com 50 ou mais pagamentos
P_LIMIAR = 0.001         # critério por fornecedor: qui-quadrado
MAD_REF = 0.015          # só para comparação (não é o critério)
ESP = {"valores": 5407, "mad": 0.0050, "qui": 13.8, "testados": 24, "fora": ["F077"]}

DIG = np.arange(1, 10)
PROP_ESP = np.log10(1 + 1 / DIG)


def primeiro_digito(v):
    s = (v.abs() * 100).round().astype("int64").astype(str)  # centavos inteiros, sem notação científica
    return s.str[0].astype(int)


def medidas(valores):
    d = primeiro_digito(valores)
    obs = d.value_counts().reindex(DIG, fill_value=0).to_numpy()
    n = obs.sum()
    prop = obs / n
    mad = float(np.mean(np.abs(prop - PROP_ESP)))
    qui, p = chisquare(obs, f_exp=PROP_ESP * n)
    return obs, prop, mad, float(qui), float(p), int(n)


pg = pd.read_csv(SAIDAS / "pagamentos.csv", dtype={"fornecedor_id": str})
pg = pg[pg["valor"] >= VALOR_MIN].copy()

obs, prop, mad, qui, p, n = medidas(pg["valor"])
tot = pd.DataFrame({"digito": DIG, "observado": obs, "proporcao_observada": prop.round(6),
                    "proporcao_esperada": PROP_ESP.round(6)})
tot.to_csv(SAIDAS / "benford_total.csv", index=False)

fig, ax = plt.subplots(figsize=(8, 4.5), dpi=150)
w = 0.4
ax.bar(DIG - w / 2, prop, w, label="Observada", color="#2a6f97")
ax.bar(DIG + w / 2, PROP_ESP, w, label="Esperada (Benford)", color="#b8b8b8")
ax.set_xticks(DIG)
ax.set_xlabel("Primeiro dígito significativo")
ax.set_ylabel("Proporção dos pagamentos")
ax.set_title(f"Primeiro dígito dos pagamentos de R$ 10 ou mais (n = {n})")
ax.legend(frameon=False)
ax.spines[["top", "right"]].set_visible(False)
fig.tight_layout()
fig.savefig(SAIDAS / "benford.png")

linhas = []
for f, g in pg.groupby("fornecedor_id"):
    if len(g) >= FORN_MIN_PAG:
        _, _, m, q, pv, k = medidas(g["valor"])
        linhas.append({"fornecedor_id": f, "pagamentos": k, "mad": round(m, 4),
                       "qui_quadrado": round(q, 1), "p_valor": pv})
fo = pd.DataFrame(linhas).sort_values("p_valor")
fo.to_csv(SAIDAS / "benford_fornecedores.csv", index=False)

fora = fo.loc[fo["p_valor"] < P_LIMIAR, "fornecedor_id"].tolist()
pg["fornecedor_fora_benford"] = pg["fornecedor_id"].isin(fora)
todos = pd.read_csv(SAIDAS / "pagamentos.csv", dtype={"fornecedor_id": str})[["pagamento_id"]]
sin = todos.merge(pg[["pagamento_id", "fornecedor_fora_benford"]], how="left", on="pagamento_id")
sin["fornecedor_fora_benford"] = sin["fornecedor_fora_benford"].fillna(False).astype(bool)
sin.to_csv(SAIDAS / "sinais_benford.csv", index=False)

mad_alto = int((fo["mad"] > MAD_REF).sum())
print(f"valores={n} | MAD={mad:.4f} | qui-quadrado={qui:.1f} (p={p:.3f})")
print(f"fornecedores testados={len(fo)} | fora (p<{P_LIMIAR})={fora} | MAD>{MAD_REF}: {mad_alto}")
print("\nCinco menores p-valores:")
print(fo.head(5).to_string(index=False))
res = {"valores": n, "mad": round(mad, 4), "qui": round(qui, 1), "testados": len(fo), "fora": fora}
div = [f"{k}: {res[k]} (esperado {ESP[k]})" for k in ESP if res[k] != ESP[k]]
if div:
    print("DIVERGÊNCIAS:", *div, sep="\n - ")
    sys.exit(1)
print("Conferência com o esperado: sem divergências.")
