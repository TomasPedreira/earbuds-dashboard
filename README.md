# Earbuds Lab · Portugal

Dashboard estático, sem dependências e sem backend, para comparar auriculares intra-auriculares e abertos. Publicado através do GitHub Pages.

## Estrutura

- `prices.csv`: base de dados de observações de preços, separada do código. Preserva as observações antigas. Delimitador ponto e vírgula; UTF-8 BOM; valores em EUR com vírgula decimal. O preço de portes pode estar vazio (desconhecido) e portes anunciados podem ser um mínimo. Estados: observado, referência, indicativo, marketplace ou indisponível. Ofertas com cupões e prazo ficam identificadas na disponibilidade.
- `catalog.json`: catálogo, fontes públicas, especificações e notas do estudo de 14/12/2026. A nota de valor está fixada nessa data. Campos sem dados são null. O MDAQS é de laboratório (escala de 1–5); a resposta em frequência está normalizada a 1 kHz. Não se deve confundir com os dB de ANC, nem THD%.
- `index.html`, `styles.css`, `app.js`: interface, filtros, comparação e visualizações interativas. Não enviam dados para terceiros nem utilizam bibliotecas externas. A fonte IBM Plex Sans é servida localmente com a licença SIL OFL em FONT-LICENSE.txt.

## Cobertura de dados acústicos (v3)

Cada modelo tem um objeto `response`: `kind` (measured, digitized, shared, proxy, external, missing), `group` (laboratório/método), `source`, `note` e, quando há dados numéricos, `hz` e `rawDb` ou `db`. O frontend calcula a resposta relativa a 1 kHz a partir dos valores brutos; `db` já está normalizado. O campo anterior `frequency` (cinco pontos) mantém compatibilidade com a ficha de especificações. O eixo da frequência é logarítmico e a banda fixa vai de 20 Hz a 20 kHz. Cada modelo tem um gráfico individual identificado com a fonte original. Os eixos em dB relativos têm escala comum, mas as curvas nunca se sobrepõem. O nível a 1 kHz de cada modelo é o respetivo zero; não se preserva o SPL absoluto, e mais dB relativos numa banda não significa superioridade. Curvas digitalizadas a partir de gráficos calibrados são aproximadas e identificadas; pontos não legíveis ficam ausentes. Curvas externas não são reconstruídas sem dados; referências de uma variante diferente são assinaladas.

A página de preços apresenta os últimos registos disponíveis por modelo; o gráfico mantém toda a série histórica. As datas originais estão no CSV. O catálogo, a comparação e as fichas indicam preços datados, com acesso às fontes.

A página inicial é a comparação direta de dois ou três modelos, com preço, MDAQS, bateria, encaixe e resposta em frequência, com bandas indicativas de graves (20–250 Hz) e agudos (4–20 kHz) sombreadas. As especificações completas estão sempre visíveis. O layout adapta-se a ecrãs móveis. O catálogo permite ordenar pelos factos publicados, filtrar por orçamento editável e alternar entre a lista e o gráfico preço/som. Os rankings apresentam as dez primeiras posições por métrica publicada, com limite editável e sincronizado com o catálogo e explicações contextuais das métricas com fontes. Os empates têm a mesma posição, incluindo todos os empatados na décima posição; modelos sem valor na métrica ficam fora. A nota de som é previsão de avaliação humana baseada em medições laboratoriais MDAQS, não uma classificação de utilizadores. O histórico e as ofertas estão numa vista própria. Não há recomendações nem classificações subjetivas na interface; os dados originais do estudo permanecem no JSON.

## Atualizar os preços

Adicionar novas observações datadas ao CSV. Não substituir nem eliminar registos anteriores. Manter o cabeçalho e os mesmos nomes de modelos usados no catálogo; identificadores de produto, estado da oferta, vendedor e URL ajudam a distinguir variações. A interface lê os ficheiros em cada abertura e seleciona os preços mais recentes. O site não executa scraping próprio, nem verifica stock em tempo real. Depois do commit no ramo de publicação, GitHub Pages volta a publicar os ficheiros por si.

## Teste local

```bash
python3 -m http.server 8000
```

Abrir http://localhost:8000. Clique nos modelos para ver ficha e fontes. O botão de download permite obter a base de dados CSV/JSON.

## Fontes

As fichas dos fabricantes e os testes do SoundGuys e RTINGS estão ligados individualmente no catálogo. As avaliações editoriais são uma média ponderada de som, integração iPhone, ANC, bateria, utilização e valor. Não são medições físicas; diferenças pequenas são indicativas. Os preços são observações datadas e não garantias de compra.

A ficha não repete os pontos da curva. Os campos de potência de saída de áudio (mW), impedância, SPL máximo, sensibilidade e THD são independentes e mantêm os referenciais das fontes. Níveis de saída sem condições especificadas e níveis de ensaio Notebookcheck são separados de SPL máximo. Potências Bluetooth, de carga e de consumo não são utilizadas como potência de áudio. As células sem valor verificado ficam vazias (—).
