import { describe, expect, it } from "vitest";
import { fatiaSugeridaPorNome } from "@/lib/repo";

describe("fatia do painel sugerida na criacao da categoria", () => {
  it("reproduz a regra antiga por nome (com e sem acento)", () => {
    expect(fatiaSugeridaPorNome("Salário")).toBe("SALARIO");
    expect(fatiaSugeridaPorNome("Salario")).toBe("SALARIO");
    expect(fatiaSugeridaPorNome("Vale alimentação")).toBe("VA");
    expect(fatiaSugeridaPorNome("Vale refeição")).toBe("VR");
    expect(fatiaSugeridaPorNome("Investimentos")).toBe("INVESTIMENTO");
    expect(fatiaSugeridaPorNome("Investimento")).toBe("INVESTIMENTO");
  });

  it("nomes comuns nao ganham fatia", () => {
    expect(fatiaSugeridaPorNome("Mercado")).toBeNull();
    expect(fatiaSugeridaPorNome("Receita PJ")).toBeNull();
    expect(fatiaSugeridaPorNome("Freelance")).toBeNull();
  });
});
