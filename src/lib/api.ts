// Helpers compartilhados pelas rotas de API.
//
// - requireSession: o middleware ja barra quem nao esta logado, mas as rotas
//   conferem de novo (se alguem mexer no matcher, a API nao fica aberta).
// - readJson / validate: todo corpo passa por um schema zod antes de chegar
//   no banco, para nao gravar valor quebrado (amount NaN, tipo inexistente...).
// - handle: converte erro em resposta JSON com status, em vez de estourar 500.

import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import type { ZodSchema } from "zod";
import { authOptions } from "./auth";
import { ApiError, corpoDeErro } from "./errors";

export { ApiError };

export async function requireSession() {
  const session = await getServerSession(authOptions);
  if (!session?.user) throw new ApiError("Não autenticado", 401);
  return session;
}

// Igual a requireSession, mas tambem resolve o household do usuario e barra
// quem ainda nao definiu a propria senha (deve definir antes de mexer nos dados).
export async function requireHousehold() {
  const session = await requireSession();
  if (session.user.mustChangePassword) {
    throw new ApiError("Defina sua senha antes de continuar.", 403);
  }
  // Casa apagada (2.2.0 Fatia 3a): o callback JWT ja resolveu a casa
  // como inexistente e marcou casaApagada - aqui vira 404 em tudo. O
  // caminho de volta e POST /api/casa/restaurar, que nao passa aqui.
  if (session.user.casaApagada) {
    throw new ApiError("Casa não encontrada", 404);
  }
  const householdId = session.user.householdId;
  if (!householdId) throw new ApiError("Usuário sem casa associada.", 403);
  // SEG-05: quem entrou pelo convite so ve os dados da casa depois que
  // o dono aprova a entrada. O vinculo existe (senao nem sessao tinha),
  // mas aprovado_em fica NULL ate a aprovacao. Import dinamico para nao
  // criar ciclo api <-> repo (repo importa ApiError de errors, nao de
  // api, mas auth.ts ja liga os dois lados).
  try {
    const { membroAprovadoNaCasa } = await import("./repo");
    if (!(await membroAprovadoNaCasa(householdId, session.user.id))) {
      throw new ApiError(
        "Sua entrada nesta casa está aguardando a aprovação de quem te convidou.",
        403,
        "AGUARDANDO_APROVACAO"
      );
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    // Banco pre-0048 (sem a coluna): nao trava ninguem no deploy.
  }
  return { session, householdId };
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new ApiError("Corpo inválido: era esperado um JSON.");
  }
}

export function validate<T>(schema: ZodSchema<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;

  const detalhe = parsed.error.issues
    .map((i) => `${i.path.join(".") || "corpo"}: ${i.message}`)
    .join("; ");
  throw new ApiError(`Dados invalidos - ${detalhe}`, 400, "VALIDACAO");
}

// Ponto unico de saida das rotas: sucesso vira JSON, erro vira { code, message }
// com o status certo. Nada alem disso chega ao cliente - stack e mensagem crua
// de erro inesperado ficam so no log do servidor.
export async function handle(fn: () => Promise<unknown> | unknown) {
  try {
    return NextResponse.json(await fn());
  } catch (err) {
    const { body, status } = corpoDeErro(err);
    if (status >= 500) console.error("[api] erro não tratado:", err);
    return NextResponse.json(body, { status });
  }
}
