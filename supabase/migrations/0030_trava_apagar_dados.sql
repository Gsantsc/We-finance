-- Versao 2.2.0 Fatia 3a (trava do "apagar dados"): apagar a casa deixa
-- de ser um DELETE fisico imediato e vira um estado restauravel.
--
-- households.deleted_at marca a casa apagada (some do app na hora,
-- sessoes revogadas pelo codigo); households.backup_baixado_em registra
-- o ultimo download do backup JSON, que e passo obrigatorio do fluxo.
-- casas_apagadas guarda o snapshot completo (o mesmo JSON do backup,
-- gerado no servidor no ato) como rede de seguranca durante a janela
-- de graca de 30 dias: restaurar limpa deleted_at e a casa volta
-- identica, porque os dados nunca sairam do banco. Expirada a graca,
-- o purge executa a exclusao fisica (LGPD art. 18, VI) e o snapshot
-- sai junto pelo cascade.
--
-- exclusoes_restauraveis guarda o retrato das exclusoes do dia a dia
-- (lancamento, conta fixa, meta, aporte, conta, divisao, orcamento,
-- regra, transferencia) para o Desfazer recriar com os mesmos ids e
-- reverter os deltas de saldo, no padrao do reparo (0029). Janela de
-- 30 dias; expirada, a linha e removida na faxina oportunista.
--
-- Aditiva e idempotente; nenhuma linha existente muda de significado.

alter table public.households
  add column if not exists deleted_at text,
  add column if not exists backup_baixado_em text;

create table if not exists public.casas_apagadas (
  id            text primary key,
  household_id  text not null references public.households(id) on delete cascade,
  snapshot      jsonb not null,
  apagado_por   text references public.users(id),
  apagado_em    text not null,
  expira_em     text not null,
  restaurado_em text
);

create index if not exists idx_casas_apagadas_graca
  on public.casas_apagadas(expira_em)
  where restaurado_em is null;

create table if not exists public.exclusoes_restauraveis (
  id            text primary key,
  household_id  text not null references public.households(id) on delete cascade,
  tipo          text not null,
  retrato       jsonb not null,
  apagado_por   text references public.users(id),
  apagado_em    text not null,
  expira_em     text not null,
  restaurado_em text
);

create index if not exists idx_exclusoes_restauraveis_casa
  on public.exclusoes_restauraveis(household_id, expira_em);

alter table public.casas_apagadas enable row level security;
alter table public.casas_apagadas force row level security;
alter table public.exclusoes_restauraveis enable row level security;
alter table public.exclusoes_restauraveis force row level security;

drop policy if exists casas_apagadas_casa on public.casas_apagadas;
create policy casas_apagadas_casa on public.casas_apagadas
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

drop policy if exists exclusoes_restauraveis_casa on public.exclusoes_restauraveis;
create policy exclusoes_restauraveis_casa on public.exclusoes_restauraveis
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));
