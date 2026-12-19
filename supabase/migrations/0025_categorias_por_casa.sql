-- Versao 2.1.0 (Fatia 2) - categorias por casa + painel desacoplado do
-- nome (plano da Fase 2, secao 4.7).
--
-- Rota escolhida: categorias POR CASA, preservando as atuais como
-- padrao global somente leitura.
--
--   * categories.household_id NULL = categoria padrao (seed): visivel
--     para todas as casas, mas nenhuma casa cria/renomeia padrao.
--   * household_id preenchido = categoria daquela casa: so ela ve, so
--     ela renomeia, e criar uma nao muda a lista (nem os numeros) de
--     nenhuma outra casa.
--   * A unicidade sai do nome global e vira: padrao unico por nome
--     (sem acento) + unico por (casa, nome sem acento).
--
-- Painel sem depender de nome: categories.painel_fatia diz em qual
-- fatia da entrada a categoria conta ('SALARIO', 'VA', 'VR',
-- 'INVESTIMENTO' ou NULL). O backfill abaixo reproduz EXATAMENTE a
-- regra antiga (nome sem acento), entao nenhum numero muda no deploy;
-- depois dele, renomear uma categoria nao move dinheiro de fatia -
-- quem decide a fatia e a coluna, nao o texto do nome.
--
-- Aditiva e idempotente. O rollback (docs/seguranca-fatia2.md) remove
-- as colunas novas e restaura a view por nome sem tocar em lancamento
-- nenhum.

alter table public.categories
  add column if not exists household_id text
    references public.households(id) on delete cascade;

alter table public.categories
  add column if not exists painel_fatia text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'categories_painel_fatia_check'
       and conrelid = 'public.categories'::regclass
  ) then
    alter table public.categories
      add constraint categories_painel_fatia_check
      check (painel_fatia is null
             or painel_fatia in ('SALARIO', 'VA', 'VR', 'INVESTIMENTO'));
  end if;
end $$;

-- Backfill fiel a regra antiga (a mesma ordem de precedencia da view:
-- VA > VR > Investimento > Salario; uma categoria so tem uma fatia).
update public.categories
   set painel_fatia = case
     when public.sem_acento(name) like 'vale alimenta%' then 'VA'
     when public.sem_acento(name) like 'vale refei%'    then 'VR'
     when public.sem_acento(name) like 'investimento%'  then 'INVESTIMENTO'
     when public.sem_acento(name) like 'salario%'       then 'SALARIO'
     else null
   end
 where painel_fatia is null;

-- Unicidade nova. A constraint antiga (nome unico global) sai porque
-- duas casas podem ter, cada uma, a sua "Mercado".
alter table public.categories drop constraint if exists categories_name_key;

create unique index if not exists idx_categories_padrao_nome
  on public.categories (public.sem_acento(name))
  where household_id is null;

create unique index if not exists idx_categories_casa_nome
  on public.categories (household_id, public.sem_acento(name))
  where household_id is not null;

create index if not exists idx_categories_household_id
  on public.categories (household_id);

-- A view do painel passa a ler painel_fatia em vez do nome. O resto da
-- definicao e identico a da 0020 (estorno abatendo despesa/parcela e
-- fatias mutuamente exclusivas com a mesma precedencia).
create or replace view public.v_monthly_overview as
with marcado as (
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
