-- 0040: usuario de teste do Gabriel para aprovar a versao 3.0.
-- Categorias da casa de teste levam sufixo " (teste)": sem ele, os nomes
-- colidem com os do seed de staging do gate de migrations (subquery por
-- nome voltava 2 linhas e o CI falhava com codigo 21000).
-- Casa SEPARADA, dados 100% ficticios, nenhum dado real e nenhuma casa
-- existente e tocada. Idempotente (ids deterministicos v3-gabriel-*,
-- ON CONFLICT DO NOTHING): rodar de novo nao duplica nem sobrescreve o
-- que o Gabriel mexer nos testes. A senha temporaria NAO mora aqui em
-- texto puro (so o bcrypt) e o app pede a troca no primeiro acesso
-- (must_change_password).
--
-- Massa para todas as simulacoes: divisoes Casa/Pessoal/PJ, contas,
-- cofrinho CDI com lotes/rendimento, 2 cartoes (fatura paga, aberta,
-- parcelado 6x, estorno), fixas receita/despesa conta/despesa cartao,
-- transferencia feita + programada, divisao pendente + acertada com
-- contato WhatsApp/Pix ficticio, metas, limites, regra, importado CSV.

insert into public.users (id, name, email, password_hash, created_at, email_verified_at, must_change_password) values
  ('v3-gabriel-user', 'Gabriel (teste 3.0)', 'gabriel.teste@wefinance.exemplo.com', '$2a$12$oDNZiO6G4KkBVemSkDpYTuX.NFZ14Z7Rlz2UZe8V9VtPUopoJOGie', '2026-12-23T12:00:00.000Z', '2026-12-23T12:00:00.000Z', true)
on conflict (id) do nothing;

insert into public.households (id, name, invite_code, invite_expires_at, created_at, pix_key, setup_completed_at, inicio_controle) values
  ('v3-gabriel-house', 'Casa de teste do Gabriel (3.0)', 'V3-GABRIEL-TESTE', '2027-12-23T12:00:00.000Z', '2026-12-23T12:00:00.000Z', 'gabriel.teste@exemplo.com', '2026-12-23T12:00:00.000Z', '2026-11')
on conflict (id) do nothing;

insert into public.household_members (household_id, user_id, joined_at, role) values
  ('v3-gabriel-house', 'v3-gabriel-user', '2026-12-23T12:00:00.000Z', 'owner')
on conflict (household_id, user_id) do nothing;

insert into public.entities (id, household_id, name, type, owner_id, color, created_at) values
  ('v3-gabriel-ent-casa',    'v3-gabriel-house', 'Casa',             'CASA',    null,              '#6366f1', '2026-12-23T12:00:00.000Z'),
  ('v3-gabriel-ent-pessoal', 'v3-gabriel-house', 'Pessoal - Gabriel','PESSOAL', 'v3-gabriel-user', '#0ea5e9', '2026-12-23T12:00:00.000Z'),
  ('v3-gabriel-ent-pj',      'v3-gabriel-house', 'PJ - Gabriel',     'PJ',      'v3-gabriel-user', '#22c55e', '2026-12-23T12:00:00.000Z')
on conflict (id) do nothing;

-- Categorias da casa de teste (so onde nao existe padrao com o nome,
-- para nao duplicar na lista dele nem vazar para outra casa).
insert into public.categories (id, name, icon, is_income, household_id, painel_fatia)
select v.id, v.name, v.icon, v.is_income, 'v3-gabriel-house', v.fatia
from (values
  ('v3-gabriel-cat-salario','Salário (teste)','💰',true,'SALARIO'),
  ('v3-gabriel-cat-moradia','Moradia (teste)','🏠',false,null),
  ('v3-gabriel-cat-mercado','Mercado (teste)','🛒',false,null),
  ('v3-gabriel-cat-contas','Contas (teste)','🧾',false,null),
  ('v3-gabriel-cat-saude','Saúde (teste)','🩺',false,null),
  ('v3-gabriel-cat-lazer','Lazer (teste)','🎉',false,null),
  ('v3-gabriel-cat-compras','Compras (teste)','🛍️',false,null),
  ('v3-gabriel-cat-assinaturas','Assinaturas (teste)','📺',false,null),
  ('v3-gabriel-cat-transporte','Transporte (teste)','🚗',false,null),
  ('v3-gabriel-cat-receita-pj','Receita PJ (teste)','📈',true,null)
) as v(id,name,icon,is_income,fatia)
where not exists (
  select 1 from public.categories c
  where c.household_id is null and public.sem_acento(c.name) = public.sem_acento(v.name)
)
on conflict (id) do nothing;

-- Contas e cartoes (balance = saldo final da massa; initial = saldo no D0)
insert into public.accounts (id, household_id, entity_id, name, type, institution, balance, initial_balance_cents, card_limit_cents, closing_day, due_day, created_at, updated_at) values
  ('v3-gabriel-acc-corrente','v3-gabriel-house','v3-gabriel-ent-casa','Conta Corrente (teste)','CORRENTE','Banco Fictício',793035,300000,null,null,null,'2026-12-23T12:00:00.000Z','2026-12-23T12:00:00.000Z'),
  ('v3-gabriel-acc-carteira','v3-gabriel-house','v3-gabriel-ent-pessoal','Carteira (teste)','CORRENTE','Carteira',25500,10000,null,null,null,'2026-12-23T12:00:00.000Z','2026-12-23T12:00:00.000Z'),
  ('v3-gabriel-acc-pj','v3-gabriel-house','v3-gabriel-ent-pj','Conta PJ (teste)','CORRENTE','Banco Fictício',200000,50000,null,null,null,'2026-12-23T12:00:00.000Z','2026-12-23T12:00:00.000Z'),
  ('v3-gabriel-acc-cofrinho','v3-gabriel-house','v3-gabriel-ent-casa','Cofrinho CDI (teste)','INVESTIMENTO','Banco Fictício',604218,500000,null,null,null,'2026-12-23T12:00:00.000Z','2026-12-23T12:00:00.000Z'),
  ('v3-gabriel-acc-azul','v3-gabriel-house','v3-gabriel-ent-pessoal','Cartão Azul (teste)','CARTAO','Banco Fictício',-97980,0,1200000,28,5,'2026-12-23T12:00:00.000Z','2026-12-23T12:00:00.000Z'),
  ('v3-gabriel-acc-verde','v3-gabriel-house','v3-gabriel-ent-pessoal','Cartão Verde (teste)','CARTAO','Banco Fictício',-30990,0,600000,10,17,'2026-12-23T12:00:00.000Z','2026-12-23T12:00:00.000Z')
on conflict (id) do nothing;

-- Fixas: receita, despesa em conta e despesa em cartao
insert into public.bills (id, household_id, entity_id, name, amount, due_day, recurring, category_id, account_id, inicio, ativa, tipo, created_at) values
  ('v3-gabriel-bill-salario','v3-gabriel-house','v3-gabriel-ent-pessoal','Salário (teste)',750035,5,true,(select id from public.categories where public.sem_acento(name)=public.sem_acento('Salário (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'v3-gabriel-acc-corrente','2026-11',true,'receita','2026-12-23T12:00:00.000Z'),
  ('v3-gabriel-bill-aluguel','v3-gabriel-house','v3-gabriel-ent-casa','Aluguel (teste)',220000,10,true,(select id from public.categories where public.sem_acento(name)=public.sem_acento('Moradia (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'v3-gabriel-acc-corrente','2026-11',true,'despesa','2026-12-23T12:00:00.000Z'),
  ('v3-gabriel-bill-energia','v3-gabriel-house','v3-gabriel-ent-casa','Energia (teste)',25000,25,true,(select id from public.categories where public.sem_acento(name)=public.sem_acento('Contas (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'v3-gabriel-acc-corrente','2026-11',true,'despesa','2026-12-23T12:00:00.000Z'),
  ('v3-gabriel-bill-internet','v3-gabriel-house','v3-gabriel-ent-casa','Internet no cartão (teste)',11990,15,true,(select id from public.categories where public.sem_acento(name)=public.sem_acento('Assinaturas (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'v3-gabriel-acc-azul','2026-11',true,'despesa','2026-12-23T12:00:00.000Z'),
  ('v3-gabriel-bill-streaming','v3-gabriel-house','v3-gabriel-ent-pessoal','Streaming no cartão (teste)',3990,20,true,(select id from public.categories where public.sem_acento(name)=public.sem_acento('Assinaturas (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'v3-gabriel-acc-azul','2026-11',true,'despesa','2026-12-23T12:00:00.000Z')
on conflict (id) do nothing;

insert into public.import_batches (id, household_id, account_id, filename, format, row_count, created_by_id) values
  ('v3-gabriel-import-csv','v3-gabriel-house','v3-gabriel-acc-corrente','extrato-exemplo.csv','csv',1,'v3-gabriel-user')
on conflict (id) do nothing;

-- Lancamentos da massa
insert into public.transactions (id, account_id, category_id, description, type, amount_cents, date, due_date, paid_at, source, is_manual, bill_id, installment_group_id, installment_number, installment_total, transfer_group_id, transfer_direction, estorno_of_id, import_batch_id, fingerprint, occurrence_month, created_by_id, created_at) values
  ('v3-gabriel-tx-salario','v3-gabriel-acc-corrente',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Salário (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Salário (teste)','income',750035,'2026-12-05','2026-12-05','2026-12-05','recurring',false,'v3-gabriel-bill-salario',null,null,null,null,null,null,null,null,'2026-12','v3-gabriel-user','2026-12-05T12:00:00.000Z'),
  ('v3-gabriel-tx-aluguel','v3-gabriel-acc-corrente',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Moradia (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Aluguel (teste)','expense',220000,'2026-12-10','2026-12-10','2026-12-10','recurring',false,'v3-gabriel-bill-aluguel',null,null,null,null,null,null,null,null,'2026-12','v3-gabriel-user','2026-12-10T12:00:00.000Z'),
  ('v3-gabriel-tx-energia','v3-gabriel-acc-corrente',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Contas (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Energia (teste)','expense',25000,'2026-12-01','2026-12-25',null,'recurring',false,'v3-gabriel-bill-energia',null,null,null,null,null,null,null,null,'2026-12','v3-gabriel-user','2026-12-01T12:00:00.000Z'),
  ('v3-gabriel-tx-internet','v3-gabriel-acc-azul',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Assinaturas (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Internet no cartão (teste)','expense',11990,'2026-12-15','2026-12-15',null,'recurring',false,'v3-gabriel-bill-internet',null,null,null,null,null,null,null,null,'2026-12','v3-gabriel-user','2026-12-15T12:00:00.000Z'),
  ('v3-gabriel-tx-streaming','v3-gabriel-acc-azul',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Assinaturas (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Streaming no cartão (teste)','expense',3990,'2026-12-20','2026-12-20',null,'recurring',false,'v3-gabriel-bill-streaming',null,null,null,null,null,null,null,null,'2026-12','v3-gabriel-user','2026-12-20T12:00:00.000Z'),
  ('v3-gabriel-tx-pj-receita','v3-gabriel-acc-pj',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Receita PJ (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Projeto PJ (teste)','income',260000,'2026-12-08','2026-12-08','2026-12-08','manual',true,null,null,null,null,null,null,null,null,null,null,'v3-gabriel-user','2026-12-08T12:00:00.000Z'),
  ('v3-gabriel-tx-pj-imposto','v3-gabriel-acc-pj',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Contas (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Imposto PJ (teste)','expense',30000,'2026-12-18','2026-12-18','2026-12-18','manual',true,null,null,null,null,null,null,null,null,null,null,'v3-gabriel-user','2026-12-18T12:00:00.000Z'),
  ('v3-gabriel-tx-prolabore-saida','v3-gabriel-acc-pj',null,'Transferência para Conta Corrente (teste)','transfer',180000,'2026-12-09',null,null,'transfer',true,null,null,null,null,'v3-gabriel-transf-prolabore','saida',null,null,null,null,'v3-gabriel-user','2026-12-09T12:00:00.000Z'),
  ('v3-gabriel-tx-prolabore-entrada','v3-gabriel-acc-corrente',null,'Transferência de Conta PJ (teste)','transfer',180000,'2026-12-09',null,null,'transfer',true,null,null,null,null,'v3-gabriel-transf-prolabore','entrada',null,null,null,null,'v3-gabriel-user','2026-12-09T12:00:00.000Z'),
  ('v3-gabriel-tx-cofrinho-saida','v3-gabriel-acc-corrente',null,'Transferência para Cofrinho CDI (teste)','transfer',100000,'2026-12-06',null,null,'transfer',true,null,null,null,null,'v3-gabriel-transf-cofrinho','saida',null,null,null,null,'v3-gabriel-user','2026-12-06T12:00:00.000Z'),
  ('v3-gabriel-tx-cofrinho-entrada','v3-gabriel-acc-cofrinho',null,'Transferência de Conta Corrente (teste)','transfer',100000,'2026-12-06',null,null,'transfer',true,null,null,null,null,'v3-gabriel-transf-cofrinho','entrada',null,null,null,null,'v3-gabriel-user','2026-12-06T12:00:00.000Z'),
  ('v3-gabriel-tx-carteira-saida','v3-gabriel-acc-corrente',null,'Transferência para Carteira (teste)','transfer',20000,'2026-12-11',null,null,'transfer',true,null,null,null,null,'v3-gabriel-transf-carteira','saida',null,null,null,null,'v3-gabriel-user','2026-12-11T12:00:00.000Z'),
  ('v3-gabriel-tx-carteira-entrada','v3-gabriel-acc-carteira',null,'Transferência de Conta Corrente (teste)','transfer',20000,'2026-12-11',null,null,'transfer',true,null,null,null,null,'v3-gabriel-transf-carteira','entrada',null,null,null,null,'v3-gabriel-user','2026-12-11T12:00:00.000Z'),
  ('v3-gabriel-tx-lanche','v3-gabriel-acc-carteira',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Lazer (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Lanche (teste)','expense',4500,'2026-12-21','2026-12-21','2026-12-21','manual',true,null,null,null,null,null,null,null,null,null,null,'v3-gabriel-user','2026-12-21T12:00:00.000Z'),
  ('v3-gabriel-tx-importado','v3-gabriel-acc-corrente',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Transporte (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Combustível importado (teste)','expense',18000,'2026-12-14','2026-12-14','2026-12-14','import',false,null,null,null,null,null,null,null,'v3-gabriel-import-csv','v3-gabriel-fingerprint-combustivel',null,'v3-gabriel-user','2026-12-14T12:00:00.000Z'),
  ('v3-gabriel-tx-compra-nov','v3-gabriel-acc-azul',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Compras (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Compra de novembro (teste)','expense',85000,'2026-11-20','2026-11-20',null,'manual',true,null,null,null,null,null,null,null,null,null,null,'v3-gabriel-user','2026-11-20T12:00:00.000Z'),
  ('v3-gabriel-tx-pagfat-saida','v3-gabriel-acc-corrente',null,'Pagamento de fatura para Cartão Azul (teste)','transfer',85000,'2026-12-05',null,null,'transfer',true,null,null,null,null,'v3-gabriel-pag-fatura-dez','saida',null,null,null,null,'v3-gabriel-user','2026-12-05T12:00:00.000Z'),
  ('v3-gabriel-tx-pagfat-entrada','v3-gabriel-acc-azul',null,'Pagamento de fatura de Conta Corrente (teste)','transfer',85000,'2026-12-05',null,null,'transfer',true,null,null,null,null,'v3-gabriel-pag-fatura-dez','entrada',null,null,null,null,'v3-gabriel-user','2026-12-05T12:00:00.000Z'),
  ('v3-gabriel-tx-mercado','v3-gabriel-acc-azul',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Mercado (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Mercado dividido (teste)','expense',42000,'2026-12-16','2026-12-16',null,'manual',true,null,null,null,null,null,null,null,null,null,null,'v3-gabriel-user','2026-12-16T12:00:00.000Z'),
  ('v3-gabriel-tx-estorno','v3-gabriel-acc-azul',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Mercado (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Estorno de Mercado (teste)','estorno',5000,'2026-12-19','2026-12-19',null,'manual',true,null,null,null,null,null,null,'v3-gabriel-tx-mercado',null,null,null,'v3-gabriel-user','2026-12-19T12:00:00.000Z'),
  ('v3-gabriel-tx-jantar','v3-gabriel-acc-corrente',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Lazer (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Jantar dividido (teste)','expense',16000,'2026-12-13','2026-12-13','2026-12-13','manual',true,null,null,null,null,null,null,null,null,null,null,'v3-gabriel-user','2026-12-13T12:00:00.000Z'),
  ('v3-gabriel-tx-notebook-1','v3-gabriel-acc-azul',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Compras (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Notebook (teste) (1/6)','expense',45000,'2026-12-12','2026-12-12',null,'manual',true,null,'v3-gabriel-notebook-group',1,6,null,null,null,null,null,null,'v3-gabriel-user','2026-12-12T12:00:00.000Z'),
  ('v3-gabriel-tx-notebook-2','v3-gabriel-acc-azul',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Compras (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Notebook (teste) (2/6)','expense',45000,'2027-01-12','2027-01-12',null,'manual',true,null,'v3-gabriel-notebook-group',2,6,null,null,null,null,null,null,'v3-gabriel-user','2026-12-12T12:00:00.000Z'),
  ('v3-gabriel-tx-notebook-3','v3-gabriel-acc-azul',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Compras (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Notebook (teste) (3/6)','expense',45000,'2027-02-12','2027-02-12',null,'manual',true,null,'v3-gabriel-notebook-group',3,6,null,null,null,null,null,null,'v3-gabriel-user','2026-12-12T12:00:00.000Z'),
  ('v3-gabriel-tx-notebook-4','v3-gabriel-acc-azul',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Compras (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Notebook (teste) (4/6)','expense',45000,'2027-03-12','2027-03-12',null,'manual',true,null,'v3-gabriel-notebook-group',4,6,null,null,null,null,null,null,'v3-gabriel-user','2026-12-12T12:00:00.000Z'),
  ('v3-gabriel-tx-notebook-5','v3-gabriel-acc-azul',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Compras (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Notebook (teste) (5/6)','expense',45000,'2027-04-12','2027-04-12',null,'manual',true,null,'v3-gabriel-notebook-group',5,6,null,null,null,null,null,null,'v3-gabriel-user','2026-12-12T12:00:00.000Z'),
  ('v3-gabriel-tx-notebook-6','v3-gabriel-acc-azul',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Compras (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Notebook (teste) (6/6)','expense',45000,'2027-05-12','2027-05-12',null,'manual',true,null,'v3-gabriel-notebook-group',6,6,null,null,null,null,null,null,'v3-gabriel-user','2026-12-12T12:00:00.000Z'),
  ('v3-gabriel-tx-farmacia','v3-gabriel-acc-verde',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Saúde (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Farmácia (teste)','expense',18000,'2026-12-17','2026-12-17',null,'manual',true,null,null,null,null,null,null,null,null,null,null,'v3-gabriel-user','2026-12-17T12:00:00.000Z'),
  ('v3-gabriel-tx-livro','v3-gabriel-acc-verde',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Lazer (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'Livro (teste)','expense',12990,'2026-12-18','2026-12-18',null,'manual',true,null,null,null,null,null,null,null,null,null,null,'v3-gabriel-user','2026-12-18T12:00:00.000Z'),
  ('v3-gabriel-tx-rendimento','v3-gabriel-acc-cofrinho',null,'Rendimento do cofrinho (teste)','ajuste',4218,'2026-12-22','2026-12-22','2026-12-22','cofrinho',false,null,null,null,null,null,'entrada',null,null,null,null,'v3-gabriel-user','2026-12-22T12:00:00.000Z')
on conflict (id) do nothing;

insert into public.installment_plans (id, household_id, group_id, descricao, modo, installment_cents, total_cents, installments_total, first_month, last_month, category_id, account_id, created_by_id) values
  ('v3-gabriel-plan-notebook','v3-gabriel-house','v3-gabriel-notebook-group','Notebook (teste)','split',45000,270000,6,'2026-12','2027-05',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Compras (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),'v3-gabriel-acc-azul','v3-gabriel-user')
on conflict (id) do nothing;

insert into public.transaction_splits (id, household_id, transaction_id, person_name, person_user_id, share_cents, status, settled_at, month, created_at) values
  ('v3-gabriel-split-ana','v3-gabriel-house','v3-gabriel-tx-mercado','Ana (teste)',null,18500,'pendente',null,'2026-12','2026-12-16T12:00:00.000Z'),
  ('v3-gabriel-split-bruno','v3-gabriel-house','v3-gabriel-tx-jantar','Bruno (teste)',null,8000,'acertado','2026-12-20T12:00:00.000Z','2026-12','2026-12-13T12:00:00.000Z')
on conflict (id) do nothing;

insert into public.estorno_split_adjustments (id, household_id, estorno_id, split_id, delta_cents, created_at) values
  ('v3-gabriel-adj-estorno','v3-gabriel-house','v3-gabriel-tx-estorno','v3-gabriel-split-ana',-2500,'2026-12-19T12:00:00.000Z')
on conflict (id) do nothing;

insert into public.pessoas_divisao_contatos (id, household_id, nome, nome_normalizado, telefone, pix_key, created_at, updated_at) values
  ('v3-gabriel-contato-ana','v3-gabriel-house','Ana (teste)','ana (teste)','5511999990000','ana.teste@exemplo.com','2026-12-23T12:00:00.000Z','2026-12-23T12:00:00.000Z'),
  ('v3-gabriel-contato-bruno','v3-gabriel-house','Bruno (teste)','bruno (teste)','5511999990001','bruno.teste@exemplo.com','2026-12-23T12:00:00.000Z','2026-12-23T12:00:00.000Z')
on conflict (id) do nothing;

insert into public.card_payments (id, household_id, account_id, from_account_id, transfer_group_id, fatura_month, amount_cents, date, created_by_id, created_at) values
  ('v3-gabriel-cardpay-dez','v3-gabriel-house','v3-gabriel-acc-azul','v3-gabriel-acc-corrente','v3-gabriel-pag-fatura-dez','2026-12',85000,'2026-12-05','v3-gabriel-user','2026-12-05T12:00:00.000Z')
on conflict (id) do nothing;

insert into public.scheduled_transfers (id, household_id, from_account_id, to_account_id, amount_cents, description, scheduled_date, bill_id, status, created_by_id, created_at) values
  ('v3-gabriel-sched-cofrinho','v3-gabriel-house','v3-gabriel-acc-corrente','v3-gabriel-acc-cofrinho',30000,'Guardar no cofrinho (teste)','2026-12-28',null,'pendente','v3-gabriel-user','2026-12-23T12:00:00.000Z')
on conflict (id) do nothing;

insert into public.cofrinho_config (id, household_id, account_id, pct_cdi, taxa_dia_manual, ativo, inicio, saldo_inicial_cents, created_at, updated_at) values
  ('v3-gabriel-cofrinho-config','v3-gabriel-house','v3-gabriel-acc-cofrinho',110,null,true,'2026-11-01',500000,'2026-12-23T12:00:00.000Z','2026-12-23T12:00:00.000Z')
on conflict (id) do nothing;

insert into public.cofrinho_lotes (id, household_id, account_id, chave, valor_cents, data_aporte, updated_at) values
  ('v3-gabriel-lote-inicial','v3-gabriel-house','v3-gabriel-acc-cofrinho','inicial',500000,'2026-11-01','2026-12-23T12:00:00.000Z'),
  ('v3-gabriel-lote-aporte','v3-gabriel-house','v3-gabriel-acc-cofrinho','v3-gabriel-tx-cofrinho-entrada',100000,'2026-12-06','2026-12-23T12:00:00.000Z')
on conflict (id) do nothing;

insert into public.goals (id, household_id, entity_id, name, target_amount, current_amount, monthly_amount, target_date, created_at) values
  ('v3-gabriel-goal-viagem','v3-gabriel-house','v3-gabriel-ent-casa','Viagem (teste)',800000,240000,60000,'2027-07-31','2026-12-23T12:00:00.000Z'),
  ('v3-gabriel-goal-reserva','v3-gabriel-house','v3-gabriel-ent-pessoal','Reserva de emergência (teste)',1500000,604218,100000,'2027-12-31','2026-12-23T12:00:00.000Z')
on conflict (id) do nothing;

insert into public.goal_contributions (id, goal_id, household_id, amount_cents, date, note, created_by_id) values
  ('v3-gabriel-contrib-1','v3-gabriel-goal-viagem','v3-gabriel-house',120000,'2026-11-10','Aporte (teste)','v3-gabriel-user'),
  ('v3-gabriel-contrib-2','v3-gabriel-goal-viagem','v3-gabriel-house',120000,'2026-12-10','Aporte (teste)','v3-gabriel-user')
on conflict (id) do nothing;

insert into public.budgets (id, household_id, entity_id, category_id, month, year, amount, created_at) values
  ('v3-gabriel-budget-mercado','v3-gabriel-house','v3-gabriel-ent-casa',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Mercado (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),12,2026,90000,'2026-12-23T12:00:00.000Z'),
  ('v3-gabriel-budget-lazer','v3-gabriel-house','v3-gabriel-ent-pessoal',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Lazer (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),12,2026,40000,'2026-12-23T12:00:00.000Z')
on conflict (id) do nothing;

insert into public.categorization_rules (id, household_id, match_type, pattern, category_id, priority, active) values
  ('v3-gabriel-rule-mercado','v3-gabriel-house','contains','mercado',(select id from public.categories where public.sem_acento(name)=public.sem_acento('Mercado (teste)') and (household_id is null or household_id='v3-gabriel-house') order by (household_id is not null) desc limit 1),10,true)
on conflict (id) do nothing;
