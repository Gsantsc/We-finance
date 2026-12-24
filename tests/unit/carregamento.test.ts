import { describe, expect, it } from "vitest";
import { estadoLista, ehPrimeiraCarga } from "@/lib/carregamento";

// F5a: estado vazio so depois da resposta; esqueleto na primeira carga;
// recarga mantem o conteudo (nunca volta para o esqueleto).
describe("estadoLista (F5a)", () => {
  it("primeira carga mostra esqueleto, mesmo com a lista ainda vazia", () => {
    expect(estadoLista(true, 0)).toBe("esqueleto");
  });

  it("primeira carga mostra esqueleto mesmo se algo ja veio parcial", () => {
    expect(estadoLista(true, 3)).toBe("esqueleto");
  });

  it("pos-resposta com zero itens mostra o vazio (com proximo passo)", () => {
    expect(estadoLista(false, 0)).toBe("vazio");
  });

  it("pos-resposta com itens mostra o conteudo", () => {
    expect(estadoLista(false, 2)).toBe("conteudo");
  });
});

describe("ehPrimeiraCarga (F5a)", () => {
  it("carregando sem nunca ter carregado e primeira carga", () => {
    expect(ehPrimeiraCarga(true, false)).toBe(true);
  });

  it("recarga depois de ja ter carregado nao e primeira carga", () => {
    expect(ehPrimeiraCarga(true, true)).toBe(false);
  });

  it("sem carregamento em andamento nao e primeira carga", () => {
    expect(ehPrimeiraCarga(false, false)).toBe(false);
    expect(ehPrimeiraCarga(false, true)).toBe(false);
  });
});
