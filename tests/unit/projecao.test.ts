import { describe, expect, it } from "vitest";
import { agruparProjecaoPorMes, mesDaFixaNoMes, mesDoCompromisso } from "@/lib/projecao";
import { montarFaturas, type ConfigCartao } from "@/lib/cartao";

// NOVO-09: a projecao do cartao cai no mes do VENCIMENTO da fatura -
// o mesmo mes em que Contas a pagar lista a fatura e em que o
// dinheiro sai. Antes agrupava pelo mes da compra e o mes seguinte
// nao batia entre as telas.

// Fecha dia 10, vence dia 17.
const cfg: ConfigCartao = { limiteCents: null, diaFechamento: 10, diaVencimento: 17 };
// Fecha dia 25, vence dia 5 do mes seguinte.
const cfg25: ConfigCartao = { limiteCents: null, diaFechamento: 25, diaVencimento: 5 };

describe("mesDoCompromisso", () => {
  it("cartao: compra depois do fechamento cai na fatura do mes seguinte", () => {
    expect(mesDoCompromisso({ data: "2026-12-12", cents: 7000, cartao: cfg })).toBe("2027-01");
    expect(mesDoCompromisso({ data: "2026-12-05", cents: 7000, cartao: cfg })).toBe("2026-12");
  });

  it("cartao com vencimento no mes seguinte: compra antes e depois do fechamento", () => {
    expect(mesDoCompromisso({ data: "2026-12-20", cents: 1, cartao: cfg25 })).toBe("2027-01");
    expect(mesDoCompromisso({ data: "2026-12-26", cents: 1, cartao: cfg25 })).toBe("2027-02");
  });

  it("fora de cartao: mes da data", () => {
    expect(mesDoCompromisso({ data: "2026-12-12", cents: 7000 })).toBe("2026-12");
    expect(mesDoCompromisso({ data: "2026-12-12", cents: 7000, cartao: null })).toBe("2026-12");
  });
});

describe("agruparProjecaoPorMes", () => {
  it("compra de dezembro depois do fechamento entra na projecao de janeiro (nao some)", () => {
    const porMes = agruparProjecaoPorMes(
      [
        { data: "2026-12-12", cents: 7000, cartao: cfg }, // fatura 2027-01
        { data: "2026-12-20", cents: 5000 }, // conta comum: dezembro, fora da janela
        { data: "2027-01-05", cents: 3000 }, // conta comum: janeiro
      ],
      "2026-12",
      3
    );
    expect(porMes.get("2027-01")).toBe(7000 + 3000);
    expect(porMes.has("2026-12")).toBe(false);
  });

  it("o balde do mes bate com a fatura que Contas a pagar lista naquele mes", () => {
    const compras = [
      { id: "a", descricao: "A", data: "2026-12-05", valorCents: 5000, tipo: "compra" as const },
      { id: "b", descricao: "B", data: "2026-12-12", valorCents: 7000, tipo: "compra" as const },
      { id: "c", descricao: "C", data: "2027-01-15", valorCents: 9000, tipo: "compra" as const },
    ];
    const faturas = montarFaturas(compras, [], cfg, "2026-12-15");
    const porMes = agruparProjecaoPorMes(
      compras.map((c) => ({ data: c.data, cents: c.valorCents, cartao: cfg })),
      "2026-12",
      3
    );
    // Fatura que vence em janeiro (a que A pagar mostra em 2027-01)
    // tem que ser exatamente o balde de janeiro da projecao.
    const faturaJan = faturas.find((f) => f.mesFatura === "2027-01")!;
    expect(porMes.get("2027-01")).toBe(faturaJan.totalCents);
    const faturaFev = faturas.find((f) => f.mesFatura === "2027-02")!;
    expect(porMes.get("2027-02")).toBe(faturaFev.totalCents);
  });
});

describe("mesDaFixaNoMes", () => {
  it("fixa de cartao cai pela fatura da ocorrencia; fixa comum, no proprio mes", () => {
    // Ocorrencia dia 28 em dezembro, cartao fecha 10: fatura de janeiro.
    expect(mesDaFixaNoMes("2026-12", 28, cfg)).toBe("2027-01");
    // Ocorrencia dia 5: fatura de dezembro.
    expect(mesDaFixaNoMes("2026-12", 5, cfg)).toBe("2026-12");
    expect(mesDaFixaNoMes("2026-12", 28, null)).toBe("2026-12");
  });
});
