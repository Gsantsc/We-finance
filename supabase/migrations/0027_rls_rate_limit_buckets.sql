-- Versao 2.1.0 (fechamento): RLS forcada + politica da role da app em
-- rate_limit_buckets.
--
-- A 0024 criou a tabela com RLS apenas ligada (sem forcar, sem politica),
-- seguindo o padrao antigo "a app conecta como postgres". O gate de RLS da
-- Fatia 1 (scripts/verificar-rls.mjs) exige RLS forcada e politica para
-- wefinance_app em toda tabela de dados - e a promocao da role em staging
-- quebraria o rate limit sem politica: a app precisa ler e gravar buckets
-- ANTES da autenticacao (login/cadastro), entao a politica e permissiva
-- para a role da app (a tabela guarda apenas contadores por chave, sem
-- dado de casa). Idempotente.

alter table public.rate_limit_buckets enable row level security;
alter table public.rate_limit_buckets force row level security;

drop policy if exists rate_limit_buckets_app on public.rate_limit_buckets;
create policy rate_limit_buckets_app on public.rate_limit_buckets
  for all
  to wefinance_app
  using (true)
  with check (true);
