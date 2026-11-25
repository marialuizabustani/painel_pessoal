# Projeto aula-15-auditoria

Laboratório de auditoria de dados. Trabalhe somente dentro desta pasta.

## Estrutura
- entrada/: contas_a_pagar.csv (5.440 linhas, 7 colunas) e fornecedores.csv (120 linhas, 4 colunas).
- analise/: scripts NN_nome.py. saidas/: tudo o que os scripts produzem.
- .venv/: único ambiente Python; não instale nada fora dele.

## Regras
- entrada/ é somente leitura.
- Cada etapa vira um script analise/NN_nome.py, executado com .venv/bin/python, que grava o que produz em saidas/. Uma etapa, um script.
- Todo número citado vem de um script executado, nunca de estimativa.
- Alçada, janelas, limiares e pesos vêm do prompt e não mudam para acertar contagem.
- Nenhum texto atribui fraude, culpa ou intenção; o termo usado é "examinar".
- Cada prompt recebido é registrado em prompts.md com a data e os arquivos gerados.
- Se os CSV divergirem do SHA-256 esperado (b3898f2d, 2a5fede2), pare e avise.
