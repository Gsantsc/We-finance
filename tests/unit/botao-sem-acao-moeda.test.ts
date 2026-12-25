import { describe, expect, it } from "vitest";
import { motivoSemAcao } from "@/lib/motivoSemAcao";
import {
  canonicoDosCentavos,
  centavosDoTextoCampo,
  formatarCentavosCampo,
  textoCampoMoeda,
} from "@/lib/dinheiro";
import { mensagemAcertoItem } from "@/lib/divisao";

describe("botao sem acao nunca fica mudo", () => {
  it("motivo especifico da tela vence", () => {
    expect(motivoSemAcao("Pagar fatura", "Ja paga ontem.")).toBe("Ja paga ontem.");
  });

  it("fatura ja paga, ja estornado e ja marcado explicam", () => {
    expect(motivoSemAcao("Pagar fatura")).toContain("já está paga");
    expect(motivoSemAcao("Estornar")).toContain("já foi estornada");
    expect(motivoSemAcao("Marcar pago")).toContain("já está marcado");
  });

  it("ocupado pede para aguardar e nao tocar de novo", () => {
    expect(motivoSemAcao("Salvando...")).toContain("já está em andamento");
    expect(motivoSemAcao("Pagando...")).toContain("Aguarde");
  });

  it("passo anterior faltando e nomeado", () => {
    expect(motivoSemAcao("Restaurar agora")).toContain("marque a caixa");
    expect(motivoSemAcao("Baixar PDF")).toContain("escolha acima");
    expect(motivoSemAcao("Nada novo para importar (tudo duplicado)")).toContain("já existem");
    expect(motivoSemAcao("Qualquer coisa")).toContain("indisponível agora");
    expect(motivoSemAcao("")).toContain("indisponível agora");
  });
});

describe("campo de valor na moeda escolhida, sem converter", () => {
  it("mascara anda pelos centavos ao digitar", () => {
    expect(centavosDoTextoCampo("R$ 0,01")).toBe(1);
    expect(centavosDoTextoCampo("R$ 0,12")).toBe(12);
    expect(centavosDoTextoCampo("R$ 1,234")).toBe(1234);
    expect(centavosDoTextoCampo("")).toBeNull();
    expect(canonicoDosCentavos(1234)).toBe("12.34");
    expect(canonicoDosCentavos(null)).toBe("");
  });

  it("colar formatado cai no mesmo valor em qualquer grafia", () => {
    expect(centavosDoTextoCampo("1.500,50")).toBe(150050);
    expect(centavosDoTextoCampo("$1,500.50")).toBe(150050);
    expect(centavosDoTextoCampo("1500.50")).toBe(150050);
  });

  it("exibe simbolo e formato da moeda escolhida com o mesmo numero", () => {
    expect(formatarCentavosCampo(150050, "BRL", "pt-BR")).toContain("1.500,50");
    expect(formatarCentavosCampo(150050, "USD", "en-US")).toContain("1,500.50");
    expect(formatarCentavosCampo(150050, "EUR", "es-ES")).toContain("1500,50");
  });

  it("valor canonico do estado abre formatado, inclusive com virgula", () => {
    // textoCampoMoeda usa a moeda do aparelho (BRL no teste).
    expect(textoCampoMoeda("4145.56")).toContain("4.145,56");
    expect(textoCampoMoeda("4145,56")).toContain("4.145,56");
    expect(textoCampoMoeda("34010")).toContain("34.010,00");
    expect(textoCampoMoeda("")).toBe("");
  });

  it("negativo so quando o campo permite (saldo)", () => {
    expect(centavosDoTextoCampo("-R$ 20,00", true)).toBe(-2000);
    expect(centavosDoTextoCampo("-R$ 20,00")).toBe(2000);
    expect(formatarCentavosCampo(-2000, "BRL", "pt-BR")).toContain("20,00");
  });

  it("mensagem de acerto sai na moeda escolhida sem converter", () => {
    const msg = mensagemAcertoItem(
      {
        id: "1",
        pessoa: "Ana",
        descricao: "Mercado",
        data: "2026-12-20",
        totalCents: 150050,
        parteCents: 75025,
        status: "pendente",
        direcao: "a_receber",
      },
      { moeda: "USD", idioma: "en-US" }
    );
    expect(msg).toContain("1,500.50");
    expect(msg).toContain("750.25");
  });
});
