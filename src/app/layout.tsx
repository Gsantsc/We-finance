import type { Metadata, Viewport } from "next";
import { Instrument_Serif, Hanken_Grotesk } from "next/font/google";
import "./globals.css";
import Providers from "./providers";
import RegistrarSW from "@/components/RegistrarSW";
import AvisoSemAcao from "@/components/AvisoSemAcao";

// Serifa editorial: assina a marca e veste os numeros (dinheiro como manchete).
const serif = Instrument_Serif({
  weight: "400",
  style: ["normal", "italic"],
  subsets: ["latin"],
  variable: "--font-serif",
  display: "swap",
});

// Grotesca humanista: todo o resto da interface.
const sans = Hanken_Grotesk({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

// Splash do app instalado no iPhone/iPad: o "We" dourado sobre o
// verde-pinho, um arquivo por tamanho de tela (public/splash, gerados por
// `npm run icones`). No Android o splash sai do manifest (icone + fundo).
const SPLASH_IOS: { arquivo: string; largura: number; altura: number; dpr: number }[] = [
  { arquivo: "splash-1290x2796.png", largura: 430, altura: 932, dpr: 3 },
  { arquivo: "splash-1179x2556.png", largura: 393, altura: 852, dpr: 3 },
  { arquivo: "splash-1284x2778.png", largura: 428, altura: 926, dpr: 3 },
  { arquivo: "splash-1170x2532.png", largura: 390, altura: 844, dpr: 3 },
  { arquivo: "splash-1242x2688.png", largura: 414, altura: 896, dpr: 3 },
  { arquivo: "splash-1125x2436.png", largura: 375, altura: 812, dpr: 3 },
  { arquivo: "splash-828x1792.png", largura: 414, altura: 896, dpr: 2 },
  { arquivo: "splash-750x1334.png", largura: 375, altura: 667, dpr: 2 },
  { arquivo: "splash-640x1136.png", largura: 320, altura: 568, dpr: 2 },
  { arquivo: "splash-1536x2048.png", largura: 768, altura: 1024, dpr: 2 },
  { arquivo: "splash-1668x2388.png", largura: 834, altura: 1194, dpr: 2 },
  { arquivo: "splash-2048x2732.png", largura: 1024, altura: 1366, dpr: 2 },
];

export const metadata: Metadata = {
  // SEG-02: sem dominio fixo de terceiro no codigo - o fallback antigo
  // apontava para o clone de teste. A base real vem do NEXTAUTH_URL do
  // ambiente (Vercel), normalizada como em lib/email.ts (aceita valor
  // sem protocolo); sem ele, localhost. Conferir o NEXTAUTH_URL em
  // producao e' acao de painel (Vercel), nao de codigo.
  metadataBase: new URL(
    (() => {
      const bruto = (process.env.NEXTAUTH_URL ?? "http://localhost:3000").trim().replace(/\/+$/, "");
      if (/^https?:\/\//i.test(bruto)) return bruto;
      return `${bruto.startsWith("localhost") || bruto.startsWith("127.0.0.1") ? "http" : "https"}://${bruto}`;
    })()
  ),
  title: "We Finance",
  description: "As finanças da casa, do casal e de cada um - no mesmo lugar.",
  manifest: "/manifest-we-v2.webmanifest",
  applicationName: "We Finance",
  icons: {
    icon: [
      { url: "/favicon-we-v2.svg", type: "image/svg+xml" },
      { url: "/favicon-we-v2-32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-we-v2-16.png", sizes: "16x16", type: "image/png" },
      { url: "/icone-we-v2-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icone-we-v2-512.png", sizes: "512x512", type: "image/png" },
    ],
    shortcut: "/favicon-we-v2.ico",
    apple: [{ url: "/apple-touch-icon-we-v2.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    title: "We Finance",
    description: "As finanças da casa, do casal e de cada um - no mesmo lugar.",
    type: "website",
    images: [
      {
        url: "/logo-we-simbolo-escuro.png",
        width: 1024,
        height: 1024,
        alt: "We Finance",
      },
    ],
  },
  twitter: {
    card: "summary",
    title: "We Finance",
    description: "As finanças da casa, do casal e de cada um - no mesmo lugar.",
    images: ["/logo-we-simbolo-escuro.png"],
  },
  appleWebApp: {
    // "default": barra de status com texto escuro legivel sobre o marfim do app
    // (o header verde fica logo abaixo). Evita texto branco invisivel.
    capable: true,
    title: "We Finance",
    statusBarStyle: "default",
    startupImage: SPLASH_IOS.map(({ arquivo, largura, altura, dpr }) => ({
      url: `/splash/${arquivo}`,
      media:
        `(device-width: ${largura}px) and (device-height: ${altura}px) ` +
        `and (-webkit-device-pixel-ratio: ${dpr}) and (orientation: portrait)`,
    })),
  },
  formatDetection: { telephone: false },
  other: {
    "apple-mobile-web-app-capable": "yes",
  },
};

// SEG-06: a CSP usa nonce por requisicao (src/proxy.ts +
// src/lib/csp.ts). Pagina pre-renderizada estatica sairia do cache
// com os scripts SEM o nonce daquela requisicao e seria bloqueada
// pela propria politica; render dinamico em todas as rotas e' o
// preco documentado do padrao de nonce do Next. Os dados ja eram
// buscados na API a cada visita, entao nada muda para quem usa.
export const dynamic = "force-dynamic";

export const viewport: Viewport = {
  themeColor: "#1C3A31",
  width: "device-width",
  initialScale: 1,
  // Sem maximumScale/userScalable: pinca de zoom livre (acessibilidade).
  // O zoom acidental de toque duplo some via touch-action no CSS.
  viewportFit: "cover",
  // Teclado aberto encolhe a area visivel (dvh) em vez de cobrir o
  // formulario/folha; no iOS a folha acompanha o visualViewport.
  interactiveWidget: "resizes-content",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className={`${serif.variable} ${sans.variable}`}>
      <body className="min-h-dvh bg-ivory text-ink antialiased">
        <Providers>{children}</Providers>
        <RegistrarSW />
        <AvisoSemAcao />
      </body>
    </html>
  );
}
