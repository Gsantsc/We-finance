-- Cofrinho: teto opcional da taxa promocional (ex.: campanha
-- "ate R$ 5.000 rendem 130% do CDI" do Mercado Pago).
--
-- cofrinho_config.teto_cents          null = sem teto (tudo rende
--                                     pct_cdi, comportamento atual).
-- cofrinho_config.pct_cdi_acima_teto  % do CDI do excedente
--                                     (padrao 100, o rendimento
--                                     comum fora da campanha).
-- cofrinho_creditos.base_promocional_cents / pct_cdi_acima_teto
--   quanto da base daquele credito estava dentro do teto e a que %
--   rendeu o excedente, para a reconciliacao do provisorio
--   recomputar exato quando a taxa oficial sair. Credito antigo
--   (null) = base inteira na taxa promocional.
--
-- A formula do rendimento tambem muda no codigo (sem migration):
-- %CDI incide sobre a taxa ANUAL do CDI e o dia util e' a raiz
-- 252a — multiplicar %CDI direto pela taxa diaria inflava o
-- credito (R$ 5.000 a 130% dava R$ 2,56/dia liquido; o banco
-- credita ~R$ 2,52). Credito ja feito nao e' reescrito: provisorio
-- reconcilia pela formula nova quando a taxa oficial publicar.
--
-- Aditiva e idempotente; RLS/grants das tabelas ja existem (0033).

alter table public.cofrinho_config
  add column if not exists teto_cents bigint
    check (teto_cents is null or teto_cents > 0);

alter table public.cofrinho_config
  add column if not exists pct_cdi_acima_teto numeric not null default 100
    check (pct_cdi_acima_teto > 0 and pct_cdi_acima_teto <= 1000);

alter table public.cofrinho_creditos
  add column if not exists base_promocional_cents bigint
    check (base_promocional_cents is null or base_promocional_cents >= 0);

alter table public.cofrinho_creditos
  add column if not exists pct_cdi_acima_teto numeric
    check (pct_cdi_acima_teto is null or (pct_cdi_acima_teto > 0 and pct_cdi_acima_teto <= 1000));
