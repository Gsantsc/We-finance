import { describe, expect, it } from "vitest";
// @ts-ignore - config em .mjs, sem tipos
import nextConfig from "../../next.config.mjs";
import { gerarNonce, montarCsp } from "@/lib/csp";

describe("headers de seguranca estaticos (next.config)", () => {
  it("nao entrega mais CSP estatica: ela e' dinamica, com nonce, no proxy (SEG-06)", async () => {
    const regras = await nextConfig.headers!();
    const cabecalhos = regras.find((r: {source:string}) => r.source === "/:path*")!.headers as { key: string; value: string }[];
    const porChave = new Map(cabecalhos.map((h) => [h.key, h.value]));
    // CSP estatica aqui duplicaria/conflitaria com a do proxy.
    expect(porChave.has("Content-Security-Policy")).toBe(false);
    expect(porChave.has("Content-Security-Policy-Report-Only")).toBe(false);
  });

  it("nao quebra a Permissions-Policy de camera/microfone", async () => {
    const regras = await nextConfig.headers!();
    const cabecalhos = regras.find((r: {source:string}) => r.source === "/:path*")!.headers as { key: string; value: string }[];
    const porChave = new Map(cabecalhos.map((h) => [h.key, h.value]));
    expect(porChave.get("Permissions-Policy")).toBe(
      "camera=(self), microphone=(self), geolocation=()"
    );
    expect(porChave.get("Strict-Transport-Security")).toContain("max-age=63072000");
    expect(porChave.get("X-Content-Type-Options")).toBe("nosniff");
    expect(porChave.get("X-Frame-Options")).toBe("DENY");
  });
});

describe("CSP com nonce por requisicao (SEG-06, src/lib/csp.ts)", () => {
  it("script-src sem unsafe-inline, com o nonce e strict-dynamic", () => {
    const nonce = gerarNonce();
    const csp = montarCsp(nonce);
    const scriptSrc = csp.split("; ").find((d) => d.startsWith("script-src"))!;
    expect(scriptSrc).toContain(`'nonce-${nonce}'`);
    expect(scriptSrc).toContain("'strict-dynamic'");
    expect(scriptSrc).toContain("'self'");
    expect(scriptSrc).not.toContain("unsafe-inline");
    // unsafe-eval FORA em producao/teste: nada no app usa eval/new Function.
    expect(csp).not.toContain("unsafe-eval");
  });

  it("mantem as demais diretivas do app e o report-uri", () => {
    const csp = montarCsp(gerarNonce());
    for (const diretiva of [
      "default-src 'self'",
      "style-src 'self'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "media-src 'self' blob:", // camera/voz da captura rapida
      "worker-src 'self' blob:", // PWA
      "manifest-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "report-uri /api/csp-report",
    ]) {
      expect(csp).toContain(diretiva);
    }
  });

  it("style-src mantem unsafe-inline (residuo documentado do SEG-06)", () => {
    // O Next nao aplica nonce em <style>/atributo style automaticamente;
    // tirar o unsafe-inline de estilo quebra o visual. Ver src/lib/csp.ts.
    const csp = montarCsp(gerarNonce());
    const styleSrc = csp.split("; ").find((d) => d.startsWith("style-src"))!;
    expect(styleSrc).toContain("'unsafe-inline'");
  });

  it("nonce e' unico por chamada e em base64", () => {
    const a = gerarNonce();
    const b = gerarNonce();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
  });
});

describe("PWA nao fica preso em versao antiga", () => {
  it("sw.js e manifest sem cache HTTP", async () => {
    const regras = await nextConfig.headers!();
    const sw = regras.find((r: {source:string}) => r.source === "/sw.js");
    const mf = regras.find((r: {source:string}) => r.source === "/manifest.webmanifest");
    expect(sw?.headers[0].value).toContain("no-store");
    expect(mf?.headers[0].value).toContain("no-cache");
  });
});
