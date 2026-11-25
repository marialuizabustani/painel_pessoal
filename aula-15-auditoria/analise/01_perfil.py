"""Etapa 01 - Perfil da base recebida (cadeia de custódia).

Descreve os dois CSV de entrada/. Não limpa, não corrige, não remove registros.
Uso: .venv/bin/python analise/01_perfil.py
"""
import hashlib
import sys
from datetime import date
from pathlib import Path

import pandas as pd

RAIZ = Path(__file__).resolve().parent.parent
ENTRADA = RAIZ / "entrada"
SAIDAS = RAIZ / "saidas"
SAIDAS.mkdir(exist_ok=True)

# Valores esperados (vêm do prompt)
ESPERADO = {
    "contas_a_pagar.csv": {"sha": "b3898f2d", "linhas": 5440},
    "fornecedores.csv": {"sha": "2a5fede2", "linhas": 120},
}
ESP_COLUNAS = 7
ESP_DUPLICADOS = 0
ESP_PAGAMENTOS = 5408
ESP_ESTORNOS = 32
ESP_VALOR_MAX = 1865925.92

hoje = date.today().isoformat()


def sha256(caminho):
    h = hashlib.sha256()
    with open(caminho, "rb") as f:
        for bloco in iter(lambda: f.read(1 << 20), b""):
            h.update(bloco)
    return h.hexdigest()


def brl(x):
    return "R$ " + f"{x:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def tabela(cabecalho, linhas):
    out = ["| " + " | ".join(cabecalho) + " |", "|" + "|".join("---" for _ in cabecalho) + "|"]
    out += ["| " + " | ".join(str(c) for c in l) + " |" for l in linhas]
    return out


# 1. Custódia (bytes brutos, antes de qualquer leitura com pandas)
reg = []
for nome in ESPERADO:
    caminho = ENTRADA / nome
    with open(caminho, "rb") as f:
        n = sum(1 for _ in f) - 1  # sem cabeçalho
    reg.append({"arquivo": nome, "sha256": sha256(caminho), "linhas": n,
                "momento": "inicio", "data_execucao": hoje})
cust = pd.DataFrame(reg)
cust.to_csv(SAIDAS / "custodia.csv", index=False)

divergencias = []
for r in reg:
    e = ESPERADO[r["arquivo"]]
    if not r["sha256"].startswith(e["sha"]):
        divergencias.append(f"{r['arquivo']}: SHA-256 {r['sha256'][:8]} (esperado {e['sha']})")
    if r["linhas"] != e["linhas"]:
        divergencias.append(f"{r['arquivo']}: {r['linhas']} linhas (esperado {e['linhas']})")

# 2. Leitura
cp = pd.read_csv(ENTRADA / "contas_a_pagar.csv", dtype={"fornecedor_id": str})
cp["data_pagamento"] = pd.to_datetime(cp["data_pagamento"], format="%Y-%m-%d", errors="raise")
fo = pd.read_csv(ENTRADA / "fornecedores.csv", dtype={"fornecedor_id": str})

# 3. Cálculos do perfil
dup = int(cp["pagamento_id"].duplicated(keep=False).sum())
dup_ids = int(cp["pagamento_id"].duplicated().sum())
por_tipo = cp["tipo"].value_counts(dropna=False)
vmin, vmax = cp["valor"].min(), cp["valor"].max()
por_mes = cp.groupby(cp["data_pagamento"].dt.to_period("M")).size()

if cp.shape[1] != ESP_COLUNAS:
    divergencias.append(f"contas_a_pagar.csv: {cp.shape[1]} colunas (esperado {ESP_COLUNAS})")
if dup_ids != ESP_DUPLICADOS or dup != ESP_DUPLICADOS:
    divergencias.append(f"pagamento_id duplicado: {dup} registros (esperado {ESP_DUPLICADOS})")
n_pag = int(por_tipo.get("pagamento", 0))
n_est = int(por_tipo.get("estorno", 0))
if n_pag != ESP_PAGAMENTOS:
    divergencias.append(f"pagamentos: {n_pag} (esperado {ESP_PAGAMENTOS})")
if n_est != ESP_ESTORNOS:
    divergencias.append(f"estornos: {n_est} (esperado {ESP_ESTORNOS})")
outros = [t for t in por_tipo.index if t not in ("pagamento", "estorno")]
if outros:
    divergencias.append(f"tipo com valores fora do esperado: {outros}")
if round(float(vmax), 2) != ESP_VALOR_MAX:
    divergencias.append(f"valor máximo {vmax} (esperado {ESP_VALOR_MAX})")

# 4. perfil.md
L = ["# Perfil da base recebida", "",
     f"Gerado em {hoje} por analise/01_perfil.py. Descrição apenas: nenhum registro foi alterado.", "",
     "## Dimensões e tipos"]
L += tabela(["arquivo", "linhas", "colunas"],
            [["contas_a_pagar.csv", len(cp), cp.shape[1]], ["fornecedores.csv", len(fo), fo.shape[1]]])
L += [""]
tip = [[f"contas_a_pagar.{c}", str(t)] for c, t in cp.dtypes.items()]
tip += [[f"fornecedores.{c}", str(t)] for c, t in fo.dtypes.items()]
L += tabela(["coluna", "tipo (pandas)"], tip)
L += ["", "## Integridade e contagens"]
L += tabela(["item", "valor"], [
    ["pagamento_id duplicado (registros envolvidos)", dup],
    ["pagamento_id duplicado (repetições)", dup_ids],
    ["valor mínimo", brl(vmin)],
    ["valor máximo", brl(vmax)],
])
L += ["", "### Contagem por tipo"]
L += tabela(["tipo", "registros"], [[t, int(n)] for t, n in por_tipo.items()])
L += ["", "### Pagamentos por mês (todos os tipos)"]
L += tabela(["mês", "registros"], [[str(m), int(n)] for m, n in por_mes.items()])
(SAIDAS / "perfil.md").write_text("\n".join(L) + "\n", encoding="utf-8")

# 5. Resultado
print(cust.to_string(index=False))
print(f"contas_a_pagar: {len(cp)} linhas, {cp.shape[1]} colunas | fornecedores: {len(fo)} linhas, {fo.shape[1]} colunas")
print(f"duplicados={dup} | tipo={dict(por_tipo)} | min={vmin} max={vmax} | meses={len(por_mes)} | perfil.md linhas={len(L)}")
if divergencias:
    print("DIVERGÊNCIAS:")
    for d in divergencias:
        print(" -", d)
    sys.exit(1)
print("Conferência com o esperado: sem divergências.")
