"""Etapa 04 - Sinais ligados à alçada de aprovação de R$ 10.000.

Marca pagamentos; não remove nenhum. Uso: .venv/bin/python analise/04_alcada.py
"""
import sys
from pathlib import Path

import pandas as pd

RAIZ = Path(__file__).resolve().parent.parent
SAIDAS = RAIZ / "saidas"

# Parâmetros (vêm do prompt)
FAIXA_MIN, FAIXA_MAX = 9000.00, 9999.99
JANELA_DIAS = 6          # até 6 dias de diferença, inclusive o próprio pagamento
SOMA_MIN = 10000.00      # soma mínima dos pagamentos da janela
MIN_PAGAMENTOS = 2       # pagamentos mínimos na janela
REDONDO_MIN, REDONDO_MULT = 1000.00, 100.00
FORN_MIN_PAG, FORN_MIN_PROP = 10, 0.30

ESP = {"faixa": 116, "fracionamento": 15, "redondos": 64, "concentrados": 40}

p = pd.read_csv(SAIDAS / "pagamentos.csv", dtype={"fornecedor_id": str},
                parse_dates=["data_pagamento"])
cent = (p["valor"] * 100).round().astype("int64")

# 1. fracionamento
faixa = (cent >= round(FAIXA_MIN * 100)) & (cent <= round(FAIXA_MAX * 100))
p["fracionamento"] = False
for (_, _), g in p[faixa].groupby(["fornecedor_id", "solicitante"]):
    for i, r in g.iterrows():
        j = g[(g["data_pagamento"] - r["data_pagamento"]).abs().dt.days <= JANELA_DIAS]
        if len(j) >= MIN_PAGAMENTOS and j["valor"].sum() >= SOMA_MIN:
            p.loc[i, "fracionamento"] = True

# 2. valor redondo
p["valor_redondo"] = (cent >= round(REDONDO_MIN * 100)) & (cent % round(REDONDO_MULT * 100) == 0)

# 3. redondo concentrado
por_forn = p.groupby("fornecedor_id").agg(pagamentos=("pagamento_id", "size"),
                                          redondos=("valor_redondo", "sum"))
por_forn["proporcao"] = por_forn["redondos"] / por_forn["pagamentos"]
forn_conc = por_forn[(por_forn["pagamentos"] >= FORN_MIN_PAG) & (por_forn["proporcao"] >= FORN_MIN_PROP)].index
p["redondo_concentrado"] = p["valor_redondo"] & p["fornecedor_id"].isin(forn_conc)

p[["pagamento_id", "fracionamento", "valor_redondo", "redondo_concentrado"]].to_csv(
    SAIDAS / "sinais_alcada.csv", index=False)

res = {"faixa": int(faixa.sum()), "fracionamento": int(p["fracionamento"].sum()),
       "redondos": int(p["valor_redondo"].sum()), "concentrados": int(p["redondo_concentrado"].sum())}
print(res)
print("\nGrupos marcados (fornecedor_id, solicitante, pagamentos_marcados):")
gm = (p[p["fracionamento"]].groupby(["fornecedor_id", "solicitante"]).size()
      .rename("pagamentos_marcados").reset_index())
print(gm.to_string(index=False))
# Pergunta para o exame (não é conclusão): o solicitante S14 aparece nos grupos marcados de
# dois fornecedores (F023 e F089). Qual é a atribuição de S14 e há motivo operacional
# para ele solicitar pagamentos a ambos os fornecedores?
print("\nSolicitantes marcados em mais de um fornecedor:")
print(gm.groupby("solicitante")["fornecedor_id"].nunique().loc[lambda s: s > 1])
print("\nQuatro maiores proporções de redondos (fornecedores com >= 10 pagamentos):")
print(por_forn[por_forn["pagamentos"] >= FORN_MIN_PAG].sort_values("proporcao", ascending=False).head(4).round(4))
div = [f"{k}: {res[k]} (esperado {ESP[k]})" for k in ESP if res[k] != ESP[k]]
if div:
    print("DIVERGÊNCIAS:", *div, sep="\n - ")
    sys.exit(1)
print("Conferência com o esperado: sem divergências.")
