import { describe, expect, it } from "vitest";
import {
  alertaLimiteCartao,
  estornoMaximoCents,
  faturaDoLancamento,
  montarFaturas,
  previaParcelasCartao,
  resumirCartao,
  type ConfigCartao,
  type LancamentoCartao,
} from "@/lib/cartao";
import { reduzirSplitsPorEstorno } from "@/lib/divisao";

// Cartao de referencia dos testes: fecha dia 10, vence dia 17.
const cfg: ConfigCartao = { limiteCents: 100000, diaFechamento: 10, diaVencimento: 17 };

function compra(id: string, data: string, valorCents: number, extra?: Partial<LancamentoCartao>): LancamentoCartao {
  return { id, descricao: `Compra ${id}`, data, valorCents, tipo: "compra", ...extra };
}

describe("faturaDoLancamento", () => {
  it("compra antes do fechamento entra na fatura do mes", () => {
    const f = faturaDoLancamento("2026-12-05", cfg);
    expect(f.mesFatura).toBe("2026-12");
    expect(f.fechamento).toBe("2026-12-10");
    expect(f.vencimento).toBe("2026-12-17");
  });

  it("compra no dia do fechamento vai para a fatura seguinte", () => {
    expect(faturaDoLancamento("2026-12-10", cfg).mesFatura).toBe("2027-01");
  });

  it("compra depois do fechamento cai na fatura seguinte", () => {
    const f = faturaDoLancamento("2026-12-11", cfg);
    expect(f.mesFatura).toBe("2027-01");
    expect(f.fechamento).toBe("2027-01-10");
    expect(f.vencimento).toBe("2027-01-17");
  });

  it("vencimento menor que o fechamento vence no mes seguinte", () => {
    const c: ConfigCartao = { limiteCents: null, diaFechamento: 25, diaVencimento: 5 };
    const f = faturaDoLancamento("2026-12-20", c);
    expect(f.fechamento).toBe("2026-12-25");
    expect(f.vencimento).toBe("2027-01-05");
    expect(f.mesFatura).toBe("2027-01");
  });

  it("fechamento dia 31 em fevereiro cai no ultimo dia", () => {
    const c: ConfigCartao = { limiteCents: null, diaFechamento: 31, diaVencimento: 31 };
    expect(faturaDoLancamento("2027-02-10", c).fechamento).toBe("2027-02-28");
  });
});

describe("resumirCartao · Futuras (NOVO-16)", () => {
  it("soma tambem a proxima fatura (a em aberto atual), nao so as seguintes", () => {
    // So' a fatura atual em aberto, sem parcelamento futuro: o total
    // "Futuras" era R$ 0,00; agora e' o restante da fatura aberta.
    const faturas = montarFaturas(
      [compra("a", "2026-12-12", 7000), compra("b", "2026-12-14", 3000)],
      [],
      cfg,
      "2026-12-15"
    );
    const resumo = resumirCartao(faturas, cfg, "2026-12-15");
    expect(resumo.faturaAberta?.mesFatura).toBe("2027-01");
    expect(resumo.futurasCents).toBe(10000);
  });

  it("com parcelas futuras, soma aberta + futuras uma vez so", () => {
    const faturas = montarFaturas(
      [
        compra("a", "2026-11-20", 10000), // fatura 2026-12 (fechada)
        compra("c", "2026-12-12", 7000), // fatura 2027-01 (aberta)
        compra("d", "2027-01-15", 9000), // fatura 2027-02 (futura)
      ],
      [],
      cfg,
      "2026-12-15"
    );
    const resumo = resumirCartao(faturas, cfg, "2026-12-15");
    expect(resumo.futurasCents).toBe(7000 + 9000);
    expect(resumo.devidoCents).toBe(10000 + 7000 + 9000);
  });
});

describe("montarFaturas", () => {
  it("agrupa compras por fatura e marca aberta/fechada/futura", () => {
    const faturas = montarFaturas(
      [
        compra("a", "2026-11-20", 10000), // fatura 2026-12 (fechou 10/12)
        compra("b", "2026-12-05", 5000), // fatura 2026-12
        compra("c", "2026-12-12", 7000), // fatura 2027-01 (aberta)
        compra("d", "2027-01-15", 9000), // fatura 2027-02 (futura)
      ],
      [],
      cfg,
      "2026-12-15"
    );
    expect(faturas.map((f) => [f.mesFatura, f.totalCents, f.status])).toEqual([
      ["2026-12", 15000, "fechada"],
      ["2027-01", 7000, "aberta"],
      ["2027-02", 9000, "futura"],
    ]);
  });

  it("fatura vencida e nao paga fica vencida; pagamento parcial vira parcial", () => {
    const lancamentos = [compra("a", "2026-11-20", 10000)];
    const vencida = montarFaturas(lancamentos, [], cfg, "2026-12-20");
    expect(vencida[0].status).toBe("vencida");

    const parcial = montarFaturas(
      lancamentos,
      [{ mesFatura: "2026-12", valorCents: 4000, data: "2026-12-18" }],
      cfg,
      "2026-12-20"
    );
    expect(parcial[0].status).toBe("parcial");
    expect(parcial[0].restanteCents).toBe(6000);

    const paga = montarFaturas(
      lancamentos,
      [{ mesFatura: "2026-12", valorCents: 10000, data: "2026-12-16" }],
      cfg,
      "2026-12-20"
    );
    expect(paga[0].status).toBe("paga");
    expect(paga[0].restanteCents).toBe(0);
  });

  it("estorno cai na fatura da propria data (regra do estorno em 1 toque)", () => {
    // Compra de 05/12 esta na fatura de dezembro; o estorno de 20/12
    // (depois do fechamento, dia 10) cai na fatura de janeiro, nas
    // regras normais de fechamento - nao volta para a da compra.
    const faturas = montarFaturas(
      [
        compra("a", "2026-12-05", 20000),
        { id: "e1", descricao: "Estorno Shopee", data: "2026-12-20", valorCents: -20000, tipo: "estorno", estornoDeId: "a" },
      ],
      [],
      cfg,
      "2026-12-21"
    );
    expect(faturas).toHaveLength(2);
    const dez = faturas.find((f) => f.mesFatura === "2026-12")!;
    const jan = faturas.find((f) => f.mesFatura === "2027-01")!;
    expect(dez.totalCents).toBe(20000);
    expect(dez.restanteCents).toBe(20000);
    // Janeiro so tem o credito: nada a pagar nela.
    expect(jan.totalCents).toBe(-20000);
    expect(jan.restanteCents).toBe(0);
  });

  it("estorno no mesmo ciclo abate a fatura da compra", () => {
    const faturas = montarFaturas(
      [
        compra("a", "2026-12-05", 20000),
        { id: "e1", descricao: "Estorno Shopee", data: "2026-12-08", valorCents: -20000, tipo: "estorno", estornoDeId: "a" },
      ],
      [],
      cfg,
      "2026-12-09"
    );
    expect(faturas).toHaveLength(1);
    expect(faturas[0].totalCents).toBe(0);
    expect(faturas[0].status).toBe("paga");
  });

  it("estorno parcial reduz o total sem zerar a fatura", () => {
    const faturas = montarFaturas(
      [
        compra("a", "2026-12-05", 30000),
        { id: "e1", descricao: "Estorno parcial", data: "2026-12-08", valorCents: -10000, tipo: "estorno", estornoDeId: "a" },
      ],
      [],
      cfg,
      "2026-12-09"
    );
    expect(faturas[0].totalCents).toBe(20000);
    expect(faturas[0].restanteCents).toBe(20000);
  });

  it("estorno de fatura ja paga vira credito na fatura seguinte", () => {
    const faturas = montarFaturas(
      [
        compra("a", "2026-11-20", 10000), // fatura 2026-12
        compra("b", "2026-12-12", 8000), // fatura 2027-01
        { id: "e1", descricao: "Estorno", data: "2026-12-20", valorCents: -10000, tipo: "estorno", estornoDeId: "a" },
      ],
      [{ mesFatura: "2026-12", valorCents: 10000, data: "2026-12-16" }],
      cfg,
      "2026-12-21"
    );
    const dez = faturas.find((f) => f.mesFatura === "2026-12")!;
    const jan = faturas.find((f) => f.mesFatura === "2027-01")!;
    expect(dez.restanteCents).toBe(0);
    // O credito de 10000 abate os 8000 de janeiro: nada a pagar.
    expect(jan.restanteCents).toBe(0);
    expect(jan.status).toBe("paga");
  });

  it("parcelas caem nas faturas dos meses seguintes", () => {
    const lancamentos = [0, 1, 2].map((i) =>
      compra(`p${i}`, `2026-${String(12 + i).padStart(2, "0")}-05`.replace("2026-13", "2027-01").replace("2026-14", "2027-02"), 10000, {
        parcela: i + 1,
        parcelaTotal: 3,
      })
    );
    const faturas = montarFaturas(lancamentos, [], cfg, "2026-12-06");
    expect(faturas.map((f) => f.mesFatura)).toEqual(["2026-12", "2027-01", "2027-02"]);
    expect(faturas.every((f) => f.totalCents === 10000)).toBe(true);
  });
});

describe("resumirCartao", () => {
  it("limite disponivel = limite - tudo que falta pagar", () => {
    const faturas = montarFaturas(
      [compra("a", "2026-12-05", 30000), compra("b", "2026-12-12", 20000)],
      [{ mesFatura: "2026-12", valorCents: 30000, data: "2026-12-16" }],
      cfg,
      "2026-12-16"
    );
    const r = resumirCartao(faturas, cfg);
    expect(r.devidoCents).toBe(20000);
    expect(r.limiteDisponivelCents).toBe(80000);
    expect(r.usoLimitePct).toBe(20);
  });

  it("sem limite cadastrado, limite disponivel e null", () => {
    const r = resumirCartao([], { ...cfg, limiteCents: null });
    expect(r.limiteDisponivelCents).toBeNull();
    expect(r.usoLimitePct).toBeNull();
  });

  it("aponta a fatura a pagar mais antiga", () => {
    const faturas = montarFaturas(
      [compra("a", "2026-11-20", 10000), compra("b", "2026-12-12", 5000)],
      [],
      cfg,
      "2026-12-15"
    );
    const r = resumirCartao(faturas, cfg);
    expect(r.faturaAPagar?.mesFatura).toBe("2026-12");
    expect(r.faturaAberta?.mesFatura).toBe("2027-01");
  });
});

describe("previaParcelasCartao", () => {
  it("compra depois do fechamento comeca na fatura seguinte", () => {
    const p = previaParcelasCartao("2026-12-12", [10000, 10000, 10000], cfg);
    expect(p.mesPrimeiraFatura).toBe("2027-01");
    expect(p.mesesFaturas).toEqual(["2027-01", "2027-02", "2027-03"]);
  });
});

describe("estornoMaximoCents", () => {
  it("desconta estornos ja lancados", () => {
    expect(estornoMaximoCents(30000, [10000])).toBe(20000);
    expect(estornoMaximoCents(30000, [30000])).toBe(0);
    expect(estornoMaximoCents(30000, [])).toBe(30000);
  });
});

describe("reduzirSplitsPorEstorno", () => {
  it("estorno total zera as partes", () => {
    const r = reduzirSplitsPorEstorno([{ id: "s1", shareCents: 15000 }], 30000, 30000);
    expect(r[0].novaParteCents).toBe(0);
    expect(r[0].deltaCents).toBe(-15000);
  });

  it("estorno parcial reduz proporcionalmente", () => {
    const r = reduzirSplitsPorEstorno(
      [
        { id: "s1", shareCents: 15000 },
        { id: "s2", shareCents: 15000 },
      ],
      30000,
      10000
    );
    expect(r.map((x) => x.novaParteCents)).toEqual([10000, 10000]);
  });

  it("centavos de resto nao quebram a soma", () => {
    const r = reduzirSplitsPorEstorno(
      [
        { id: "s1", shareCents: 3333 },
        { id: "s2", shareCents: 3333 },
      ],
      10000,
      3333
    );
    const soma = r.reduce((s, x) => s + x.novaParteCents, 0);
    expect(soma).toBe(Math.floor((6666 * 6667) / 10000));
  });
});

describe("paridade fatura/limite", () => {
  it("fatura antiga com itens pagos nasce paga, sem vencida", () => {
    const f = montarFaturas([compra("a", "2026-08-05", 38900, { pago: true })], [], cfg, "2026-12-22");
    expect(f[0]).toMatchObject({ status: "paga", restanteCents: 0 });
  });
  it("fixa futura consumirLimite=false nao consome limite ate abrir", () => {
    const fats = montarFaturas([
      compra("atual", "2026-12-05", 10000),
      compra("fixa", "2027-03-05", 3000, { consumirLimite: false }),
      compra("parc", "2027-03-05", 14162),
    ], [], cfg, "2026-12-22");
    const r = resumirCartao(fats, cfg, "2026-12-22");
    expect(r.devidoCents).toBe(10000 + 3000 + 14162);
    expect(r.limiteDisponivelCents).toBe(100000 - (10000 + 14162));
  });
});

describe("alertaLimiteCartao (NOVO-11)", () => {
  it("compra acima do disponível avisa, com o excesso", () => {
    expect(alertaLimiteCartao({ limiteDisponivelCents: 50000, valorCompraCents: 80000 })).toEqual({
      disponivelCents: 50000,
      valorCompraCents: 80000,
      excessoCents: 30000,
    });
  });
  it("compra dentro do limite (ou igual) não avisa", () => {
    expect(alertaLimiteCartao({ limiteDisponivelCents: 50000, valorCompraCents: 49999 })).toBeNull();
    expect(alertaLimiteCartao({ limiteDisponivelCents: 50000, valorCompraCents: 50000 })).toBeNull();
  });
  it("sem limite/disponível calculado, não avisa", () => {
    expect(alertaLimiteCartao({ limiteDisponivelCents: null, valorCompraCents: 80000 })).toBeNull();
    expect(alertaLimiteCartao({ limiteDisponivelCents: undefined, valorCompraCents: 80000 })).toBeNull();
  });
  it("cartão já estourado (disponível negativo) avisa qualquer compra", () => {
    expect(alertaLimiteCartao({ limiteDisponivelCents: -1000, valorCompraCents: 5000 })?.excessoCents).toBe(6000);
  });
  it("valor zerado não avisa", () => {
    expect(alertaLimiteCartao({ limiteDisponivelCents: 0, valorCompraCents: 0 })).toBeNull();
  });
});
