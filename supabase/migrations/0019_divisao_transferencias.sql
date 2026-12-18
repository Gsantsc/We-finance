-- Versao 1.1.0 - divisao de gastos, acerto do mes e transferencias.
--
-- Tres coisas novas, todas aditivas:
--
-- 1) transaction_splits: a parte de cada pessoa num lancamento dividido.
--    A divisao NAO muda o lancamento (nem a fatura): ela so alimenta o
--    acerto. Por isso a parte mora numa tabela ligada, e nao em colunas
--    da transactions. Em compra parcelada existe UMA linha de split por
--    parcela (a divisao e' por parcela, nao pelo total).
--
-- 2) Transferencia entre contas como par de lancamentos do tipo
--    'transfer' ligados por transfer_group_id, com transfer_direction
--    dizendo o lado ('saida' = saiu desta conta, 'entrada' = entrou).
--    O tipo novo e' o que garante a neutralidade: todas as somas do
--    painel (views e repo) filtram type = 'income' / 'expense', entao
--    transferencia nunca infla receita, despesa, orcamento ou sobra.
--    amount_cents continua positivo; o sinal de exibicao sai da direcao.
--
-- 3) scheduled_transfers: transferencia programada (ex.: mover para a
--    conta do debito um dia antes do vencimento de uma conta a pagar).
--    Ela vira par de lancamentos na data programada; ate la nao mexe em
--    saldo nenhum.
--
-- households.pix_key guarda a chave Pix usada na mensagem de acerto.

-- 1) Divisao de gastos -------------------------------------------------------
create table if not exists public.transaction_splits (
  id              text primary key,
  household_id    text not null references public.households(id) on delete cascade,
  transaction_id  text not null references public.transactions(id) on delete cascade,
  -- Nome livre da pessoa (pode ser de fora da casa). person_user_id so
  -- quando a pessoa e' membro da casa - ai o acerto pode abater do
  -- acerto interno do casal.
  person_name     text not null,
  person_user_id  text references public.users(id) on delete set null,
  share_cents     bigint not null,
  -- 'pendente' = ainda nao acertou; 'acertado' = ja pagou/recebeu.
  status          text not null default 'pendente',
  settled_at      text,
  -- Mes de referencia do acerto ('YYYY-MM' da competencia do lancamento).
  month           text not null,
  created_at      text not null,
  constraint transaction_splits_share_nonneg check (share_cents >= 0),
  constraint transaction_splits_status_check
    check (status = any (array['pendente'::text, 'acertado'::text]))
);

create index if not exists idx_splits_household_month
  on public.transaction_splits(household_id, month, status);
create index if not exists idx_splits_transaction
  on public.transaction_splits(transaction_id);
create index if not exists idx_splits_person
  on public.transaction_splits(household_id, person_name);

-- 2) Transferencias ----------------------------------------------------------
alter table public.transactions
  add column if not exists transfer_group_id text;
alter table public.transactions
  add column if not exists transfer_direction text;

-- O CHECK de type/source ganha 'transfer'. Dropar e recriar e' a unica
-- forma de ampliar um CHECK; as linhas existentes continuam validas.
alter table public.transactions
  drop constraint if exists transactions_type_check;
alter table public.transactions
  add constraint transactions_type_check
  check (type = any (array['income'::text, 'expense'::text, 'transfer'::text]));

alter table public.transactions
  drop constraint if exists transactions_source_check;
alter table public.transactions
  add constraint transactions_source_check
  check (source = any (array['manual'::text, 'import'::text, 'recurring'::text, 'pluggy'::text, 'transfer'::text]));

alter table public.transactions
  drop constraint if exists transactions_transfer_direction_check;
alter table public.transactions
  add constraint transactions_transfer_direction_check
  check (
    (type = 'transfer' and transfer_direction is not null
      and transfer_direction = any (array['saida'::text, 'entrada'::text]))
    or (type <> 'transfer' and transfer_direction is null)
  );

create index if not exists idx_tx_transfer_group
  on public.transactions(transfer_group_id)
  where transfer_group_id is not null;

-- 3) Transferencias programadas ----------------------------------------------
create table if not exists public.scheduled_transfers (
  id                          text primary key,
  household_id                text not null references public.households(id) on delete cascade,
  from_account_id             text not null references public.accounts(id) on delete cascade,
  to_account_id               text not null references public.accounts(id) on delete cascade,
  amount_cents                bigint not null,
  description                 text not null default 'Transferência',
  -- Data em que a transferencia deve acontecer ('YYYY-MM-DD').
  scheduled_date              text not null,
  -- Conta a pagar que motivou a programacao (opcional, so referencia).
  bill_id                     text references public.bills(id) on delete set null,
  status                      text not null default 'pendente',
  executed_transfer_group_id  text,
  executed_at                 text,
  created_by_id               text references public.users(id) on delete set null,
  created_at                  text not null,
  constraint scheduled_transfers_amount_pos check (amount_cents > 0),
  constraint scheduled_transfers_status_check
    check (status = any (array['pendente'::text, 'executada'::text, 'cancelada'::text])),
  constraint scheduled_transfers_contas_diferentes
    check (from_account_id <> to_account_id)
);

create index if not exists idx_scheduled_transfers_due
  on public.scheduled_transfers(household_id, status, scheduled_date);

-- 4) Chave Pix da casa (mensagem de acerto) -----------------------------------
alter table public.households
  add column if not exists pix_key text;

-- RLS deny-all nas tabelas novas, igual as tabelas da base (0001): o app
-- conecta como postgres e o isolamento e' o household_id nas queries.
alter table public.transaction_splits enable row level security;
alter table public.scheduled_transfers enable row level security;
