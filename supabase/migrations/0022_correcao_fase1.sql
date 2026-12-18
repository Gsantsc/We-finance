-- Rodada de correcao da Fase 1 (achados do teste geral).
--
-- 1) paid_at vira o fato "o dinheiro moveu": avulsa manual nasce paga
--    (debitou na criacao), recorrente/parcela/boleto debitam ao marcar
--    pago. Os lancamentos manuais avulsos que ja existem debitaram o
--    saldo na criacao, mas nasceram com paid_at vazio e apareciam como
--    "atrasados" no A pagar. O backfill marca paid_at = data neles para
--    o status conversar com o saldo que ja moveu. Importados NAO entram:
--    eles nunca debitaram (a correcao passa a debitar nos novos), entao
--    marcar pago neles depois e' quem move o saldo. Idempotente: o
--    WHERE paid_at IS NULL faz a segunda aplicacao ser no-op.
--
-- 2) v_installment_debt passa a contar a parcela do MES CORRENTE ainda
--    nao paga como divida. Antes so meses futuros contavam, e a parcela
--    do mes dentro da fatura aberta sumia do patrimonio (o saldo do
--    cartao exclui parcelas): patrimonio otimista no valor da parcela.
--    Parcela do mes ja paga continua fora (o dinheiro ja saiu).

update public.transactions t
set paid_at = t.date
from public.accounts a
where a.id = t.account_id
  and t.paid_at is null
  and t.source = 'manual'
  and t.installment_group_id is null
  and t.type in ('expense', 'income')
  and a.type <> 'CARTAO';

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
  -- Valor de referencia da parcela, so para o rotulo ("3 parcelas restantes").
  max(t.amount_cents)                                      as installment_cents,
  count(*) filter (
    where substr(t.date, 1, 7) > to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM')
       or (substr(t.date, 1, 7) = to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM')
           and t.paid_at is null)
  )::int                                                   as parcelas_restantes,
  coalesce(sum(t.amount_cents) filter (
    where substr(t.date, 1, 7) > to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM')
       or (substr(t.date, 1, 7) = to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM')
           and t.paid_at is null)
  ), 0)::bigint                                            as saldo_devedor_cents
from public.transactions t
join public.accounts a on a.id = t.account_id
left join public.installment_plans p on p.group_id = t.installment_group_id
where t.installment_group_id is not null and t.type = 'expense'
group by a.household_id, t.installment_group_id;
