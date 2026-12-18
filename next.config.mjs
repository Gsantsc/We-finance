/** @type {import('next').NextConfig} */
const nextConfig = {
  // Rotas renomeadas na 1.1.0 (menus em linguagem do dia a dia). As
  // antigas redirecionam para as novas: link salvo e atalho do PWA
  // continuam funcionando.
  async redirects() {
    return [
      { source: "/dashboard", destination: "/inicio", permanent: false },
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
        ],
      },
    ];
  },
};

export default nextConfig;
