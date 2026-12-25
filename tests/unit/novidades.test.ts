import { describe, expect, it } from "vitest";
import {
  NOVIDADES_3_0,
  VERSAO_ATUAL,
  novidadesNaoLidas,
} from "@/lib/novidades";

describe("novidades da versão 3.0", () => {
  it("versão atual é 3.0.0 com a lista completa de melhorias", () => {
    expect(VERSAO_ATUAL).toBe("3.0.0");
    expect(NOVIDADES_3_0.length).toBeGreaterThanOrEqual(15);
    const titulos = NOVIDADES_3_0.map((n) => n.titulo).join(" | ");
    expect(titulos).toContain("Start de controle");
    expect(titulos).toContain("WhatsApp");
    expect(titulos).toContain("Cofrinho CDI");
  });

  it("não lida até marcar a versão atual", () => {
    expect(novidadesNaoLidas(null)).toBe(true);
    expect(novidadesNaoLidas("2.2.0")).toBe(true);
    expect(novidadesNaoLidas("3.0.0")).toBe(false);
  });
});
