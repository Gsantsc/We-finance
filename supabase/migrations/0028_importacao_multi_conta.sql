-- Versao 2.2.0 Fatia 1 (importacao com modelo): o lote de importacao
-- passa a aceitar arquivos multi-conta (cada linha resolve a sua conta
-- pelo nome). account_id do lote vira opcional: nulo = lote multi-conta;
-- preenchido = lote de uma conta so (CSV/OFX classicos, como sempre).
-- Aditiva e reversivel: nenhuma linha existente muda de significado.

alter table public.import_batches
  alter column account_id drop not null;

comment on column public.import_batches.account_id is
  'Conta do lote quando o arquivo e de uma conta so (CSV/OFX). Nulo em lote multi-conta do modelo de importacao (2.2.0): cada lancamento guarda a sua conta.';
