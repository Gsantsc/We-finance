import { withAuth } from "next-auth/middleware";
import type { NextRequestWithAuth } from "next-auth/middleware";
import { NextResponse } from "next/server";
import type { NextFetchEvent, NextRequest } from "next/server";
import { gerarNonce, montarCsp } from "@/lib/csp";

// SEG-06 (nonce na CSP): este proxy faz DUAS coisas por requisicao.
//
// 1. CSP com nonce (src/lib/csp.ts): gera o nonce, repassa a CSP nos
//    headers da request (e' assim que o Next aplica o nonce nos
//    scripts que ele injeta) e devolve a CSP no header da response.
//    script-src fica SEM 'unsafe-inline'. A CSP estatica saiu do
//    next.config.mjs para nao haver header duplicado/conflitante; os
//    demais headers de seguranca continuam la.
//
// 2. Autenticacao das rotas protegidas, como sempre foi: o withAuth
//    cuida delas (redirect 307 para /login; SEG-13: /api sem login
//    devolve 401 JSON). As rotas PUBLICAS do matcher (login, registrar,
//    termos etc.) passam direto, so com o nonce - elas tambem renderizam
//    pagina e precisam da CSP com nonce.
//
// Como o nonce e' por requisicao, pagina com nonce renderiza dinamica
// (nao da para pre-renderizar HTML estatico com um valor que muda a
// cada request) - e' o preco documentado do padrao oficial do Next.
//
// withAuth({}) devolve a funcao de middleware sem executar o handler;
// withAuth() sem argumentos executaria handleMiddleware(undefined) na
// importacao (next-auth 4.24.15) e derrubaria toda rota protegida.

// Prefixos das rotas protegidas: espelham as entradas do matcher que
// NAO sao publicas (telas da casa + /api de dados). Rota nova protegida
// entra no matcher E aqui; rota publica nova entra so no matcher.
const PREFIXOS_PROTEGIDOS = [
  "/dashboard",
  "/contas",
  "/transacoes",
  "/entidades",
  "/casa",
  "/orcamentos",
  "/metas",
  "/bens",
  "/contas-a-pagar",
  "/novo",
  "/importar",
  "/regras",
  "/trocar-senha",
  "/inicio",
  "/extrato",
  "/a-pagar",
  "/dividir",
  "/limites",
  "/casa-e-pessoas",
  "/categorias",
  "/importar-extrato",
  "/minha-casa",
  "/gerar-extrato",
  "/reparar",
  "/api/dashboard",
  "/api/membros",
  "/api/casa",
  "/api/entidades",
  "/api/contas",
  "/api/transacoes",
  "/api/categorias",
  "/api/sync",
  "/api/orcamentos",
  "/api/metas",
  "/api/bens",
  "/api/contas-a-pagar",
  "/api/relatorios",
  "/api/visoes",
  "/api/regras",
  "/api/dividir",
  "/api/transferencias",
  "/api/extrato",
  "/api/cartoes",
  "/api/estornos",
  "/api/reparo",
  "/api/exclusoes",
  "/api/cofrinho",
  "/api/sino",
];

function ehProtegida(pathname: string): boolean {
  return PREFIXOS_PROTEGIDOS.some(
    (prefixo) => pathname === prefixo || pathname.startsWith(`${prefixo}/`)
  );
}

// Segue a requisicao com o nonce: a CSP vai nos headers da REQUEST
// (para o Next aplicar o nonce nos scripts dele e para um componente
// poder ler o header x-nonce, se um dia precisar) e no header da
// RESPONSE (a politica que o navegador enforca).
function seguirComNonce(req: NextRequest): NextResponse {
  const nonce = gerarNonce();
  const csp = montarCsp(nonce);
  const headersDaRequest = new Headers(req.headers);
  headersDaRequest.set("x-nonce", nonce);
  headersDaRequest.set("Content-Security-Policy", csp);
  const resposta = NextResponse.next({ request: { headers: headersDaRequest } });
  resposta.headers.set("Content-Security-Policy", csp);
  return resposta;
}

const middlewareAutenticado = withAuth(
  function middleware(req) {
    // SEG-13: rota /api sem login devolve 401 JSON, nao o redirect 307
    // para a pagina de login (quem consome API - app instalado, scripts,
    // o proprio fetch do front - precisa do status, nao de HTML de login).
    if (req.nextUrl.pathname.startsWith("/api/") && !req.nextauth.token) {
      const nonce = gerarNonce();
      const resposta = NextResponse.json(
        { code: "NAO_AUTENTICADO", message: "Não autenticado" },
        { status: 401 }
      );
      resposta.headers.set("Content-Security-Policy", montarCsp(nonce));
      return resposta;
    }
    return seguirComNonce(req);
  },
  {
    callbacks: {
      // O `authorized` deixa /api passar sempre e o handler decide
      // (401 JSON); pagina sem token redireciona (307) para /login.
      authorized: ({ token, req }) =>
        req.nextUrl.pathname.startsWith("/api/") ? true : !!token,
    },
  }
);

export default function proxy(req: NextRequest, evento: NextFetchEvent) {
  if (ehProtegida(req.nextUrl.pathname)) {
    return middlewareAutenticado(req as NextRequestWithAuth, evento);
  }
  // Rota publica do matcher: so o nonce/CSP, sem checagem de login.
  return seguirComNonce(req);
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
    "/bens/:path*",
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
    "/api/bens/:path*",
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
    // Telas internas que estavam fora do matcher: entram SO pelo
    // nonce/CSP. A protecao delas continua sendo a checagem de sessao
    // na propria pagina, como era sem matcher - este item (SEG-06) nao
    // muda comportamento de autenticacao de nenhuma rota.
    "/recorrencias/:path*",
    "/vencimentos/:path*",
    // SEG-06: paginas publicas tambem precisam passar pelo proxy para
    // receber a CSP com nonce (sem ele, os scripts inline do Next
    // seriam bloqueados pela politica). Nao estao em
    // PREFIXOS_PROTEGIDOS: passam sem checagem de login.
    "/",
    "/login",
    "/registrar",
    "/esqueci-senha",
    "/redefinir-senha",
    "/privacidade",
    "/termos",
    "/versao-3-0",
  ],
};
