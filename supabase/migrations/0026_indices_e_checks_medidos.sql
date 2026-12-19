-- Versao 2.1.0 (Fatia 2) - indexes e CHECKs SOMENTE onde a medicao
-- provou ganho/risco (plano da Fase 2, secao 4.11). Medicao com
-- 60 mil lancamentos ficticios em 2 casas/24 meses, banco descartavel
-- (scripts/medir-consultas.mjs):
--
--   * v_monthly_overview (painel): 372-415 ms com SEQ SCAN em
--     transactions. A causa nao era falta de index: o GROUPING SETS
--     agrega TODAS as casas/meses e o filtro da tela so entra depois.
--     Reescrever a view como UNION ALL (por dono + total), com o CTE
--     NOT MATERIALIZED, deixa o filtro empurrar para os ramos:
--     5,2 ms, zero linhas divergentes contra a view anterior em
--     todas as casas/meses medidos.
--   * extrato do mes: 5,6 ms -> 1,5 ms com o index (conta, mes).
--   * casa do usuario (toda leitura de sessao): seq scan; com 5 mil
--     membros, 0,63 ms -> 0,05 ms com index em user_id.
--   * fatura, categorias, rate limit e contas a pagar ja estavam em
--     0,02-6 ms com os indexes existentes: nenhum index novo para
--     eles (index sem medicao e peso morto).
--
-- CHECKs de formato (risco da secao 4.11): datas sao texto
-- 'YYYY-MM-DD' sem CHECK. As constraints entram NOT VALID: linhas
-- novas sao conferidas, legado nao e reescrito nem trava a migration.
--
-- Aditiva e idempotente.

-- 1) v_monthly_overview sem GROUPING SETS (mesmas colunas, mesmos
--    numeros; o ramo do total agrega direto, com o mesmo greatest()
--    da definicao anterior).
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
    coalesce(c.painel_fatia = 'SALARIO', false) as eh_salario
  from public.v_transaction_scope s
  left join public.categories c on c.id = s.category_id
)
select
  m.household_id,
  m.owner_id,
  false as is_household_total,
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
  coalesce(sum(m.amount_cents) filter (where m.type = 'income'), 0)::bigint as income_cents,
  greatest(
    coalesce(sum(m.amount_cents) filter (where m.type = 'expense'), 0)
    - coalesce(sum(m.amount_cents) filter (where m.type = 'estorno'), 0),
    0
  )::bigint as expense_cents,
  (coalesce(sum(m.amount_cents) filter (where m.type = 'income'), 0)
   - greatest(
       coalesce(sum(m.amount_cents) filter (where m.type = 'expense'), 0)
       - coalesce(sum(m.amount_cents) filter (where m.type = 'estorno'), 0),
       0
     ))::bigint as net_cents
from marcado m
group by m.household_id, m.owner_id, m.month
union all
select
  m.household_id,
  null,
  true,
  m.month,
  coalesce(sum(m.amount_cents) filter (
    where m.type = 'income' and m.eh_salario
      and not m.eh_va and not m.eh_vr and not m.eh_inv
  ), 0)::bigint,
  coalesce(sum(m.amount_cents) filter (
    where m.type = 'income' and m.eh_va
  ), 0)::bigint,
  coalesce(sum(m.amount_cents) filter (
    where m.type = 'income' and m.eh_vr and not m.eh_va
  ), 0)::bigint,
  greatest(
    coalesce(sum(m.amount_cents) filter (
      where m.type = 'expense' and m.installment_group_id is not null
    ), 0)
    - coalesce(sum(m.amount_cents) filter (
        where m.type = 'estorno' and m.installment_group_id is not null
      ), 0),
    0
  )::bigint,
  coalesce(sum(m.amount_cents) filter (
    where m.type = 'income' and m.eh_inv and not m.eh_va and not m.eh_vr
  ), 0)::bigint,
  coalesce(sum(m.amount_cents) filter (where m.type = 'income'), 0)::bigint,
  greatest(
    coalesce(sum(m.amount_cents) filter (where m.type = 'expense'), 0)
    - coalesce(sum(m.amount_cents) filter (where m.type = 'estorno'), 0),
    0
  )::bigint,
  (coalesce(sum(m.amount_cents) filter (where m.type = 'income'), 0)
   - greatest(
       coalesce(sum(m.amount_cents) filter (where m.type = 'expense'), 0)
       - coalesce(sum(m.amount_cents) filter (where m.type = 'estorno'), 0),
       0
     ))::bigint
from marcado m
group by m.household_id, m.month;

-- 2) Index (conta, mes) cobrindo as colunas do painel/extrato.
create index if not exists idx_tx_conta_mes
  on public.transactions (account_id, (substr(date, 1, 7)))
  include (type, amount_cents, category_id, installment_group_id);

-- 3) Index da casa do usuario (lido em toda sessao).
create index if not exists idx_household_members_user
  on public.household_members (user_id);

-- 4) CHECKs de formato de data (NOT VALID: so linhas novas).
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'transactions_date_formato_check' and conrelid = 'public.transactions'::regclass) then
    alter table public.transactions
      add constraint transactions_date_formato_check
      check (date ~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$') not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'transactions_due_date_formato_check' and conrelid = 'public.transactions'::regclass) then
    alter table public.transactions
      add constraint transactions_due_date_formato_check
      check (due_date is null or due_date ~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$') not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'transactions_paid_at_formato_check' and conrelid = 'public.transactions'::regclass) then
    alter table public.transactions
      add constraint transactions_paid_at_formato_check
      check (paid_at is null or paid_at ~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])') not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'transaction_splits_month_formato_check' and conrelid = 'public.transaction_splits'::regclass) then
    alter table public.transaction_splits
      add constraint transaction_splits_month_formato_check
      check (month ~ '^\d{4}-(0[1-9]|1[0-2])$') not valid;
  end if;
end $$;
