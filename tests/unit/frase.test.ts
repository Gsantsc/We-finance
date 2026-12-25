import { describe, it, expect } from "vitest";
import {
  interpretarFrase,
  numeroPorExtenso,
  previaParcelasFrase,
  type ContextoFrase,
} from "@/lib/frase";

const ctx: ContextoFrase = {
  hoje: "2026-12-18",
  contas: [
    { id: "c1", name: "PagBank", type: "CORRENTE" },
    { id: "c2", name: "Cartão Nubank", type: "CARTAO" },
    { id: "c3", name: "Mercado Pago", type: "CORRENTE" },
    { id: "c4", name: "Reserva CDI", type: "INVESTIMENTO" },
  ],
  categorias: [
    { id: "k1", name: "Alimentação" },
    { id: "k2", name: "Transporte" },
    { id: "k3", name: "Salário", isIncome: true },
    { id: "k4", name: "Moradia" },
  ],
};

describe("interpretarFrase — gasto simples", () => {
  it("lê valor, descrição e data relativa", () => {
    const f = interpretarFrase("pastel 13,50 ontem", ctx);
    expect(f.tipo).toBe("gasto");
    expect(f.valorCents).toBe(1350);
    expect(f.data).toBe("2026-12-17");
    expect(f.descricao.toLowerCase()).toContain("pastel");
    expect(f.categoryId).toBe("k1");
  });

  it("lê valor com milhar e R$", () => {
    const f = interpretarFrase("mercado R$ 1.500,50 hoje", ctx);
    expect(f.valorCents).toBe(150050);
    expect(f.data).toBe("2026-12-18");
  });

  it("sem valor, pede o valor em vez de chutar", () => {
    const f = interpretarFrase("pastel ontem", ctx);
    expect(f.valorCents).toBeNull();
    expect(f.faltando).toContain("valor");
  });

  it("valor por extenso", () => {
    const f = interpretarFrase("lanche treze reais e cinquenta centavos", ctx);
    expect(f.valorCents).toBe(1350);
  });

  it("data dd/mm e dia do mês", () => {
    expect(interpretarFrase("uber 20 dia 5", ctx).data).toBe("2026-12-05");
    expect(interpretarFrase("uber 20 05/11", ctx).data).toBe("2026-11-05");
    expect(interpretarFrase("uber 20 anteontem", ctx).data).toBe("2026-12-16");
  });
});

describe("interpretarFrase — conta e cartão", () => {
  it("'no cartão' escolhe o cartão cadastrado", () => {
    const f = interpretarFrase("pastel 13,50 ontem no cartão dividido com Ana", ctx);
    expect(f.accountId).toBe("c2");
  });

  it("nome da conta citado vence", () => {
    const f = interpretarFrase("mercado 200 no PagBank", ctx);
    expect(f.accountId).toBe("c1");
  });

  it("sem pista de conta, marca como faltando", () => {
    const f = interpretarFrase("pastel 13,50", ctx);
    expect(f.accountId).toBeNull();
    expect(f.faltando).toContain("conta");
  });
});

describe("interpretarFrase — divisão", () => {
  it("dividido com uma pessoa (metade automática)", () => {
    const f = interpretarFrase("pastel 13,50 ontem no cartão dividido com Ana", ctx);
    expect(f.participantes).toEqual([{ nome: "Ana", valorCents: null }]);
  });

  it("dividido com duas pessoas", () => {
    const f = interpretarFrase("pizza 90 dividido com Ana e Bruno", ctx);
    expect(f.participantes.map((p) => p.nome)).toEqual(["Ana", "Bruno"]);
  });

  it("parte fixa combinada", () => {
    const f = interpretarFrase("pizza 90 dividido com Ana, Ana paga 20", ctx);
    expect(f.participantes[0].valorCents).toBe(2000);
  });
});

describe("interpretarFrase — parcelas", () => {
  it("'em 3x' lê o valor como total (split)", () => {
    const f = interpretarFrase("tv 300 em 2x dividido com Ana", ctx);
    expect(f.parcelas).toBe(2);
    expect(f.modoParcelas).toBe("split");
    expect(f.valorCents).toBe(30000);
    expect(previaParcelasFrase(f)).toEqual([15000, 15000]);
  });

  it("'3x de 100' lê o valor como cada parcela (fixed)", () => {
    const f = interpretarFrase("celular em 3x de 100 no cartão", ctx);
    expect(f.parcelas).toBe(3);
    expect(f.modoParcelas).toBe("fixed");
    expect(f.valorCents).toBe(10000);
    expect(previaParcelasFrase(f)).toEqual([10000, 10000, 10000]);
  });

  it("resto da divisão vai nas primeiras parcelas", () => {
    const f = interpretarFrase("curso 100 em 3x", ctx);
    expect(previaParcelasFrase(f)).toEqual([3334, 3333, 3333]);
  });
});

describe("interpretarFrase — receita, transferência e conta fixa", () => {
  it("receita com 'recebi'", () => {
    const f = interpretarFrase("recebi 5000 de salário hoje", ctx);
    expect(f.tipo).toBe("receita");
    expect(f.valorCents).toBe(500000);
    expect(f.categoryId).toBe("k3");
  });

  it("transferência entre contas citadas", () => {
    const f = interpretarFrase("transferi 200 do PagBank para a Reserva CDI", ctx);
    expect(f.tipo).toBe("transferencia");
    expect(f.accountId).toBe("c1");
    expect(f.toAccountId).toBe("c4");
    expect(f.valorCents).toBe(20000);
  });

  it("conta fixa com vencimento", () => {
    const f = interpretarFrase("aluguel 1500 todo mês vence dia 10", ctx);
    expect(f.tipo).toBe("conta_fixa");
    expect(f.diaVencimento).toBe(10);
    expect(f.valorCents).toBe(150000);
  });

  it("assinatura mensal sem dia pede o vencimento", () => {
    const f = interpretarFrase("assinatura do streaming 39,90 mensal", ctx);
    expect(f.tipo).toBe("conta_fixa");
    expect(f.faltando).toContain("dia do vencimento");
  });
});

describe("numeroPorExtenso", () => {
  it("lê unidades, dezenas, centenas e mil", () => {
    expect(numeroPorExtenso("treze")).toBe(13);
    expect(numeroPorExtenso("cinquenta")).toBe(50);
    expect(numeroPorExtenso("duzentos e cinquenta")).toBe(250);
    expect(numeroPorExtenso("mil e duzentos")).toBe(1200);
    expect(numeroPorExtenso("banana")).toBeNull();
  });
});
