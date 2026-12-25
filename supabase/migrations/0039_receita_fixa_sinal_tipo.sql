-- 0039: receita fixa nunca entra como debito.
-- Modelo legado de salario/receita (categoria de receita ou nome salario)
-- vira tipo receita; ocorrencias ligadas viram income positivo.
update public.bills b
set tipo = 'receita', amount = abs(b.amount)
from public.categories c
where c.id = b.category_id
  and (c.is_income = true or c.painel_fatia in ('SALARIO','VA','VR'))
  and b.tipo <> 'receita';

update public.bills
set tipo = 'receita', amount = abs(amount)
where public.sem_acento(name) like 'salario%'
  and tipo <> 'receita';

update public.transactions t
set type = 'income', amount_cents = abs(t.amount_cents), transfer_direction = null
from public.bills b
where b.id = t.bill_id and b.tipo = 'receita' and t.type = 'expense';

update public.transactions t
set amount_cents = abs(t.amount_cents)
where t.type in ('income','expense','estorno') and t.amount_cents < 0;

-- Saldo espelho recalculado pelo tipo (receita paga soma, despesa paga/cartao subtrai).
update public.accounts a
set balance = coalesce(a.initial_balance_cents,0) + coalesce((
  select sum(case
    when t.type='income' and t.paid_at is not null then t.amount_cents
    when t.type='expense' and (t.paid_at is not null or a.type='CARTAO') then -t.amount_cents
    when t.type='estorno' then t.amount_cents
    when t.type in ('transfer','ajuste') and t.transfer_direction='entrada' then t.amount_cents
    when t.type in ('transfer','ajuste') and t.transfer_direction='saida' then -t.amount_cents
    else 0 end)
  from public.transactions t
  join public.households h on h.id=a.household_id
  where t.account_id=a.id
    and (h.inicio_controle is null or substr(t.date,1,7) >= h.inicio_controle)
),0)
where a.is_manual = true;
