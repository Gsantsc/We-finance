-- 0048: Seguranca - lista de correcoes do Gabriel (2026-12-27).
--
-- SEG-05 (convite): a casa nasce SEM convite (invite_code pode ser
-- NULL), a entrada por convite espera aprovacao do dono
-- (household_members.aprovado_em) e a casa guarda quem esta pendente
-- (households.convite_pendente_*). Membros que ja estao dentro nascem
-- aprovados aqui (backfill) - ninguem perde acesso no deploy.
--
-- SEG-08 (categories): a politica de leitura era `using (true)` -
-- qualquer sessao lia TODAS as categorias de TODAS as casas. Agora:
-- padrao (household_id NULL) + as da propria casa, na leitura e na
-- escrita.
--
-- SEG-09/10/11 (superficie anonima e funcoes):
--   * REVOKE ALL das 9 tabelas internas/sensiveis FROM anon,
--     authenticated (e PUBLIC), + ALTER DEFAULT PRIVILEGES para as
--     proximas tabelas nao nascerem expostas;
--   * app_e_membro(text): EXECUTE sai de PUBLIC/anon/authenticated e
--     fica so com wefinance_app (e' a funcao que as politicas usam
--     para decidir vinculo - nao e' API publica);
--   * search_path fixo (public, pg_temp) nas funcoes de contexto,
--     contra sequestro por schema plantado.
--
-- Idempotente. Rollback: restaurar a politica categories_leitura com
-- using (true), re-grantar as tabelas/funcao e dropar as colunas novas
-- (aprovado_em, convite_pendente_*) + invite_code NOT NULL de volta
-- (so depois de toda casa ter um codigo - gerar antes do rollback).

-- ------------------------------------------------------------------
-- SEG-05: convite sob demanda + aprovacao do dono
-- ------------------------------------------------------------------
alter table public.households
  alter column invite_code drop not null;

alter table public.households
  add column if not exists convite_pendente_user_id text,
  add column if not exists convite_pendente_em text;

alter table public.household_members
  add column if not exists aprovado_em text;

-- Quem ja esta dentro esta aprovado (o dono inclusive): sem isto o
-- gate novo (requireHousehold) trancaria todo mundo no deploy.
update public.household_members
   set aprovado_em = coalesce(aprovado_em, joined_at, now()::text)
 where aprovado_em is null;

-- ------------------------------------------------------------------
-- SEG-08: categories - leitura so padrao + propria casa
-- ------------------------------------------------------------------
drop policy if exists categories_leitura on public.categories;
create policy categories_leitura on public.categories
  for select to wefinance_app
  using (
    household_id is null
    or public.app_casa_da_sessao(household_id)
  );

drop policy if exists categories_escrita on public.categories;
create policy categories_escrita on public.categories
  for insert to wefinance_app
  with check (
    household_id is not null
    and public.app_casa_da_sessao(household_id)
  );

drop policy if exists categories_edicao on public.categories;
create policy categories_edicao on public.categories
  for update to wefinance_app
  using (
    household_id is not null
    and public.app_casa_da_sessao(household_id)
  )
  with check (
    household_id is not null
    and public.app_casa_da_sessao(household_id)
  );

drop policy if exists categories_exclusao on public.categories;
create policy categories_exclusao on public.categories
  for delete to wefinance_app
  using (
    household_id is not null
    and public.app_casa_da_sessao(household_id)
  );

-- ------------------------------------------------------------------
-- SEG-09: revoga acesso anonimo/autenticado das tabelas internas
-- (a app nao usa PostgREST: anon/authenticated nao leem NADA aqui)
-- ------------------------------------------------------------------
revoke all on
  public.casas_apagadas,
  public.cofrinho_config,
  public.cofrinho_creditos,
  public.cofrinho_lotes,
  public.exclusoes_restauraveis,
  public.pessoas_divisao_contatos,
  public.rate_limit_buckets,
  public.reparo_conversoes,
  public.reparo_recusados
from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on
      public.casas_apagadas, public.cofrinho_config,
      public.cofrinho_creditos, public.cofrinho_lotes,
      public.exclusoes_restauraveis, public.pessoas_divisao_contatos,
      public.rate_limit_buckets, public.reparo_conversoes,
      public.reparo_recusados from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on
      public.casas_apagadas, public.cofrinho_config,
      public.cofrinho_creditos, public.cofrinho_lotes,
      public.exclusoes_restauraveis, public.pessoas_divisao_contatos,
      public.rate_limit_buckets, public.reparo_conversoes,
      public.reparo_recusados from authenticated';
  end if;
end
$$;

-- Tabelas futuras nao nascem com grant para anon/authenticated.
-- (O grant de wefinance_app da 0023 fica: RLS + politica seguem
-- obrigatorios na migration que criar a tabela.)
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'alter default privileges in schema public revoke all on tables from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'alter default privileges in schema public revoke all on tables from authenticated';
  end if;
end
$$;
alter default privileges in schema public revoke all on tables from public;

-- ------------------------------------------------------------------
-- SEG-10: app_e_membro so executa pela role da app
-- ------------------------------------------------------------------
revoke execute on function public.app_e_membro(text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke execute on function public.app_e_membro(text) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke execute on function public.app_e_membro(text) from authenticated';
  end if;
end
$$;
grant execute on function public.app_e_membro(text) to wefinance_app;

-- ------------------------------------------------------------------
-- SEG-11: search_path fixo nas funcoes de contexto/trigger
-- ------------------------------------------------------------------
alter function public.app_casa_atual() set search_path = public, pg_temp;
alter function public.app_contexto_auth() set search_path = public, pg_temp;
alter function public.app_casa_da_sessao(text) set search_path = public, pg_temp;
alter function public.app_usuario_atual() set search_path = public, pg_temp;
alter function public.sem_acento(text) set search_path = public, pg_temp;
alter function public.set_updated_at() set search_path = public, pg_temp;
