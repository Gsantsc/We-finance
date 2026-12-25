-- 0038: inicio do controle (D0) + salario pelo tipo.
--
-- Regra do Cleyton: o passado anterior ao inicio do controle nao suja
-- o presente. households.inicio_controle ('YYYY-MM', null = sem corte)
-- e' gravado na restauracao do backup do Meu Controle (db.inicio) e
-- viaja no export. Saldo inicial da conta e' o saldo NA data de corte;
-- resultado/pendentes/faturas so contam competencia >= D0.
--
-- Sinal pelo tipo: bills.amount e' magnitude (>= 0); receita/salario
-- gravado negativo vira positivo, despesa idem. O sinal mora em
-- bills.tipo / transactions.type, nunca no valor.

alter table public.households
  add column if not exists inicio_controle text;

alter table public.households
  drop constraint if exists households_inicio_controle_check;
alter table public.households
  add constraint households_inicio_controle_check
  check (inicio_controle is null
         or inicio_controle ~ '^\d{4}-(0[1-9]|1[0-2])$');

-- Magnitudes: corrige o legado negativo e trava a escrita nova.
update public.bills set amount = abs(amount) where amount < 0;
update public.budgets set amount = abs(amount) where amount < 0;
update public.goals
   set target_amount = abs(target_amount),
       current_amount = abs(current_amount),
       monthly_amount = abs(monthly_amount)
 where target_amount < 0 or current_amount < 0 or monthly_amount < 0;

alter table public.bills
  drop constraint if exists bills_amount_nonneg;
alter table public.bills
  add constraint bills_amount_nonneg check (amount >= 0);
alter table public.budgets
  drop constraint if exists budgets_amount_nonneg;
alter table public.budgets
  add constraint budgets_amount_nonneg check (amount >= 0);

-- Categoria Salario/vale importada sem fatia: salario conta na linha
-- Salario do painel (e e' receita), nao em "outras entradas".
update public.categories
   set painel_fatia = case
         when public.sem_acento(name) like 'vale alimenta%' then 'VA'
         when public.sem_acento(name) like 'vale refei%'    then 'VR'
         when public.sem_acento(name) like 'investimento%'  then 'INVESTIMENTO'
         when public.sem_acento(name) like 'salario%'       then 'SALARIO'
         else painel_fatia
       end,
       is_income = case
         when public.sem_acento(name) like 'salario%'
           or public.sem_acento(name) like 'vale alimenta%'
           or public.sem_acento(name) like 'vale refei%'
         then true
         else is_income
       end
 where painel_fatia is null
    or public.sem_acento(name) like 'salario%';

-- Resultado do mes: a view de escopo corta pre-D0, e todas as views
-- mensais (overview/summary/categoria/meses disponiveis) herdam o
-- corte. Mesma forma da 0031, so o join/filtro do D0 entra.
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
join public.households h on h.id = a.household_id
left join public.entities e on e.id = a.entity_id
where h.inicio_controle is null
   or substr(t.date, 1, 7) >= h.inicio_controle;
alter view public.v_transaction_scope set (security_invoker = true);

-- Pendentes: conta a pagar pre-D0 nao aparece nem atrasa no presente
-- (pendente de mes passado >= D0 continua atrasado, como no Meu
-- Controle). Mesma forma da 0012, so o filtro do D0 entra.
create or replace view public.v_contas_a_pagar as
select
  t.id,
  a.household_id,
  t.description                       as descricao,
  t.amount_cents,
  substr(t.date, 1, 7)                as competencia,
  coalesce(t.due_date, t.date)        as vencimento,
  t.paid_at,
  t.bill_id,
  t.installment_group_id,
  t.installment_number,
  t.installment_total,
  t.category_id,
  c.name                              as categoria,
  c.icon                              as categoria_icone,
  t.account_id,
  a.name                              as conta,
  a.entity_id,
  e.owner_id,
  u.name                              as dono,
  p.modo                              as modo_do_plano,
  case
    when t.bill_id is not null              then 'recorrente'
    when p.modo = 'fixed'                   then 'emprestimo'
    when t.installment_group_id is not null   then 'parcela'
    else 'avulsa'
  end                                 as origem
from public.transactions t
join public.accounts a   on a.id = t.account_id
join public.households h on h.id = a.household_id
left join public.entities e   on e.id = a.entity_id
left join public.users u      on u.id = e.owner_id
left join public.categories c on c.id = t.category_id
left join public.installment_plans p on p.group_id = t.installment_group_id
where t.type = 'expense'
  and (h.inicio_controle is null
       or substr(coalesce(t.due_date, t.date), 1, 7) >= h.inicio_controle);
alter view public.v_contas_a_pagar set (security_invoker = true);
