# Headphones Lab

Comparador estático em português para auscultadores circum-aurais sem fios, com arquivo in-ear. Publicado em [GitHub Pages](https://tomaspedreira.github.io/earbuds-dashboard/).

## Dados

- `overear-catalog.json`: fichas, ligações às fontes, especificações e observações laboratoriais.
- `overear-prices.csv`: histórico de ofertas over-ear em Portugal, separado por loja, variante e data. As referências não verificadas distinguem-se das ofertas observadas; campo de portes vazio significa preço de envio desconhecido, não grátis.
- `photos.json`: fotografias exatas por nome de modelo, com URL e fonte.
- `in-ear.html`, `catalog.json`, `prices.csv`: estudo in-ear anterior, com os dados preservados.

Os gráficos tonais mostram valores relativos publicados pelo laboratório em curvas individuais. Não medem o volume máximo. O MDAQS é uma previsão calculada de avaliação de ouvintes, não uma média de avaliações de clientes. Não se misturam autonomias medidas e anunciadas.

Para testar localmente, servir os ficheiros por HTTP (por exemplo, `python3 -m http.server`) e abrir o endereço local do servidor. Não é necessário compilar nem configurar uma base de dados.
