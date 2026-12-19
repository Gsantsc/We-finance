-- Versao 2.1.0 (Fatia 1) - RLS + isolamento no nivel do banco.
--
-- Hoje a aplicacao conecta como `postgres` (BYPASSRLS) e o isolamento
-- entre casas e' 100% na aplicacao (household_id + asserts com 404).
-- Esta migration cria a segunda trava:
--
--   1. role de aplicacao `wefinance_app` (NOLOGIN por enquanto, sem
--      BYPASSRLS, sem superuser) com GRANTs minimos;
--   2. RLS ligada (e forcada) em TODAS as tabelas do schema public,
--      com politica explicita por tabela;
--   3. views com security_invoker = true (a view passa a respeitar o
--      RLS de quem consulta, nao o do dono).
--
-- Como a politica decide: a aplicacao informa, por transacao, quem
-- esta agindo via GUCs `app.user_id` e `app.household_id` (SET LOCAL /
-- set_config(..., true) - ver comCasa em src/lib/db.ts). A politica
-- exige as DUAS coisas: a casa da linha e' a casa da sessao E o
-- usuario da sessao e' membro dessa casa (app_e_membro). Assim, uma
-- query que esquecer o filtro household_id continua presa a casa da
-- sessao, e um GUC de casa forjado sem vinculo de membro nao passa.
--
-- Fluxos de autenticacao (login, cadastro, confirmacao, reset) rodam
-- antes de existir casa na sessao: eles usam o contexto
-- `app.context = 'auth'` (comAuth em src/lib/db.ts), que libera apenas
-- as tabelas de identidade (users, tokens, households,
-- household_members). Nenhuma tabela de dados financeiros aceita o
-- contexto auth.
--
-- A troca da conexao da app para a nova role e' o passo de PROMOCAO
-- (docs/seguranca-rls.md): nesta fatia a app segue como `postgres`
-- (sem quebra) e o RLS e' provado com a role simulada
-- (scripts/verificar-rls.mjs). A promocao cria o login da role com
-- senha do cofre, prova em staging e so entao troca a DATABASE_URL.
--
-- Idempotente: pode ser aplicada duas vezes (role via DO block,
-- DROP POLICY IF EXISTS antes de cada CREATE, GRANT/ALTER repetiveis).
-- Rollback: docs/seguranca-rls.md (desabilitar RLS novo sem tocar
-- dados; a app como postgres nem percebe).

-- ------------------------------------------------------------------
-- 1. Role de aplicacao (sem login ate a promocao)
-- ------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'wefinance_app') then
    create role wefinance_app nologin nosuperuser nocreatedb nocreaterole noreplication;
  end if;
end
$$;

-- Garante que a role nunca ganha BYPASSRLS por acidente.
alter role wefinance_app nobypassrls;

-- ------------------------------------------------------------------
-- 2. Funcoes de contexto usadas pelas politicas
-- ------------------------------------------------------------------
create or replace function public.app_usuario_atual()
returns text
language sql
stable
as $$
  select nullif(current_setting('app.user_id', true), '')
$$;

create or replace function public.app_casa_atual()
returns text
language sql
stable
as $$
  select nullif(current_setting('app.household_id', true), '')
$$;

create or replace function public.app_contexto_auth()
returns boolean
language sql
stable
as $$
  select coalesce(current_setting('app.context', true), '') = 'auth'
$$;

-- O usuario da sessao e' membro da casa? SECURITY DEFINER para ler
-- household_members sem disparar o RLS dela (evita recursao de
-- politica) e sem depender de grant direto na consulta da politica.
create or replace function public.app_e_membro(p_household_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.household_members hm
    where hm.household_id = p_household_id
      and hm.user_id = public.app_usuario_atual()
  )
$$;

-- A linha pertence a casa da sessao e o usuario e' membro dela.
create or replace function public.app_casa_da_sessao(p_household_id text)
returns boolean
language sql
stable
as $$
  select p_household_id is not null
     and p_household_id = public.app_casa_atual()
     and public.app_e_membro(p_household_id)
$$;

revoke all on function public.app_usuario_atual() from public;
revoke all on function public.app_casa_atual() from public;
revoke all on function public.app_contexto_auth() from public;
revoke all on function public.app_e_membro(text) from public;
revoke all on function public.app_casa_da_sessao(text) from public;
grant execute on function public.app_usuario_atual() to wefinance_app;
grant execute on function public.app_casa_atual() to wefinance_app;
grant execute on function public.app_contexto_auth() to wefinance_app;
grant execute on function public.app_e_membro(text) to wefinance_app;
grant execute on function public.app_casa_da_sessao(text) to wefinance_app;

-- ------------------------------------------------------------------
-- 3. RLS ligada e forcada em todas as tabelas
-- ------------------------------------------------------------------
alter table public.accounts enable row level security;
alter table public.accounts force row level security;
alter table public.bills enable row level security;
alter table public.bills force row level security;
alter table public.budget_alert_state enable row level security;
alter table public.budget_alert_state force row level security;
alter table public.budgets enable row level security;
alter table public.budgets force row level security;
alter table public.card_payments enable row level security;
alter table public.card_payments force row level security;
alter table public.categories enable row level security;
alter table public.categories force row level security;
alter table public.categorization_rules enable row level security;
alter table public.categorization_rules force row level security;
alter table public.email_verification_tokens enable row level security;
alter table public.email_verification_tokens force row level security;
alter table public.entities enable row level security;
alter table public.entities force row level security;
alter table public.estorno_split_adjustments enable row level security;
alter table public.estorno_split_adjustments force row level security;
alter table public.goal_contributions enable row level security;
alter table public.goal_contributions force row level security;
alter table public.goals enable row level security;
alter table public.goals force row level security;
alter table public.household_members enable row level security;
alter table public.household_members force row level security;
alter table public.households enable row level security;
alter table public.households force row level security;
alter table public.import_batches enable row level security;
alter table public.import_batches force row level security;
alter table public.installment_plans enable row level security;
alter table public.installment_plans force row level security;
alter table public.invoice_tax_breakdown enable row level security;
alter table public.invoice_tax_breakdown force row level security;
alter table public.invoices enable row level security;
alter table public.invoices force row level security;
alter table public.monthly_closings enable row level security;
alter table public.monthly_closings force row level security;
alter table public.password_reset_tokens enable row level security;
alter table public.password_reset_tokens force row level security;
alter table public.scheduled_transfers enable row level security;
alter table public.scheduled_transfers force row level security;
alter table public.schema_migrations enable row level security;
alter table public.schema_migrations force row level security;
alter table public.tax_profiles enable row level security;
alter table public.tax_profiles force row level security;
alter table public.transaction_splits enable row level security;
alter table public.transaction_splits force row level security;
alter table public.transactions enable row level security;
alter table public.transactions force row level security;
alter table public.users enable row level security;
alter table public.users force row level security;

-- ------------------------------------------------------------------
-- 4. Politicas - tabelas com household_id direto
--    (ler, criar, editar e apagar so na casa da sessao, com vinculo)
-- ------------------------------------------------------------------
drop policy if exists accounts_casa on public.accounts;
create policy accounts_casa on public.accounts
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

drop policy if exists bills_casa on public.bills;
create policy bills_casa on public.bills
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

drop policy if exists budget_alert_state_casa on public.budget_alert_state;
create policy budget_alert_state_casa on public.budget_alert_state
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

drop policy if exists budgets_casa on public.budgets;
create policy budgets_casa on public.budgets
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

drop policy if exists card_payments_casa on public.card_payments;
create policy card_payments_casa on public.card_payments
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

drop policy if exists categorization_rules_casa on public.categorization_rules;
create policy categorization_rules_casa on public.categorization_rules
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

drop policy if exists entities_casa on public.entities;
create policy entities_casa on public.entities
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

drop policy if exists estorno_split_adjustments_casa on public.estorno_split_adjustments;
create policy estorno_split_adjustments_casa on public.estorno_split_adjustments
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

drop policy if exists goal_contributions_casa on public.goal_contributions;
create policy goal_contributions_casa on public.goal_contributions
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

drop policy if exists goals_casa on public.goals;
create policy goals_casa on public.goals
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

drop policy if exists import_batches_casa on public.import_batches;
create policy import_batches_casa on public.import_batches
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

drop policy if exists installment_plans_casa on public.installment_plans;
create policy installment_plans_casa on public.installment_plans
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

drop policy if exists invoices_casa on public.invoices;
create policy invoices_casa on public.invoices
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

drop policy if exists monthly_closings_casa on public.monthly_closings;
create policy monthly_closings_casa on public.monthly_closings
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

drop policy if exists scheduled_transfers_casa on public.scheduled_transfers;
create policy scheduled_transfers_casa on public.scheduled_transfers
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

drop policy if exists tax_profiles_casa on public.tax_profiles;
create policy tax_profiles_casa on public.tax_profiles
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

drop policy if exists transaction_splits_casa on public.transaction_splits;
create policy transaction_splits_casa on public.transaction_splits
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

-- ------------------------------------------------------------------
-- 5. Politicas - tabelas cuja casa vem de outra tabela
-- ------------------------------------------------------------------
-- transactions nao tem household_id: a casa e' a da conta
-- (account_id e' NOT NULL, entao o EXISTS cobre todas as linhas).
drop policy if exists transactions_casa on public.transactions;
create policy transactions_casa on public.transactions
  for all to wefinance_app
  using (
    exists (
      select 1 from public.accounts a
      where a.id = transactions.account_id
        and public.app_casa_da_sessao(a.household_id)
    )
  )
  with check (
    exists (
      select 1 from public.accounts a
      where a.id = transactions.account_id
        and public.app_casa_da_sessao(a.household_id)
    )
  );

drop policy if exists invoice_tax_breakdown_casa on public.invoice_tax_breakdown;
create policy invoice_tax_breakdown_casa on public.invoice_tax_breakdown
  for all to wefinance_app
  using (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_tax_breakdown.invoice_id
        and public.app_casa_da_sessao(i.household_id)
    )
  )
  with check (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_tax_breakdown.invoice_id
        and public.app_casa_da_sessao(i.household_id)
    )
  );

-- ------------------------------------------------------------------
-- 6. Politicas - identidade (casa, vinculo, usuario, tokens)
-- ------------------------------------------------------------------
-- A casa: membros veem a propria casa; o contexto auth cria a casa
-- no cadastro e resolve o convite (invite_code) antes do vinculo.
drop policy if exists households_casa on public.households;
create policy households_casa on public.households
  for all to wefinance_app
  using (public.app_casa_da_sessao(id) or public.app_contexto_auth())
  with check (public.app_casa_da_sessao(id) or public.app_contexto_auth());

-- O vinculo: o usuario ve os proprios vinculos (e' assim que a sessao
-- resolve a casa no login); dentro da casa, ve os vinculos da casa;
-- o contexto auth cria o vinculo no cadastro/convite.
drop policy if exists household_members_casa on public.household_members;
create policy household_members_casa on public.household_members
  for all to wefinance_app
  using (
    user_id = public.app_usuario_atual()
    or public.app_casa_da_sessao(household_id)
    or public.app_contexto_auth()
  )
  with check (
    user_id = public.app_usuario_atual()
    or public.app_casa_da_sessao(household_id)
    or public.app_contexto_auth()
  );

-- Usuario: so o proprio registro; o contexto auth cobre login
-- (busca por e-mail), cadastro e reset.
drop policy if exists users_proprio on public.users;
create policy users_proprio on public.users
  for all to wefinance_app
  using (id = public.app_usuario_atual() or public.app_contexto_auth())
  with check (id = public.app_usuario_atual() or public.app_contexto_auth());

drop policy if exists email_verification_tokens_proprio on public.email_verification_tokens;
create policy email_verification_tokens_proprio on public.email_verification_tokens
  for all to wefinance_app
  using (user_id = public.app_usuario_atual() or public.app_contexto_auth())
  with check (user_id = public.app_usuario_atual() or public.app_contexto_auth());

drop policy if exists password_reset_tokens_proprio on public.password_reset_tokens;
create policy password_reset_tokens_proprio on public.password_reset_tokens
  for all to wefinance_app
  using (user_id = public.app_usuario_atual() or public.app_contexto_auth())
  with check (user_id = public.app_usuario_atual() or public.app_contexto_auth());

-- ------------------------------------------------------------------
-- 7. Politicas - categorias (globais por desenho atual)
--    Leitura global; escrita so com sessao de casa valida. O
--    endurecimento "categorias por casa" e' a frente 4.7 (outra
--    fatia) - aqui nenhuma casa escreve categoria sem sessao.
-- ------------------------------------------------------------------
drop policy if exists categories_leitura on public.categories;
create policy categories_leitura on public.categories
  for select to wefinance_app
  using (true);

drop policy if exists categories_escrita on public.categories;
create policy categories_escrita on public.categories
  for insert to wefinance_app
  with check (public.app_casa_da_sessao(public.app_casa_atual()));

drop policy if exists categories_edicao on public.categories;
create policy categories_edicao on public.categories
  for update to wefinance_app
  using (public.app_casa_da_sessao(public.app_casa_atual()))
  with check (public.app_casa_da_sessao(public.app_casa_atual()));

drop policy if exists categories_exclusao on public.categories;
create policy categories_exclusao on public.categories
  for delete to wefinance_app
  using (public.app_casa_da_sessao(public.app_casa_atual()));

-- schema_migrations: nenhuma politica e nenhum grant para a app.
-- O runner de migrations conecta como dono (postgres) e nao e'
-- afetado. RLS ligada + sem politica = deny-all para a app.

-- ------------------------------------------------------------------
-- 8. Views respeitam o RLS de quem consulta
-- ------------------------------------------------------------------
alter view public.v_contas_a_pagar set (security_invoker = true);
alter view public.v_goal_monthly_contributions set (security_invoker = true);
alter view public.v_goal_progress set (security_invoker = true);
alter view public.v_household_monthly_summary set (security_invoker = true);
alter view public.v_installment_debt set (security_invoker = true);
alter view public.v_invoice_rbt12 set (security_invoker = true);
alter view public.v_monthly_category_totals set (security_invoker = true);
alter view public.v_monthly_overview set (security_invoker = true);
alter view public.v_monthly_summary set (security_invoker = true);
alter view public.v_transaction_scope set (security_invoker = true);

-- ------------------------------------------------------------------
-- 9. Grants minimos da role de aplicacao
-- ------------------------------------------------------------------
grant usage on schema public to wefinance_app;

grant select, insert, update, delete on
  public.accounts,
  public.bills,
  public.budget_alert_state,
  public.budgets,
  public.card_payments,
  public.categories,
  public.categorization_rules,
  public.email_verification_tokens,
  public.entities,
  public.estorno_split_adjustments,
  public.goal_contributions,
  public.goals,
  public.household_members,
  public.households,
  public.import_batches,
  public.installment_plans,
  public.invoice_tax_breakdown,
  public.invoices,
  public.monthly_closings,
  public.password_reset_tokens,
  public.scheduled_transfers,
  public.tax_profiles,
  public.transaction_splits,
  public.transactions,
  public.users
to wefinance_app;

grant select on
  public.v_contas_a_pagar,
  public.v_goal_monthly_contributions,
  public.v_goal_progress,
  public.v_household_monthly_summary,
  public.v_installment_debt,
  public.v_invoice_rbt12,
  public.v_monthly_category_totals,
  public.v_monthly_overview,
  public.v_monthly_summary,
  public.v_transaction_scope
to wefinance_app;

grant execute on function public.sem_acento(text) to wefinance_app;

-- Nenhum acesso anonimo: revoga de PUBLIC e, onde existirem, das
-- roles anon/authenticated do Supabase (a app nao usa PostgREST).
revoke all on all tables in schema public from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema public from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on all tables in schema public from authenticated';
  end if;
end
$$;

-- Tabelas futuras: a app recebe os grants, mas RLS + politica
-- continuam obrigatorios na migration que criar a tabela
-- (scripts/verificar-rls.mjs falha se alguma tabela ficar sem).
alter default privileges in schema public
  grant select, insert, update, delete on tables to wefinance_app;
