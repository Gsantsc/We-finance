-- Paridade Meu Controle: telefone e Pix POR PESSOA da divisao.
--
-- Ate aqui o acerto so tinha a chave Pix da casa (households.pix_key) e o
-- link de WhatsApp abria sem numero (seletor de conversa). Agora cada
-- pessoa da divisao pode ter telefone (o wa.me abre direto nela) e a
-- propria chave Pix (entra na mensagem quando EU devo para ela).
--
-- A pessoa da divisao e' identificada pelo nome (transaction_splits.
-- person_name, sem FK para users - pode ser alguem de fora da casa),
-- entao o contato tambem e' por nome normalizado dentro da casa.
--
-- Aditiva e idempotente. RLS no padrao da 0023/0030: so a casa da
-- sessao, com vinculo de membro (app_casa_da_sessao).

create table if not exists public.pessoas_divisao_contatos (
  id               text primary key,
  household_id     text not null references public.households(id) on delete cascade,
  nome             text not null,
  nome_normalizado text not null,
  telefone         text,
  pix_key          text,
  created_at       text not null,
  updated_at       text not null
);

create unique index if not exists idx_pessoas_divisao_contatos_casa_nome
  on public.pessoas_divisao_contatos(household_id, nome_normalizado);

alter table public.pessoas_divisao_contatos enable row level security;
alter table public.pessoas_divisao_contatos force row level security;

drop policy if exists pessoas_divisao_contatos_casa on public.pessoas_divisao_contatos;
create policy pessoas_divisao_contatos_casa on public.pessoas_divisao_contatos
  for all to wefinance_app
  using (public.app_casa_da_sessao(household_id))
  with check (public.app_casa_da_sessao(household_id));

grant select, insert, update, delete
  on public.pessoas_divisao_contatos to wefinance_app;
