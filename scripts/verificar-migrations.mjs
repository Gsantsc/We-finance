// Gate de migrations + seed (Versao 2.0.0, secao 4.9 do plano da Fase 2).
//
// Prova, num banco descartavel, que o staging nasce so do repositorio:
//   1. aplica a cadeia completa de migrations (0001 -> atual) do zero,
//      no mesmo formato do runner oficial (transacao por arquivo +
//      registro em schema_migrations);
//   2. confere que o registro cobre todos os arquivos;
//   3. aplica o seed de staging DUAS vezes (idempotencia);
//   4. confere contagens, saldos e numeros centrais ao centavo.
//
// Uso no CI (servico Postgres descartavel):
//   DATABASE_URL=postgres://... node scripts/verificar-migrations.mjs
//
// Localmente tambem funciona contra qualquer Postgres descartavel.
// NUNCA aponte para producao: o script recusa o ref de producao.

import { readFileSync, readdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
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
function conferir(rotulo, obtido, esperado) {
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
  const [{ total }] = await sql`
    SELECT count(*)::int AS total FROM public.schema_migrations
  `;
  conferir("migrations registradas", total, arquivos.length);
  return arquivos.length;
}

async function aplicarSeed(rotulo) {
  // Senha aleatoria por execucao: o gate so confere contagens/numeros
  // num banco descartavel, nao precisa de senha conhecida (e nenhuma
  // senha padrao vive mais no codigo de seed/gate).
  const hash = await bcrypt.hash(randomBytes(24).toString("hex"), 10);
  const conteudo = readFileSync(
    join(process.cwd(), "supabase", "seed", "staging_seed.sql"),
    "utf8"
  ).replaceAll("__SEED_PASSWORD_HASH__", hash);
  await sql.begin(async (tx) => {
    await tx`SET LOCAL statement_timeout = '120s'`;
    await tx`SET LOCAL lock_timeout = '15s'`;
    await tx.unsafe(conteudo);
  });
  console.log(`ok   seed de staging (${rotulo})`);
}

async function conferirNumeros() {
  const q = async (texto) => {
    const [linha] = await sql.unsafe(texto);
    return Number(linha.valor);
  };
  conferir("usuarios seed", await q(`SELECT count(*) AS valor FROM users WHERE id LIKE 'seed-%'`), 3);
  conferir("casas seed", await q(`SELECT count(*) AS valor FROM households WHERE id LIKE 'seed-%'`), 2);
  conferir("contas seed", await q(`SELECT count(*) AS valor FROM accounts WHERE id LIKE 'seed-%'`), 5);
  conferir("lancamentos seed", await q(`SELECT count(*) AS valor FROM transactions WHERE id LIKE 'seed-%'`), 17);
  conferir("divisoes seed", await q(`SELECT count(*) AS valor FROM transaction_splits WHERE id LIKE 'seed-%'`), 1);
  conferir(
    "saldo Conta Corrente (Casa A)",
    await q(`SELECT balance AS valor FROM accounts WHERE id = 'seed-acc-a-corrente'`),
    888000
  );
  conferir(
    "saldo Reserva CDI (Casa A)",
    await q(`SELECT balance AS valor FROM accounts WHERE id = 'seed-acc-a-reserva'`),
    50000
  );
  conferir(
    "saldo Cartao Azul (Casa A)",
    await q(`SELECT balance AS valor FROM accounts WHERE id = 'seed-acc-a-cartao'`),
    -15000
  );
  conferir(
    "saldo Conta do Caio (Casa B)",
    await q(`SELECT balance AS valor FROM accounts WHERE id = 'seed-acc-b-corrente'`),
    292346
  );
  conferir(
    "acerto Carla dez/2026 (pendente)",
    await q(`SELECT coalesce(sum(share_cents),0) AS valor FROM transaction_splits WHERE household_id = 'seed-house-a' AND person_name = 'Carla' AND month = '2026-12' AND status = 'pendente'`),
    7500
  );
  conferir(
    "receita Casa A dez/2026 (view)",
    await q(`SELECT income_cents AS valor FROM v_household_monthly_summary WHERE household_id = 'seed-house-a' AND month = '2026-12'`),
    1130000
  );
  conferir(
    "despesa liquida Casa A dez/2026 (view, estorno abatido)",
    await q(`SELECT expense_cents AS valor FROM v_household_monthly_summary WHERE household_id = 'seed-house-a' AND month = '2026-12'`),
    250000
  );
  conferir(
    "fatura Cartao Azul jan/2027 (compras - estorno)",
    await q(`SELECT coalesce(sum(amount_cents) FILTER (WHERE type='expense'),0) - coalesce(sum(amount_cents) FILTER (WHERE type='estorno'),0) AS valor FROM transactions WHERE account_id = 'seed-acc-a-cartao' AND date >= '2026-11-29' AND date <= '2026-12-28'`),
    45000
  );
  conferir(
    "aportes da meta Viagem",
    await q(`SELECT coalesce(sum(amount_cents),0) AS valor FROM goal_contributions WHERE goal_id = 'seed-goal-viagem'`),
    150000
  );
  conferir(
    "isolamento: lancamentos da Casa B vistos pela Casa A",
    await q(`SELECT count(*) AS valor FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE a.household_id = 'seed-house-a' AND t.id LIKE 'seed-tx-b-%'`),
    0
  );
}

try {
  await aplicarMigrations();
  await aplicarSeed("1a vez");
  await conferirNumeros();
  await aplicarSeed("2a vez - idempotencia");
  await conferirNumeros();
  if (falhas > 0) {
    console.error(`Gate de migrations/seed FALHOU com ${falhas} divergencia(s).`);
    process.exitCode = 1;
  } else {
    console.log("Gate de migrations/seed verde: cadeia do zero + seed idempotente + numeros conferidos.");
  }
} catch (e) {
  console.error("Gate de migrations/seed FALHOU:", e);
  process.exitCode = 1;
} finally {
  await sql.end();
}
