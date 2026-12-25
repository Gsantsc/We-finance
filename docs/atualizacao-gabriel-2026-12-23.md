# WeFinance 3.0 — atualização completa para o Gabriel (23/12/2026)

Documento consolidado de tudo o que foi melhorado no clone do Cleyton
(https://wefinance-clone-cleyton.vercel.app) desde a base 2.2.0, para code
review e aprovação. **Nada foi mergeado no upstream/produção**: cada mudança
está em branch separada, em PR draft no repositório do Gabriel
(`Gsantsc/We-finance`), empilhada sobre a PR da 3.0 (#22). A ideia central:
juntar a praticidade já validada no **Meu Controle Financeiro** (cálculos,
faturas, cartões, lançamento) com as ideias do **WeFinance** (casa/divisões,
colaboração, isolamento entre casas, metas, limites, estrutura de assinatura).

Documentos irmãos: `docs/versao-3.0.md` (resumo da versão),
`docs/paridade-meu-controle.md` (paridade item a item), `docs/logo-we.md`
(identidade), `docs/ambientes.md`, `docs/backup-restauracao.md`,
`docs/seguranca-rls.md`.

## 1. Regras que mandam nos números (não negociáveis)

- **Saldo disponível** = contas (sem cofrinho) − pendentes do mês − faturas
  fechadas/abertas não pagas. Cofrinho fica fora do disponível e dentro do
  patrimônio.
- **Resultado do mês** não conta transferência nem pagamento de fatura
  (senão conta a compra duas vezes).
- **Todo lançamento em cartão entra na fatura** — fixa de cartão nunca
  aparece solta no A pagar nem no sininho.
- **Fatura sempre completa** no Extrato/PDF/CSV: período e filtros escolhem
  *quais* faturas entram, nunca cortam itens; compras − estornos = total
  oficial, e a soma exibida bate com o total.
- **Sinal pelo tipo**, sem digitar menos: Despesa/Receita/Transferência/
  Estorno são tipos visíveis; salário e receita fixa entram positivos mesmo
  se a origem gravou negativo; estorno é positivo que abate a despesa
  original, não receita comum.
- **Start de controle (D0)**: passado anterior ao corte não suja o presente
  (saldo inicial é o da data de corte; resultado/pendentes/faturas/acerto só
  contam competência ≥ D0). Lançamento futuro e ocorrência gerada de fixa
  **não são importados** — só o modelo, que o app gera de forma idempotente.
- Compra no dia do fechamento cai na fatura seguinte; resto do parcelado vai
  nas primeiras parcelas; prévia do parcelado é pela fatura (fechamento/
  vencimento), com a data da compra atrelada a todas as parcelas.
- Listas sempre decrescentes (mais recente primeiro), agrupadas por dia
  (Hoje/Ontem/dia da semana); vencimentos do mais urgente primeiro; CSV
  cronológico.
- Valores formatados na moeda/idioma escolhidos, **sem converter** valores;
  datas dd/mm/aaaa.

## 2. Performance e timeout (a lentidão foi corrigida)

Sintoma original: Início preso em skeleton ("Carregando.../Atualizando...")
sem trazer os dados, restauração/importação estourando timeout.

- Dashboard paralelizado e reaproveitando cálculos (sem recalcular a mesma
  coisa várias vezes por tela); pool de conexões limitado e afinado;
  autenticação em uma consulta só; fixas e cartões em lote (batch), sem
  N+1; sininho leve e sob demanda (rota própria `/api/sino/receitas`).
- Timeout de 20s no cliente com botão **Tentar de novo** — nunca skeleton
  eterno; erro nunca vira lista vazia silenciosa (carregando/vazio/erro são
  estados distintos, com tentar de novo).
- Região do banco/aplicação em São Paulo (sa-east-1) no clone.
- Restauração de backup em lote, sem timeout, em transação, idempotente
  (restaurar 2× não duplica; outra casa remapeia ids deterministicamente).
- PWA: service worker versionado por deploy, limpa cache velho sem deslogar
  nem perder dados, checa atualização ao abrir/voltar, banner
  "Nova versão › Atualizar", safe-area do iPhone respeitada; preview não
  roda migration no banco.
- Tela sem sambando/zoom acidental, sem trava rígida (pinça continua livre
  por acessibilidade).

## 3. Lançamento (praticidade)

- Formulário principal primeiro e em foco; frase/voz e boleto/cupom são
  extras recolhidos com **+/−** (no desktop abrem ao lado quando expandidos).
- 4 tipos visíveis, sem títulos numerados; valor/descrição/categoria com
  chips e valores rápidos; data e conta/cartão contidos; "Já pago" só em
  conta/carteira (nunca em cartão); À vista/Parcelado com prévia pela
  fatura; **Dividir logo abaixo** de à vista/parcelado; "Confira:" antes de
  salvar; últimos lançamentos com busca (50/100/200).
- **+ discreto** em cada card de conta/cartão abre o lançamento em folha
  sobreposta já naquela conta/cartão; ao salvar, volta com o valor
  atualizado na mesma tela.
- Seletores segregam **Contas / Cartões de crédito / Cofrinhos** em todos os
  formulários. Transferência mostra prévia de saldos (origem e destino:
  atual → como ficará) com alerta de saldo insuficiente.
- Captura: frase e voz em linguagem natural com cartão de confirmação;
  Boleto/Cupom por câmera e QR **só na página oficial da SEFAZ** (nunca
  inventa dado que não leu); OCR da foto do cupom no aparelho.
- Deep links corretos: "Transferir" abre transferência de verdade;
  "+ Lançar dividido" já ativa a divisão.
- Botão sem ação explica o porquê em pop-up (fatura já paga, já estornado,
  já lançado). Nenhum clique fica mudo. Erro nasce dentro da folha onde a
  ação nasceu, com "Tentar de novo" — nunca atrás do modal.
- Exclusão de parcelado/recorrente com escopo **Somente esta / Esta e
  próximas / Todas**, com Desfazer completo.

## 4. Visualização (celular e computador, sem um quebrar o outro)

Regra permanente combinada com o Cleyton: **toda edição é conferida em
celular e computador** para não impactar o outro; melhoria identificada pela
Muse é apresentada para aprovação antes de realizar.

### Celular
- Abas com ícones lineares e **+ Lançar** central; Início prático (disponível
  tocável, cofrinho acima de Entrou/Saiu/Resultado, pendentes e faturas
  separados, pode gastar/dia, atalhos, últimos por dia).
- Cards de cartão interativos abaixo de Faturas do cartão, menores, com
  **flip**: frente = fatura do mês, falta pagar/vencimento, limite
  disponível com barra; verso = fechamento/vencimento, composição (total,
  já pago, falta pagar, futuras) e ações **Ver fatura ›** / **+ Lançar**.
  Toque vira no celular; hover/clique no desktop; acessível
  (aria-expanded, foco só na face visível, prefers-reduced-motion).
- Detalhe sobreposto ao tocar em conta/cartão/cofrinho/qualquer linha;
  editar abre sobreposto no local, nunca no topo da página.
- A pagar / Fixos e Recorrentes em cards empilhados (resumo 2×2, grade fixa
  descrição|valor, ações no rodapé do card); projeção de 12 meses em cards
  por mês. Dividir/Acerto em cards. Grade fixa compacta em todas as listas,
  sem campo sobrepondo outro.
- Sininho: **A pagar** (vencidos primeiro, próximos 7 dias reais, Pagar
  agora) e **A receber** separado (salário/receita fixa, botão **Recebi**
  credita a conta); novidades de versão depois. Badge = pagar + receber.

### Computador
- Conteúdo até 1680px em grade de 12 colunas (saldo+cofrinho lado a lado,
  pendentes/faturas, cartões em faixa própria com setas/arrastar/roda/dots,
  últimos+patrimônio alinhados em altura). Contas e cartões, Metas, Casa e
  pessoas, Limites e A pagar em grades de 3–4 colunas; tabelas em largura
  total.
- Sidebar com explicações de cada item; recolhe para **só ícones** com
  preferência salva e tooltip; botão de recolher junto à barra. Logo **We**
  no canto claro acima da sidebar (expandida e recolhida); **We Finance**
  completo centralizado na faixa verde.
- Detalhe abre **centralizado e largo (até 1040px)** em duas colunas, com
  rolagem interna e ✕ sempre visível; formulários curtos centralizados em
  720px. No celular continua folha inferior.
- Menu da conta ao clicar em "Olá, nome": perfil e dados, ajustes (PIN,
  Face ID, idioma e moeda), casa e pessoas, sair. Fecha com clique fora/Esc.

### Fatura
- Por mês, filtros **A pagar/Pagos/Todas**; composição completa conferindo
  com o total oficial; **gráfico de gastos por categoria** líquido de
  estornos (estorno abate a categoria da compra), com valor, percentual e
  barra; tocar numa categoria filtra os itens. Resumo colado no gráfico.
- Item evidentemente editável (lápis + › sempre visíveis); categoria é chip
  clicável com troca rápida e **+ Nova categoria** dentro. PDF/Pagar na
  faixa da fatura do mês, cada fatura com seus botões.

### Dashboard (visões interativas)
- Tópico próprio no menu (sidebar do computador e Mais do celular, ícone de
  gráfico), separado do Início — o Início continua como estava. Abas de
  visões: **Visão geral, Categorias, Contas e cartões, Cofrinho e metas,
  Recorrências, Fluxo e projeção**.
- Filtros de período (mês / 3 / 6 / 12 meses), navegação mês a mês e
  **comparativo com o período anterior** de mesmo tamanho: variação % nos
  cards, tracejado na evolução e traço âmbar nas categorias/contas.
- Gráficos: evolução mês a mês, gastos por categoria líquido de estornos
  (% das saídas), contas, cartões com uso do limite, cofrinho com
  rendimento, metas com progresso, recorrências com contador de parcelas,
  fluxo acumulado diário e projeção de 6 meses (fixas + parcelas).
  **Drill-down:** tocar em qualquer gráfico/card abre a composição com os
  lançamentos daquele recorte, sem sair da tela, com atalho para o Extrato.
- **Rótulos de dados em todos os gráficos** (eixo Y com valores e grade,
  valor sobre cada barra, escalas 0 · metade · máximo, 0% · 50% · 100% do
  limite nos cartões, dia do mês no eixo X do fluxo) e **caixinha de
  detalhes** própria (não o `title` nativo): hover/foco no computador;
  no celular o primeiro toque fixa a caixinha e o segundo abre a
  composição (✕/Esc/rolar fecha). A caixinha mostra os microdados do ponto
  (ex.: no fluxo, entradas/saídas/resultado do dia e acumulado; na
  categoria, gasto, anterior, variação, nº de lançamentos, média e % das
  saídas; no cartão, fatura a pagar/aberta com fechamento/vencimento,
  futuras, limite e disponível) e uma explicação curta de como o número é
  calculado. O fluxo acumulado completa os dias sem movimento carregando o
  acumulado, sem distorcer o calendário.
- Correção de navegação: um redirect antigo `/dashboard` → `/inicio`
  interceptava a página nova (o menu acendia sem sair do Início, no celular
  e no computador); removido, com teste de regressão garantindo que nenhum
  item de menu é origem de redirect. A rota nova entrou na matriz de
  isolamento entre casas.

## 5. Extrato, PDF e importação

- **Um Extrato só** (saiu o item duplicado "Gerar extrato"): busca sem acento
  e filtros explicados (conta/cartão segregado, categoria, tipo,
  pago/pendente, faixa de valor), total do recorte batendo, aviso quando o
  recorte não é a fatura completa. Novo/editar usa o mesmo formulário do
  Lançar (tipo define o sinal).
- Painel **Exportar extrato** em 4 modos explicados, com **prévia antes de
  gerar** (contagem de itens e total calculados no servidor; erro não libera
  download com prévia velha):
  1. **Geral do período** — tudo da lista, com os filtros da tela;
  2. **Fatura completa** — cartão + mês de vencimento, todos os itens e
     total oficial; período/filtros não cortam (garantia também no servidor,
     com teste);
  3. **Conta** — uma conta no período;
  4. **Cartão no período** — compras pela data da compra, com aviso de que
     não é a fatura.
- PDF profissional de extrato/fatura: cabeçalho com logo completo em tamanho
  padrão discreto, marca d'água "We" translúcida, casa/escopo/período/data,
  cards de resumo, composição conferida, gráfico de categorias, segregação
  Contas/Cartões/Cofrinhos, pagos/pendentes, dias com subtotais, fontes
  embutidas (subset Unicode), paginação sem cortar linha, rodapé com
  páginas. **Prévia dentro do app** com Voltar/Fechar/Baixar/Compartilhar
  (botões com contraste forte); voltar do aparelho e Esc fecham.
- Importação OFX/CSV/XLSX com prévia, dedup e reparo assistido; backup JSON
  com prévia de contagens (criar/já existe/ignorado com motivo), sem apagar
  nem duplicar. Categorias importadas em inglês mesclam em português
  (Health→Saúde, Food→Alimentação, Transport→Transporte, ~60 equivalências)
  reapontando lançamentos/fixas/parcelas/regras/orçamentos; ícone próprio
  por categoria; **+ Nova categoria** rápido nos seletores.

## 6. Cofrinho CDI

- % do CDI incide sobre a **taxa anual** e o dia útil é a raiz 252ª
  (fórmula anual/252 — multiplicar o % direto pela taxa do dia inflava o
  crédito). Taxa oficial do Banco Central; dia sem taxa entra provisório
  pela última oficial e reconcilia quando ela sai (feriado estorna); sem
  taxa nenhuma, nada credita (nunca inventa).
- Crédito por dia útil **líquido de IR regressivo por lote** de aporte
  (22,5% até 180 dias, 20% até 360, 17,5% até 720, 15% depois); **IOF só**
  como simulação/aviso de retirada antes de 30 dias de cada aporte.
  Projeções de 6/12 meses líquidas de IR.
- **Teto opcional da taxa promocional** configurável por cofrinho (ex.: até
  R$ 5.000 a 130%, excedente a 100% do CDI), alocado FIFO entre os lotes.
  Outros cofrinhos (120%, 110%…) nascem **sem teto** — o campo só vale se
  preenchido.
- **Ajustar rendimento pelo valor real do banco**: tocar num crédito e
  informar o valor real; calculado preservado, diferença exibida, saldo
  recalcula na hora, Desfazer volta ao calculado, e a reconciliação
  automática nunca sobrescreve um dia ajustado.

## 7. Recorrências, metas, limites, dividir

- Menu único **A pagar / Fixos e Recorrentes** (ícone próprio), tela única
  com vencimentos do mês e recorrências cadastradas evidentes no topo;
  busca do Mais acha por fixa/salário/assinatura/recorrência.
- **Contador de parcelas correto**: meses decorridos desde o início do
  contrato + campo **"Já pagas antes do início"** para financiamento
  cadastrado no meio (ex.: T-Cross mostra 10 de 60 pagas, faltam 50), sem
  gerar lançamento do passado.
- Meta **Guardar | Tirar** com prévia, limite no servidor e Desfazer;
  editar meta salva divisão e já guardado de verdade; editar limite **move**
  (não duplica), com erro explicado se o destino já existir.
- Dividir: ao lançar despesa dividida, pop-up imediato de cobrança no
  WhatsApp (prévia editável, Pix liga/desliga, cadastrar Pix na hora se não
  houver); telefone/Pix por pessoa; Acerto com excluir lançamento e
  excluir acerto/pagamento, com Desfazer; mensagem abre em folha no local
  do toque.

## 8. Confiança, senhas e segurança

- **Cadastro sem senha conhecida**: convite único por e-mail (só o hash do
  token no banco, expira em 7 dias, uso único); quem entra define a própria
  senha e sessões anteriores caem. Acabou a senha temporária exibida antes
  do login. Migration `0047` neutraliza só quem estava com senha temporária
  pendente — quem já definiu a senha não é tocado.
- `.env`: conferido — nenhum `.env` real versionado (só `.env.example` com
  placeholders), nenhum token/chave em arquivo versionado; PR #23 cobre
  `.env.*` no `.gitignore` (mantendo `.env.example`). Credenciais do clone
  vivem só nas variáveis de ambiente da Vercel.
- Cache do sininho chaveado por usuário+casa (trocar de conta no mesmo
  aparelho não mostra vencimento da casa anterior).
- Privacidade real: interruptor do contador anônimo por casa funcionando e
  links para `/privacidade` (a página não promete mais controle inexistente).
- PIN/Face ID locais, tema claro/escuro/automático, tour de primeiro acesso.
- **Pendente honesto antes de abrir para mais gente**: o isolamento entre
  casas hoje depende de cada consulta filtrar na mão — RLS existe, mas o app
  conecta com bypass. É o item de segurança nº 1 para a promoção, junto da
  matriz de isolamento em CI e staging antes de produção.

## 9. Logo e identidade

- Marca é o **"We" que já estava no app**: Instrument Serif itálica dourada +
  "Finance" regular; vetores em `src/lib/logoWe.ts` alimentam o componente
  `LogoWe`, o gerador de imagens (`npm run icones`) e o PDF.
- Variações fundo escuro/claro, símbolo "We", favicon, ícone PWA/Android,
  ícone iPhone e splash em 12 tamanhos, com nomes versionados `*-we-v2*`
  para furar o cache do iOS (ícone já instalado pode exigir remover e
  adicionar de novo pelo Safari). Detalhe e cores em `docs/logo-we.md`.
- No desktop: "We" no canto claro da sidebar e "We Finance" centralizado na
  faixa verde. No PDF: logo completo discreto no cabeçalho + marca d'água.

## 10. Campos e configurações novos/alterados

| Onde | Campo/configuração | Comportamento |
| --- | --- | --- |
| Cofrinho | Teto da taxa (opcional) + % acima do teto | Vazio = sem teto; excedente rende o % informado (padrão 100%) |
| Cofrinho | Ajustar pelo valor do banco | Preserva calculado/diferença; reconciliação não sobrescreve |
| Recorrência | Já pagas antes do início | Soma no contador e no total; o que falta não muda |
| Meta | Guardar \| Tirar | Prévia, limite no servidor, Desfazer |
| Lançar/Editar | + Nova categoria | Cria na hora já selecionada, ícone sugerido pelo nome |
| Extrato | Busca + filtros + Exportar (4 modos) | Prévia de itens/total antes de gerar |
| Dashboard | Período (mês/3/6/12) + comparativo anterior | Rótulos, caixinha de detalhes e drill-down em todos os gráficos |
| Casa | Contador anônimo liga/desliga | Interruptor real por casa |
| Conta | Convite único por e-mail | Hash, 7 dias, uso único; define a própria senha |
| Desktop | Sidebar recolhida só ícones | Preferência salva; explicações voltam ao expandir |
| Ajustes | Grupos recolhidos com + | Busca/chips expandem o grupo |
| Geral | Moeda/idioma (PT/EN/ES telas principais) | Formata sem converter valores |

## 11. Migrations (clone) — o que NÃO vai para produção como está

- `0033` cofrinho CDI persistido · `0035` telefone/Pix por pessoa ·
  `0036` paridade de cálculos · `0037` reconciliação do clone · `0038`
  D0 + salário pelo tipo · `0039` receita fixa sinal pelo tipo ·
  `0042` teto do CDI · `0044` ajuste de rendimento real · `0045`
  categorias EN→PT · `0046` parcelas já pagas · `0047` Pacote 1 Confiança.
- ⚠️ **Só do clone, não promover como estão**: `0040` (usuário de teste do
  Gabriel, casa fictícia), `0041` (convite de definir senha dele) e `0043`
  (teto de R$ 5.000 específico da conta pessoal do Cleyton).

## 12. Mapa de PRs no GitHub do Gabriel (todos draft, nada mergeado)

Base: **#22** 3.0 (paridade + modernização) · **#23** `.gitignore` cobre
`.env.*`. Empilhadas sobre a #22, uma branch por PR, como combinado:

| PR | Assunto |
| --- | --- |
| #24 | CDI anual/252 + teto opcional |
| #25 | Cofrinho: ajustar rendimento pelo valor real do banco |
| #26 | Desktop: largura densa, sidebar recolhível, carrossel com setas |
| #27 | Logo no canto, nome centralizado, grade do Início alinhada |
| #28 | Logo We maior no canto da sidebar |
| #29 | Detalhe desktop centralizado em duas colunas |
| #30 | Cartões menores com flip |
| #31 | Menu da conta ao clicar em "Olá, nome" |
| #32 | Flip sem corte/sobreposição, hover estável |
| #33 | Fatura: gráfico por categoria com filtro |
| #34 | Verso do cartão sem o + sobre o nome |
| #35 | Fatura: resumo colado, categorias PT, item editável |
| #36 | Recorrências evidentes |
| #37 | Menu único A pagar / Fixos e Recorrentes |
| #38 | PDF: logo completo + marca d'água |
| #39 | PDF: logo em tamanho padrão |
| #40 | PDF: prévia dentro do app |
| #41 | Prévia PDF: botões com contraste |
| #42 | A pagar no celular em cards |
| #43 | Contador de recorrência (já pagas) |
| #44 | Pacote 1 Confiança |
| #45 | Pacote 2 Achar/conferir |
| #46 | Fix: faixa de valor ausente não esvazia o Extrato |
| #47 | Extrato unificado (PDF/CSV/imprimir) |
| #48 | Exportar claro em 4 modos, fatura completa |
| #49 | Esta documentação consolidada para code review |
| #50 | Dashboard: visões interativas com comparativo e drill-down |
| #51 | Fix: menu do Dashboard navega para a página de visões |
| #52 | Dashboard: rótulos de eixo/valor e caixinha de detalhes |

## 13. Validação

- Números reais do Meu Controle importados no clone bateram ao centavo
  (disponível, faturas por cartão, entrou/saiu/resultado, cofrinho,
  patrimônio) após as correções de D0, futuro/fixa gerada e tipos de conta.
- Suíte no clone: **827/827 testes** (após Dashboard + rótulos/tooltips),
  typecheck limpo, build e deploy de produção do clone com sucesso
  (migration roda no build e falha o deploy se der erro). Provas visuais em
  390px e 1280/1440px com dados fictícios.
- Caveats honestos: SQL novo de busca/resumo do Extrato não foi provado
  contra banco descartável; os rótulos/tooltips do Dashboard foram
  conferidos por construção e testes (sem prova visual local no ambiente de
  build — conferir no clone); i18n EN/ES cobre as telas principais (ajudas
  longas e telas secundárias seguem pt-BR); D0 ainda não é editável na tela;
  RLS/bypass é o item de segurança nº 1 antes de abrir para mais gente.

## 14. O que falta decidir (Cleyton + Gabriel)

1. Aprovar a 3.0 assim ou apontar ajustes (code review das PRs #22–#52).
2. Promoção: staging antes de produção, matriz RLS em CI, Pluggy só em
   teste, migração de histórico conferida ao centavo em staging, remover
   migrations só-do-clone (0040/0041/0043), manter limite de 2 membros/casa.
3. Próximos pacotes já mapeados e aguardando aprovação: 3 Ação segura
   (pagar/acertar com data/conta/parcial/Desfazer, idempotência no manual),
   4 Contexto (voltar fecha folha, olhinho, vencimentos agrupados),
   5 Acessibilidade (contraste, alvo de toque 44px, tablet),
   6 Desktop (busca global Ctrl/Cmd+K, atalhos, lote).

---

## Atualização 2026-12-25 — pilha de PRs atualizada contra a main atual

- **Relatório de divergência completo:** `docs/divergencia-2026-12-25.md` (clone × produção, conflito a conflito, migrations e pendências).
- **Upstream integrado:** a main do Gabriel avançou com #23 (.gitignore), #53 (F5a), #54 (F5b) e #55 (F5c). Todos os PRs draft da 3.0 (#22 e #24–#52) foram **atualizados contra essa main nova** em 2026-12-25: a pilha foi reempilhada em ordem, sem conflito com a main, e a ponta (#52) está **idêntica em árvore** à main do fork do clone (commit `cfe82b6`), que passou em **860/860 testes, typecheck e build** e está no ar no clone.
- **F5b portada de verdade:** `dashboardMonth` devolve `acerto`/`acertoErro` no mesmo payload (`acertoDoDashboard`); o Início não chama mais `/api/dividir` e mostra banner com "Tentar de novo" se o acerto falhar.
- **F5c integrada:** núcleo integral (`salvo.ts`, `SeloSalvo`, disparo central no `http.ts`, montado na NavBar) + atualização otimista em Dividir/Regras. Divergência residual consciente: otimista item a item das páginas antigas não portado (páginas do fork têm fluxo próprio com Desfazer); esqueletos com a forma exata da F5a idem (comportamento coberto por `EstadoLista`/Pacotes 1–2).
- **Sininho compacto integrado:** seções com +/− (A pagar/A receber/novidades) unidas ao cache por usuário+casa do Pacote 1, sem perder nenhum dos dois.
- **Migrations:** ordenadas 0033–0047 no fork; **0040, 0041 e 0043 são só-do-clone e não devem ir à produção**; a 0037 tem UPDATE em massa e pede revisão cuidadosa.
- **Pronto para mergear:** mergeando a pilha em ordem (#22 → #52), o resultado final é a árvore validada acima; o deploy do Vercel dele sobe a partir da main dele ao mergear. Rollback do lado do clone: tag `rollback-2026-12-25-pre-reupload` (fork).
- **Nada foi mergeado no upstream nesta rodada** — tudo segue em PR draft para code review do Gabriel.

## Gate de migrations/CI (2026-12-25) — o que está verde e o que espera decisão

- **test, audit, secret-scan: verdes** nos PRs atualizados. **Build local da ponta: OK** (typecheck limpo, 855/855 testes unitários).
- **Vercel (check):** aparece "fail" com a mensagem *Authorization required to deploy* — é a autorização do dono do time Vercel para deploy de PR vindo de fork, não erro de código.
- **migrations:** o gate de cadeia + seed (2x) **passou** depois da correção da migration 0040 (categorias da casa de teste com sufixo "(teste)"; sem isso o seed do gate falhava com erro 21000).
- **Régua Família Exemplo — DECIDIDO (2026-12-25):** o Cleyton decidiu **MANTER a regra da paridade com o Meu Controle Financeiro** nos 2 pontos de conflito. A **régua foi atualizada** para a regra mantida e **nenhum código de regra mudou**:
  1. **Fixa pendente entra na despesa do mês:** a régua agora espera despesa **5.030** (Luz 250 + Internet 120 pendentes dentro) e resultado **3.970**. Justificativa: no Meu Controle, a despesa do mês mostra o mês inteiro — a conta fixa do mês é despesa do mês desde que é gerada, esteja paga ou pendente; deixar pendente fora escondia custo já assumido.
  2. **Compra no dia do fechamento vai para a fatura seguinte:** a régua agora espera a fatura que vence em janeiro com **850** e ganhou a sonda `faturaSeguinteDiaFechamento` = **200** na fatura seguinte (vence fev). Justificativa: é a regra do Meu Controle desde a paridade — compra feita no dia do fechamento já entra no ciclo seguinte, como os bancos fazem ao fechar a fatura naquele dia.
  - A atualização entrou no PR #22 (commit da régua) e foi cascateada por toda a pilha até a ponta (#52); o gate **migrations fica verde** com a régua nova. Todo o resto da régua já batia: receita, a pagar dezembro, disponível, cofrinho fora, limite, patrimônio e acerto.
