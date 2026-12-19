// Camada de dados usando Postgres (Supabase). Conexao unica reaproveitada
// entre requests (serverless-friendly), lida da DATABASE_URL.
//
// Schema e migrations vivem no Supabase (nao rodamos migration no boot como
// fazia o SQLite local) - ver supabase/migrations/ para o histórico aplicado.

import postgres from "postgres";
import { randomUUID } from "node:crypto";

// A connection string so e' lida de verdade na primeira query (postgres.js
// conecta sob demanda) - assim o build/typecheck nao quebra so por faltar
// DATABASE_URL no ambiente que empacota o codigo.
const globalForDb = globalThis as unknown as { _sql?: postgres.Sql };

export const sql: postgres.Sql =
  globalForDb._sql ??
  postgres(process.env.DATABASE_URL ?? "", {
    // Producao/staging (Supabase) exigem TLS. DATABASE_SSL=disable
    // existe so para banco local descartavel de desenvolvimento e
    // validacao, onde nao ha certificado - nunca defina em producao.
    ssl: process.env.DATABASE_SSL === "disable" ? false : "require",
    // Tamanho do pool por instancia. Sem a variavel, vale o padrao do
    // postgres.js (10). DATABASE_POOL_MAX=1 e usado na validacao com
    // banco descartavel de conexao unica (PGlite); em producao, quem
    // limita conexoes de verdade e o pooler do Supabase.
    max: process.env.DATABASE_POOL_MAX
      ? Number(process.env.DATABASE_POOL_MAX)
      : undefined,
    // OBRIGATORIO no pooler de TRANSACAO do Supabase (pgBouncer).
    //
    // postgres.js usa prepared statements por padrao. No pooler de transacao
    // cada query pode sair por uma conexao diferente do backend, e o statement
    // preparado numa nao existe na outra: o erro que aparece e'
    // `prepared statement "xxx" does not exist`, de forma INTERMITENTE - ele so
    // se manifesta quando ha queries concorrentes suficientes para o pool
    // espalhar. Foi exatamente o que aconteceu ao somar mais consultas
    // paralelas ao painel, e derrubou /api/dashboard com 500.
    prepare: false,
  });
if (!globalForDb._sql) globalForDb._sql = sql;

export function newId(): string {
  return randomUUID();
}

export function nowIso(): string {
  return new Date().toISOString();
}
