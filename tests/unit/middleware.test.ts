import { describe, expect, it } from "vitest";
import { config } from "@/proxy";

describe("@smoke middleware matcher", () => {
  it("protege as rotas de API novas (orcamentos, metas, contas-a-pagar, relatorios)", () => {
    expect(config.matcher).toEqual(
      expect.arrayContaining([
        "/api/orcamentos/:path*",
        "/api/metas/:path*",
        "/api/contas-a-pagar/:path*",
        "/api/relatorios/:path*",
      ])
    );
  });

  it("protege as telas novas (orcamentos, metas, contas-a-pagar)", () => {
    expect(config.matcher).toEqual(
      expect.arrayContaining(["/orcamentos/:path*", "/metas/:path*", "/contas-a-pagar/:path*"])
    );
  });

  it("protege a tela e a rota do extrato em PDF (1.4.0)", () => {
    expect(config.matcher).toEqual(
      expect.arrayContaining(["/gerar-extrato/:path*", "/api/extrato/:path*"])
    );
  });

  it("protege cartoes e estornos (2.1.0: estavam fora do matcher)", () => {
    expect(config.matcher).toEqual(
      expect.arrayContaining(["/api/cartoes/:path*", "/api/estornos/:path*"])
    );
  });

  it("paginas publicas passam pelo proxy para receber a CSP com nonce (SEG-06)", () => {
    expect(config.matcher).toEqual(
      expect.arrayContaining([
        "/",
        "/login",
        "/registrar",
        "/esqueci-senha",
        "/redefinir-senha",
        "/privacidade",
        "/termos",
        "/versao-3-0",
      ])
    );
  });
});
