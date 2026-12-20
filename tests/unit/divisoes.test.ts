import { describe, expect, it } from "vitest";
import {
  casaPresente,
  divisaoPadraoFixa,
  normalizarNomeDivisao,
  oQueFaltaDivisoesPadrao,
  pessoalPresente,
  type DivisaoResumo,
} from "@/lib/divisoes";

// Divisoes padrao (2.2.0 Fatia 6): as regras puras de "ja existe?"
// que impedem duplicar Casa/Pessoal e escolhem o padrao da fixa.

const div = (name: string, type: string, ownerId: string | null = null): DivisaoResumo => ({
  id: `id-${name}-${ownerId ?? "casa"}`,
  name,
  type,
  ownerId,
});

describe("normalizarNomeDivisao", () => {
  it("ignora acento, caixa e espacos", () => {
    expect(normalizarNomeDivisao("  CASA ")).toBe("casa");
    expect(normalizarNomeDivisao("Família   Exemplo")).toBe("familia exemplo");
    expect(normalizarNomeDivisao("Pessoal")).toBe("pessoal");
  });
});

describe("casaPresente", () => {
  it("casa vazia nao tem Casa", () => {
    expect(casaPresente([])).toBe(false);
  });

  it("reconhece a Casa pelo nome, em qualquer caixa", () => {
    expect(casaPresente([div("casa", "CASA")])).toBe(true);
  });

  it("reconhece a Casa renomeada pelo tipo sem dono", () => {
    expect(casaPresente([div("Nosso lar", "CASA")])).toBe(true);
  });

  it("a divisao de exemplo nao conta como Casa (D-F6c)", () => {
    expect(casaPresente([div("Família Exemplo", "CASA")])).toBe(false);
  });

  it("divisao pessoal nao e a Casa", () => {
    expect(casaPresente([div("Pessoal", "PESSOAL", "u1")])).toBe(false);
  });
});

describe("pessoalPresente", () => {
  it("a Pessoal e de cada pessoa: a do outro nao conta", () => {
    const divisoes = [div("Casa", "CASA"), div("Pessoal", "PESSOAL", "u1")];
    expect(pessoalPresente(divisoes, "u1")).toBe(true);
    expect(pessoalPresente(divisoes, "u2")).toBe(false);
  });

  it("renomear a Pessoal nao faz criar outra", () => {
    expect(pessoalPresente([div("Meu bolso", "PESSOAL", "u1")], "u1")).toBe(true);
  });

  it("divisao PJ da pessoa nao e a Pessoal", () => {
    expect(pessoalPresente([div("Empresa", "PJ", "u1")], "u1")).toBe(false);
  });
});

describe("oQueFaltaDivisoesPadrao", () => {
  it("casa nova (sem divisoes): falta tudo", () => {
    expect(oQueFaltaDivisoesPadrao([], "u1")).toEqual({ casa: true, pessoal: true });
  });

  it("casa do Clayton (so a de exemplo): falta tudo", () => {
    expect(oQueFaltaDivisoesPadrao([div("Família Exemplo", "CASA")], "u1")).toEqual({
      casa: true,
      pessoal: true,
    });
  });

  it("casa completa: nao falta nada (idempotente)", () => {
    const divisoes = [div("Casa", "CASA"), div("Pessoal", "PESSOAL", "u1")];
    expect(oQueFaltaDivisoesPadrao(divisoes, "u1")).toEqual({ casa: false, pessoal: false });
  });

  it("parceiro sem Pessoal: falta so a dele", () => {
    const divisoes = [div("Casa", "CASA"), div("Pessoal", "PESSOAL", "u1")];
    expect(oQueFaltaDivisoesPadrao(divisoes, "u2")).toEqual({ casa: false, pessoal: true });
  });
});

describe("divisaoPadraoFixa", () => {
  it("sem divisoes devolve null (a tela oferece criar)", () => {
    expect(divisaoPadraoFixa([])).toBeNull();
  });

  it("a fixa pela frase cai na Casa, nao na primeira da lista", () => {
    const pessoal = div("Pessoal", "PESSOAL", "u1");
    const casa = div("Casa", "CASA");
    expect(divisaoPadraoFixa([pessoal, casa])?.id).toBe(casa.id);
  });

  it("Casa renomeada continua sendo o padrao", () => {
    const renomeada = div("Nosso lar", "CASA");
    expect(divisaoPadraoFixa([div("Pessoal", "PESSOAL", "u1"), renomeada])?.id).toBe(renomeada.id);
  });

  it("sem Casa, cai na primeira divisao (nunca trava)", () => {
    const pessoal = div("Pessoal", "PESSOAL", "u1");
    expect(divisaoPadraoFixa([pessoal])?.id).toBe(pessoal.id);
  });
});
