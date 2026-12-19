import { describe, expect, it } from "vitest";
// @ts-ignore - config em .mjs, sem tipos
import nextConfig from "../../next.config.mjs";

describe("headers de seguranca + CSP report-only", () => {
  it("entrega CSP em report-only com as diretivas do app", async () => {
    const regras = await nextConfig.headers!();
    const cabecalhos = regras[0].headers as { key: string; value: string }[];
    const porChave = new Map(cabecalhos.map((h) => [h.key, h.value]));

    const csp = porChave.get("Content-Security-Policy-Report-Only");
    expect(csp).toBeTruthy();
    // Ainda NAO e bloqueio: a promocao depende do relatorio zerado.
    expect(porChave.has("Content-Security-Policy")).toBe(false);

    for (const diretiva of [
      "default-src 'self'",
      "script-src 'self'",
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

  it("nao quebra a Permissions-Policy de camera/microfone", async () => {
    const regras = await nextConfig.headers!();
    const cabecalhos = regras[0].headers as { key: string; value: string }[];
    const porChave = new Map(cabecalhos.map((h) => [h.key, h.value]));
    expect(porChave.get("Permissions-Policy")).toBe(
      "camera=(self), microphone=(self), geolocation=()"
    );
    expect(porChave.get("Strict-Transport-Security")).toContain("max-age=63072000");
    expect(porChave.get("X-Content-Type-Options")).toBe("nosniff");
    expect(porChave.get("X-Frame-Options")).toBe("DENY");
  });
});
