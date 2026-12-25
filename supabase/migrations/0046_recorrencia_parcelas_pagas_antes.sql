-- Contador de parcelas da recorrencia: quem cadastra um financiamento
-- no meio do contrato ja pagou parcelas antes do mes de inicio.
-- Elas somam no contador e no total (o que falta nao muda) e nao
-- geram lancamento nenhum - e so o numero certo na tela.
alter table public.bills
  add column if not exists parcelas_pagas_antes integer not null default 0;

alter table public.bills
  drop constraint if exists bills_parcelas_pagas_antes_check;
alter table public.bills
  add constraint bills_parcelas_pagas_antes_check
  check (parcelas_pagas_antes >= 0 and parcelas_pagas_antes <= 600);
