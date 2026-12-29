import { describe, expect, it } from "vitest";
import { calcularSaldoComprometido, liquidoProjecaoCents, podeGastarPorDiaCents } from "@/lib/saldo";
import { calculatePatrimony } from "@/lib/patrimonio";
import { mesesDesdePrimeiroLancamento } from "@/lib/dashboardVisoesCalc";
import { alertasDeParcelas, agruparSino } from "@/lib/sino";
import { metaComPrazoVencido, prazoDeMetaValido } from "@/lib/metas";
import { valorComFluxo } from "@/lib/dinheiro";

// Regressao da lista de bugs do Gabriel (27/12/2026), dados do QA:
// conta R$ 3.500,50, cartao limite R$ 5.000, emprestimo 48x R$ 715,
// compra R$ 1.250,90 em 3x, salario R$ 4.000.

describe("BUG-01 liquido da projecao (mesma funcao A pagar e Dashboard)", () => {
  it("sem receita fixa, liquido e' NEGATIVO (fixas + parcelas)", () => {
    // QA: compromissos de R$ 1.131,97 e nenhuma receita cadastrada.
    expect(liquidoProjecaoCents(0, 41697, 71500)).toBe(-113197);
    expect(liquidoProjecaoCents(0, 0, 113197)).toBe(-113197);
  });
  it("com salario de R$ 4.000, liquido = receita - fixas - parcelas", () => {
    expect(liquidoProjecaoCents(400000, 41697, 71500)).toBe(400000 - 41697 - 71500);
  });
  it("o sinal exibido acompanha: negativo nao vira positivo no Money", () => {
    expect(valorComFluxo(-1131.97, "auto")).toBe(-1131.97);
    // Era o bug: fluxo "neutro" forcava modulo e pintava +verde.
    expect(valorComFluxo(-1131.97, "neutro")).toBe(1131.97);
  });
});

describe("BUG-09 pode gastar por dia ate o proximo recebimento", () => {
  const base = {
    saldoContasCents: 636850, // sobra do QA apos salario em 27/12
    pendentesCents: 0,
    faturasFechadasCents: 0,
    faturaAbertaCents: 0,
    hoje: "2026-12-27",
  };
  it("sem proxima receita: divide pelos dias que faltam no mes (5)", () => {
    const s = calcularSaldoComprometido(base);
    expect(s.basePodeGastar).toBe("fim_do_mes");
    expect(s.diasRestantes).toBe(5);
    expect(s.podeGastarPorDiaCents).toBe(Math.floor(636850 / 5)); // R$ 1.273,70 do bug
  });
  it("com proximo salario em 27/01: divide ate a vespera do recebimento (31 dias)", () => {
    const s = calcularSaldoComprometido({ ...base, proximaReceitaEm: "2027-01-27" });
    expect(s.basePodeGastar).toBe("proximo_recebimento");
    expect(s.diasRestantes).toBe(31);
    expect(s.podeGastarPorDiaCents).toBe(Math.floor(636850 / 31));
  });
  it("receita de hoje ou do passado nao encurta o periodo", () => {
    expect(calcularSaldoComprometido({ ...base, proximaReceitaEm: "2026-12-27" }).basePodeGastar).toBe("fim_do_mes");
    expect(calcularSaldoComprometido({ ...base, proximaReceitaEm: "2026-12-05" }).basePodeGastar).toBe("fim_do_mes");
  });
});

describe("BUG-09 (decisao Cleyton 2026-12-27): base e' SO o saldo disponivel", () => {
  // Caso real: sobra de R$ 6.368,50 com salario de R$ 4.000 previsto
  // para 27/01, ainda NAO confirmado ("recebi" nao marcado). O valor
  // antigo inflado (R$ 1.355,93) vinha de contar com dinheiro que
  // ainda nao chegou e/ou repartir por poucos dias.
  const base = {
    saldoContasCents: 636850,
    pendentesCents: 0,
    faturasFechadasCents: 0,
    faturaAbertaCents: 0,
    hoje: "2026-12-27",
  };

  it("salario futuro NAO confirmado nao aumenta o pode gastar por dia", () => {
    const semReceita = calcularSaldoComprometido(base);
    const comReceitaFutura = calcularSaldoComprometido({ ...base, proximaReceitaEm: "2027-01-27" });
    // A data da receita futura so muda o horizonte (dias), nunca a base:
    // o disponivel e' identico, sem somar os R$ 4.000 que nao chegaram.
    expect(comReceitaFutura.disponivelCents).toBe(semReceita.disponivelCents);
    expect(comReceitaFutura.disponivelCents).toBe(636850);
    // E o valor/dia NAO sobe com a promessa de salario: cai, porque a
    // sobra atual precisa durar ate ele chegar.
    expect(comReceitaFutura.podeGastarPorDiaCents).toBe(Math.floor(636850 / 31));
    expect(comReceitaFutura.podeGastarPorDiaCents).toBeLessThan(semReceita.podeGastarPorDiaCents);
  });

  it("saldo disponivel X produz exatamente X / dias do horizonte", () => {
    // X = 5.000 - 1.200 pendentes - 800 fatura fechada - 500 aberta = 2.500.
    const s = calcularSaldoComprometido({
      saldoContasCents: 500000,
      pendentesCents: 120000,
      faturasFechadasCents: 80000,
      faturaAbertaCents: 50000,
      hoje: "2026-12-18",
    });
    expect(s.disponivelCents).toBe(250000);
    expect(s.podeGastarPorDiaCents).toBe(Math.floor(250000 / 14));
    expect(podeGastarPorDiaCents(250000, 14)).toBe(Math.floor(250000 / 14));
    expect(podeGastarPorDiaCents(0, 14)).toBe(0);
    expect(podeGastarPorDiaCents(-100, 14)).toBe(0);
  });

  it("recebimento ja confirmado ja esta no saldo - nao duplica", () => {
    // Salario de R$ 4.000 confirmado ("recebi"): ele ja entrou no
    // saldo das contas (6.368,50 + 4.000,00). A proxima receita futura
    // nao soma nada por cima: disponivel e' o saldo, centavo a centavo.
    const s = calcularSaldoComprometido({
      ...base,
      saldoContasCents: 636850 + 400000,
      proximaReceitaEm: "2027-01-27",
    });
    expect(s.disponivelCents).toBe(1036850);
    expect(s.podeGastarPorDiaCents).toBe(Math.floor(1036850 / 31));
  });
});

describe("BUG-04 patrimonio soma TODAS as parcelas nao pagas", () => {
  it("cenario do QA: 6.785,50 - 47x715 - 1.250,90 = -28.070,40", () => {
    const r = calculatePatrimony({
      contas: [{ id: "c", nome: "Contas", tipo: "CORRENTE", saldoCents: 678550 }],
      parcelamentos: [
        { groupId: "emp", descricao: "Empréstimo", parcelaCents: 71500, parcelasRestantes: 47, saldoDevedorCents: 47 * 71500 },
        { groupId: "compra", descricao: "Compra no cartão", parcelaCents: 41697, parcelasRestantes: 3, saldoDevedorCents: 125090 },
      ],
      contasFixas: [],
    });
    expect(r.ativosCents).toBe(678550);
    expect(r.passivosCents).toBe(3360500 + 125090);
    expect(r.liquidoCents).toBe(-2807040);
    // Cada parcelamento aparece no "Ver de onde vem".
    expect(r.passivos.map((p) => p.rotulo)).toEqual(expect.arrayContaining(["Empréstimo", "Compra no cartão"]));
  });
});

describe("BUG-10 media divide so pelos meses desde o primeiro lancamento", () => {
  it("janela de 6 meses com 1 mes de uso divide por 1", () => {
    expect(mesesDesdePrimeiroLancamento("2026-07", "2026-12", "2026-12")).toBe(1);
    expect(-113197 / mesesDesdePrimeiroLancamento("2026-07", "2026-12", "2026-12")).toBe(-113197);
  });
  it("uso desde antes da janela divide pela janela inteira", () => {
    expect(mesesDesdePrimeiroLancamento("2026-07", "2026-12", "2026-01")).toBe(6);
    expect(mesesDesdePrimeiroLancamento("2026-07", "2026-12", null)).toBe(6);
  });
  it("primeiro lancamento no meio da janela conta do mes dele em diante", () => {
    expect(mesesDesdePrimeiroLancamento("2026-07", "2026-12", "2026-10")).toBe(3);
  });
});

describe("BUG-03 parcela vencendo hoje entra no sino", () => {
  it("parcela de emprestimo de R$ 715 vencendo hoje aparece em 'Vence hoje'", () => {
    const alertas = alertasDeParcelas(
      [{ id: "p1", descricao: "Empréstimo", valor: 715, vencimento: "2026-12-27" }],
      "2026-12-27"
    );
    const grupos = agruparSino(alertas, []);
    expect(grupos).toHaveLength(1);
    expect(grupos[0].chave).toBe("hoje");
    expect(grupos[0].total).toBe(715);
  });
  it("parcela vencida alerta como vencida; daqui a 8 dias nao alerta", () => {
    const grupos = agruparSino(
      alertasDeParcelas(
        [
          { id: "p1", descricao: "Empréstimo", valor: 715, vencimento: "2026-12-20" },
          { id: "p2", descricao: "Empréstimo", valor: 715, vencimento: "2027-01-04" },
        ],
        "2026-12-27"
      ),
      []
    );
    expect(grupos.map((g) => g.chave)).toEqual(["vencidos"]);
    expect(grupos[0].itens).toHaveLength(1);
  });
});

describe("BUG-07 prazo de meta", () => {
  it("criar com prazo no passado (ou hoje) e' invalido; futuro e sem prazo sao validos", () => {
    expect(prazoDeMetaValido("2025-01-10", "2026-12-27")).toBe(false);
    expect(prazoDeMetaValido("2026-12-27", "2026-12-27")).toBe(false);
    expect(prazoDeMetaValido("2027-06-01", "2026-12-27")).toBe(true);
    expect(prazoDeMetaValido(null, "2026-12-27")).toBe(true);
  });
  it("meta antiga vencida e nao concluida mostra prazo vencido; concluida nao", () => {
    expect(metaComPrazoVencido({ targetDate: "2025-01-10", concluida: false }, "2026-12-27")).toBe(true);
    expect(metaComPrazoVencido({ targetDate: "2025-01-10", concluida: true }, "2026-12-27")).toBe(false);
    expect(metaComPrazoVencido({ targetDate: "2027-01-10", concluida: false }, "2026-12-27")).toBe(false);
  });
});

describe("BUG-11 saiu do extrato sempre negativo", () => {
  it("fluxo 'saida' forca o sinal negativo mesmo com valor positivo", () => {
    expect(valorComFluxo(1131.97, "saida")).toBe(-1131.97);
    expect(valorComFluxo(-1131.97, "saida")).toBe(-1131.97);
  });
});
