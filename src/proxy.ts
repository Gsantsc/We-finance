import { withAuth } from "next-auth/middleware";
import { NextResponse } from "next/server";

// withAuth({}) devolve a funcao de middleware sem executar o handler;
// withAuth() sem argumentos executaria handleMiddleware(undefined) na
// importacao (next-auth 4.24.15) e derrubaria toda rota protegida.
//
// SEG-13: rota /api sem login devolve 401 JSON, nao o redirect 307
// para a pagina de login (quem consome API - app instalado, scripts,
// o proprio fetch do front - precisa do status, nao de HTML de login).
// O truque: o `authorized` deixa /api passar sempre e o handler
// decide - sem token, 401 JSON no mesmo shape { code, message } das
// rotas; com token, segue. Pagina continua redirecionando (307) para
// /login, como sempre.
export default withAuth(
  function middleware(req) {
    if (req.nextUrl.pathname.startsWith("/api/") && !req.nextauth.token) {
      return NextResponse.json(
        { code: "NAO_AUTENTICADO", message: "Não autenticado" },
        { status: 401 }
      );
    }
    return NextResponse.next();
  },
  {
    callbacks: {
      authorized: ({ token, req }) =>
        req.nextUrl.pathname.startsWith("/api/") ? true : !!token,
    },
  }
);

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
    // checagem interna. A completude desta lista contra src/app/api/* e'
    // conferida pela matriz cross-household (tests/api/matriz-isolamento.test.ts):
    // rota de dados fora do matcher quebra o CI.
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
    "/api/visoes/:path*",
    "/api/regras/:path*",
    "/api/dividir/:path*",
    "/api/transferencias/:path*",
    "/api/extrato/:path*",
    // 2.1.0: cartoes e estornos (1.2.0) estavam fora do matcher - o
    // handler ja exigia casa, mas faltava a camada de borda.
    "/api/cartoes/:path*",
    "/api/estornos/:path*",
    "/api/reparo/:path*",
    // 2.2.0 Fatia 3a: Desfazer das exclusoes do dia a dia.
    "/api/exclusoes/:path*",
    // Paridade: cofrinho CDI persistido.
    "/api/cofrinho/:path*",
    "/api/sino/:path*",
    "/reparar/:path*",
  ],
};
