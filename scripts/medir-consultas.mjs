// Medicao de consultas com volume ficticio maior (Versao 2.1.0, Fatia 2,
// secao 4.11 do plano da Fase 2): index so entra onde a medicao provar
// ganho - index sem medicao e peso morto.
//
// Num banco DESCARTAVEL com as migrations aplicadas: gera ~60 mil
// lancamentos em 2 casas/24 meses e mede (EXPLAIN ANALYZE) as
// consultas que as telas fazem de verdade. Imprime plano + tempo de
// cada uma e sinaliza seq scan em transactions.
//
// Uso:
//   DATABASE_URL=postgresql://...descartavel... npm run medir:consultas
//
// NUNCA aponte para producao: o script recusa o ref de producao.

import postgres from "postgres";

const REF_PRODUCAO_BLOQUEADO = "mskxulfjdhourvmuzpal";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL nao definida.");
  process.exit(1);
}
if (url.includes(REF_PRODUCAO_BLOQUEADO)) {
  console.error("RECUSADO: DATABASE_URL aponta para producao. Esta medicao roda so em banco descartavel.");
  process.exit(1);
}

const sql = postgres(url, {
  ssl: process.env.VERIFICAR_SSL === "require" ? "require" : false,
  max: 1,
});

async function gerarVolume() {
  await sql`DELETE FROM transactions WHERE id LIKE 'med-%'`;
  await sql`DELETE FROM accounts WHERE id LIKE 'med-%'`;
  await sql`DELETE FROM entities WHERE id LIKE 'med-%'`;
  await sql`DELETE FROM household_members WHERE household_id LIKE 'med-%'`;
  await sql`DELETE FROM households WHERE id LIKE 'med-%'`;
  await sql`DELETE FROM users WHERE id LIKE 'med-%'`;
  await sql`
    INSERT INTO users (id, name, email, password_hash, created_at, email_verified_at)
    VALUES ('med-user-1', 'Medicao', 'medicao@exemplo.com', 'x', now()::text, now()::text)
    ON CONFLICT (id) DO NOTHING`;
  for (const casa of ["med-house-1", "med-house-2"]) {
    await sql`INSERT INTO households (id, name, invite_code, invite_expires_at, created_at)
              VALUES (${casa}, ${"Casa " + casa}, ${"MED-" + casa}, now() + interval '7 days', now()::text)
              ON CONFLICT (id) DO NOTHING`;
    await sql`INSERT INTO entities (id, household_id, name, type, created_at)
              VALUES (${"med-ent-" + casa}, ${casa}, 'Casa', 'CASA', now()::text)
              ON CONFLICT (id) DO NOTHING`;
    for (let a = 1; a <= 3; a++) {
      await sql`INSERT INTO accounts (id, household_id, entity_id, name, type, balance, created_at, updated_at)
                VALUES (${`med-acc-${casa}-${a}`}, ${casa}, ${"med-ent-" + casa}, ${"Conta " + a}, 'CORRENTE', 0, now()::text, now()::text)
                ON CONFLICT (id) DO NOTHING`;
    }
  }
  // 60 mil lancamentos: 2 casas x 3 contas x 24 meses x ~417/mes.
  await sql`
    INSERT INTO transactions (id, account_id, category_id, description, type, amount_cents, date, source, is_manual, created_at)
    SELECT
      'med-tx-' || g,
      'med-acc-med-house-' || (1 + (g % 2)) || '-' || (1 + (g % 3)),
      (SELECT id FROM categories ORDER BY id LIMIT 1 OFFSET (g % 5)),
      'Lancamento de medicao ' || g,
      CASE WHEN g % 5 = 0 THEN 'income' ELSE 'expense' END,
      100 + (g % 50000),
      to_char(date '2025-01-01' + ((g % 24) * 30 + (g % 28)) * interval '1 day', 'YYYY-MM-DD'),
      'manual', true, now()::text
    FROM generate_series(1, 60000) AS g
    ON CONFLICT (id) DO NOTHING`;
  await sql`ANALYZE transactions`;
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM transactions WHERE id LIKE 'med-%'`;
  console.log(`ok   volume gerado: ${n} lancamentos de medicao`);
}

const CONSULTAS = [
  {
    nome: "extrato do mes (listTransactions)",
    texto: `SELECT t.id FROM transactions t JOIN accounts a ON a.id = t.account_id
            WHERE a.household_id = 'med-house-1' AND substr(t.date, 1, 7) = '2026-06'
            ORDER BY t.date DESC LIMIT 50`,
  },
  {
    nome: "painel do mes (v_monthly_overview)",
    texto: `SELECT * FROM v_monthly_overview WHERE household_id = 'med-house-1' AND month = '2026-06'`,
  },
  {
    nome: "gastos por categoria (v_monthly_category_totals)",
    texto: `SELECT category_id, sum(total_cents) FROM v_monthly_category_totals
            WHERE household_id = 'med-house-1' AND month = '2026-06' AND type = 'expense'
            GROUP BY category_id ORDER BY 2 DESC LIMIT 12`,
  },
  {
    nome: "fatura do cartao (conta + periodo)",
    texto: `SELECT id FROM transactions WHERE account_id = 'med-acc-med-house-1-1'
            AND date >= '2026-05-29' AND date <= '2026-06-28' ORDER BY date`,
  },
  {
    nome: "categorias visiveis da casa",
    texto: `SELECT * FROM categories WHERE household_id IS NULL OR household_id = 'med-house-1' ORDER BY name`,
  },
  {
    nome: "casa do usuario (login/sessao)",
    texto: `SELECT household_id FROM household_members WHERE user_id = 'med-user-1' LIMIT 1`,
  },
  {
    nome: "rate limit (upsert por chave)",
    texto: `SELECT count FROM rate_limit_buckets WHERE key = 'login:medicao@exemplo.com'`,
  },
  {
    nome: "contas a pagar do mes (pendentes)",
    texto: `SELECT t.id FROM transactions t JOIN accounts a ON a.id = t.account_id
            WHERE a.household_id = 'med-house-1' AND t.type = 'expense' AND t.paid_at IS NULL
            AND substr(t.date, 1, 7) = '2026-06' ORDER BY t.date`,
  },
];

async function medir() {
  let seqScans = 0;
  for (const c of CONSULTAS) {
    const linhas = await sql.unsafe(`EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) ${c.texto}`);
    const plano = linhas.map((l) => l["QUERY PLAN"]).join("\n");
    const tempo = /Execution Time: ([\d.]+) ms/.exec(plano)?.[1] ?? "?";
    const seq = /Seq Scan on transactions/.test(plano);
    if (seq) seqScans++;
    console.log(`\n== ${c.nome}: ${tempo} ms${seq ? "  [SEQ SCAN em transactions]" : ""}`);
    console.log(plano.split("\n").slice(0, 8).join("\n"));
  }
  console.log(`\nResumo: ${CONSULTAS.length} consultas medidas, ${seqScans} com seq scan em transactions.`);
  return seqScans;
}

try {
  await gerarVolume();
  await medir();
} catch (e) {
  console.error("Medicao FALHOU:", e);
  process.exitCode = 1;
} finally {
  await sql.end();
}
