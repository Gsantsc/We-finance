-- Versao 1.0.0 (Fase 0) - schema base.
--
-- Por que este arquivo existe: o schema base nasceu direto no painel do
-- Supabase (migration init_schema de 2026-07-24), antes do runner de
-- migracoes (scripts/migrar.ts). As migracoes versionadas comecavam na
-- 0002 e pressupunham estas tabelas. Sem uma 0001, nao da para recriar
-- o banco do zero (banco novo, staging, recuperacao).
--
-- Como foi reconstruido e validado:
--   * reconstruido a partir das migracoes 0002-0018, do codigo
--     (src/lib/repo.ts, src/lib/schemas.ts) e do ancestral SQLite;
--   * em 2026-12-17 foi comparado, somente leitura, contra o schema real
--     do Supabase (projeto nossas-financas): tabelas, colunas (tipo,
--     nulidade, default), constraints (PK, FK com cascatas, uniques,
--     checks), indexes, funcoes e RLS. As divergencias encontradas foram
--     corrigidas neste arquivo (cascatas ON DELETE, checks de
--     type/source/match_type/format, unique de budgets sem household_id,
--     timestamps timestamptz de import_batches/categorization_rules,
--     transactions.updated_at e os nomes reais dos indexes);
--   * a sequencia 0001 -> 0018 foi aplicada em banco descartavel e o
--     resultado comparado de novo com o real: sem divergencias no schema
--     base (a tabela schema_migrations fica fora de proposito - quem a
--     cria e o proprio runner, scripts/migrar.ts).
--
-- Convencoes (iguais as das migracoes 0002+):
--   * ids sao text (uuid gerado no Node - newId() em src/lib/db.ts), por
--     isso as PKs nao tem default;
--   * datas de competencia sao text 'YYYY-MM-DD'; timestamps do app sao
--     text ISO (nowIso() no Node), exceto os timestamptz com default
--     now() que o painel criou (import_batches.imported_at,
--     categorization_rules.created_at, transactions.updated_at);
--   * dinheiro e bigint em centavos, amount_cents sempre positivo
--     (o sinal mora em transactions.type);
--   * RLS habilitada sem policies nas tabelas da base (deny-all, como a
--     migration enable_rls_deny_all do painel): o app conecta como role
--     postgres e o isolamento e o household_id nas queries;
--   * idempotente (if not exists), como o runner exige.

-- Funcao utilitaria criada no painel (hoje nenhum trigger a usa; fica
-- registrada porque existe no banco real).
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1) Usuarios ---------------------------------------------------------------
create table if not exists public.users (
  id                   text primary key,
  name                 text not null,
  email                text not null unique,
  password_hash        text not null,
  created_at           text not null,
  email_verified_at    text,        -- null = ainda nao confirmou o email
  must_change_password boolean not null default false
);

-- 2) Casas (households) -----------------------------------------------------
create table if not exists public.households (
  id          text primary key,
  name        text not null,
  invite_code text not null unique,
  created_at  text not null
);

-- 3) Membros da casa --------------------------------------------------------
-- role e income_share_bps entram na 0004.
create table if not exists public.household_members (
  household_id text not null references public.households(id) on delete cascade,
  user_id      text not null references public.users(id) on delete cascade,
  joined_at    text not null,
  primary key (household_id, user_id)
);

-- 4) Categorias (globais) ---------------------------------------------------
-- Sem household_id de proposito: compartilhadas entre casas.
create table if not exists public.categories (
  id        text primary key,
  name      text not null unique,
  icon      text not null default '💸',
  is_income boolean not null default false
);

-- 5) Entidades (divisoes: CASA / PESSOAL / PJ) ------------------------------
-- owner_id NULL = dinheiro do casal.
create table if not exists public.entities (
  id           text primary key,
  household_id text not null references public.households(id),
  name         text not null,
  type         text not null,       -- 'CASA' | 'PESSOAL' | 'PJ' (validado no zod)
  owner_id     text references public.users(id),
  color        text not null default '#6366f1',
  archived     boolean not null default false,
  created_at   text not null
);

create index if not exists idx_entities_household_id
  on public.entities(household_id);
-- idx_entities_owner e criado pela 0003; nao duplicar aqui.

-- 6) Contas -----------------------------------------------------------------
-- O CHECK de accounts.type entra na 0003 (a base historica nao o tinha).
create table if not exists public.accounts (
  id                text primary key,
  household_id      text not null references public.households(id),
  entity_id         text references public.entities(id),
  name              text not null,
  type              text not null,
  institution       text,
  balance           bigint not null default 0,   -- centavos
  currency          text not null default 'BRL',
  pluggy_item_id    text,
  pluggy_account_id text unique,
  is_manual         boolean not null default true,
  archived          boolean not null default false,
  created_at        text not null,
  updated_at        text not null
);

create index if not exists idx_accounts_household_id
  on public.accounts(household_id);
create index if not exists idx_accounts_entity_id
  on public.accounts(entity_id);

-- 7) Lotes de importacao (CSV/OFX/XLSX) -------------------------------------
-- Vem antes de transactions porque transactions.import_batch_id aponta
-- para ca.
create table if not exists public.import_batches (
  id            text primary key,
  household_id  text not null references public.households(id) on delete cascade,
  account_id    text not null references public.accounts(id) on delete cascade,
  filename      text,
  format        text,
  row_count     integer,
  created_by_id text references public.users(id),
  imported_at   timestamptz not null default now(),
  constraint import_batches_format_check
    check (format = any (array['csv'::text, 'ofx'::text, 'xlsx'::text]))
);

create index if not exists idx_import_batches_household
  on public.import_batches(household_id);

-- 8) Lancamentos (o ledger) -------------------------------------------------
-- bill_id e da 0003; due_date/paid_at sao da 0011.
create table if not exists public.transactions (
  id                    text primary key,
  account_id            text not null references public.accounts(id) on delete cascade,
  category_id           text references public.categories(id),
  description           text not null,
  type                  text not null,        -- 'income' | 'expense'
  amount_cents          bigint not null,      -- positivo; sinal no type
  date                  text not null,        -- 'YYYY-MM-DD' (competencia)
  source                text not null default 'manual',
  is_manual             boolean not null default true,
  notes                 text,
  created_by_id         text references public.users(id),
  pluggy_transaction_id text unique,
  installment_group_id  text,
  installment_number    smallint,
  installment_total     smallint,
  import_batch_id       text,
  fingerprint           text,
  created_at            text not null,
  updated_at            timestamptz not null default now(),
  constraint transactions_type_check
    check (type = any (array['income'::text, 'expense'::text])),
  constraint transactions_source_check
    check (source = any (array['manual'::text, 'import'::text, 'recurring'::text, 'pluggy'::text])),
  constraint transactions_amount_nonneg
    check (amount_cents >= 0),
  constraint fk_tx_batch
    foreign key (import_batch_id) references public.import_batches(id) on delete set null
);

-- Dedup do import: o ON CONFLICT (account_id, fingerprint) WHERE
-- source = 'import' de repo.ts so infere contra este indice unico parcial.
create unique index if not exists idx_tx_dedup
  on public.transactions(account_id, fingerprint)
  where source = 'import';

create index if not exists idx_transactions_account_id
  on public.transactions(account_id);
create index if not exists idx_transactions_category_id
  on public.transactions(category_id);
create index if not exists idx_transactions_date
  on public.transactions(date);
create index if not exists idx_tx_group
  on public.transactions(installment_group_id);
-- idx_tx_month e da 0006; idx_tx_bill da 0003; idx_tx_bill_mes da 0011.

-- 9) Orcamentos -------------------------------------------------------------
-- As colunas de alerta entram na 0002. A unicidade historica NAO inclui
-- household_id (entity_id ja determina a casa).
create table if not exists public.budgets (
  id           text primary key,
  household_id text not null references public.households(id),
  entity_id    text not null references public.entities(id) on delete cascade,
  category_id  text not null references public.categories(id),
  month        integer not null,
  year         integer not null,
  amount       bigint not null,     -- centavos
  created_at   text not null,
  unique (entity_id, category_id, month, year)
);

create index if not exists idx_budgets_household_id
  on public.budgets(household_id);
create index if not exists idx_budgets_month_year
  on public.budgets(month, year);

-- 10) Metas -----------------------------------------------------------------
-- monthly_amount entra na 0003.
create table if not exists public.goals (
  id             text primary key,
  household_id   text not null references public.households(id),
  entity_id      text not null references public.entities(id) on delete cascade,
  name           text not null,
  target_amount  bigint not null,              -- centavos
  current_amount bigint not null default 0,    -- centavos (espelho dos aportes)
  target_date    text,                         -- 'YYYY-MM-DD'
  created_at     text not null
);

create index if not exists idx_goals_household_id
  on public.goals(household_id);
create index if not exists idx_goals_entity_id
  on public.goals(entity_id);

-- 11) Contas a pagar (o molde recorrente) -----------------------------------
-- category_id/account_id/inicio/fim/ativa sao da 0011.
create table if not exists public.bills (
  id           text primary key,
  household_id text not null references public.households(id),
  entity_id    text not null references public.entities(id) on delete cascade,
  name         text not null,
  amount       bigint not null,     -- centavos
  due_day      integer not null,
  recurring    boolean not null default true,
  last_paid_at text,
  created_at   text not null
);

create index if not exists idx_bills_household_id
  on public.bills(household_id);
create index if not exists idx_bills_entity_id
  on public.bills(entity_id);
-- idx_bills_household_due e da 0006; idx_bills_category da 0013.

-- 12) Regras de categorizacao -----------------------------------------------
create table if not exists public.categorization_rules (
  id           text primary key,
  household_id text not null references public.households(id) on delete cascade,
  match_type   text not null,
  pattern      text not null,
  category_id  text not null references public.categories(id) on delete cascade,
  priority     integer not null default 0,
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  constraint categorization_rules_match_type_check
    check (match_type = any (array['contains'::text, 'starts_with'::text, 'regex'::text]))
);

create index if not exists idx_rules_household
  on public.categorization_rules(household_id, active, priority desc);

-- 13) Tokens de verificacao de email ----------------------------------------
-- O consumo APAGA a linha (sem used_at, diferente do reset de senha da 0009).
create table if not exists public.email_verification_tokens (
  id         text primary key,
  user_id    text not null references public.users(id) on delete cascade,
  token_hash text not null unique,
  expires_at text not null,         -- ISO, igual users
  created_at text not null
);

create index if not exists idx_email_verification_tokens_user_id
  on public.email_verification_tokens(user_id);

-- 14) RLS deny-all nas tabelas da base --------------------------------------
-- Igual a migration enable_rls_deny_all do painel: RLS habilitada, sem
-- policies. O app conecta como postgres (bypassa RLS) e o isolamento
-- segue sendo o household_id nas queries.
alter table public.users enable row level security;
alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.categories enable row level security;
alter table public.entities enable row level security;
alter table public.accounts enable row level security;
alter table public.import_batches enable row level security;
alter table public.transactions enable row level security;
alter table public.budgets enable row level security;
alter table public.goals enable row level security;
alter table public.bills enable row level security;
alter table public.categorization_rules enable row level security;
alter table public.email_verification_tokens enable row level security;

-- Fora daqui, de proposito:
--   * schema_migrations: criada pelo proprio runner (scripts/migrar.ts)
--     antes de aplicar qualquer arquivo;
--   * monthly_closings/budget_alert_state (0002), goal_contributions
--     (0003), tax_profiles/invoices/invoice_tax_breakdown (0005),
--     password_reset_tokens (0009), installment_plans (0010) e todas as
--     views: nascem nas migracoes 0002+.
