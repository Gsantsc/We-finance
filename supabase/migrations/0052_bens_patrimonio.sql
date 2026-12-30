-- 0052: bens no patrimonio (apartamento, carro e afins).
--
-- O patrimonio liquido so enxergava dinheiro em conta: quem tem um
-- apartamento financiado via o saldo da conta corrente e nada mais -
-- nem o imovel como ativo, nem o financiamento como divida. A
-- intuicao de quem usa ("patrimonio seria apartamento, carro e
-- etc") estava certa; faltava o cadastro.
--
-- Desenho minimo: um bem tem nome, tipo (IMOVEL/VEICULO/OUTRO),
-- divisao (entity), valor atual e saldo devedor OPCIONAL (o que
-- ainda falta pagar do financiamento, do extrato do banco). O
-- patrimonio soma o valor nos ativos e o saldo devedor nos
-- passivos. A parcela mensal continua sendo despesa do mes (bill/
-- lancamento) - ela nao entra de novo aqui, senao a mesma divida
-- contaria duas vezes: uma pelo saldo devedor inteiro e outra pela
-- parcela do mes ja dentro das pendentes/faturas.
--
-- Valores em centavos inteiros, como todo o resto. RLS no padrao da
-- 0023/0033: enable+force, policy por casa da sessao
-- (app_casa_da_sessao) e grants minimos a role wefinance_app.
-- Aditiva e idempotente. Rollback: drop table public.assets (junto
-- da reversao do codigo que le a tabela).

create table if not exists public.assets (
  id                text primary key,
  household_id      text not null references public.households(id) on delete cascade,
  entity_id         text not null references public.entities(id) on delete cascade,
  name              text not null,
  kind              text not null check (kind in ('IMOVEL', 'VEICULO', 'OUTRO')),
  value_cents       bigint not null default 0 check (value_cents >= 0),
  -- NULL = bem quitado / sem financiamento (nao e' divida zero
  -- digitada: a tela distingue "sem divida" de "deve R$ 0,00").
  debt_cents        bigint check (debt_cents is null or debt_cents >= 0),
  created_at        text not null,
  updated_at        text not null
);

create index if not exists idx_assets_household_id
  on public.assets(household_id);
create index if not exists idx_assets_entity_id
  on public.assets(entity_id);

alter table public.assets enable row level security;
alter table public.assets force row level security;

drop policy if exists assets_casa on public.assets;
create policy assets_casa on public.assets
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

grant select, insert, update, delete on public.assets to wefinance_app;

-- Nenhum acesso anonimo (padrao da 0023): revoga de PUBLIC e, onde
-- existirem, das roles anon/authenticated do Supabase.
revoke all on public.assets from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on public.assets from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on public.assets from authenticated;
  end if;
end $$;
