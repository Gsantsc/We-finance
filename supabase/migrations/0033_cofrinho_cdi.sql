-- Cofrinho CDI persistido (paridade Meu Controle, validado 21/12/2026).
--
-- A conta-cofrinho continua sendo uma conta type='INVESTIMENTO' comum:
-- saldo fora do disponivel, dentro do patrimonio (regua 1.1-5). O que
-- faltava era persistir a configuracao (% do CDI), os lotes de aporte
-- (idade de cada aporte manda no IR regressivo e no IOF de retirada) e
-- os creditos diarios de rendimento, sem duplicar dia ja creditado.
--
-- Desenho:
--   cofrinho_config   1 linha por conta-cofrinho: %CDI, taxa diaria
--                     manual opcional (fracao, ex.: 0.00050788) para
--                     quando a taxa oficial do BCB nao esta acessivel,
--                     inicio (nada rende retroativo a configuracao) e
--                     o saldo no inicio (vira o lote inicial).
--   cofrinho_lotes    retrato dos lotes derivado do ledger a cada
--                     sincronizacao (chave = id do lancamento do
--                     aporte, ou 'inicial'); retirada consome FIFO.
--   cofrinho_creditos 1 linha por lote por dia creditado. A chave
--                     unica (account_id, lote_chave, data_credito) e'
--                     a trava anti-duplicacao: sincronizar de novo
--                     (duas telas, abrir/sincronizar) nao credita o
--                     mesmo dia duas vezes.
--                     status: 'oficial' (taxa do dia publicada pelo
--                     BCB), 'provisorio' (dia util ja decorrido ainda
--                     sem taxa publicada: entra pela ultima taxa
--                     oficial e reconcilia quando ela sai, com
--                     lancamento de ajuste da diferenca - inclusive
--                     estorno total se o dia era feriado) ou 'manual'
--                     (taxa informada pela pessoa; nao reconcilia).
--                     base_cents guarda a base do calculo para a
--                     reconciliacao recomputar exato.
--
-- O rendimento credita no saldo como lancamento type='ajuste'
-- (transfer_direction='entrada', source='cofrinho'): move o
-- accounts.balance e aparece no extrato/composicao, mas fica FORA de
-- receita/investido/resultado do mes - rendimento nao e' aporte nem
-- salario, e a regua Familia Exemplo nao muda por ele.
--
-- RLS no padrao da 0023/0029: enable+force, policy por casa da sessao
-- (app_casa_da_sessao) e grants minimos a role wefinance_app.
-- Aditiva e idempotente.

create table if not exists public.cofrinho_config (
  id                  text primary key,
  household_id        text not null references public.households(id) on delete cascade,
  account_id          text not null unique references public.accounts(id) on delete cascade,
  pct_cdi             numeric not null check (pct_cdi > 0 and pct_cdi <= 1000),
  taxa_dia_manual     numeric check (taxa_dia_manual is null or (taxa_dia_manual > 0 and taxa_dia_manual < 0.01)),
  ativo               boolean not null default true,
  inicio              text not null,          -- 'YYYY-MM-DD'
  saldo_inicial_cents bigint not null default 0,
  created_at          text not null,
  updated_at          text not null
);

create index if not exists idx_cofrinho_config_casa
  on public.cofrinho_config(household_id);

create table if not exists public.cofrinho_lotes (
  id           text primary key,
  household_id text not null references public.households(id) on delete cascade,
  account_id   text not null references public.accounts(id) on delete cascade,
  chave        text not null,                 -- 'inicial' ou id do lancamento do aporte
  valor_cents  bigint not null check (valor_cents >= 0),
  data_aporte  text not null,                 -- 'YYYY-MM-DD'
  updated_at   text not null,
  unique (account_id, chave)
);

create index if not exists idx_cofrinho_lotes_conta
  on public.cofrinho_lotes(account_id, data_aporte);

create table if not exists public.cofrinho_creditos (
  id             text primary key,
  household_id   text not null references public.households(id) on delete cascade,
  account_id     text not null references public.accounts(id) on delete cascade,
  lote_chave     text not null,
  data_credito   text not null,               -- dia util rendido 'YYYY-MM-DD'
  base_cents     bigint not null check (base_cents >= 0),
  valor_cents    bigint not null check (valor_cents >= 0),
  taxa_dia       numeric not null,            -- fracao usada (CDI do dia)
  pct_cdi        numeric not null,
  status         text not null check (status in ('oficial', 'provisorio', 'manual')),
  transaction_id text references public.transactions(id) on delete set null,
  created_at     text not null,
  reconciliado_em text,
  unique (account_id, lote_chave, data_credito)
);

create index if not exists idx_cofrinho_creditos_conta_data
  on public.cofrinho_creditos(account_id, data_credito desc);
create index if not exists idx_cofrinho_creditos_provisorios
  on public.cofrinho_creditos(account_id, data_credito)
  where status = 'provisorio';

-- source='cofrinho' identifica o lancamento de rendimento/reconciliacao
-- (padrao da 0019: dropar e recriar o CHECK e' idempotente).
alter table public.transactions
  drop constraint if exists transactions_source_check;
alter table public.transactions
  add constraint transactions_source_check
  check (source = any (array['manual'::text, 'import'::text, 'recurring'::text, 'pluggy'::text, 'transfer'::text, 'cofrinho'::text]));

alter table public.cofrinho_config enable row level security;
alter table public.cofrinho_config force row level security;
alter table public.cofrinho_lotes enable row level security;
alter table public.cofrinho_lotes force row level security;
alter table public.cofrinho_creditos enable row level security;
alter table public.cofrinho_creditos force row level security;

drop policy if exists cofrinho_config_casa on public.cofrinho_config;
create policy cofrinho_config_casa on public.cofrinho_config
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

drop policy if exists cofrinho_lotes_casa on public.cofrinho_lotes;
create policy cofrinho_lotes_casa on public.cofrinho_lotes
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

drop policy if exists cofrinho_creditos_casa on public.cofrinho_creditos;
create policy cofrinho_creditos_casa on public.cofrinho_creditos
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

grant select, insert, update, delete on
  public.cofrinho_config,
  public.cofrinho_lotes,
  public.cofrinho_creditos
to wefinance_app;
