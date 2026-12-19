-- Versao 2.1.0 (Fatia 2) - revogacao de sessao, convite com expiracao e
-- rate limit compartilhado (plano da Fase 2, secao 4.3).
--
-- Aditiva e idempotente: nenhuma coluna existente muda de tipo ou some.
--
-- 1) users.session_version: versao da sessao conferida no callback jwt do
--    NextAuth a cada leitura de sessao. Trocar/resetar a senha e remover
--    um membro incrementam a versao, entao qualquer JWT emitido antes
--    deixa de valer na proxima requisicao (o JWT de 7 dias nao e mais
--    irrevogavel). Tokens antigos sem a claim sao recusados tambem: o
--    deploy desta versao derruba as sessoes existentes uma unica vez e
--    todo mundo entra de novo com a senha atual.
--
-- 2) households.invite_expires_at: o link de convite passa a valer por
--    7 dias. Convites que ja existem ganham 7 dias a partir desta
--    migration (nao morrem no deploy, mas tambem nao vivem para sempre);
--    regenerar o convite renova o prazo e invalida o codigo anterior,
--    como ja acontecia.
--
-- 3) rate_limit_buckets: o limite de tentativas (login, cadastro,
--    reenvio, esqueci-senha, convite, troca de senha) sai da memoria de
--    cada instancia serverless e vai para o Postgres, que todas as
--    instancias compartilham. O teto passa a ser global de verdade.

alter table public.users
  add column if not exists session_version integer not null default 1;

alter table public.households
  add column if not exists invite_expires_at timestamptz;

update public.households
   set invite_expires_at = now() + interval '7 days'
 where invite_expires_at is null;

create table if not exists public.rate_limit_buckets (
  key       text primary key,
  count     integer not null default 0,
  reset_at  timestamptz not null
);

-- Faxina barata: buckets vencidos sao apagados pelo proprio upsert quando
-- a janela vira; o index em reset_at deixa uma limpeza periodica barata
-- se um dia ela for necessaria.
create index if not exists idx_rate_limit_reset_at
  on public.rate_limit_buckets (reset_at);

-- Mesmo padrao das demais tabelas: RLS ligada sem politica (a app conecta
-- como postgres, que ignora RLS; a Fatia 1 da 2.1.0 trata das politicas).
alter table public.rate_limit_buckets enable row level security;

-- 4) Casas sem owner: a 0004 promoveu o membro mais antigo das casas que
--    existiam na epoca, mas o cadastro nunca gravou role='owner' para
--    casas novas - elas nasciam so com 'member' e ninguem podia remover
--    membro (a remocao desta fatia exige owner). O app passa a gravar
--    owner na primeira pessoa; aqui as casas existentes sem owner
--    ganham a pessoa mais antiga como dona. Idempotente: casa que ja
--    tem owner nao e tocada.
with sem_owner as (
  select household_id
    from public.household_members
   group by household_id
  having count(*) filter (where role = 'owner') = 0
),
mais_antigos as (
  select distinct on (m.household_id) m.household_id, m.user_id
    from public.household_members m
    join sem_owner s on s.household_id = m.household_id
   order by m.household_id, m.joined_at, m.user_id
)
update public.household_members m
   set role = 'owner'
  from mais_antigos a
 where m.household_id = a.household_id
   and m.user_id = a.user_id;
