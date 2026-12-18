-- Versao 1.2.0 - cartoes: fatura detalhada, cartoes visuais e estorno.
--
-- Quatro coisas, todas aditivas:
--
-- 1) O cartao ganha identidade de fatura: limite, dia de fechamento e
--    dia de vencimento em accounts (so fazem sentido em type='CARTAO';
--    nas outras contas ficam NULL). Com fechamento/vencimento o app
--    calcula a fatura de cada compra: compra depois do fechamento cai
--    na fatura seguinte.
--
-- 2) Estorno como tipo proprio ('estorno'), ligado a compra original
--    por estorno_of_id. Tipo proprio e' o que garante a neutralidade:
--    estorno nunca e' receita. As views de resumo passam a ABATER o
--    estorno das despesas (o dinheiro voltou, o gasto liquido cai),
--    sem nunca soma-lo como entrada.
--
-- 3) card_payments: pagamento de fatura. Pagar a fatura NAO e' um gasto
--    novo (a compra ja contou como despesa na competencia): e' uma
--    transferencia da conta que paga para o cartao, ligada aqui a
--    fatura (mes do vencimento) que ela quita.
--
-- 4) estorno_split_adjustments: quando um estorno abate uma compra
--    dividida, o acerto de cada pessoa e' recalculado. O delta de cada
--    split fica registrado para o estorno poder ser desfeito sem
--    perder o combinado original.

-- 1) Identidade de fatura do cartao ------------------------------------------
alter table public.accounts
  add column if not exists card_limit_cents bigint;
alter table public.accounts
  add column if not exists closing_day integer;
alter table public.accounts
  add column if not exists due_day integer;

alter table public.accounts
  drop constraint if exists accounts_card_limit_nonneg;
alter table public.accounts
  add constraint accounts_card_limit_nonneg
  check (card_limit_cents is null or card_limit_cents >= 0);

alter table public.accounts
  drop constraint if exists accounts_closing_day_range;
alter table public.accounts
  add constraint accounts_closing_day_range
  check (closing_day is null or (closing_day >= 1 and closing_day <= 31));

alter table public.accounts
  drop constraint if exists accounts_due_day_range;
alter table public.accounts
  add constraint accounts_due_day_range
  check (due_day is null or (due_day >= 1 and due_day <= 31));

-- 2) Estorno -----------------------------------------------------------------
alter table public.transactions
  add column if not exists estorno_of_id text
  references public.transactions(id) on delete set null;

alter table public.transactions
  drop constraint if exists transactions_type_check;
alter table public.transactions
  add constraint transactions_type_check
  check (type = any (array['income'::text, 'expense'::text, 'transfer'::text, 'estorno'::text]));

alter table public.transactions
  drop constraint if exists transactions_estorno_link_check;
alter table public.transactions
  add constraint transactions_estorno_link_check
  check (
    (type = 'estorno' and estorno_of_id is not null)
    or (type <> 'estorno' and estorno_of_id is null)
  );

create index if not exists idx_tx_estorno_of
  on public.transactions(estorno_of_id)
  where estorno_of_id is not null;

-- 3) Pagamento de fatura -----------------------------------------------------
create table if not exists public.card_payments (
  id                text primary key,
  household_id      text not null references public.households(id) on delete cascade,
  -- O cartao cuja fatura foi paga.
  account_id        text not null references public.accounts(id) on delete cascade,
  -- A conta de onde o dinheiro saiu.
  from_account_id   text not null references public.accounts(id) on delete cascade,
  -- Par de lancamentos 'transfer' que moveu o dinheiro (auditoria).
  transfer_group_id text,
  -- Mes do vencimento da fatura paga ('YYYY-MM').
  fatura_month      text not null,
  amount_cents      bigint not null,
  date              text not null,
  created_by_id     text references public.users(id) on delete set null,
  created_at        text not null,
  constraint card_payments_amount_pos check (amount_cents > 0),
  constraint card_payments_fatura_month_fmt check (fatura_month ~ '^\d{4}-(0[1-9]|1[0-2])$')
);

create index if not exists idx_card_payments_fatura
  on public.card_payments(account_id, fatura_month);

-- 4) Ajustes de acerto por estorno -------------------------------------------
create table if not exists public.estorno_split_adjustments (
  id           text primary key,
  household_id text not null references public.households(id) on delete cascade,
  estorno_id   text not null references public.transactions(id) on delete cascade,
  split_id     text not null references public.transaction_splits(id) on delete cascade,
  -- Quanto a parte da pessoa mudou por causa do estorno (negativo).
  delta_cents  bigint not null,
  created_at   text not null
);

create index if not exists idx_estorno_adj_estorno
  on public.estorno_split_adjustments(estorno_id);

-- RLS deny-all nas tabelas novas, igual as tabelas da base.
alter table public.card_payments enable row level security;
alter table public.estorno_split_adjustments enable row level security;

-- 5) Views: estorno abate despesa, nunca vira receita -------------------------
-- expense_cents passa a ser DESPESA LIQUIDA: compras menos estornos do
-- mes. income_cents nao muda - estorno nao e' entrada de dinheiro novo,
-- e' a devolucao de um gasto.

create or replace view public.v_monthly_summary as
select
  household_id,
  owner_id,
  month,
  coalesce(sum(amount_cents) filter (where type = 'income'),  0)::bigint as income_cents,
  greatest(
    coalesce(sum(amount_cents) filter (where type = 'expense'), 0)
    - coalesce(sum(amount_cents) filter (where type = 'estorno'), 0),
    0
  )::bigint as expense_cents,
  (coalesce(sum(amount_cents) filter (where type = 'income'),  0)
   - greatest(
       coalesce(sum(amount_cents) filter (where type = 'expense'), 0)
       - coalesce(sum(amount_cents) filter (where type = 'estorno'), 0),
       0
     ))::bigint as net_cents
from public.v_transaction_scope
group by household_id, owner_id, month;

create or replace view public.v_household_monthly_summary as
select
  household_id,
  month,
  coalesce(sum(amount_cents) filter (where type = 'income'),  0)::bigint as income_cents,
  greatest(
    coalesce(sum(amount_cents) filter (where type = 'expense'), 0)
    - coalesce(sum(amount_cents) filter (where type = 'estorno'), 0),
    0
  )::bigint as expense_cents,
  (coalesce(sum(amount_cents) filter (where type = 'income'),  0)
   - greatest(
       coalesce(sum(amount_cents) filter (where type = 'expense'), 0)
       - coalesce(sum(amount_cents) filter (where type = 'estorno'), 0),
       0
     ))::bigint as net_cents
from public.v_transaction_scope
group by household_id, month;

-- Totais por categoria: o estorno abate a categoria da compra original
-- (ele herda a categoria dela), entao o total da categoria e' liquido.
create or replace view public.v_monthly_category_totals as
select
  s.household_id,
  s.owner_id,
  s.month,
  s.category_id,
  c.name  as category_name,
  c.icon  as category_icon,
  case when s.type = 'estorno' then 'expense' else s.type end as type,
  sum(case when s.type = 'estorno' then -s.amount_cents else s.amount_cents end)::bigint as total_cents
from public.v_transaction_scope s
left join public.categories c on c.id = s.category_id
group by s.household_id, s.owner_id, s.month, s.category_id, c.name, c.icon,
         case when s.type = 'estorno' then 'expense' else s.type end;

-- Overview do painel: mesma algebra de 0017, com expense liquido de
-- estorno e parcelas liquidas dos estornos das parcelas.
create or replace view public.v_monthly_overview as
with marcado as (
  select
    s.*,
    coalesce(
      s.account_type = 'VALE_ALIMENTACAO'
        or public.sem_acento(c.name) like 'vale alimenta%', false)  as eh_va,
    coalesce(
      s.account_type = 'VALE_REFEICAO'
        or public.sem_acento(c.name) like 'vale refei%', false)     as eh_vr,
    coalesce(
      s.account_type = 'INVESTIMENTO'
        or public.sem_acento(c.name) like 'investimento%', false)   as eh_inv,
    coalesce(public.sem_acento(c.name) like 'salario%', false)      as eh_salario
  from public.v_transaction_scope s
  left join public.categories c on c.id = s.category_id
)
select
  m.household_id,
  case when grouping(m.owner_id) = 1 then null else m.owner_id end as owner_id,
  grouping(m.owner_id) = 1 as is_household_total,
  m.month,
  coalesce(sum(m.amount_cents) filter (
    where m.type = 'income' and m.eh_salario
      and not m.eh_va and not m.eh_vr and not m.eh_inv
  ), 0)::bigint as salary_cents,
  coalesce(sum(m.amount_cents) filter (
    where m.type = 'income' and m.eh_va
  ), 0)::bigint as va_cents,
  coalesce(sum(m.amount_cents) filter (
    where m.type = 'income' and m.eh_vr and not m.eh_va
  ), 0)::bigint as vr_cents,
  greatest(
    coalesce(sum(m.amount_cents) filter (
      where m.type = 'expense' and m.installment_group_id is not null
    ), 0)
    - coalesce(sum(m.amount_cents) filter (
        where m.type = 'estorno' and m.installment_group_id is not null
      ), 0),
    0
  )::bigint as installments_cents,
  coalesce(sum(m.amount_cents) filter (
    where m.type = 'income' and m.eh_inv and not m.eh_va and not m.eh_vr
  ), 0)::bigint as invested_cents,
  coalesce(sum(m.amount_cents) filter (where m.type = 'income'),  0)::bigint as income_cents,
  greatest(
    coalesce(sum(m.amount_cents) filter (where m.type = 'expense'), 0)
    - coalesce(sum(m.amount_cents) filter (where m.type = 'estorno'), 0),
    0
  )::bigint as expense_cents,
  (coalesce(sum(m.amount_cents) filter (where m.type = 'income'),  0)
   - greatest(
       coalesce(sum(m.amount_cents) filter (where m.type = 'expense'), 0)
       - coalesce(sum(m.amount_cents) filter (where m.type = 'estorno'), 0),
       0
     ))::bigint as net_cents
from marcado m
group by grouping sets (
  (m.household_id, m.month, m.owner_id),
  (m.household_id, m.month)
);

-- Divida de parcelamento: parcela estornada nao e' mais divida. O
-- estorno de uma parcela abate o saldo devedor do grupo.
drop view if exists public.v_installment_debt;

create view public.v_installment_debt as
select
  a.household_id,
  t.installment_group_id                                   as group_id,
  min(t.description)                                       as descricao,
  max(p.creditor)                                          as creditor,
  max(t.installment_total)                                 as installments_total,
  min(substr(t.date, 1, 7))                                as first_month,
  max(substr(t.date, 1, 7))                                as last_month,
  max(t.amount_cents)                                      as installment_cents,
  count(*) filter (
    where substr(t.date, 1, 7) > to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM')
  )::int                                                   as parcelas_restantes,
  greatest(
    coalesce(sum(greatest(t.amount_cents - coalesce(est.estornado, 0), 0)) filter (
      where substr(t.date, 1, 7) > to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM')
    ), 0),
    0
  )::bigint                                                as saldo_devedor_cents
from public.transactions t
join public.accounts a on a.id = t.account_id
left join public.installment_plans p on p.group_id = t.installment_group_id
-- Estorno abate a parcela DELE (estorno_of_id), nao o grupo inteiro:
-- estornar a parcela deste mes nao pode encolher a divida dos meses
-- seguintes.
left join (
  select estorno_of_id, sum(amount_cents) as estornado
  from public.transactions
  where type = 'estorno' and estorno_of_id is not null
  group by estorno_of_id
) est on est.estorno_of_id = t.id
where t.installment_group_id is not null and t.type = 'expense'
group by a.household_id, t.installment_group_id;
