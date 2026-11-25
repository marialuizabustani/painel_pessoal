"""Etapa 02 - Limpeza para evitar alarmes falsos.

Ordem: (1) contar sem cadastro; (2) normalizar fornecedor_id e recontar;
(3) manter só tipo == pagamento; (4) resumo e alçada.
Uso: .venv/bin/python analise/02_limpeza.py
"""
import sys
from pathlib import Path

import pandas as pd

RAIZ = Path(__file__).resolve().parent.parent
ENTRADA, SAIDAS = RAIZ / "entrada", RAIZ / "saidas"
SAIDAS.mkdir(exist_ok=True)

ALCADA = 10000.00
ESP = {"sem_cad_antes": 61, "mudaram": 47, "sem_cad_depois": 14,
       "pagamentos": 5408, "total": 46918492.83, "alcada": 929}

cp = pd.read_csv(ENTRADA / "contas_a_pagar.csv", dtype={"fornecedor_id": str})
fo = pd.read_csv(ENTRADA / "fornecedores.csv", dtype={"fornecedor_id": str})
cadastro = set(fo["fornecedor_id"])
n0 = len(cp)

# 1. sem cadastro (código como veio)
sem_antes = int((~cp["fornecedor_id"].isin(cadastro)).sum())

# 2. normalizar
cp["fornecedor_id_original"] = cp["fornecedor_id"]
cp["fornecedor_id"] = cp["fornecedor_id"].str.strip().str.upper()
mudaram = int((cp["fornecedor_id"] != cp["fornecedor_id_original"]).sum())
sem_depois = int((~cp["fornecedor_id"].isin(cadastro)).sum())
n1 = len(cp)

# 3. só pagamentos
pag = cp[cp["tipo"] == "pagamento"].copy()
n2 = len(pag)

# 4. resumo
total = round(float(pag["valor"].sum()), 2)
na_alcada = int((pag["valor"] >= ALCADA).sum())

pag.to_csv(SAIDAS / "pagamentos.csv", index=False)
regras = pd.DataFrame([
    {"regra": "normalizar_fornecedor",
     "justificativa": "códigos exportados com minúsculas ou espaços",
     "linhas_antes": n0, "linhas_depois": n1},
    {"regra": "excluir_estornos",
     "justificativa": "estornos não são saída de caixa e ficam fora dos testes",
     "linhas_antes": n1, "linhas_depois": n2},
])
regras.to_csv(SAIDAS / "regras_de_limpeza.csv", index=False)

print(regras.to_string(index=False))
res = {"sem_cad_antes": sem_antes, "mudaram": mudaram, "sem_cad_depois": sem_depois,
       "pagamentos": n2, "total": total, "alcada": na_alcada}
print(res)
div = [f"{k}: {res[k]} (esperado {ESP[k]})" for k in ESP if res[k] != ESP[k]]
if div:
    print("DIVERGÊNCIAS:", *div, sep="\n - ")
    sys.exit(1)
print("Conferência com o esperado: sem divergências.")
