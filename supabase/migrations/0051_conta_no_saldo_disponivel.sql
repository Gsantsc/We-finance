-- 0051: NOVO-12 - escolha POR CONTA de entrar (ou nao) no saldo
-- disponivel.
--
-- Reclamacao original: "Saldo disponivel soma vale e poupanca" - o
-- saldo disponivel somava TODAS as contas que guardam dinheiro (vale
-- alimentacao/refeicao, poupanca guardada etc.), inflando o "posso
-- gastar?" de quem nao considera esse dinheiro livre para gastar.
--
-- Decisao do Cleyton (2026-12-27): nao remover nenhum tipo de conta
-- automaticamente - deixar ELE escolher por conta. Cada conta ganha a
-- flag `entra_no_disponivel`:
--
-- - PADRAO: true (ligada). E' o comportamento atual: a conta continua
--   dentro do calculo do saldo disponivel. Ninguem que ja usa o app
--   ve o numero mudar so porque a coluna nasceu; tirar uma conta do
--   calculo e' uma escolha explicita, conta a conta.
-- - false: o saldo daquela conta NAO entra no saldo disponivel
--   (src/lib/repo.ts saldoComprometidoDaCasa, via helper puro
--   somarSaldoNoDisponivelCents de src/lib/saldo.ts). A conta continua
--   existindo, com extrato e saldo proprios, e continua no patrimonio.
--
-- Cartao de credito nao guarda dinheiro (deve), entao a flag nao muda
-- nada para CARTAO - a tela nem mostra a opcao nesse tipo.
--
-- Idempotente (add column if not exists), igual as demais migrations
-- de coluna nova (ex.: 0047). Rollback: drop column entra_no_disponivel
-- (junto da reversao do codigo que le a coluna).

alter table public.accounts
  add column if not exists entra_no_disponivel boolean not null default true;
