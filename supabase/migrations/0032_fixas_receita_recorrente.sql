-- Fatia 4 da 2.2.0: contas fixas completas + receita recorrente.
--
-- O molde (bills) ja tinha account_id, category_id, inicio, fim e ativa
-- desde a 0011; faltava o TIPO (despesa x receita) para a receita
-- recorrente morar no mesmo molde (D-F4a) e o guard anti-retroativo
-- da retomada (D-F4e): ao retomar uma fixa pausada, gerar_a_partir_de
-- passa a ser o mes corrente, entao reabrir um mes pausado nao gera
-- o lancamento retroativo.
--
-- Aditiva e idempotente. Nenhuma coluna nova em transactions: a
-- receita recorrente usa type='income' + bill_id + o indice unico
-- (bill_id, mes) que ja existe. RLS: bills ja tem RLS forcada desde
-- a 0023; colunas novas herdam as policies da tabela.

alter table public.bills
  add column if not exists tipo text not null default 'despesa',
  add column if not exists gerar_a_partir_de text;

-- CHECK separado para a migration continuar idempotente se rodar de novo.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'bills_tipo_check'
  ) then
    alter table public.bills
      add constraint bills_tipo_check check (tipo in ('despesa', 'receita'));
  end if;
end $$;

-- Moldes legados: gerar a partir do inicio (ou do mes de criacao).
update public.bills
   set gerar_a_partir_de = coalesce(gerar_a_partir_de, inicio, substr(created_at, 1, 7))
 where gerar_a_partir_de is null;

create index if not exists idx_bills_household_tipo
  on public.bills(household_id, tipo, ativa);
