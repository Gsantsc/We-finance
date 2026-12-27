/** @type {import('next').NextConfig} */
const nextConfig = {
  // Troca de aba instantanea: o cliente reusa o shell da rota por alguns
  // segundos em vez de pedir de novo ao servidor. Os DADOS nao ficam
  // velhos: cada tela busca na API ao montar, como sempre.
  experimental: {
    staleTimes: { dynamic: 30, static: 180 },
  },
  // Rotas renomeadas na 1.1.0 (menus em linguagem do dia a dia). As
  // antigas redirecionam para as novas: link salvo e atalho do PWA
  // continuam funcionando.
  async redirects() {
    return [
      // /dashboard NAO redireciona mais: virou topico proprio de visoes
      // (antes era apelido antigo do Inicio e o redirect interceptava a
      // pagina nova, deixando o menu ativo sem sair do Inicio).
      { source: "/transacoes", destination: "/extrato", permanent: false },
      { source: "/contas-a-pagar", destination: "/a-pagar", permanent: false },
      { source: "/orcamentos", destination: "/limites", permanent: false },
      { source: "/entidades", destination: "/casa-e-pessoas", permanent: false },
      { source: "/regras", destination: "/categorias", permanent: false },
      { source: "/importar", destination: "/importar-extrato", permanent: false },
      { source: "/casa", destination: "/minha-casa", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        // PWA: sw.js e manifest nunca vem de cache HTTP, senao o app
        // instalado fica preso na versao antiga.
        source: "/sw.js",
        headers: [{ key: "Cache-Control", value: "no-store, no-cache, must-revalidate" }],
      },
      {
        source: "/manifest.webmanifest",
        headers: [{ key: "Cache-Control", value: "no-cache" }],
      },
      {
        source: "/:path*",
        headers: [
          // Forca HTTPS por 2 anos (inclui subdominios) apos a primeira visita.
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          // Navegador nao tenta adivinhar content-type de resposta.
          { key: "X-Content-Type-Options", value: "nosniff" },
          // App financeiro nunca deve rodar dentro de iframe (clickjacking).
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // Camera e microfone sao usados pela captura rapida (1.3.0):
          // liberados so para a propria origem. Geolocalizacao nao e usada.
          { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=()" },
          // CSP EM BLOQUEIO (SEG-06, lista de seguranca 2026-12-27):
          // saiu do report-only (2.1.0, Fatia 2) para
          // Content-Security-Policy valendo, e SEM 'unsafe-eval' -
          // nada no app usa eval/new Function (xlsx, tesseract e
          // recharts rodam sem; o worker do tesseract entra por blob:).
          // O report-uri continua: violacao nova aparece em
          // /api/csp-report mesmo com o bloqueio ligado.
          //
          // 'unsafe-inline' FICA em script-src/style-src por ora: o
          // Next injeta scripts inline de bootstrap em toda pagina e,
          // sem nonce por requisicao, tirar o unsafe-inline quebra o
          // app inteiro. Nonce exigiria gerar o valor no middleware
          // (proxy.ts, hoje ocupado pelo withAuth) e forcar render
          // dinamico em todas as rotas - troca registrada como passo
          // seguinte em docs/seguranca-fatia2.md, nao feita aqui para
          // nao quebrar login/PWA. O ganho desta fatia: bloqueio real
          // de origem externa + fim do eval.
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline'",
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
            ].join("; "),
          },
        ],
      },
    ];
  },
};

export default nextConfig;
