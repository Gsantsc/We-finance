// Aplica o seed ficticio de staging (supabase/seed/staging_seed.sql).
//
//   ALLOW_STAGING_SEED=1 npm run seed:staging
//
// Travas (o seed NUNCA roda em producao):
//   * exige ALLOW_STAGING_SEED=1 explicito;
//   * recusa a DATABASE_URL se ela apontar para o projeto Supabase de
//     producao (ref na lista de bloqueio abaixo);
//   * a senha dos usuarios ficticios vem de SEED_STAGING_PASSWORD,
//     obrigatoria e forte: sem ela o seed falha alto em vez de criar
//     usuario com senha padrao conhecida (2.1.0, Fatia 2).
//
// O SQL e idempotente (ids deterministicos + ON CONFLICT), entao rodar
// de novo restaura os saldos de referencia sem duplicar nada.
import "dotenv/config";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import bcrypt from "bcryptjs";
import postgres from "postgres";

/** Ref do projeto Supabase de PRODUCAO. O seed recusa qualquer URL com ele. */
export const REF_PRODUCAO_BLOQUEADO = "mskxulfjdhourvmuzpal";

export type AvaliacaoSeed =
  | { permitido: true }
  | { permitido: false; motivo: string };

/** A senha do seed de staging precisa existir e ser forte. */
export function avaliarSenhaSeedStaging(
  senha: string | undefined
): AvaliacaoSeed {
  if (!senha) {
    return {
      permitido: false,
      motivo:
        "Seed de staging recusado: defina SEED_STAGING_PASSWORD (sem ela o seed nao cria usuario com senha padrao).",
    };
  }
  if (senha.length < 12 || senha === "staging-apenas") {
    return {
      permitido: false,
      motivo:
        "Seed de staging recusado: SEED_STAGING_PASSWORD precisa ter pelo menos 12 caracteres e nao pode ser a antiga senha padrao.",
    };
  }
  return { permitido: true };
}

/** Decisao pura (testavel) de se o seed pode rodar neste ambiente. */
export function avaliarAmbienteSeed(
  databaseUrl: string | undefined,
  confirmacao: string | undefined
): AvaliacaoSeed {
  if (!databaseUrl) {
    return { permitido: false, motivo: "DATABASE_URL nao definida (confira o .env)." };
  }
  if (confirmacao !== "1") {
    return {
      permitido: false,
      motivo:
        "Seed de staging bloqueado: defina ALLOW_STAGING_SEED=1 para confirmar que este banco e o de staging.",
    };
  }
  if (databaseUrl.includes(REF_PRODUCAO_BLOQUEADO)) {
    return {
      permitido: false,
      motivo:
        "Seed de staging RECUSADO: a DATABASE_URL aponta para o projeto de producao. Staging usa projeto e DATABASE_URL proprios (docs/ambientes.md).",
    };
  }
  return { permitido: true };
}

async function main() {
  const avaliacao = avaliarAmbienteSeed(
    process.env.DATABASE_URL,
    process.env.ALLOW_STAGING_SEED
  );
  if (!avaliacao.permitido) {
    console.error(avaliacao.motivo);
    process.exit(1);
  }

  const avaliacaoSenha = avaliarSenhaSeedStaging(process.env.SEED_STAGING_PASSWORD);
  if (!avaliacaoSenha.permitido) {
    console.error(avaliacaoSenha.motivo);
    process.exit(1);
  }
  const hash = await bcrypt.hash(process.env.SEED_STAGING_PASSWORD as string, 10);

  const caminho = join(process.cwd(), "supabase", "seed", "staging_seed.sql");
  const conteudo = readFileSync(caminho, "utf8").replaceAll(
    "__SEED_PASSWORD_HASH__",
    hash
  );

  const sql = postgres(process.env.DATABASE_URL as string, {
    ssl: "require",
    max: 1,
  });
  try {
    await sql.begin(async (tx) => {
      await tx`SET LOCAL statement_timeout = '120s'`;
      await tx`SET LOCAL lock_timeout = '15s'`;
      await tx.unsafe(conteudo);
    });
    const [contagens] = await sql<
      { casas: number; lancamentos: number; divisoes: number }[]
    >`
      SELECT
        (SELECT count(*)::int FROM households WHERE id LIKE 'seed-%') AS casas,
        (SELECT count(*)::int FROM transactions WHERE id LIKE 'seed-%') AS lancamentos,
        (SELECT count(*)::int FROM transaction_splits WHERE id LIKE 'seed-%') AS divisoes
    `;
    console.log(
      `Seed de staging aplicado: ${contagens.casas} casas, ${contagens.lancamentos} lancamentos, ${contagens.divisoes} divisao(oes).`
    );
    console.log("Usuarios ficticios: ana@, bruno@ e caio@staging.exemplo.com");
  } finally {
    await sql.end();
  }
}

// So executa quando chamado direto (npm run seed:staging); importar o
// modulo nos testes nao roda nada.
const executadoDireto =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;
if (executadoDireto) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
