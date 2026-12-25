-- 0036_paridade_calculos.sql
-- Paridade Meu Controle apos importacao real divergente:
-- 1) consumir_limite em transactions/bills (fixa futura nao consome
--    limite ate a fatura abrir).
-- 2) Resultado/receita do mes por COMPETENCIA (origem): salario do dia
--    30 ainda a receber entra na receita do mes; pendente nao some.
-- 3) Limpeza segura dos futuros importados duplicaveis (mc-*): ocorrencia
--    futura de fixa e futuro fora de cartao saem; parcela de cartao ja
--    assumida (installment_group_id) fica. Saldo espelho recalculado.

alter table public.transactions
  add column if not exists consumir_limite boolean not null default true;
alter table public.bills
  add column if not exists consumir_limite boolean not null default true;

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
    where m.type = 'income' and m.eh_salario
      and not m.eh_va and not m.eh_vr and not m.eh_inv
  ), 0)::bigint as salary_cents,
  coalesce(sum(m.meu_cents) filter (
    where m.type = 'income' and m.eh_va
  ), 0)::bigint as va_cents,
  coalesce(sum(m.meu_cents) filter (
    where m.type = 'income' and m.eh_vr and not m.eh_va
  ), 0)::bigint as vr_cents,
  greatest(
    coalesce(sum(m.meu_cents) filter (
      where m.type = 'expense' and m.installment_group_id is not null
    ), 0)
    - coalesce(sum(m.meu_estorno_cents) filter (
        where m.type = 'estorno' and m.installment_group_id is not null
      ), 0),
    0
  )::bigint as installments_cents,
  coalesce(sum(m.meu_cents) filter (
    where m.type = 'income' and m.eh_inv and not m.eh_va and not m.eh_vr
  ), 0)::bigint as invested_cents,
  coalesce(sum(m.meu_cents) filter (where m.type = 'income'), 0)::bigint as income_cents,
  greatest(
    coalesce(sum(m.meu_cents) filter (where m.type = 'expense'), 0)
    - coalesce(sum(m.meu_estorno_cents) filter (where m.type = 'estorno'), 0),
    0
  )::bigint as expense_cents,
  (coalesce(sum(m.meu_cents) filter (where m.type = 'income'), 0)
   - greatest(
       coalesce(sum(m.meu_cents) filter (where m.type = 'expense'), 0)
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
    where m.type = 'income' and m.eh_salario
      and not m.eh_va and not m.eh_vr and not m.eh_inv
  ), 0)::bigint as salary_cents,
  coalesce(sum(m.meu_cents) filter (
    where m.type = 'income' and m.eh_va
  ), 0)::bigint as va_cents,
  coalesce(sum(m.meu_cents) filter (
    where m.type = 'income' and m.eh_vr and not m.eh_va
  ), 0)::bigint as vr_cents,
  greatest(
    coalesce(sum(m.meu_cents) filter (
      where m.type = 'expense' and m.installment_group_id is not null
    ), 0)
    - coalesce(sum(m.meu_estorno_cents) filter (
        where m.type = 'estorno' and m.installment_group_id is not null
      ), 0),
    0
  )::bigint as installments_cents,
  coalesce(sum(m.meu_cents) filter (
    where m.type = 'income' and m.eh_inv and not m.eh_va and not m.eh_vr
  ), 0)::bigint as invested_cents,
  coalesce(sum(m.meu_cents) filter (where m.type = 'income'), 0)::bigint as income_cents,
  greatest(
    coalesce(sum(m.meu_cents) filter (where m.type = 'expense'), 0)
    - coalesce(sum(m.meu_estorno_cents) filter (where m.type = 'estorno'), 0),
    0
  )::bigint as expense_cents,
  (coalesce(sum(m.meu_cents) filter (where m.type = 'income'), 0)
   - greatest(
       coalesce(sum(m.meu_cents) filter (where m.type = 'expense'), 0)
       - coalesce(sum(m.meu_estorno_cents) filter (where m.type = 'estorno'), 0),
       0
     ))::bigint as net_cents
from marcado m
group by m.household_id, m.month;

-- Limpeza dos futuros importados (so ids mc-*; manual intacto).
delete from public.transactions t
using public.accounts a
where t.account_id = a.id
  and t.id like 'mc-lanc-%'
  and t.date > (now() at time zone 'America/Sao_Paulo')::date::text
  and not (a.type = 'CARTAO' and t.installment_group_id is not null);

-- Saldo espelho das contas importadas apos a limpeza.
update public.accounts a set
  balance = coalesce(a.initial_balance_cents, 0) + coalesce((
    select sum(case
      when t.type = 'income' and t.paid_at is not null then t.amount_cents
      when t.type = 'expense' and (t.paid_at is not null or a.type = 'CARTAO') then -t.amount_cents
      when t.type = 'estorno' then t.amount_cents
      when t.type = 'transfer' and t.transfer_direction = 'entrada' then t.amount_cents
      when t.type = 'transfer' and t.transfer_direction = 'saida' then -t.amount_cents
      when t.type = 'ajuste' and t.transfer_direction = 'entrada' then t.amount_cents
      when t.type = 'ajuste' and t.transfer_direction = 'saida' then -t.amount_cents
      else 0 end)
    from public.transactions t where t.account_id = a.id
  ), 0)
where a.id like 'mc-conta-%' and a.is_manual = true;
