-- Versao 2.2.0 Fatia 2 (reparo assistido): registro das conversoes e
-- das recusas do reparo de pares ja importados.
--
-- reparo_conversoes guarda o snapshot do estado anterior de cada item
-- convertido (tipo, categoria, vinculos e os deltas de saldo aplicados)
-- para o Desfazer restaurar exatamente o que era. reparo_recusados
-- guarda a chave do candidato recusado ("manter separado") para ele nao
-- voltar a ser sugerido. Aditiva e idempotente; nenhuma linha existente
-- muda de significado.

create table if not exists public.reparo_conversoes (
  id                text primary key,
  household_id      text not null references public.households(id) on delete cascade,
  tipo              text not null check (tipo in ('transferencia', 'pagamento_fatura', 'duplicado_excluido')),
  chave             text not null,
  transfer_group_id text,
  card_payment_id   text,
  snapshot          jsonb not null,
  created_by_id     text references public.users(id),
  created_at        text not null,
  undone_at         text
);

create index if not exists idx_reparo_conversoes_casa
  on public.reparo_conversoes(household_id, created_at desc);

create table if not exists public.reparo_recusados (
  id            text primary key,
  household_id  text not null references public.households(id) on delete cascade,
  chave         text not null,
  created_by_id text references public.users(id),
  created_at    text not null,
  unique (household_id, chave)
);

alter table public.reparo_conversoes enable row level security;
alter table public.reparo_conversoes force row level security;
alter table public.reparo_recusados enable row level security;
alter table public.reparo_recusados force row level security;

drop policy if exists reparo_conversoes_casa on public.reparo_conversoes;
create policy reparo_conversoes_casa on public.reparo_conversoes
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

drop policy if exists reparo_recusados_casa on public.reparo_recusados;
create policy reparo_recusados_casa on public.reparo_recusados
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));
