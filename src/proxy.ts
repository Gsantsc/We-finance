import { withAuth } from "next-auth/middleware";
import type { NextRequest, NextResponse } from "next/server";

// withAuth() so e chamado por requisicao: chamar no topo do modulo faz o
// next-auth executar o handler na importacao (rejeicao nao tratada no CI).
export default function proxy(req: NextRequest) {
  const auth = withAuth() as unknown as (
    r: NextRequest
  ) => Promise<NextResponse>;
  return auth(req);
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/contas/:path*",
    "/transacoes/:path*",
    "/entidades/:path*",
    "/casa/:path*",
    "/orcamentos/:path*",
    "/metas/:path*",
    "/contas-a-pagar/:path*",
    "/novo/:path*",
    "/importar/:path*",
    "/regras/:path*",
    "/trocar-senha/:path*",
    // Rotas novas da 1.1.0 (as antigas redirecionam para ca).
    "/inicio/:path*",
    "/extrato/:path*",
    "/a-pagar/:path*",
    "/dividir/:path*",
    "/limites/:path*",
    "/casa-e-pessoas/:path*",
    "/categorias/:path*",
    "/importar-extrato/:path*",
    "/minha-casa/:path*",
    // Rota nova da 1.4.0.
    "/gerar-extrato/:path*",
    // Toda rota /api que le dado da casa entra aqui. O requireHousehold() do
    // handler ja barra sozinho, mas deixar a rota fora do matcher tira a camada
    // de fora e faz uma rota nova nascer desprotegida se alguem esquecer a
    // checagem interna.
    "/api/dashboard/:path*",
    "/api/membros/:path*",
    "/api/casa/:path*",
    "/api/entidades/:path*",
    "/api/contas/:path*",
    "/api/transacoes/:path*",
    "/api/categorias/:path*",
    "/api/sync/:path*",
    "/api/orcamentos/:path*",
    "/api/metas/:path*",
    "/api/contas-a-pagar/:path*",
    "/api/relatorios/:path*",
    "/api/regras/:path*",
    "/api/dividir/:path*",
    "/api/transferencias/:path*",
    "/api/extrato/:path*",
  ],
};
