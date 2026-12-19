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

// SSL obrigatorio em qualquer banco remoto (Supabase). Banco local
// (localhost/127.0.0.1, ex.: CI e staging local) nao tem TLS: exigir SSL
// derrubava toda query com erro de conexao.
const databaseUrl = process.env.DATABASE_URL ?? "";
const bancoLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(databaseUrl);

export const sql: postgres.Sql =
  globalForDb._sql ??
  postgres(databaseUrl, {
    ssl: bancoLocal ? false : "require",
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
    // Tamanho do pool por instancia. Sem a variavel, vale o padrao do
    // postgres.js (10). DATABASE_POOL_MAX=1 e usado na validacao com
    // banco descartavel de conexao unica (PGlite); em producao, quem
    // limita conexoes de verdade e o pooler do Supabase.
    max: process.env.DATABASE_POOL_MAX
      ? Number(process.env.DATABASE_POOL_MAX)
      : undefined,
  });
if (!globalForDb._sql) globalForDb._sql = sql;

export function newId(): string {
  return randomUUID();
}

export function nowIso(): string {
  return new Date().toISOString();
}

// ------------------------------------------------------------------
// Contexto de RLS (2.1.0 - migration 0023, docs/seguranca-rls.md)
//
// As politicas de RLS leem tres GUCs por transacao: app.user_id,
// app.household_id e app.context ('auth' nos fluxos de login/cadastro).
// Os helpers abaixo abrem a transacao ja com o contexto setado via
// set_config(..., true) - SET LOCAL, seguro no pooler de transacao
// porque o valor morre no fim da transacao e nunca vaza para a
// proxima requisicao que reusar a conexao.
//
// Estado nesta fatia: a app ainda conecta como `postgres` (BYPASSRLS)
// e o repo usa o `sql` global; os helpers sao a peca pronta para o
// passo de promocao (trocar a DATABASE_URL para a role wefinance_app
// e passar o repo a rodar dentro de comCasa/comAuth). Enquanto a
// promocao nao acontece, eles nao mudam comportamento nenhum.
// ------------------------------------------------------------------

export type SqlTransacional = postgres.TransactionSql;

export async function comCasa<T>(
  householdId: string,
  userId: string,
  fn: (tx: SqlTransacional) => Promise<T>
): Promise<T> {
  // O begin do postgres.js devolve UnwrapPromiseArray<T>; o cast
  // devolve o T que fn produziu (fn ja resolve a promise).
  return sql.begin(async (tx) => {
    await tx`SELECT set_config('app.household_id', ${householdId}, true)`;
    await tx`SELECT set_config('app.user_id', ${userId}, true)`;
    return fn(tx);
  }) as Promise<T>;
}

export async function comAuth<T>(fn: (tx: SqlTransacional) => Promise<T>): Promise<T> {
  return sql.begin(async (tx) => {
    await tx`SELECT set_config('app.context', 'auth', true)`;
    return fn(tx);
  }) as Promise<T>;
}
