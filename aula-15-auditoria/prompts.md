# Registro de prompts

## Prompt 1 — 2026-11-25
Preparar o ambiente e escrever as regras do projeto (sem analisar dados): criar CLAUDE.md; verificar Python >= 3.10, criar .venv e instalar pandas, numpy, scipy, scikit-learn, matplotlib e plotly; conferir linhas, colunas e SHA-256 dos dois CSV. Plano mostrado e aprovado antes da instalação.

Arquivos gerados:
- CLAUDE.md
- prompts.md
- .gitignore
- entrada/contas_a_pagar.csv, entrada/fornecedores.csv (cópias, somente leitura)
- .venv/ (Python 3.13.18; pandas 3.1.1, numpy 2.5.5, scipy 1.18.1, scikit-learn 1.9.1, matplotlib 3.11.2, plotly 7.2.0)

## Prompt 2 — 2026-11-25
Criar analise/01_perfil.py: custódia (SHA-256 e linhas dos dois CSV) e perfil da base, sem alterar registros. Plano mostrado e aprovado. Executado sem divergências (5.440 linhas, 7 colunas, 0 duplicados, 5.408 pagamentos, 32 estornos, valor máximo R$ 1.865.925,92).

Arquivos gerados:
- analise/01_perfil.py
- saidas/custodia.csv
- saidas/perfil.md

## Prompt 3 — 2026-11-25
Criar analise/02_limpeza.py (cadastro, normalização de fornecedor_id, exclusão de estornos, total e alçada de R$ 10.000). Plano apresentado; aguardando ok.

Arquivos gerados: nenhum até o momento.

## Prompt 4 — 2026-11-25
Criar analise/04_alcada.py (fracionamento, valor_redondo, redondo_concentrado sobre saidas/pagamentos.csv). Plano apresentado; aguardando ok. Depende de saidas/pagamentos.csv, produzido pela etapa 02.

Arquivos gerados: nenhum até o momento.

## Prompt 5 — 2026-11-25
Criar analise/05_benford.py (Lei de Benford na população e por fornecedor com 50 ou mais pagamentos; MAD, qui-quadrado, p-valor; flag fornecedor_fora_benford). Plano apresentado; aguardando ok. Depende de saidas/pagamentos.csv (etapa 02).

Arquivos gerados: nenhum até o momento.

## Prompt 6 — 2026-11-25
Criar analise/06_isolation.py (IsolationForest como triagem estatística; cruzamento com sinais_regras.csv, sinais_alcada.csv e sinais_benford.csv). Plano apresentado; aguardando ok. Depende das etapas 02, 03 (sinais_regras.csv, sem prompt recebido), 04 e 05.

Arquivos gerados: nenhum até o momento.

## Prompt 7 — 2026-11-25
Criar analise/07_fila.py (matriz de risco do comitê, fila_de_exame.csv, achados.csv e fechamento da custódia com a linha "fim"). Plano apresentado; aguardando ok. Depende das etapas 02 a 06.

Arquivos gerados: nenhum até o momento.
