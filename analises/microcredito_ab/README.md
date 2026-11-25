# Teste A/B — Impacto do acesso ao microcrédito

Reanálise por intenção de tratar (ITT) do experimento de Karlan & Zinman (2011, *Science*),
"Microcredit in Theory and Practice", com dados do Harvard Dataverse (doi:10.7910/DVN/VOTBOK).

- `analise_microcredito.py`: limpeza, validação, testes (OLS com EF de estrato + HC1, CMH, Welch,
  Mann-Whitney, permutação estratificada), Holm/BH, índices KLK, 2SLS, IPW, limites de Lee,
  heterogeneidade e gráficos.
- `gerar_relatorio.py`: gera `relatorio.html` a partir de `resultados/` e `figuras/`.
- `resultados/`: tabelas CSV e `resumo.json`; `figuras/`: gráficos PNG.

A base (`.dta`) não é versionada: o download exige o formulário (Guestbook) da IPA no Dataverse.
Coloque-a em `dados/` e rode:

```bash
pip install pandas numpy scipy statsmodels linearmodels matplotlib
python analise_microcredito.py --dta dados/Microcredit_in_Theory_and_Practice.dta
python gerar_relatorio.py
```
