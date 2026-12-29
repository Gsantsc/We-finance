# Segurança — Versão 2.1.0, Fatia 2

Esta fatia fecha as frentes de autenticação/sessão, headers/CSP, ReDoS,
categorias, Pluggy, backup e medição do plano da Fase 2 (§§4.3–4.7,
4.9–4.11). A Fatia 1 (RLS no banco, migration 0023, PR #12) é
complementar: **a ordem de merge é PR #12 → este PR**. As migrations
desta fatia são 0024+ justamente para não colidir com a 0023.

## 1. Revogação de sessão (migration 0024)

O JWT de 7 dias deixou de ser irrevogável. A tabela `users` ganhou
`session_version`; o token carrega a claim `sv` e o callback `jwt` do
NextAuth reconfere o banco a cada leitura de sessão:

- **Trocar a senha** (`setUserPassword`), **resetar pelo link**
  (`consumePasswordResetToken`) e **remover um membro da casa**
  (`removeHouseholdMember`) incrementam `session_version`. Qualquer
  token emitido antes é recusado na requisição seguinte.
- A casa também é resolvida de novo a cada leitura: quem saiu da casa
  perde o `householdId` mesmo com token ainda válido.
- Trocar a própria senha encerra **todas** as sessões, inclusive a
  atual — a tela avisa e a pessoa entra de novo com a senha nova. É o
  comportamento esperado de "troquei porque alguém pode ter a antiga".
- Tokens emitidos antes desta versão não têm `sv` e são recusados:
  o deploy causa **um logout único** para todo mundo (entrar de novo
  com a senha atual resolve).
- Remover membro: quem criou a casa (role `owner`) remove a outra
  pessoa; qualquer membro pode sair removendo a si mesmo; o último
  membro não sai por esse caminho (apaga a casa); quem criou a casa
  não sai deixando outra pessoa dentro. Na mesma transação, a sessão
  da pessoa removida cai e o **convite da casa é regenerado**. A
  primeira pessoa de uma casa nova nasce `owner` (antes o cadastro
  nunca gravava owner e a remoção seria impossível); a 0024 promove
  a pessoa mais antiga nas casas existentes sem owner.

Custo: duas consultas indexadas por leitura de sessão (usuário +
casa). Num app deste porte é irrelevante perto do ganho.

## 2. Convite de casa com expiração (migration 0024)

`households.invite_expires_at`: o link vale **7 dias**. Regenerar
renova o prazo e invalida o código anterior na hora (como já era).
Convites existentes ganham 7 dias a partir da migration. Convite
expirado, regenerado ou de casa cheia recusa o cadastro **antes** de
criar o usuário (sem usuário órfão), com a mesma mensagem genérica
("Convite inválido ou expirado") para não virar oráculo. A tela Minha
casa mostra a data de validade do link.

## 3. Rate limit global (migration 0024)

O limite saiu da memória por instância e foi para a tabela
`rate_limit_buckets` do Postgres, com upsert atômico: o teto vale
para a soma de todas as instâncias serverless. Janela fixa a partir
da primeira tentativa. Limites aplicados:

| Caminho | Limite |
|---|---|
| Login (por e-mail) | 5 / 15 min |
| Login (por IP) | 20 / 15 min |
| Cadastro (por IP) | 5 / hora |
| Tentativa de convite (por IP) | 10 / hora |
| Esqueci a senha (IP / e-mail) | 10 / hora · 3 / hora |
| Reenvio de confirmação (IP / e-mail) | 10 / hora · 3 / hora |
| Redefinir senha (por IP) | 20 / 15 min |
| Trocar senha (por usuário) | 5 / 15 min |
| Relatos de CSP (por IP) | 120 / min |

O limite é conferido **antes** de procurar o usuário e a resposta de
bloqueio é idêntica exista a conta ou não; o login mantém o hash
dummy contra vazamento por timing. No login, **só a falha conta**
para o teto: entrar certo não consome tentativa e ainda zera o
contador do e-mail (quem erra 4 vezes e acerta não fica a um erro do
bloqueio). Se o Postgres falhar, o limitador cai para memória
(defesa em profundidade) em vez de abrir a porteira. Buckets
vencidos são limpos de forma oportunista.

## 4. Seed sem senha fraca

`npm run seed` exige `USER1_PASSWORD` e `USER2_PASSWORD` fortes
(12+ caracteres, fora da lista de senhas conhecidas) e **falha alto**
sem elas. `npm run seed:staging` exige `SEED_STAGING_PASSWORD` nas
mesmas condições. Nenhuma senha padrão/fraca vive mais em código de
seed ou de gate (o gate de migrations usa senha aleatória por
execução). A senha temporária de cadastro (`Muda@123`) é desenho de
produto consciente (e-mail verificado + troca forçada) e segue como
decisão dos sócios (D10) — não é fallback de seed.

## 5. CSP em report-only

`next.config.mjs` entrega `Content-Security-Policy-Report-Only` com
diretivas compatíveis com o app real (scripts/estilos próprios,
gráficos, PDF, câmera/voz com `blob:`, PWA, e `connect-src https:`
para a consulta opcional da NFC-e na SEFAZ). As violações são
postadas em `/api/csp-report`, que guarda só a contagem por diretiva.

**Promoção a bloqueio (passo seguinte, fora desta fatia):**

1. Rodar em staging com o roteiro E2E completo e conferir
   `GET /api/csp-report` zerado.
2. Trocar `script-src 'unsafe-inline' 'unsafe-eval'` por nonce via
   middleware (o Next injeta scripts inline; sem nonce, bloquear com
   `unsafe-inline` protege pouco contra XSS).
3. Renomear o header para `Content-Security-Policy` e reexecutar o
   roteiro E2E inteiro.
4. Só então promover a produção, acompanhando os relatos por uma
   semana.

A Permissions-Policy de câmera/microfone (`camera=(self),
microphone=(self)`) não foi alterada.

## 6. ReDoS nas regras de categorização

Duas camadas (`src/lib/regexSegura.ts`):

1. **Validação na criação/edição**: análise estrutural recusa as
   formas clássicas de backtracking catastrófico (quantificador
   dentro de grupo quantificado, alternação sobreposta quantificada,
   quantificadores vizinhos com classes sobrepostas, retro-referências
   e lookbehind) e sondas adversariais executam o padrão com limite
   de tempo. A recusa é imediata, com mensagem amigável em português
   na API e na tela.
2. **Execução com limite real**: o teste roda em `node:vm` com
   timeout de 50 ms, que interrompe de verdade um regex travado —
   inclusive regra antiga já gravada antes desta versão. No pior
   caso a regra não casa naquela descrição; a requisição nunca trava.

Limite conhecido: a análise estrutural é conservadora (na dúvida,
recusa). Regra de categorização não precisa de regex exótico; quem
precisar de algo recusado pode usar "contém" ou simplificar o padrão.

## 7. Categorias por casa (migration 0025)

Rota escolhida: **categorias por casa**, preservando as atuais como
padrão global somente leitura.

- `categories.household_id` NULL = padrão (seed): todas as casas
  veem, nenhuma altera (renomear padrão devolve 403 com o caminho).
- `household_id` preenchido = categoria daquela casa: só ela vê e
  renomeia; categoria de outra casa responde 404 em qualquer escrita
  (lançamento, parcelamento, edição, regra, orçamento, importação,
  Pluggy).
- Unicidade: padrão único por nome sem acento; por casa, único por
  (casa, nome sem acento). Duas casas podem ter cada uma a sua
  "Mercado".
- **`painel_fatia`** (`SALARIO`/`VA`/`VR`/`INVESTIMENTO`) substitui a
  lógica por nome na `v_monthly_overview`. O backfill reproduz a
  regra antiga exatamente (números idênticos antes/depois, provado
  com dados legados), e depois dele **renomear não muda número
  nenhum** — trocar a fatia é escolha explícita no formulário.
- Criação via seed/Pluggy sugere a fatia pelo nome só no nascimento
  (`fatiaSugeridaPorNome`); importação e sync criam categorias novas
  **na casa**, nunca na lista das outras.

## 8. Pluggy

A orquestração saiu da rota para `src/lib/pluggySync.ts`, testável
com respostas gravadas (`tests/fixtures/pluggy/`, sem rede no CI):

- nenhuma transação é escrita sem conta e casa resolvidas; o upsert
  confere a casa de novo;
- conta Pluggy já vinculada a outra casa interrompe o sync com 409
  claro, sem importar extrato alheio;
- lançamento que já existe em outra casa é ignorado (nunca
  atualizado nem duplicado);
- dedup por `pluggy_transaction_id` (rodar duas vezes atualiza no
  lugar);
- a categoria vinda da Pluggy nasce na casa do sync.

**A confirmar** (staging/credenciais reais não estavam disponíveis
nesta fatia): sync de ponta a ponta com itens reais de teste,
conferindo contas, classificação e estorno manual de compra
importada. As credenciais seguem globais do deploy com a trava
`PLUGGY_SYNC_EMAILS`; itens por casa/usuário são o desenho futuro se
a ferramenta crescer (decisão D2 dos sócios).

## 9. Backup, medição e rollback

- Backup/restauração provados em banco descartável
  (`npm run testar:backup`); procedimento de produção em
  [`docs/backup-restauracao.md`](backup-restauracao.md).
- Consultas medidas com 60 mil lançamentos fictícios
  (`npm run medir:consultas`); indexes/CHECKs novos só onde a
  medição/risco provou necessidade. A migration 0026 traz a evidência
  no cabeçalho: o painel (`v_monthly_overview`) caiu de ~370–415 ms
  (seq scan, GROUPING SETS agregando tudo e filtrando depois) para
  ~5 ms reescrevendo a view como UNION ALL com CTE não materializada
  — índice sozinho não resolvia (369 ms) — com 0 linhas divergentes
  da view antiga em todas as casas/meses; o extrato ganhou
  `idx_tx_conta_mes` (5,6 → 1,5 ms) e a busca da casa do usuário
  `idx_household_members_user` (0,63 → 0,05 ms com 5 mil membros).
  Fatura, categorias, rate limit e contas a pagar já estavam rápidos
  e não ganharam índice morto. CHECKs de formato de data/mês entraram
  como NOT VALID (valem para escrita nova sem travar a migration em
  dado legado fora do formato).
- **Rollback das migrations aditivas**: 0024/0025 só acrescentam
  colunas/tabela/índices e recriam a view. Para voltar: restaurar a
  `v_monthly_overview` da 0020, remover `painel_fatia`/
  `household_id` de `categories` (recriando a unicidade por nome),
  remover `invite_expires_at`, `session_version` e
  `rate_limit_buckets`. Nenhum lançamento é tocado pelo rollback; o
  passo a passo está em `docs/backup-restauracao.md`.

## Atualização SEG-06 (2026-12-27)

A CSP foi promovida a bloqueio: o header agora é
`Content-Security-Policy` (não mais report-only) e o
`script-src` perdeu o `'unsafe-eval'` — nada no app usa
eval/new Function (xlsx/tesseract/recharts conferidos; o worker do
tesseract entra por `blob:`, já liberado). O `report-uri
/api/csp-report` continua ativo para enxergar violação nova.

O `'unsafe-inline'` permanece em script/style: sem nonce por
requisição, o Next quebra (ele injeta bootstrap inline em toda
página). Nonce de verdade pede gerar o valor no middleware a cada
request e forçar render dinâmico — o middleware hoje é o `withAuth`
(src/proxy.ts) e a troca foi considerada arriscada demais para fazer
junto com a promoção. Passo seguinte registrado: spike de nonce no
proxy em staging, medindo login, PWA e captura rápida antes de
remover o unsafe-inline.

## Atualização SEG-06 — nonce por requisição (2026-12-27)

Feito o passo seguinte: o `'unsafe-inline'` saiu do `script-src`.

- A CSP não é mais estática: saiu do `next.config.mjs` (os demais
  headers de segurança continuam lá) e passou a ser montada a cada
  requisição pelo proxy (`src/proxy.ts` + `src/lib/csp.ts`), no
  padrão oficial do Next para app router.
- O proxy gera um nonce aleatório por requisição
  (`Buffer.from(crypto.randomUUID()).toString("base64")`), monta
  `script-src 'self' 'nonce-<valor>' 'strict-dynamic'`, repassa a
  CSP nos headers da **request** via
  `NextResponse.next({ request: { headers } })` — é assim que o Next
  reconhece o nonce e o aplica nos scripts que ele injeta
  (bootstrap, chunks, RSC) — e devolve a mesma CSP no header da
  response. O nonce também vai no header `x-nonce` da request.
- `'strict-dynamic'`: navegadores atuais confiam nos scripts
  carregados por um script com nonce e ignoram a lista de origens de
  `script-src`; o `'self'` segue como fallback. Não há script
  externo no app; workers (tesseract/PWA) seguem por `blob:`.
- O proxy continua sendo a fronteira de autenticação: rotas
  protegidas passam pelo `withAuth` de sempre (redirect 307 para
  /login; `/api` sem login = 401 JSON, SEG-13), agora respondendo com
  a CSP de nonce. O matcher ganhou as páginas públicas (`/`, `/login`,
  `/registrar`, `/esqueci-senha`, `/redefinir-senha`, `/privacidade`,
  `/termos`, `/versao-3-0`) e as telas internas `/recorrencias` e
  `/vencimentos`, que passam só pelo nonce, sem mudar a autenticação
  de nenhuma rota.
- Preço conhecido do padrão: página com nonce renderiza dinâmica
  (nonce muda a cada request, não dá para pré-renderizar o HTML).
  Sem isso, a página pré-renderizada sai do cache com os scripts sem
  nonce e é bloqueada pela própria política — por isso o layout raiz
  declara `export const dynamic = "force-dynamic"`.
- **Resíduo deliberado**: `style-src` mantém `'unsafe-inline'`. O
  Next não aplica nonce em `<style>`/atributo `style`
  automaticamente (Tailwind e componentes usam estilo inline) e
  remover quebraria o visual; o risco de injeção de CSS é bem menor
  que o de script. Fica como passo futuro.
- Em desenvolvimento, e só nele, o `script-src` inclui
  `'unsafe-eval'` (HMR/React Refresh do Next exigem); em produção,
  nunca.
- Nenhum script inline próprio existia no app (busca por `<script`,
  `next/script` e `dangerouslySetInnerHTML` com script: zero) —
  `RegistrarSW`, `TravaApp`, `layout.tsx` e `providers.tsx` não
  precisaram de nonce manual.
- Conferência local (build de produção + `next start`): `/login`
  responde 200 com CSP de nonce único por requisição, sem
  `unsafe-inline` em `script-src`, e **todos** os `<script>` do HTML
  carregam o mesmo nonce do header; `/inicio` sem login segue 307
  de redirecionamento do NextAuth (comportamento inalterado);
  `/api/contas` sem login segue 401 JSON com CSP; `/sw.js` segue
  200 com `Cache-Control: no-store`.
