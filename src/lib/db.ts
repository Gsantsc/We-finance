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
    // Tamanho do pool por instancia. A onda do Inicio dispara ~15
    // consultas em paralelo (dashboard + sino + acerto disputando a
    // mesma instancia): com max=5 elas faziam fila atras do pool e o
    // tempo virava (consultas/5) x RTT do banco. 10 e o padrao do
    // postgres.js e quem limita conexoes de verdade e o pooler de
    // transacao do Supabase, que multiplexa. DATABASE_POOL_MAX=1 e
    // usado na validacao com banco descartavel de conexao unica
    // (PGlite).
    max: process.env.DATABASE_POOL_MAX
      ? Number(process.env.DATABASE_POOL_MAX)
      : 10,
    // 60s (era 20s): voltar ao app depois de ~1 min nao paga handshake
    // TLS novo em cada conexao da onda. Socket morto no freeze
    // serverless e detectado e reconectado pelo postgres.js.
    idle_timeout: 60,
    connect_timeout: 10,
  });
if (!globalForDb._sql) globalForDb._sql = sql;

export function newId(): string {
  return randomUUID();
}

export function nowIso(): string {
  return new Date().toISOString();
}

// ------------------------------------------------------------------
// Contexto de RLS (2.1.0 - migration 0023; SEG-01 da lista de
// seguranca de 2026-12-27, docs/seguranca-rls.md)
//
// As politicas de RLS leem tres GUCs por transacao: app.user_id,
// app.household_id e app.context ('auth' nos fluxos de login/cadastro).
//
// SEG-01: a conexao da app e' `postgres` (BYPASSRLS) - sem trocar a
// role, o RLS nao segura NADA, por mais correta que a politica seja.
// Por isso TODA transacao aberta pelos helpers abaixo comeca com
// `SET LOCAL ROLE wefinance_app`: dentro da transacao quem consulta
// e' a role da aplicacao (sem BYPASSRLS), e as politicas valem de
// verdade. SET LOCAL ROLE morre no COMMIT/ROLLBACK, entao a conexao
// volta ao pool como `postgres` e nada vaza para a proxima requisicao
// (seguro no pooler de transacao do Supabase, igual aos GUCs).
//
// O ponto central e' este arquivo: `comCasa` (dados de uma casa),
// `comAuth` (login/cadastro/convite/redefinir, sem casa) e
// `comUsuario` (sessao: usuario conhecido, casa talvez). O repo roda
// as leituras/escritas sensiveis dentro deles (ver repo.ts). Trocar a
// DATABASE_URL para a role wefinance_app continua possivel depois
// (a role ja nao muda nada: SET LOCAL ROLE para ela mesma e' no-op).
// ------------------------------------------------------------------

export type SqlTransacional = postgres.TransactionSql;

async function assumirRoleDaApp(tx: SqlTransacional): Promise<void> {
  // Sem esta linha a transacao roda como postgres (BYPASSRLS) e o
  // RLS inteiro e' decorativo - era o SEG-01.
  await tx`SET LOCAL ROLE wefinance_app`;
}

export async function comCasa<T>(
  householdId: string,
  userId: string,
  fn: (tx: SqlTransacional) => Promise<T>
): Promise<T> {
  // O begin do postgres.js devolve UnwrapPromiseArray<T>; o cast
  // devolve o T que fn produziu (fn ja resolve a promise).
  return sql.begin(async (tx) => {
    await assumirRoleDaApp(tx);
    await tx`SELECT set_config('app.household_id', ${householdId}, true)`;
    await tx`SELECT set_config('app.user_id', ${userId}, true)`;
    return fn(tx);
  }) as Promise<T>;
}

export async function comAuth<T>(
  fn: (tx: SqlTransacional) => Promise<T>,
  userId?: string
): Promise<T> {
  return sql.begin(async (tx) => {
    await assumirRoleDaApp(tx);
    await tx`SELECT set_config('app.context', 'auth', true)`;
    if (userId) {
      await tx`SELECT set_config('app.user_id', ${userId}, true)`;
    }
    return fn(tx);
  }) as Promise<T>;
}

// Sessao ja autenticada sem casa resolvida ainda (o callback do
// NextAuth resolvendo usuario -> casa): as politicas de identidade
// aceitam o proprio usuario (users.id = app.user_id, vinculos com
// user_id = app.user_id) e, quando a casa ja e' conhecida, o contexto
// completo de casa entra junto.
export async function comUsuario<T>(
  userId: string,
  householdId: string | null,
  fn: (tx: SqlTransacional) => Promise<T>
): Promise<T> {
  if (householdId) return comCasa(householdId, userId, fn);
  return sql.begin(async (tx) => {
    await assumirRoleDaApp(tx);
    await tx`SELECT set_config('app.user_id', ${userId}, true)`;
    return fn(tx);
  }) as Promise<T>;
}
