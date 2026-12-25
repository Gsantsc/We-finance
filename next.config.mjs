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
          // CSP em modo REPORT-ONLY (2.1.0, Fatia 2): o navegador nao
          // bloqueia nada ainda, mas reporta cada violacao para
          // /api/csp-report. A promocao a bloqueio acontece depois do
          // periodo de observacao em staging com relatorio zerado
          // (passo a passo em docs/seguranca-fatia2.md).
          //
          // Diretivas pensadas para o app real: scripts/estilos proprios
          // (o Next injeta inline, dai unsafe-inline por ora - a
          // promocao troca por nonce via middleware), graficos e PDF
          // locais, camera/voz com blob:, PWA (worker/manifest da
          // propria origem) e connect-src https: para a consulta
          // opcional da NFC-e na SEFAZ a partir do QR code.
          {
            key: "Content-Security-Policy-Report-Only",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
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
