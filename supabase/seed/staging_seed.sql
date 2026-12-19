-- Seed de STAGING (Versao 2.0.0 - Ambientes + colaboracao).
--
-- Dados 100% ficticios, no espirito do teste geral da Fase 1: duas casas
-- (para provar isolamento), pessoas, contas, cartoes configurados,
-- lancamentos, divisao com acerto, fatura com estorno, transferencia,
-- meta com aportes, limite, contas fixas e transferencia programada.
--
-- Como rodar (nunca em producao - o runner recusa):
--   ALLOW_STAGING_SEED=1 npm run seed:staging
--
-- Idempotencia: todos os ids sao deterministicos (prefixo "seed-") e os
-- INSERTs usam ON CONFLICT DO NOTHING (saldos e senha usam DO UPDATE
-- para a reaplicacao restaurar os numeros de referencia). Rodar duas
-- vezes nao duplica nada - o gate de migrations do CI prova isso.
--
-- Mes de referencia: dezembro/2026. Numeros de conferencia (centavos):
--   Casa A - Conta Corrente .......... 888000  (1130000 - 180000 - 50000 - 12000)
--   Casa A - Reserva CDI .............  50000  (transferencia recebida)
--   Casa A - Cartao Azul ............. -15000  (-12000 + 12000 - 20000 + 5000;
--                                               parcelas futuras nao debitam)
--   Casa A - fatura jan/2027 .........  45000  (20000 + 30000 - 5000 estorno)
--   Casa A - acerto Carla dez/2026 ...   7500  (metade de 20000 = 10000,
--                                               menos 2500 do estorno)
--   Casa A - resumo dez/2026 ......... receita 1130000, despesa liquida 250000
--   Casa B - Conta do Caio ........... 292346  (300000 - 7654)
--   Casa B - Cartao do Caio .......... -15000
--
-- O marcador __SEED_PASSWORD_HASH__ e substituido pelo runner
-- (scripts/seed-staging.ts) pelo bcrypt da senha de staging definida
-- em SEED_STAGING_PASSWORD. Nenhuma senha real mora neste arquivo.

-- 1) Categorias padrao (household_id NULL; reaproveita as que ja
-- existirem). painel_fatia acompanha a 0025: e a coluna que decide a
-- fatia do painel, nao o nome.
insert into public.categories (id, name, icon, is_income, household_id, painel_fatia) values
  ('seed-cat-moradia',       'Moradia',       '🏠', false, null, null),
  ('seed-cat-alimentacao',   'Alimentação',   '🍽️', false, null, null),
  ('seed-cat-mercado',       'Mercado',       '🛒', false, null, null),
  ('seed-cat-transporte',    'Transporte',    '🚗', false, null, null),
  ('seed-cat-contas',        'Contas',        '🧾', false, null, null),
  ('seed-cat-saude',         'Saúde',         '🩺', false, null, null),
  ('seed-cat-lazer',         'Lazer',         '🎉', false, null, null),
  ('seed-cat-compras',       'Compras',       '🛍️', false, null, null),
  ('seed-cat-salario',       'Salário',       '💰', true,  null, 'SALARIO'),
  ('seed-cat-receita-pj',    'Receita PJ',    '📈', true,  null, null),
  ('seed-cat-investimentos', 'Investimentos', '📊', false, null, 'INVESTIMENTO'),
  ('seed-cat-outros',        'Outros',        '💸', false, null, null)
on conflict do nothing;

-- 2) Usuarios ficticios (e-mail ja verificado, so para staging) -------------
insert into public.users (id, name, email, password_hash, created_at, email_verified_at, must_change_password) values
  ('seed-user-ana',   'Ana (staging)',   'ana@staging.exemplo.com',   '__SEED_PASSWORD_HASH__', '2026-12-01T12:00:00.000Z', '2026-12-01T12:00:00.000Z', false),
  ('seed-user-bruno', 'Bruno (staging)', 'bruno@staging.exemplo.com', '__SEED_PASSWORD_HASH__', '2026-12-01T12:00:00.000Z', '2026-12-01T12:00:00.000Z', false),
  ('seed-user-caio',  'Caio (staging)',  'caio@staging.exemplo.com',  '__SEED_PASSWORD_HASH__', '2026-12-01T12:00:00.000Z', '2026-12-01T12:00:00.000Z', false)
on conflict (id) do update set password_hash = excluded.password_hash;

-- 3) Casas -------------------------------------------------------------------
insert into public.households (id, name, invite_code, invite_expires_at, created_at, pix_key, setup_completed_at) values
  ('seed-house-a', 'Casa da Ana e do Bruno (staging)', 'SEED-CASA-A', '2027-12-01T12:00:00.000Z', '2026-12-01T12:00:00.000Z', 'ana@staging.exemplo.com', '2026-12-01T12:00:00.000Z'),
  ('seed-house-b', 'Casa do Caio (staging)',           'SEED-CASA-B', '2027-12-01T12:00:00.000Z', '2026-12-01T12:00:00.000Z', null,                       '2026-12-01T12:00:00.000Z')
on conflict (id) do update set invite_expires_at = excluded.invite_expires_at;

insert into public.household_members (household_id, user_id, joined_at, role) values
  ('seed-house-a', 'seed-user-ana',   '2026-12-01T12:00:00.000Z', 'owner'),
  ('seed-house-a', 'seed-user-bruno', '2026-12-01T12:00:00.000Z', 'member'),
  ('seed-house-b', 'seed-user-caio',  '2026-12-01T12:00:00.000Z', 'owner')
on conflict (household_id, user_id) do nothing;

-- 4) Divisoes (entidades) -----------------------------------------------------
insert into public.entities (id, household_id, name, type, owner_id, color, created_at) values
  ('seed-ent-a-casa',        'seed-house-a', 'Casa',            'CASA',    null,            '#6366f1', '2026-12-01T12:00:00.000Z'),
  ('seed-ent-a-ana',         'seed-house-a', 'Pessoal - Ana',   'PESSOAL', 'seed-user-ana', '#0ea5e9', '2026-12-01T12:00:00.000Z'),
  ('seed-ent-a-bruno',       'seed-house-a', 'Pessoal - Bruno', 'PESSOAL', 'seed-user-bruno', '#ec4899', '2026-12-01T12:00:00.000Z'),
  ('seed-ent-a-pj',          'seed-house-a', 'PJ - Ana',        'PJ',      'seed-user-ana', '#22c55e', '2026-12-01T12:00:00.000Z'),
  ('seed-ent-b-casa',        'seed-house-b', 'Casa',            'CASA',    null,            '#6366f1', '2026-12-01T12:00:00.000Z'),
  ('seed-ent-b-caio',        'seed-house-b', 'Pessoal - Caio',  'PESSOAL', 'seed-user-caio', '#0ea5e9', '2026-12-01T12:00:00.000Z')
on conflict (id) do nothing;

-- 5) Contas e cartoes configurados -------------------------------------------
-- balance ja e o saldo final de referencia (ver cabecalho). Reaplicar o
-- seed restaura estes saldos, para o staging sempre voltar ao mesmo estado.
insert into public.accounts (id, household_id, entity_id, name, type, institution, balance, card_limit_cents, closing_day, due_day, created_at, updated_at) values
  ('seed-acc-a-corrente', 'seed-house-a', 'seed-ent-a-casa', 'Conta Corrente', 'CORRENTE',     'Banco Ficticio', 888000, null,   null, null, '2026-12-01T12:00:00.000Z', '2026-12-01T12:00:00.000Z'),
  ('seed-acc-a-reserva',  'seed-house-a', 'seed-ent-a-casa', 'Reserva CDI',    'INVESTIMENTO', 'Banco Ficticio',  50000, null,   null, null, '2026-12-01T12:00:00.000Z', '2026-12-01T12:00:00.000Z'),
  ('seed-acc-a-cartao',   'seed-house-a', 'seed-ent-a-ana',  'Cartão Azul',    'CARTAO',       'Banco Ficticio', -15000, 500000, 28,   5,    '2026-12-01T12:00:00.000Z', '2026-12-01T12:00:00.000Z'),
  ('seed-acc-b-corrente', 'seed-house-b', 'seed-ent-b-casa', 'Conta do Caio',  'CORRENTE',     'Banco Ficticio', 292346, null,   null, null, '2026-12-01T12:00:00.000Z', '2026-12-01T12:00:00.000Z'),
  ('seed-acc-b-cartao',   'seed-house-b', 'seed-ent-b-caio', 'Cartão do Caio', 'CARTAO',       'Banco Ficticio', -15000, 200000, 10,   17,   '2026-12-01T12:00:00.000Z', '2026-12-01T12:00:00.000Z')
on conflict (id) do update set
  balance = excluded.balance,
  card_limit_cents = excluded.card_limit_cents,
  closing_day = excluded.closing_day,
  due_day = excluded.due_day,
  updated_at = excluded.updated_at;

-- 6) Contas fixas (moldes) -----------------------------------------------------
insert into public.bills (id, household_id, entity_id, name, amount, due_day, recurring, category_id, account_id, inicio, ativa, created_at) values
  ('seed-bill-aluguel', 'seed-house-a', 'seed-ent-a-casa', 'Aluguel', 180000, 10, true, (select id from public.categories where name = 'Moradia'), 'seed-acc-a-corrente', '2026-01', true, '2026-12-01T12:00:00.000Z'),
  ('seed-bill-energia', 'seed-house-a', 'seed-ent-a-casa', 'Energia',  25000, 25, true, (select id from public.categories where name = 'Contas'),  'seed-acc-a-corrente', '2026-01', true, '2026-12-01T12:00:00.000Z')
on conflict (id) do nothing;

-- 7) Lancamentos - Casa A ------------------------------------------------------
insert into public.transactions (id, account_id, category_id, description, type, amount_cents, date, due_date, paid_at, source, is_manual, bill_id, installment_group_id, installment_number, installment_total, transfer_group_id, transfer_direction, estorno_of_id, created_by_id, created_at) values
  -- Receitas de dezembro (debitaram/creditaram na criacao: paid_at = date)
  ('seed-tx-salario-ana',   'seed-acc-a-corrente', (select id from public.categories where name = 'Salário'), 'Salário Ana',   'income', 650000, '2026-12-05', '2026-12-05', '2026-12-05', 'manual', true, null, null, null, null, null, null, null, 'seed-user-ana',   '2026-12-05T12:00:00.000Z'),
  ('seed-tx-salario-bruno', 'seed-acc-a-corrente', (select id from public.categories where name = 'Salário'), 'Salário Bruno', 'income', 480000, '2026-12-05', '2026-12-05', '2026-12-05', 'manual', true, null, null, null, null, null, null, null, 'seed-user-bruno', '2026-12-05T12:00:00.000Z'),
  -- Conta fixa paga e conta fixa em aberto
  ('seed-tx-aluguel-dez',   'seed-acc-a-corrente', (select id from public.categories where name = 'Moradia'), 'Aluguel', 'expense', 180000, '2026-12-10', '2026-12-10', '2026-12-10', 'recurring', false, 'seed-bill-aluguel', null, null, null, null, null, null, 'seed-user-ana', '2026-12-10T12:00:00.000Z'),
  ('seed-tx-energia-dez',   'seed-acc-a-corrente', (select id from public.categories where name = 'Contas'),  'Energia', 'expense',  25000, '2026-12-01', '2026-12-25', null,         'recurring', false, 'seed-bill-energia', null, null, null, null, null, null, 'seed-user-ana', '2026-12-01T12:00:00.000Z'),
  -- Transferencia neutra Conta Corrente -> Reserva CDI
  ('seed-tx-transf-saida',   'seed-acc-a-corrente', null, 'Transferência para Reserva CDI',   'transfer', 50000, '2026-12-06', null, null, 'transfer', true, null, null, null, null, 'seed-transfer-1', 'saida',   null, 'seed-user-ana', '2026-12-06T12:00:00.000Z'),
  ('seed-tx-transf-entrada', 'seed-acc-a-reserva',  null, 'Transferência de Conta Corrente',  'transfer', 50000, '2026-12-06', null, null, 'transfer', true, null, null, null, null, 'seed-transfer-1', 'entrada', null, 'seed-user-ana', '2026-12-06T12:00:00.000Z'),
  -- Compra de novembro (fatura de dezembro, vencimento 05/12) e o pagamento dela
  ('seed-tx-farmacia-nov', 'seed-acc-a-cartao', (select id from public.categories where name = 'Saúde'), 'Farmácia', 'expense', 12000, '2026-11-20', '2026-11-20', null, 'manual', true, null, null, null, null, null, null, null, 'seed-user-ana', '2026-11-20T12:00:00.000Z'),
  ('seed-tx-pagfat-saida',   'seed-acc-a-corrente', null, 'Pagamento de fatura para Cartão Azul',  'transfer', 12000, '2026-12-05', null, null, 'transfer', true, null, null, null, null, 'seed-pag-fatura-dez', 'saida',   null, 'seed-user-ana', '2026-12-05T12:00:00.000Z'),
  ('seed-tx-pagfat-entrada', 'seed-acc-a-cartao',   null, 'Pagamento de fatura de Conta Corrente', 'transfer', 12000, '2026-12-05', null, null, 'transfer', true, null, null, null, null, 'seed-pag-fatura-dez', 'entrada', null, 'seed-user-ana', '2026-12-05T12:00:00.000Z'),
  -- Compra dividida com pessoa de fora da casa + estorno parcial
  ('seed-tx-mercado-dez', 'seed-acc-a-cartao', (select id from public.categories where name = 'Mercado'), 'Mercado', 'expense', 20000, '2026-12-10', '2026-12-10', null, 'manual', true, null, null, null, null, null, null, null, 'seed-user-ana', '2026-12-10T12:00:00.000Z'),
  ('seed-tx-estorno-mercado', 'seed-acc-a-cartao', (select id from public.categories where name = 'Mercado'), 'Estorno de Mercado', 'estorno', 5000, '2026-12-15', '2026-12-15', null, 'manual', true, null, null, null, null, null, null, 'seed-tx-mercado-dez', 'seed-user-ana', '2026-12-15T12:00:00.000Z'),
  -- TV parcelada em 3x (parcelas futuras nao debitam o saldo do cartao)
  ('seed-tx-tv-1', 'seed-acc-a-cartao', (select id from public.categories where name = 'Compras'), 'TV (1/3)', 'expense', 30000, '2026-12-12', '2026-12-12', null, 'manual', true, null, 'seed-tv-group', 1, 3, null, null, null, 'seed-user-ana', '2026-12-12T12:00:00.000Z'),
  ('seed-tx-tv-2', 'seed-acc-a-cartao', (select id from public.categories where name = 'Compras'), 'TV (2/3)', 'expense', 30000, '2027-01-12', '2027-01-12', null, 'manual', true, null, 'seed-tv-group', 2, 3, null, null, null, 'seed-user-ana', '2026-12-12T12:00:00.000Z'),
  ('seed-tx-tv-3', 'seed-acc-a-cartao', (select id from public.categories where name = 'Compras'), 'TV (3/3)', 'expense', 30000, '2027-02-12', '2027-02-12', null, 'manual', true, null, 'seed-tv-group', 3, 3, null, null, null, 'seed-user-ana', '2026-12-12T12:00:00.000Z')
on conflict (id) do nothing;

insert into public.installment_plans (id, household_id, group_id, descricao, modo, installment_cents, total_cents, installments_total, first_month, last_month, category_id, account_id, created_by_id) values
  ('seed-plan-tv', 'seed-house-a', 'seed-tv-group', 'TV', 'split', 30000, 90000, 3, '2026-12', '2027-02', (select id from public.categories where name = 'Compras'), 'seed-acc-a-cartao', 'seed-user-ana')
on conflict (id) do nothing;

-- Divisao: Carla (de fora da casa) deve metade do Mercado; o estorno de
-- 5000 abateu a parte dela proporcionalmente (10000 -> 7500, delta -2500).
insert into public.transaction_splits (id, household_id, transaction_id, person_name, person_user_id, share_cents, status, settled_at, month, created_at) values
  ('seed-split-carla-mercado', 'seed-house-a', 'seed-tx-mercado-dez', 'Carla', null, 7500, 'pendente', null, '2026-12', '2026-12-10T12:00:00.000Z')
on conflict (id) do nothing;

insert into public.estorno_split_adjustments (id, household_id, estorno_id, split_id, delta_cents, created_at) values
  ('seed-adj-estorno-mercado', 'seed-house-a', 'seed-tx-estorno-mercado', 'seed-split-carla-mercado', -2500, '2026-12-15T12:00:00.000Z')
on conflict (id) do nothing;

insert into public.card_payments (id, household_id, account_id, from_account_id, transfer_group_id, fatura_month, amount_cents, date, created_by_id, created_at) values
  ('seed-cardpay-dez', 'seed-house-a', 'seed-acc-a-cartao', 'seed-acc-a-corrente', 'seed-pag-fatura-dez', '2026-12', 12000, '2026-12-05', 'seed-user-ana', '2026-12-05T12:00:00.000Z')
on conflict (id) do nothing;

insert into public.scheduled_transfers (id, household_id, from_account_id, to_account_id, amount_cents, description, scheduled_date, bill_id, status, created_by_id, created_at) values
  ('seed-sched-reserva', 'seed-house-a', 'seed-acc-a-corrente', 'seed-acc-a-reserva', 20000, 'Transferência', '2026-12-24', 'seed-bill-energia', 'pendente', 'seed-user-ana', '2026-12-01T12:00:00.000Z')
on conflict (id) do nothing;

-- 8) Meta, limite e regra de categorizacao - Casa A ----------------------------
insert into public.goals (id, household_id, entity_id, name, target_amount, current_amount, monthly_amount, target_date, created_at) values
  ('seed-goal-viagem', 'seed-house-a', 'seed-ent-a-casa', 'Viagem de férias', 600000, 150000, 50000, '2027-06-30', '2026-10-01T12:00:00.000Z')
on conflict (id) do nothing;

insert into public.goal_contributions (id, goal_id, household_id, amount_cents, date, note, created_by_id) values
  ('seed-contrib-1', 'seed-goal-viagem', 'seed-house-a', 50000, '2026-10-05', 'Aporte mensal', 'seed-user-ana'),
  ('seed-contrib-2', 'seed-goal-viagem', 'seed-house-a', 50000, '2026-11-05', 'Aporte mensal', 'seed-user-ana'),
  ('seed-contrib-3', 'seed-goal-viagem', 'seed-house-a', 50000, '2026-12-05', 'Aporte mensal', 'seed-user-ana')
on conflict (id) do nothing;

insert into public.budgets (id, household_id, entity_id, category_id, month, year, amount, created_at) values
  ('seed-budget-mercado-dez', 'seed-house-a', 'seed-ent-a-casa', (select id from public.categories where name = 'Mercado'), 12, 2026, 80000, '2026-12-01T12:00:00.000Z')
on conflict (id) do nothing;

insert into public.categorization_rules (id, household_id, match_type, pattern, category_id, priority, active) values
  ('seed-rule-mercado', 'seed-house-a', 'contains', 'mercado', (select id from public.categories where name = 'Mercado'), 10, true)
on conflict (id) do nothing;

-- 9) Lancamentos - Casa B (isolamento: nada daqui aparece na Casa A) ----------
insert into public.transactions (id, account_id, category_id, description, type, amount_cents, date, due_date, paid_at, source, is_manual, created_by_id, created_at) values
  ('seed-tx-b-salario', 'seed-acc-b-corrente', (select id from public.categories where name = 'Salário'), 'Salário Caio', 'income', 300000, '2026-12-05', '2026-12-05', '2026-12-05', 'manual', true, 'seed-user-caio', '2026-12-05T12:00:00.000Z'),
  ('seed-tx-b-mercado', 'seed-acc-b-corrente', (select id from public.categories where name = 'Mercado'), 'Mercado', 'expense', 7654, '2026-12-11', '2026-12-11', '2026-12-11', 'manual', true, 'seed-user-caio', '2026-12-11T12:00:00.000Z'),
  ('seed-tx-b-livro',   'seed-acc-b-cartao',   (select id from public.categories where name = 'Lazer'),   'Livro', 'expense', 15000, '2026-12-08', '2026-12-08', null, 'manual', true, 'seed-user-caio', '2026-12-08T12:00:00.000Z')
on conflict (id) do nothing;
