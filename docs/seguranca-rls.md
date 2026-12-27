# Segurança — RLS e isolamento entre casas (2.1.0, Fatia 1)

Este documento registra o desenho da trava de banco criada na migration
`0023_rls_isolamento.sql`, a decisão sobre a role de aplicação e o passo
de promoção que falta para o RLS passar a valer sobre a conexão real.

## O problema

Até a Fase 1, o isolamento entre casas era 100% na aplicação: a app
conecta no Supabase como `postgres` (role com `BYPASSRLS`) e cada
consulta filtra por `household_id`, com asserts que devolvem 404 para
recurso de outra casa. Funciona — o teste geral da Fase 1 conferiu 404
em todas as tentativas — mas é uma trava só: uma query nova que
esquecesse o filtro vazaria dado entre casas sem nada no banco para
segurar.

## O desenho (migration 0023)

- **Role de aplicação `wefinance_app`**: sem superuser, sem
  `BYPASSRLS`, com grants mínimos (`SELECT/INSERT/UPDATE/DELETE` nas
  tabelas de dados, `SELECT` nas views, `EXECUTE` nas funções usadas).
  Nasce `NOLOGIN`: ninguém conecta com ela até a promoção.
- **RLS ligada e forçada em todas as tabelas** do schema `public`,
  incluindo as 8 que estavam sem RLS (`budget_alert_state`,
  `goal_contributions`, `installment_plans`, `invoice_tax_breakdown`,
  `invoices`, `monthly_closings`, `password_reset_tokens`,
  `tax_profiles`) e `schema_migrations` (sem grant para a app: o
  runner de migrations usa o dono do banco).
- **Política explícita por tabela**, decidida pelo contexto da
  transação:
  - `app.user_id` e `app.household_id`: quem está agindo. A política
    exige as duas coisas — a casa da linha é a casa da sessão **e** o
    usuário da sessão é membro dessa casa (`app_e_membro`). Uma query
    que esquecer o filtro continua presa à casa da sessão; um
    `household_id` forjado sem vínculo de membro não passa.
  - `app.context = 'auth'`: fluxos de login, cadastro, confirmação e
    reset, que rodam antes de existir casa na sessão. Libera apenas
    identidade (`users`, tokens, `households`, `household_members`) —
    nenhuma tabela financeira aceita esse contexto.
  - `transactions` não tem `household_id`: a casa é resolvida pela
    conta (`account_id` é `NOT NULL`). `invoice_tax_breakdown` idem,
    pela nota.
  - `categories` continua global (leitura para qualquer sessão com
    casa; escrita só com sessão de casa válida). Categorias por casa
    são a frente 4.7 do plano, outra fatia.
- **Views com `security_invoker = true`**: passam a respeitar o RLS de
  quem consulta. Atenção: migration futura que recriar uma view
  precisa repetir o `ALTER VIEW ... SET (security_invoker = true)` —
  o gate `verificar-rls` falha se alguma view ficar sem.
- **Sem acesso anônimo**: grants revogados de `PUBLIC`, `anon` e
  `authenticated` (a app não usa PostgREST).

O contexto é informado por transação com `set_config(..., true)`
(`SET LOCAL`), seguro no pooler de transação do Supabase: o valor morre
no fim da transação. Os helpers prontos estão em `src/lib/db.ts`
(`comCasa`, `comAuth`).

### Modelo de ameaça, com honestidade

O RLS protege contra **bug da aplicação**: query sem filtro, rota nova
sem assert, id trocado. Ele não protege contra quem já controla a
conexão do banco com a role da app — essa pessoa poderia setar
qualquer GUC. É por isso que a política também exige vínculo de
membro: mesmo com SQL direto e GUC de casa forjado, sem ser membro da
casa nada aparece (o gate prova isso). Credencial do banco continua
sendo segredo de cofre, e a role da app não tem nenhum privilégio além
do CRUD nas tabelas do produto.

## Decisão: por que a app não troca de role neste PR

Trocar a `DATABASE_URL` de `postgres` para `wefinance_app` exige que
**toda** query rode dentro de uma transação com contexto — hoje o repo
usa o pool global fora de transação em vários caminhos, e os fluxos de
auth precisam do contexto `auth`. Fazer essa troca junto com a
migration, direto em produção, é o risco que o plano manda evitar.

Então esta fatia entrega RLS + políticas + role + testes com a role
simulada (`SET LOCAL ROLE wefinance_app` no gate), e a app segue como
`postgres`, sem quebra. A troca vira o **passo de promoção** abaixo,
provado em staging antes de produção.

Prós: zero risco de trancar a app fora do banco; o RLS já nasce
testado; a promoção é uma mudança pequena e reversível.
Contras: até a promoção, o RLS é uma trava armada mas não ativa sobre
a conexão real — o isolamento segue dependendo da aplicação (que já
está provado por 404 em toda a matriz). O registro desta pendência
fica neste documento e no PR.

## Passo de promoção (staging primeiro)

1. Em staging: `ALTER ROLE wefinance_app LOGIN PASSWORD '<senha do cofre>'`
   (a senha nunca entra em migration, chat ou documento).
2. Passar o repo a rodar dentro de `comCasa(householdId, userId, ...)`
   nas rotas de dados e `comAuth(...)` nos fluxos de identidade
   (login, cadastro, confirmação, reset, convite). O `sql` global
   fora de transação deixa de ser usado para dado de casa.
3. Apontar a `DATABASE_URL` de staging para `wefinance_app` (no
   pooler do Supabase, o usuário é `wefinance_app.<project-ref>`).
4. Rodar em staging: suíte completa, `npm run verificar:rls`,
   `npm run verificar:migrations` e o roteiro E2E — tudo verde, com
   vídeo da rodada.
5. Só então repetir em produção: senha no cofre, `DATABASE_URL` nova,
   smoke test com vídeo. Rollback da promoção = voltar a
   `DATABASE_URL` para `postgres` (o RLS continua no banco, inerte
   para `postgres`).

## Rollback da migration

A migration é aditiva e a app como `postgres` ignora RLS, então
reverter é seguro: `ALTER TABLE ... DISABLE ROW LEVEL SECURITY` nas
tabelas (ou `DROP POLICY` das políticas `*_casa`/`*_proprio`) e,
opcionalmente, `DROP ROLE wefinance_app`. Nenhum dado é tocado.

## Como validar

- `npm run verificar:rls` — gate de isolamento no banco (banco
  descartável): catálogo completo + tentativas cross-household por
  SQL direto na role da app.
- `npm test` — inclui a matriz cross-household
  (`tests/api/matriz-isolamento.test.ts`): toda rota de dados com
  entrada na matriz, no matcher e com `requireHousehold`; recurso da
  outra casa responde 404.
- Regra para migrations futuras: tabela nova nasce com RLS ligada,
  política explícita e entrada no gate — senão `verificar-rls` falha.

## Atualização SEG-01 (2026-12-27, lista de segurança do Gabriel)

A promoção foi feita **pelo ponto central de transação**, sem trocar
a `DATABASE_URL` (a senha da role segue sendo assunto de cofre/painel):

- `comCasa`, `comAuth` e o novo `comUsuario` (em `src/lib/db.ts`)
  abrem TODA transação com `SET LOCAL ROLE wefinance_app` + os GUCs
  de contexto. Dentro da transação quem consulta é a role da app
  (sem BYPASSRLS): o RLS vale de verdade, e o `SET LOCAL` morre no
  COMMIT — a conexão volta ao pool como `postgres`, sem vazar papel
  nem contexto para a próxima requisição.
- `inTransaction` (repo) aceita contexto opcional e delega para esses
  helpers. Os fluxos migrados nesta leva: identidade completa
  (login/`getUserByEmail`, cadastro/`createPendingUser`, sessão/
  `sessaoDoUsuario`, tokens de redefinição e de verificação de
  e-mail, `setUserPassword`), convite (`findHouseholdByInviteCode`,
  `createHousehold`, `countHouseholdMembers`, consumo do convite) e o
  backup/restore, que já usava `comCasa`.
- Prova do critério de pronto: o gate `npm run verificar:rls` roda as
  tentativas cross-household por SQL direto exatamente neste modelo
  (role da app + GUCs da casa A ⇒ casa B invisível). Rodar o gate
  contra um banco descartável com a 0048 aplicada faz parte da
  conferência de deploy desta leva.
- Pendente (registrado, sem esconder): parte das consultas de dados
  de casa do repo ainda roda fora de transação no pool global
  (postgres) — o isolamento delas segue pela aplicação (filtro por
  `household_id` + matriz cross-household no CI), como antes. A
  migração restante é mecânica (passar `ctx` ao `inTransaction` e
  embrulhar as leituras avulsas em `comCasa`) e deve ser feita tela a
  tela com a régua de conferência, não num tapa só em produção.
