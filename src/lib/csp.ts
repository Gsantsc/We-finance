// SEG-06 (lista de seguranca 2026-12-27): CSP com nonce por requisicao.
//
// Ate aqui a Content-Security-Policy era estatica no next.config.mjs e
// precisava de 'unsafe-inline' em script-src, porque o Next injeta
// scripts inline de bootstrap em toda pagina e, sem nonce, bloquear
// inline quebra o app inteiro. Agora quem monta a CSP e' o proxy
// (src/proxy.ts), a cada requisicao:
//
//   1. gera um nonce aleatorio (UUID em base64);
//   2. monta a CSP com script-src 'self' 'nonce-<valor>'
//      'strict-dynamic' - SEM 'unsafe-inline';
//   3. repassa a CSP (e o x-nonce) nos headers da REQUEST via
//      NextResponse.next({ request: { headers } }): e' assim que o
//      Next reconhece o nonce e o aplica nos scripts que ele mesmo
//      injeta (bootstrap, chunks, RSC) - padrao oficial do Next para
//      app router;
//   4. devolve a mesma CSP no header da RESPONSE.
//
// 'strict-dynamic': navegadores atuais passam a confiar nos scripts
// carregados por um script com nonce (e ignoram a lista de origens de
// script-src); o 'self' continua valendo para navegador sem suporte a
// strict-dynamic. Nenhum script externo existe no app, entao nada muda
// para recharts/xlsx/tesseract (workers seguem por blob:, liberado em
// worker-src).
//
// RESIDUO DELIBERADO: style-src mantem 'unsafe-inline'. O Next/Tailwind
// e varios componentes aplicam style inline (atributo style e <style>
// gerados na renderizacao); nonce em estilo exigiria repassar o nonce
// para cada elemento, o que o Next nao faz automaticamente, e tirar o
// unsafe-inline de estilo quebra o visual. Risco de CSS injection e'
// muito menor que o de script; fica registrado como passo futuro.
//
// DEV: em desenvolvimento o Next precisa de 'unsafe-eval' para o HMR/
// React Refresh; ele entra SO com NODE_ENV=development. Em producao,
// nunca.

export function gerarNonce(): string {
  return Buffer.from(crypto.randomUUID()).toString("base64");
}

export function montarCsp(nonce: string): string {
  const scriptSrc = [
    "'self'",
    `'nonce-${nonce}'`,
    "'strict-dynamic'",
    ...(process.env.NODE_ENV === "development" ? ["'unsafe-eval'"] : []),
  ].join(" ");

  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' https:",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "report-uri /api/csp-report",
  ].join("; ");
}
