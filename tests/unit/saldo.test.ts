import { describe, expect, it } from "vitest";
import {
  baldeDaFatura,
  calcularSaldoComprometido,
  contaEntraNoDisponivel,
  projetarSaldo,
  somarSaldoNoDisponivelCents,
} from "@/lib/saldo";

describe("calcularSaldoComprometido", () => {
  it("subtrai pendentes, faturas fechadas e fatura aberta do saldo", () => {
    const s = calcularSaldoComprometido({
      saldoContasCents: 500000, // R$ 5.000
      pendentesCents: 120000,
      faturasFechadasCents: 80000,
      faturaAbertaCents: 50000,
      hoje: "2026-12-18",
    });
    expect(s.disponivelCents).toBe(250000);
    expect(s.diasRestantes).toBe(14); // 18 a 31 de dezembro, contando hoje
    expect(s.podeGastarPorDiaCents).toBe(Math.floor(250000 / 14));
    expect(s.comprometidoPct).toBe(50);
  });

  it("no ultimo dia do mes, o pode gastar por dia e' a sobra inteira", () => {
    const s = calcularSaldoComprometido({
      saldoContasCents: 100000,
      pendentesCents: 0,
      faturasFechadasCents: 0,
      faturaAbertaCents: 0,
      hoje: "2026-02-28",
    });
    expect(s.diasRestantes).toBe(1);
    expect(s.podeGastarPorDiaCents).toBe(100000);
  });

  it("sobra negativa aparece negativa, mas o pode gastar por dia e' zero", () => {
    const s = calcularSaldoComprometido({
      saldoContasCents: 100000,
      pendentesCents: 150000,
      faturasFechadasCents: 0,
      faturaAbertaCents: 0,
      hoje: "2026-12-10",
    });
    expect(s.disponivelCents).toBe(-50000);
    expect(s.podeGastarPorDiaCents).toBe(0);
    expect(s.comprometidoPct).toBe(150);
  });

  it("sem saldo e sem compromissos, tudo zero", () => {
    const s = calcularSaldoComprometido({
      saldoContasCents: 0,
      pendentesCents: 0,
      faturasFechadasCents: 0,
      faturaAbertaCents: 0,
      hoje: "2026-12-01",
    });
    expect(s.disponivelCents).toBe(0);
    expect(s.comprometidoPct).toBe(0);
  });
});

describe("NOVO-12 conta no saldo disponivel (escolha por conta)", () => {
  const contas = [
    { saldoCents: 500000, tipo: "CORRENTE", entraNoDisponivel: true }, // R$ 5.000
    { saldoCents: 80000, tipo: "VALE_ALIMENTACAO", entraNoDisponivel: false }, // R$ 800 de vale
    { saldoCents: 200000, tipo: "POUPANCA", entraNoDisponivel: true }, // R$ 2.000
  ];

  it("conta marcada para NAO entrar fica fora do saldo disponivel", () => {
    expect(somarSaldoNoDisponivelCents(contas)).toBe(700000);
    // E o disponivel final acompanha: 7.000 - 1.000 de pendentes.
    const s = calcularSaldoComprometido({
      saldoContasCents: somarSaldoNoDisponivelCents(contas),
      pendentesCents: 100000,
      faturasFechadasCents: 0,
      faturaAbertaCents: 0,
      hoje: "2026-12-18",
    });
    expect(s.disponivelCents).toBe(600000);
  });

  it("conta marcada para entrar soma normalmente (vale/poupanca nao saem sozinhos)", () => {
    const comValeDentro = contas.map((c) => ({ ...c, entraNoDisponivel: true }));
    expect(somarSaldoNoDisponivelCents(comValeDentro)).toBe(780000);
  });

  it("padrao sem a flag e' entrar (comportamento atual preservado)", () => {
    expect(contaEntraNoDisponivel({ saldoCents: 100, tipo: "POUPANCA" })).toBe(true);
    expect(contaEntraNoDisponivel({ saldoCents: 100, tipo: "VALE_REFEICAO", entraNoDisponivel: null })).toBe(true);
    expect(contaEntraNoDisponivel({ saldoCents: 100, tipo: "VALE_REFEICAO", entraNoDisponivel: false })).toBe(false);
  });

  it("cartao nunca entra, mesmo com a flag ligada", () => {
    expect(
      somarSaldoNoDisponivelCents([{ saldoCents: 99900, tipo: "CARTAO", entraNoDisponivel: true }])
    ).toBe(0);
  });
});

describe("baldeDaFatura", () => {
  const hoje = "2026-12-18";

  it("fatura que ainda nao fechou e' reserva (aberta)", () => {
    expect(baldeDaFatura({ fechamento: "2026-12-25", restanteCents: 1000, status: "aberta" }, hoje)).toBe("aberta");
  });

  it("fatura que ja fechou pesa como conta (fechada)", () => {
    expect(baldeDaFatura({ fechamento: "2026-12-10", restanteCents: 1000, status: "fechada" }, hoje)).toBe("fechada");
  });

  it("parcial segue a data de fechamento, nao o rotulo", () => {
    expect(baldeDaFatura({ fechamento: "2026-12-25", restanteCents: 1000, status: "parcial" }, hoje)).toBe("aberta");
    expect(baldeDaFatura({ fechamento: "2026-12-10", restanteCents: 1000, status: "parcial" }, hoje)).toBe("fechada");
  });

  it("fatura paga ou futura nao entra no saldo de hoje", () => {
    expect(baldeDaFatura({ fechamento: "2026-12-10", restanteCents: 0, status: "paga" }, hoje)).toBeNull();
    expect(baldeDaFatura({ fechamento: "2027-01-10", restanteCents: 1000, status: "futura" }, hoje)).toBeNull();
  });
});

describe("projetarSaldo", () => {
  it("acumula os compromissos mes a mes sobre a sobra de hoje", () => {
    const p = projetarSaldo(250000, [
      { month: "2027-01", comprometidoCents: 100000 },
      { month: "2027-02", comprometidoCents: 100000 },
      { month: "2027-03", comprometidoCents: 100000 },
    ]);
    expect(p.map((m) => m.saldoProjetadoCents)).toEqual([150000, 50000, -50000]);
  });

  it("sem compromissos futuros, o saldo projetado e' a sobra de hoje", () => {
    const p = projetarSaldo(80000, [{ month: "2027-01", comprometidoCents: 0 }]);
    expect(p[0].saldoProjetadoCents).toBe(80000);
  });
});
