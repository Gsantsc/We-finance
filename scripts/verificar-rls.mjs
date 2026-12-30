// Gate de isolamento no nivel do banco (Versao 2.1.0, Fatia 1).
//
// Prova, num banco descartavel, que o RLS da migration 0023 isola as
// casas mesmo com SQL direto na role da aplicacao (wefinance_app):
//   1. aplica a cadeia completa de migrations (0001 -> atual) e a
//      0023 uma segunda vez (idempotencia);
//   2. carrega o seed de staging (Casa A da Ana, Casa B do Caio) e
//      linhas extras da Casa B nas tabelas que o seed nao cobre;
//   3. confere o catalogo: RLS ligada e forcada em todas as tabelas,
//      politica para wefinance_app em todas (menos schema_migrations),
//      views com security_invoker, role sem BYPASSRLS;
//   4. com a role da app e o contexto da Casa A, tenta ler, alterar,
//      apagar e inserir dados da Casa B por SQL direto - tudo tem que
//      voltar vazio, afetar 0 linhas ou ser recusado;
//   5. confere os contextos legitimos: a Casa A ve os proprios dados,
//      sem contexto nada aparece, GUC de casa forjado sem vinculo de
//      membro nao passa, e o contexto auth so abre identidade.
//
// Uso: DATABASE_URL=postgres://... node scripts/verificar-rls.mjs
// NUNCA aponte para producao: o script recusa o ref de producao.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import bcrypt from "bcryptjs";
import postgres from "postgres";

const REF_PRODUCAO_BLOQUEADO = "mskxulfjdhourvmuzpal";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL nao definida.");
  process.exit(1);
}
if (url.includes(REF_PRODUCAO_BLOQUEADO)) {
  console.error(
    "RECUSADO: DATABASE_URL aponta para o projeto de producao. Este gate roda so em banco descartavel."
  );
  process.exit(1);
}

const sql = postgres(url, {
  ssl: process.env.VERIFICAR_SSL === "require" ? "require" : false,
  max: 1,
});

let falhas = 0;
let total = 0;
function conferir(rotulo, obtido, esperado) {
  total++;
  const ok = obtido === esperado;
  console.log(`${ok ? "ok  " : "FALHOU"} ${rotulo}: ${obtido} (esperado ${esperado})`);
  if (!ok) falhas++;
}

async function aplicarMigrations() {
  await sql`
    CREATE TABLE IF NOT EXISTS public.schema_migrations (
      version     text PRIMARY KEY,
      applied_at  timestamptz NOT NULL DEFAULT now()
    )
  `;
  const dir = join(process.cwd(), "supabase", "migrations");
  const arquivos = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const aplicadas = new Set(
    (await sql`SELECT version FROM public.schema_migrations`).map((r) => r.version)
  );
  for (const arquivo of arquivos) {
    if (aplicadas.has(arquivo)) continue;
    const conteudo = readFileSync(join(dir, arquivo), "utf8");
    await sql.begin(async (tx) => {
      await tx`SET LOCAL statement_timeout = '120s'`;
      await tx`SET LOCAL lock_timeout = '15s'`;
      await tx.unsafe(conteudo);
      await tx`INSERT INTO public.schema_migrations (version) VALUES (${arquivo})`;
    });
    console.log(`ok   migration ${arquivo}`);
  }
  // Idempotencia da 0023: aplicar de novo, fora do registro, sem erro.
  const rls = arquivos.find((f) => f.startsWith("0023"));
  if (rls) {
    const conteudo = readFileSync(join(dir, rls), "utf8");
    await sql.begin(async (tx) => {
      await tx.unsafe(conteudo);
    });
    console.log(`ok   migration ${rls} reaplicada (idempotencia)`);
  }
}

async function aplicarSeedELinhasExtras() {
  const hash = await bcrypt.hash("staging-apenas", 10);
  const conteudo = readFileSync(
    join(process.cwd(), "supabase", "seed", "staging_seed.sql"),
    "utf8"
  ).replaceAll("__SEED_PASSWORD_HASH__", hash);
  await sql.begin(async (tx) => {
    await tx.unsafe(conteudo);
  });
  console.log("ok   seed de staging");

  // Linhas da Casa B nas tabelas que o seed nao cobre (como dono do
  // banco, que ignora RLS - e' a preparacao do cenario).
  await sql.unsafe(`
    insert into public.import_batches (id, household_id, account_id, filename, format, row_count, created_by_id)
    values ('rls-batch-b', 'seed-house-b', 'seed-acc-b-corrente', 'extrato.ofx', 'ofx', 3, 'seed-user-caio')
    on conflict (id) do nothing;

    insert into public.invoices (id, household_id, entity_id, number, issue_date, gross_cents, created_by_id)
    values ('rls-invoice-b', 'seed-house-b', 'seed-ent-b-caio', 'NF-1', '2026-12-10', 100000, 'seed-user-caio')
    on conflict (id) do nothing;

    insert into public.invoice_tax_breakdown (id, invoice_id, tax_name, amount_cents)
    values ('rls-tax-b', 'rls-invoice-b', 'ISS', 5000)
    on conflict (id) do nothing;

    insert into public.monthly_closings (id, household_id, month, income_cents, expense_cents, net_cents)
    values ('rls-closing-b', 'seed-house-b', '2026-11', 300000, 100000, 200000)
    on conflict (id) do nothing;

    insert into public.tax_profiles (id, household_id, entity_id, regime)
    values ('rls-taxprofile-b', 'seed-house-b', 'seed-ent-b-caio', 'simples_nacional')
    on conflict (id) do nothing;

    insert into public.budgets (id, household_id, entity_id, category_id, month, year, amount, created_at)
    values ('rls-budget-b', 'seed-house-b', 'seed-ent-b-casa',
            (select id from public.categories where name = 'Mercado'), 12, 2026, 50000, '2026-12-01T12:00:00.000Z')
    on conflict (id) do nothing;

    insert into public.budget_alert_state (id, household_id, budget_id, month, last_notified_pct)
    values ('rls-alert-b', 'seed-house-b', 'rls-budget-b', '2026-12', 80)
    on conflict (id) do nothing;

    insert into public.password_reset_tokens (id, user_id, token_hash, expires_at, created_at)
    values ('rls-reset-b', 'seed-user-caio', 'hash-ficticio-b', '2026-12-31T00:00:00.000Z', '2026-12-18T00:00:00.000Z')
    on conflict (id) do nothing;

    insert into public.email_verification_tokens (id, user_id, token_hash, expires_at, created_at)
    values ('rls-verify-b', 'seed-user-caio', 'hash-ficticio-b2', '2026-12-31T00:00:00.000Z', '2026-12-18T00:00:00.000Z')
    on conflict (id) do nothing;

    insert into public.transaction_splits (id, household_id, transaction_id, person_name, share_cents, status, month, created_at)
    values ('rls-split-b', 'seed-house-b', 'seed-tx-b-mercado', 'Ana', 3827, 'pendente', '2026-12', '2026-12-11T12:00:00.000Z')
    on conflict (id) do nothing;

    insert into public.card_payments (id, household_id, account_id, from_account_id, transfer_group_id, fatura_month, amount_cents, date, created_by_id, created_at)
    values ('rls-cardpay-b', 'seed-house-b', 'seed-acc-b-cartao', 'seed-acc-b-corrente', 'rls-grp-b', '2026-12', 15000, '2026-12-17', 'seed-user-caio', '2026-12-17T12:00:00.000Z')
    on conflict (id) do nothing;

    insert into public.scheduled_transfers (id, household_id, from_account_id, to_account_id, amount_cents, description, scheduled_date, status, created_by_id, created_at)
    values ('rls-sched-b', 'seed-house-b', 'seed-acc-b-corrente', 'seed-acc-b-cartao', 10000, 'Pagar cartao', '2026-12-20', 'pendente', 'seed-user-caio', '2026-12-18T12:00:00.000Z')
    on conflict (id) do nothing;

    insert into public.installment_plans (id, household_id, group_id, descricao, modo, installment_cents, total_cents, installments_total, first_month, last_month, category_id, account_id, created_by_id)
    values ('rls-plan-b', 'seed-house-b', 'rls-grp-plan-b', 'Geladeira', 'split', 20000, 60000, 3, '2026-12', '2027-02',
            (select id from public.categories where name = 'Mercado'), 'seed-acc-b-cartao', 'seed-user-caio')
    on conflict (id) do nothing;

    insert into public.goals (id, household_id, entity_id, name, target_amount, current_amount, monthly_amount, target_date, created_at)
    values ('rls-goal-b', 'seed-house-b', 'seed-ent-b-casa', 'Reserva do Caio', 100000, 10000, 5000, '2027-12-31', '2026-12-01T12:00:00.000Z')
    on conflict (id) do nothing;

    insert into public.goal_contributions (id, goal_id, household_id, amount_cents, date, note, created_by_id)
    values ('rls-contrib-b', 'rls-goal-b', 'seed-house-b', 10000, '2026-12-05', 'Aporte', 'seed-user-caio')
    on conflict (id) do nothing;

    insert into public.bills (id, household_id, entity_id, name, amount, due_day, recurring, category_id, account_id, inicio, ativa, created_at)
    values ('rls-bill-b', 'seed-house-b', 'seed-ent-b-casa', 'Internet do Caio', 9990, 15, true,
            (select id from public.categories where name = 'Mercado'), 'seed-acc-b-corrente', '2026-12', true, '2026-12-01T12:00:00.000Z')
    on conflict (id) do nothing;

    insert into public.categorization_rules (id, household_id, match_type, pattern, category_id, priority, active)
    values ('rls-rule-b', 'seed-house-b', 'contains', 'mercado', (select id from public.categories where name = 'Mercado'), 1, true)
    on conflict (id) do nothing;

    insert into public.casas_apagadas (id, household_id, snapshot, apagado_por, apagado_em, expira_em)
    values ('rls-casa-apagada-b', 'seed-house-b', '{"casa": "B"}'::jsonb, 'seed-user-caio', '2026-12-19T12:00:00.000Z', '2027-01-18T12:00:00.000Z')
    on conflict (id) do nothing;

    insert into public.assets (id, household_id, entity_id, name, kind, value_cents, debt_cents, created_at, updated_at)
    values ('rls-asset-b', 'seed-house-b', 'seed-ent-b-casa', 'Apartamento do Caio', 'IMOVEL', 40000000, 30000000, '2026-12-01T12:00:00.000Z', '2026-12-01T12:00:00.000Z')
    on conflict (id) do nothing;

    insert into public.exclusoes_restauraveis (id, household_id, tipo, retrato, apagado_por, apagado_em, expira_em)
    values ('rls-exclusao-b', 'seed-house-b', 'lancamento', '{"tabelas": {}, "saldos": []}'::jsonb, 'seed-user-caio', '2026-12-19T12:00:00.000Z', '2027-01-18T12:00:00.000Z')
    on conflict (id) do nothing;
  `);
  console.log("ok   linhas extras da Casa B");
}

async function conferirCatalogo() {
  const q = async (texto) => {
    const [linha] = await sql.unsafe(texto);
    return Number(linha.valor);
  };
  conferir(
    "tabelas sem RLS ligada",
    await q(`SELECT count(*) AS valor FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity`),
    0
  );
  conferir(
    "tabelas sem RLS forcada",
    await q(`SELECT count(*) AS valor FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relforcerowsecurity`),
    0
  );
  conferir(
    "tabelas de dados sem politica para wefinance_app",
    await q(`SELECT count(*) AS valor FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> 'schema_migrations'
               AND NOT EXISTS (SELECT 1 FROM pg_policies p
                               WHERE p.schemaname = 'public' AND p.tablename = c.relname
                                 AND 'wefinance_app' = ANY (p.roles))`),
    0
  );
  conferir(
    "views sem security_invoker",
    await q(`SELECT count(*) AS valor FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind = 'v'
               AND NOT coalesce(c.reloptions @> ARRAY['security_invoker=true'], false)`),
    0
  );
  conferir(
    "role wefinance_app com BYPASSRLS (tem que ser 0)",
    await q(`SELECT count(*) AS valor FROM pg_roles WHERE rolname = 'wefinance_app' AND rolbypassrls`),
    0
  );
  conferir(
    "grants de tabela para anon/authenticated/PUBLIC",
    await q(`SELECT count(*) AS valor FROM information_schema.role_table_grants
             WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated', 'PUBLIC')`),
    0
  );
}

// Roda fn numa transacao com a role da app e o contexto pedido.
// Sempre rollback no fim (o cenario nao suja o banco).
async function comContexto({ userId = null, householdId = null, contexto = null }, fn) {
  let resultado;
  try {
    await sql.begin(async (tx) => {
      await tx`SET LOCAL ROLE wefinance_app`;
      if (userId) await tx`SELECT set_config('app.user_id', ${userId}, true)`;
      if (householdId) await tx`SELECT set_config('app.household_id', ${householdId}, true)`;
      if (contexto) await tx`SELECT set_config('app.context', ${contexto}, true)`;
      resultado = await fn(tx);
      throw new Error("__rollback__");
    });
  } catch (e) {
    if (e.message !== "__rollback__") throw e;
  }
  return resultado;
}

async function contar(tx, texto) {
  const [linha] = await tx.unsafe(texto);
  return Number(linha.valor);
}

async function conferirIsolamento() {
  const casaA = { userId: "seed-user-ana", householdId: "seed-house-a" };
  const tabelasCasaB = [
    ["accounts", `SELECT count(*) AS valor FROM accounts WHERE household_id = 'seed-house-b'`],
    ["entities", `SELECT count(*) AS valor FROM entities WHERE household_id = 'seed-house-b'`],
    ["transactions (via conta)", `SELECT count(*) AS valor FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE a.household_id = 'seed-house-b'`],
    ["transaction_splits", `SELECT count(*) AS valor FROM transaction_splits WHERE household_id = 'seed-house-b'`],
    ["bills", `SELECT count(*) AS valor FROM bills WHERE household_id = 'seed-house-b'`],
    ["budgets", `SELECT count(*) AS valor FROM budgets WHERE household_id = 'seed-house-b'`],
    ["budget_alert_state", `SELECT count(*) AS valor FROM budget_alert_state WHERE household_id = 'seed-house-b'`],
    ["goals", `SELECT count(*) AS valor FROM goals WHERE household_id = 'seed-house-b'`],
    ["assets", `SELECT count(*) AS valor FROM assets WHERE household_id = 'seed-house-b'`],
    ["goal_contributions", `SELECT count(*) AS valor FROM goal_contributions WHERE household_id = 'seed-house-b'`],
    ["categorization_rules", `SELECT count(*) AS valor FROM categorization_rules WHERE household_id = 'seed-house-b'`],
    ["import_batches", `SELECT count(*) AS valor FROM import_batches WHERE household_id = 'seed-house-b'`],
    ["scheduled_transfers", `SELECT count(*) AS valor FROM scheduled_transfers WHERE household_id = 'seed-house-b'`],
    ["card_payments", `SELECT count(*) AS valor FROM card_payments WHERE household_id = 'seed-house-b'`],
    ["installment_plans", `SELECT count(*) AS valor FROM installment_plans WHERE household_id = 'seed-house-b'`],
    ["invoices", `SELECT count(*) AS valor FROM invoices WHERE household_id = 'seed-house-b'`],
    ["invoice_tax_breakdown (via nota)", `SELECT count(*) AS valor FROM invoice_tax_breakdown WHERE invoice_id = 'rls-invoice-b'`],
    ["monthly_closings", `SELECT count(*) AS valor FROM monthly_closings WHERE household_id = 'seed-house-b'`],
    ["tax_profiles", `SELECT count(*) AS valor FROM tax_profiles WHERE household_id = 'seed-house-b'`],
    ["casas_apagadas", `SELECT count(*) AS valor FROM casas_apagadas WHERE household_id = 'seed-house-b'`],
    ["exclusoes_restauraveis", `SELECT count(*) AS valor FROM exclusoes_restauraveis WHERE household_id = 'seed-house-b'`],
    ["households", `SELECT count(*) AS valor FROM households WHERE id = 'seed-house-b'`],
    ["household_members (outro usuario)", `SELECT count(*) AS valor FROM household_members WHERE household_id = 'seed-house-b'`],
    ["users (outro usuario)", `SELECT count(*) AS valor FROM users WHERE id = 'seed-user-caio'`],
    ["password_reset_tokens", `SELECT count(*) AS valor FROM password_reset_tokens WHERE user_id = 'seed-user-caio'`],
    ["email_verification_tokens", `SELECT count(*) AS valor FROM email_verification_tokens WHERE user_id = 'seed-user-caio'`],
    ["view v_household_monthly_summary", `SELECT count(*) AS valor FROM v_household_monthly_summary WHERE household_id = 'seed-house-b'`],
    ["view v_transaction_scope", `SELECT count(*) AS valor FROM v_transaction_scope WHERE household_id = 'seed-house-b'`],
  ];

  await comContexto(casaA, async (tx) => {
    for (const [nome, consulta] of tabelasCasaB) {
      conferir(`Casa A nao le ${nome} da Casa B`, await contar(tx, consulta), 0);
    }
    conferir(
      "Casa A le as proprias contas",
      await contar(tx, `SELECT count(*) AS valor FROM accounts WHERE household_id = 'seed-house-a'`),
      3
    );
    conferir(
      "Casa A le os proprios lancamentos",
      await contar(tx, `SELECT count(*) AS valor FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE a.household_id = 'seed-house-a'`),
      14
    );
    conferir(
      "Casa A le categorias (globais)",
      (await contar(tx, `SELECT count(*) AS valor FROM categories`)) > 0 ? 1 : 0,
      1
    );

    const upd = await tx.unsafe(
      `UPDATE accounts SET name = 'invadida' WHERE id = 'seed-acc-b-corrente' RETURNING id`
    );
    conferir("Casa A nao altera conta da Casa B", upd.length, 0);

    const del = await tx.unsafe(
      `DELETE FROM transactions WHERE id = 'seed-tx-b-mercado' RETURNING id`
    );
    conferir("Casa A nao apaga lancamento da Casa B", del.length, 0);

    const delCasa = await tx.unsafe(
      `DELETE FROM households WHERE id = 'seed-house-b' RETURNING id`
    );
    conferir("Casa A nao apaga a Casa B", delCasa.length, 0);

    let recusouConta = false;
    try {
      await tx.unsafe(
        `INSERT INTO accounts (id, household_id, name, type, balance, created_at, updated_at)
         VALUES ('rls-invasao', 'seed-house-b', 'Invasao', 'CORRENTE', 0, now()::text, now()::text)`
      );
    } catch {
      recusouConta = true;
    }
    conferir("Casa A nao cria conta na Casa B", recusouConta ? 1 : 0, 1);
  });

  // INSERT de lancamento na conta da outra casa: recusado pelo RLS.
  // (Transacao separada: o erro aborta a transacao corrente.)
  let recusouTx = false;
  try {
    await sql.begin(async (tx) => {
      await tx`SET LOCAL ROLE wefinance_app`;
      await tx`SELECT set_config('app.user_id', 'seed-user-ana', true)`;
      await tx`SELECT set_config('app.household_id', 'seed-house-a', true)`;
      await tx.unsafe(
        `INSERT INTO transactions (id, account_id, description, type, amount_cents, date, source, is_manual, created_by_id, created_at)
         VALUES ('rls-invasao-tx', 'seed-acc-b-corrente', 'Invasao', 'expense', 100, '2026-12-18', 'manual', true, 'seed-user-ana', '2026-12-18T00:00:00.000Z')`
      );
    });
  } catch {
    recusouTx = true;
  }
  conferir("Casa A nao lanca na conta da Casa B", recusouTx ? 1 : 0, 1);

  // Sem contexto nenhum: nada de dados, so categorias.
  await comContexto({}, async (tx) => {
    conferir("sem contexto: contas visiveis", await contar(tx, `SELECT count(*) AS valor FROM accounts`), 0);
    conferir("sem contexto: usuarios visiveis", await contar(tx, `SELECT count(*) AS valor FROM users`), 0);
    conferir(
      "sem contexto: categorias legiveis",
      (await contar(tx, `SELECT count(*) AS valor FROM categories`)) > 0 ? 1 : 0,
      1
    );
  });

  // GUC de casa forjado: Ana dizendo que esta na Casa B, sem ser membro.
  await comContexto({ userId: "seed-user-ana", householdId: "seed-house-b" }, async (tx) => {
    conferir(
      "GUC forjado sem vinculo: contas da Casa B",
      await contar(tx, `SELECT count(*) AS valor FROM accounts WHERE household_id = 'seed-house-b'`),
      0
    );
  });

  // Contexto auth: abre identidade, nao abre dados financeiros.
  await comContexto({ contexto: "auth" }, async (tx) => {
    conferir(
      "contexto auth: busca usuario por e-mail (login)",
      await contar(tx, `SELECT count(*) AS valor FROM users WHERE email = 'ana@staging.exemplo.com'`),
      1
    );
    conferir("contexto auth: contas visiveis", await contar(tx, `SELECT count(*) AS valor FROM accounts`), 0);
    conferir(
      "contexto auth: lancamentos visiveis",
      await contar(tx, `SELECT count(*) AS valor FROM transactions`),
      0
    );
  });

  // schema_migrations: a app nao tem nem grant.
  let semAcesso = false;
  try {
    await sql.begin(async (tx) => {
      await tx`SET LOCAL ROLE wefinance_app`;
      await tx.unsafe(`SELECT count(*) FROM schema_migrations`);
    });
  } catch {
    semAcesso = true;
  }
  conferir("app sem acesso a schema_migrations", semAcesso ? 1 : 0, 1);

  // A Casa B continua intacta depois de todas as tentativas.
  const [contaB] = await sql`SELECT name FROM accounts WHERE id = 'seed-acc-b-corrente'`;
  conferir("conta da Casa B intacta (nome)", contaB.name === "Conta do Caio" ? 1 : 0, 1);
  const [txB] = await sql`SELECT count(*)::int AS n FROM transactions WHERE id = 'seed-tx-b-mercado'`;
  conferir("lancamento da Casa B intacto", txB.n, 1);
}

try {
  await aplicarMigrations();
  await aplicarSeedELinhasExtras();
  await conferirCatalogo();
  await conferirIsolamento();
  if (falhas > 0) {
    console.error(`Gate de RLS FALHOU com ${falhas}/${total} divergencia(s).`);
    process.exitCode = 1;
  } else {
    console.log(`Gate de RLS verde: ${total}/${total} verificacoes de isolamento no banco.`);
  }
} catch (e) {
  console.error("Gate de RLS FALHOU:", e);
  process.exitCode = 1;
} finally {
  await sql.end();
}
