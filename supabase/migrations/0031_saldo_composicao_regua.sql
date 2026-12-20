-- 0031_saldo_composicao_regua.sql
-- Fase B (2.2.0 Fatia 3b): saldo com composicao + correcoes da regua
-- Familia Exemplo (prompt de melhorias do Clayton, 19/12/2026).
--
-- 1) accounts.initial_balance_cents: saldo inicial separado do atual.
--    Backfill fecha por construcao: inicial = atual - movimentos que
--    moveram saldo (mesma semantica do applyBalanceDelta do repo).
-- 2) Tipo 'ajuste': "Ajustar saldo" vira lancamento identificado que
--    move o saldo sem ser receita/despesa (fora de todo total).
--    Sinal via transfer_direction ('in' soma, 'out' subtrai).
-- 3) v_monthly_overview corrigida (regua 1.1-5/8):
--    - resultado so com a MINHA parte (abate shares de outros em
--      transaction_splits; estorno abate a minha parte via
--      estorno_split_adjustments);
--    - pendente nao e despesa/receita do mes: conta quem moveu
--      (paid_at) ou compra de cartao (competencia; a fatura paga).
-- Aditiva e idempotente.

-- 1) Saldo inicial ------------------------------------------------------------
alter table public.accounts
  add column if not exists initial_balance_cents bigint;

update public.accounts a
set initial_balance_cents = a.balance - coalesce((
  select sum(case
    when t.type = 'income' and t.paid_at is not null then t.amount_cents
    when t.type = 'expense' and (t.paid_at is not null or a.type = 'CARTAO') then -t.amount_cents
    when t.type = 'estorno' then t.amount_cents
    when t.type = 'transfer' and t.transfer_direction = 'entrada' then t.amount_cents
    when t.type = 'transfer' and t.transfer_direction = 'saida' then -t.amount_cents
    when t.type = 'ajuste' and t.transfer_direction = 'entrada' then t.amount_cents
    when t.type = 'ajuste' and t.transfer_direction = 'saida' then -t.amount_cents
    else 0 end)
  from public.transactions t
  where t.account_id = a.id
), 0)
where a.initial_balance_cents is null;

alter table public.accounts
  alter column initial_balance_cents set default 0;
update public.accounts set initial_balance_cents = 0
where initial_balance_cents is null;

-- 2) Tipo 'ajuste' --------------------------------------------------------------
alter table public.transactions
  drop constraint if exists transactions_type_check;
alter table public.transactions
  add constraint transactions_type_check
  check (type = any (array['income'::text, 'expense'::text, 'transfer'::text, 'estorno'::text, 'ajuste'::text]));
alter table public.transactions
  drop constraint if exists transactions_transfer_direction_check;
alter table public.transactions
  add constraint transactions_transfer_direction_check
  check (
    (type in ('transfer', 'ajuste') and transfer_direction is not null
      and transfer_direction = any (array['saida'::text, 'entrada'::text]))
    or (type not in ('transfer', 'ajuste') and transfer_direction is null)
  );

-- 3) v_monthly_overview: minha parte, sem pendentes ---------------------------
-- A view de escopo ganha paid_at (a overview precisa saber quem moveu).
create or replace view public.v_transaction_scope as
select
  t.id,
  t.account_id,
  t.category_id,
  t.type,
  t.amount_cents,
  t.date,
  substr(t.date, 1, 7)      as month,
  t.source,
  t.installment_group_id,
  t.installment_number,
  t.installment_total,
  a.household_id,
  a.entity_id,
  a.type                    as account_type,
  e.owner_id,
  t.bill_id,
  t.paid_at
from public.transactions t
join public.accounts a  on a.id = t.account_id
left join public.entities e on e.id = a.entity_id;
alter view public.v_transaction_scope set (security_invoker = true);

-- Mesma forma da 0026 (UNION ALL por dono + total, CTE nao materializada),
-- com valor efetivo por linha:
--   income/expense: amount - shares de outros (transaction_splits)
--   estorno: amount - ajustes de outros (estorno_split_adjustments)
-- e contagem so de quem moveu (paid_at) ou compra de cartao.
create or replace view public.v_monthly_overview as
with marcado as not materialized (
  select
    s.*,
    coalesce(
      s.account_type = 'VALE_ALIMENTACAO' or c.painel_fatia = 'VA',
      false) as eh_va,
    coalesce(
      s.account_type = 'VALE_REFEICAO' or c.painel_fatia = 'VR',
      false) as eh_vr,
    coalesce(
      s.account_type = 'INVESTIMENTO' or c.painel_fatia = 'INVESTIMENTO',
      false) as eh_inv,
    coalesce(c.painel_fatia = 'SALARIO', false) as eh_salario,
    (s.paid_at is not null or s.account_type = 'CARTAO') as moveu,
    greatest(s.amount_cents - coalesce((
      select sum(sp.share_cents) from public.transaction_splits sp
      where sp.transaction_id = s.id
    ), 0), 0) as meu_cents,
    greatest(s.amount_cents + coalesce((
      select sum(ea.delta_cents) from public.estorno_split_adjustments ea
      where ea.estorno_id = s.id
    ), 0), 0) as meu_estorno_cents
  from public.v_transaction_scope s
  left join public.categories c on c.id = s.category_id
)
select
  m.household_id,
  m.owner_id,
  false as is_household_total,
  m.month,
  coalesce(sum(m.meu_cents) filter (
    where m.type = 'income' and m.moveu and m.eh_salario
      and not m.eh_va and not m.eh_vr and not m.eh_inv
  ), 0)::bigint as salary_cents,
  coalesce(sum(m.meu_cents) filter (
    where m.type = 'income' and m.moveu and m.eh_va
  ), 0)::bigint as va_cents,
  coalesce(sum(m.meu_cents) filter (
    where m.type = 'income' and m.moveu and m.eh_vr and not m.eh_va
  ), 0)::bigint as vr_cents,
  greatest(
    coalesce(sum(m.meu_cents) filter (
      where m.type = 'expense' and m.moveu and m.installment_group_id is not null
    ), 0)
    - coalesce(sum(m.meu_estorno_cents) filter (
        where m.type = 'estorno' and m.installment_group_id is not null
      ), 0),
    0
  )::bigint as installments_cents,
  coalesce(sum(m.meu_cents) filter (
    where m.type = 'income' and m.moveu and m.eh_inv and not m.eh_va and not m.eh_vr
  ), 0)::bigint as invested_cents,
  coalesce(sum(m.meu_cents) filter (where m.type = 'income' and m.moveu), 0)::bigint as income_cents,
  greatest(
    coalesce(sum(m.meu_cents) filter (where m.type = 'expense' and m.moveu), 0)
    - coalesce(sum(m.meu_estorno_cents) filter (where m.type = 'estorno'), 0),
    0
  )::bigint as expense_cents,
  (coalesce(sum(m.meu_cents) filter (where m.type = 'income' and m.moveu), 0)
   - greatest(
       coalesce(sum(m.meu_cents) filter (where m.type = 'expense' and m.moveu), 0)
       - coalesce(sum(m.meu_estorno_cents) filter (where m.type = 'estorno'), 0),
       0
     ))::bigint as net_cents
from marcado m
group by m.household_id, m.owner_id, m.month
union all
select
  m.household_id,
  null as owner_id,
  true as is_household_total,
  m.month,
  coalesce(sum(m.meu_cents) filter (
    where m.type = 'income' and m.moveu and m.eh_salario
      and not m.eh_va and not m.eh_vr and not m.eh_inv
  ), 0)::bigint as salary_cents,
  coalesce(sum(m.meu_cents) filter (
    where m.type = 'income' and m.moveu and m.eh_va
  ), 0)::bigint as va_cents,
  coalesce(sum(m.meu_cents) filter (
    where m.type = 'income' and m.moveu and m.eh_vr and not m.eh_va
  ), 0)::bigint as vr_cents,
  greatest(
    coalesce(sum(m.meu_cents) filter (
      where m.type = 'expense' and m.moveu and m.installment_group_id is not null
    ), 0)
    - coalesce(sum(m.meu_estorno_cents) filter (
        where m.type = 'estorno' and m.installment_group_id is not null
      ), 0),
    0
  )::bigint as installments_cents,
  coalesce(sum(m.meu_cents) filter (
    where m.type = 'income' and m.moveu and m.eh_inv and not m.eh_va and not m.eh_vr
  ), 0)::bigint as invested_cents,
  coalesce(sum(m.meu_cents) filter (where m.type = 'income' and m.moveu), 0)::bigint as income_cents,
  greatest(
    coalesce(sum(m.meu_cents) filter (where m.type = 'expense' and m.moveu), 0)
    - coalesce(sum(m.meu_estorno_cents) filter (where m.type = 'estorno'), 0),
    0
  )::bigint as expense_cents,
  (coalesce(sum(m.meu_cents) filter (where m.type = 'income' and m.moveu), 0)
   - greatest(
       coalesce(sum(m.meu_cents) filter (where m.type = 'expense' and m.moveu), 0)
       - coalesce(sum(m.meu_estorno_cents) filter (where m.type = 'estorno'), 0),
       0
     ))::bigint as net_cents
from marcado m
group by m.household_id, m.month;
