// Prova do ciclo backup -> dano -> restauracao (Versao 2.1.0, Fatia 2,
// secao 4.10 do plano da Fase 2).
//
// Num banco DESCARTAVEL: aplica migrations + seed de staging, tira um
// backup logico (JSON de todas as tabelas), apaga/altera dados,
// restaura do backup e confere contagens e numeros centrais ao
// centavo. O procedimento de producao (Supabase/pg_dump) esta em
// docs/backup-restauracao.md; este script e a prova reproduzivel do
// ciclo, nao a ferramenta de backup de producao.
//
// Uso:
//   DATABASE_URL=postgresql://...descartavel... npm run testar:backup
//
// NUNCA aponte para producao: o script recusa o ref de producao.

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import postgres from "postgres";

const REF_PRODUCAO_BLOQUEADO = "mskxulfjdhourvmuzpal";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL nao definida.");
  process.exit(1);
}
if (url.includes(REF_PRODUCAO_BLOQUEADO)) {
  console.error("RECUSADO: DATABASE_URL aponta para producao. Este teste roda so em banco descartavel.");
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

async function prepararBanco() {
  await sql`
    CREATE TABLE IF NOT EXISTS public.schema_migrations (
      version text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`;
  const dir = join(process.cwd(), "supabase", "migrations");
  const arquivos = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const aplicadas = new Set((await sql`SELECT version FROM public.schema_migrations`).map((r) => r.version));
  for (const arquivo of arquivos) {
    if (aplicadas.has(arquivo)) continue;
    await sql.begin(async (tx) => {
      await tx.unsafe(readFileSync(join(dir, arquivo), "utf8"));
      await tx`INSERT INTO public.schema_migrations (version) VALUES (${arquivo})`;
    });
  }
  const hash = await bcrypt.hash(randomBytes(24).toString("hex"), 10);
  const seed = readFileSync(join(process.cwd(), "supabase", "seed", "staging_seed.sql"), "utf8").replaceAll("__SEED_PASSWORD_HASH__", hash);
  await sql.begin(async (tx) => {
    await tx.unsafe(seed);
  });
  console.log(`ok   banco preparado: ${arquivos.length} migrations + seed`);
}

async function tabelas() {
  const rows = await sql`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename
  `;
  return rows.map((r) => r.tablename);
}

async function numerosCentrais() {
  const q = async (texto) => Number((await sql.unsafe(texto))[0].valor);
  return {
    saldoCorrenteA: await q(`SELECT balance AS valor FROM accounts WHERE id = 'seed-acc-a-corrente'`),
    saldoCartaoA: await q(`SELECT balance AS valor FROM accounts WHERE id = 'seed-acc-a-cartao'`),
    saldoCaioB: await q(`SELECT balance AS valor FROM accounts WHERE id = 'seed-acc-b-corrente'`),
    receitaA: await q(`SELECT income_cents AS valor FROM v_household_monthly_summary WHERE household_id = 'seed-house-a' AND month = '2026-12'`),
    despesaA: await q(`SELECT expense_cents AS valor FROM v_household_monthly_summary WHERE household_id = 'seed-house-a' AND month = '2026-12'`),
    salarioA: await q(`SELECT salary_cents AS valor FROM v_monthly_overview WHERE household_id = 'seed-house-a' AND month = '2026-12' AND is_household_total`),
    acertoCarla: await q(`SELECT coalesce(sum(share_cents),0) AS valor FROM transaction_splits WHERE household_id = 'seed-house-a' AND person_name = 'Carla' AND month = '2026-12' AND status = 'pendente'`),
    faturaJan: await q(`SELECT coalesce(sum(amount_cents) FILTER (WHERE type='expense'),0) - coalesce(sum(amount_cents) FILTER (WHERE type='estorno'),0) AS valor FROM transactions WHERE account_id = 'seed-acc-a-cartao' AND date >= '2026-11-29' AND date <= '2026-12-28'`),
  };
}

async function contagens(lista) {
  const resultado = {};
  for (const t of lista) {
    resultado[t] = Number((await sql.unsafe(`SELECT count(*)::int AS n FROM public."${t}"`))[0].n);
  }
  return resultado;
}

async function backupLogico(lista) {
  const dados = {};
  for (const t of lista) {
    dados[t] = await sql.unsafe(`SELECT * FROM public."${t}"`);
  }
  const caminho = process.env.BACKUP_TESTE_ARQUIVO || "/tmp/wefinance-backup-teste.json";
  writeFileSync(caminho, JSON.stringify(dados));
  console.log(`ok   backup logico gravado em ${caminho} (${lista.length} tabelas)`);
  return dados;
}

async function causarDano() {
  await sql`DELETE FROM transaction_splits WHERE id LIKE 'seed-%'`;
  await sql`DELETE FROM transactions WHERE id LIKE 'seed-%'`;
  await sql`UPDATE accounts SET balance = 0 WHERE id LIKE 'seed-%'`;
  await sql`DELETE FROM goals WHERE id LIKE 'seed-%'`;
  console.log("ok   dano causado: lancamentos/divisoes/metas apagados, saldos zerados");
}

async function restaurar(dados) {
  await sql.begin(async (tx) => {
    // Desliga os triggers de FK durante a restauracao (banco
    // descartavel de teste). Em producao quem restaura e o
    // pg_restore/Supabase, nao este script.
    await tx`SET LOCAL session_replication_role = replica`;
    for (const t of Object.keys(dados)) {
      await tx.unsafe(`DELETE FROM public."${t}"`);
    }
    for (const [t, linhas] of Object.entries(dados)) {
      if (linhas.length === 0) continue;
      await tx`INSERT INTO ${tx(t)} ${tx(linhas)}`;
    }
  });
  console.log("ok   restauracao aplicada");
}

try {
  await prepararBanco();
  const lista = await tabelas();
  const antes = { contagens: await contagens(lista), numeros: await numerosCentrais() };

  const backup = await backupLogico(lista);
  await causarDano();

  const danificado = await numerosCentrais().catch(() => null);
  conferir("dano visivel (saldo zerado)", Number((await sql`SELECT balance AS v FROM accounts WHERE id = 'seed-acc-a-corrente'`)[0].v), 0);
  void danificado;

  await restaurar(backup);

  const depois = { contagens: await contagens(lista), numeros: await numerosCentrais() };
  for (const t of lista) conferir(`contagem ${t}`, depois.contagens[t], antes.contagens[t]);
  for (const [chave, valor] of Object.entries(antes.numeros)) {
    conferir(`numero central ${chave}`, depois.numeros[chave], valor);
  }

  if (falhas > 0) {
    console.error(`Teste de backup/restauracao FALHOU com ${falhas} divergencia(s).`);
    process.exitCode = 1;
  } else {
    console.log("Teste de backup/restauracao verde: ciclo completo com numeros ao centavo.");
  }
} catch (e) {
  console.error("Teste de backup/restauracao FALHOU:", e);
  process.exitCode = 1;
} finally {
  await sql.end();
}
