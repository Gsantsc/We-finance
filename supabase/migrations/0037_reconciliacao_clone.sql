-- 0037: reconciliacao clone Meu Controle.
-- occurrence_month = competencia da ocorrencia de fixa (antecipada nao
-- duplica na geracao). Limpeza de geradas futuras alem do mes seguinte
-- e depois do fim do modelo; manual/importada (fingerprint mc-*) fica.
alter table public.transactions
  add column if not exists occurrence_month text;
update public.transactions
set occurrence_month = substr(date, 1, 7)
where bill_id is not null and occurrence_month is null;
drop index if exists public.idx_tx_bill_mes;
create unique index if not exists idx_tx_bill_mes
  on public.transactions(bill_id, coalesce(occurrence_month, substr(date, 1, 7)))
  where bill_id is not null;

delete from public.transactions t using public.bills b
where t.bill_id = b.id
  and coalesce(t.fingerprint, '') not like 'mc-%'
  and (
    (b.fim is not null and coalesce(t.occurrence_month, substr(t.date,1,7)) > b.fim)
    or coalesce(t.occurrence_month, substr(t.date,1,7)) >
       to_char((now() at time zone 'America/Sao_Paulo')::date + interval '1 month', 'YYYY-MM')
  );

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
where a.is_manual = true;
