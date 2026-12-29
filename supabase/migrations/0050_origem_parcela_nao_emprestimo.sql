-- NOVO-17: todo parcelado ganhava o selo "Emprestimo X/Y" em Contas a
-- pagar. A view marcava origem='emprestimo' para qualquer plano de
-- parcelamento com modo='fixed' - mas "fixed" so diz que o valor
-- digitado era o de CADA parcela, nao que a divida e' um emprestimo
-- (e todo parcelado importado nasce com plano 'fixed').
--
-- Regra nova, espelho de origemDaConta (src/lib/contasAPagar.ts):
-- 'emprestimo' so quando a CATEGORIA e' de emprestimo/financiamento/
-- consorcio (a mesma lista de rules.modoPadraoDaCategoria, comparada
-- sem acento); o resto do parcelado e' 'parcela' e a tela mostra
-- "Parcela X/Y". Emprestimo de verdade continua "Emprestimo X/Y".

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
    when p.modo = 'fixed'
     and translate(lower(coalesce(c.name, '')),
                   'áàâãäéèêëíìîïóòôõöúùûüçñ',
                   'aaaaaeeeeiiiiooooouuuucn')
         ~ '(emprestimo|financiamento|consorcio)'
                                            then 'emprestimo'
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
