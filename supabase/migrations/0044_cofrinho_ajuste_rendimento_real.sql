-- Ajuste manual do rendimento pelo valor real creditado pelo banco.
-- valor_cents continua sendo o valor que compoe saldo/rendimento;
-- calculado e real ficam preservados para mostrar a diferenca e
-- desfazer sem perder o calculo original. Status 'ajustado' impede a
-- reconciliacao automatica de sobrescrever o valor informado.
alter table public.cofrinho_creditos
  add column if not exists valor_calculado_cents bigint
    check (valor_calculado_cents is null or valor_calculado_cents >= 0);
alter table public.cofrinho_creditos
  add column if not exists valor_real_cents bigint
    check (valor_real_cents is null or valor_real_cents >= 0);
alter table public.cofrinho_creditos
  add column if not exists status_antes_ajuste text
    check (status_antes_ajuste is null or status_antes_ajuste in ('oficial', 'provisorio', 'manual'));
alter table public.cofrinho_creditos
  add column if not exists ajustado_em text;

alter table public.cofrinho_creditos
  drop constraint if exists cofrinho_creditos_status_check;
alter table public.cofrinho_creditos
  add constraint cofrinho_creditos_status_check
  check (status in ('oficial', 'provisorio', 'manual', 'ajustado'));
