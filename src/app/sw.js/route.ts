// Service worker versionado por deploy: cada commit gera um sw.js
// diferente, entao o navegador/PWA detecta a atualizacao, limpa os
// caches antigos e assume sem apagar sessao nem dados (cookies e
// banco nao sao tocados). HTML/RSC/API nunca vem de cache.
export const dynamic = "force-dynamic";

export function GET() {
  const versao = (
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.VERCEL_DEPLOYMENT_ID ||
    "dev"
  ).slice(0, 12);
  const corpo = `
const CACHE = "we-finance-${versao}";
const OFFLINE = "/offline.html";
self.addEventListener("install", (evento) => {
  evento.waitUntil(caches.open(CACHE).then((c) => c.addAll([OFFLINE, "/icone-we-v2-192.png", "/favicon-we-v2.svg", "/apple-touch-icon-we-v2.png", "/manifest-we-v2.webmanifest", "/logo-we-fundo-escuro.svg"])).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (evento) => {
  evento.waitUntil(caches.keys().then((chaves) => Promise.all(chaves.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("message", (evento) => {
  if (evento.data && evento.data.tipo === "PULAR_ESPERA") self.skipWaiting();
});
self.addEventListener("fetch", (evento) => {
  const req = evento.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.searchParams.has("_rsc")) return;
  if (url.pathname.startsWith("/_next/static/")) {
    evento.respondWith(caches.match(req).then((achou) => achou || fetch(req).then((res) => {
      const copia = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copia));
      return res;
    })));
    return;
  }
  if (req.mode === "navigate") {
    evento.respondWith(fetch(req, { cache: "no-store" }).catch(() => caches.match(OFFLINE)));
    return;
  }
  evento.respondWith(fetch(req, { cache: "no-store" }).catch(() => caches.match(req).then((achou) => achou || caches.match(OFFLINE))));
});
`;
  return new Response(corpo, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "Service-Worker-Allowed": "/",
    },
  });
}
