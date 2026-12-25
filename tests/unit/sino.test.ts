import { describe, expect, it } from "vitest";
import {
  agruparReceitasSino,
  agruparSino,
  contaEhAlerta,
  faturasAlerta,
  receitaEhAlerta,
  resumoReceitasSino,
  resumoSino,
  type ContaAlerta,
  type ReceitaAlerta,
} from "@/lib/sino";

function conta(parcial: Partial<ContaAlerta>): ContaAlerta {
  return {
    id: "c1",
    name: "Aluguel",
    amount: 100,
    pagoEsteMes: false,
    vencido: false,
    diasAteVencer: 3,
    ...parcial,
  };
}

describe("sino - so vencidos e proximos 7 dias reais", () => {
  it("conta paga nao alerta, mesmo vencida", () => {
    expect(contaEhAlerta(conta({ pagoEsteMes: true, vencido: true }))).toBe(false);
  });

  it("vencida e 0..7 dias alertam; 8 dias nao", () => {
    expect(contaEhAlerta(conta({ vencido: true, diasAteVencer: -2 }))).toBe(true);
    expect(contaEhAlerta(conta({ diasAteVencer: 0 }))).toBe(true);
    expect(contaEhAlerta(conta({ diasAteVencer: 7 }))).toBe(true);
    expect(contaEhAlerta(conta({ diasAteVencer: 8 }))).toBe(false);
    expect(contaEhAlerta(conta({ diasAteVencer: null }))).toBe(false);
  });

  it("fatura: so configurada, com restante e vencendo em ate 7 dias", () => {
    const cartoes = [
      {
        id: "a",
        name: "Cartao A",
        configurado: true,
        faturas: [
          { restante: 50, vencimento: "2026-12-20", mesFatura: "2026-12" }, // vencida
          { restante: 60, vencimento: "2026-12-30", mesFatura: "2027-01" }, // 7 dias
          { restante: 70, vencimento: "2026-12-31", mesFatura: "2027-01" }, // 8 dias: fora
          { restante: 0, vencimento: "2026-12-24", mesFatura: "2026-12" }, // paga: fora
        ],
      },
      {
        id: "b",
        name: "Sem config",
        configurado: false,
        faturas: [{ restante: 10, vencimento: "2026-12-24", mesFatura: "2026-12" }],
      },
    ];
    const alertas = faturasAlerta(cartoes, "2026-12-23");
    expect(alertas.map((f) => f.valor)).toEqual([50, 60]);
    expect(alertas[0].vencida).toBe(true);
    expect(alertas[1].diasAteVencer).toBe(7);
  });

  it("agrupa vencidos/hoje/proximos com total por grupo e resumo", () => {
    const grupos = agruparSino(
      [
        conta({ id: "vencida", amount: 100, vencido: true, diasAteVencer: -3 }),
        conta({ id: "hoje", amount: 40, diasAteVencer: 0 }),
        conta({ id: "depois", amount: 30, diasAteVencer: 5 }),
        conta({ id: "longe", amount: 999, diasAteVencer: 20 }),
        conta({ id: "paga", amount: 888, pagoEsteMes: true, vencido: true }),
      ],
      [
        {
          accountId: "a",
          cartao: "Cartao A",
          mesFatura: "2026-12",
          valor: 200,
          vencimento: "2026-12-21",
          vencida: true,
          diasAteVencer: -2,
        },
      ],
    );
    expect(grupos.map((g) => g.chave)).toEqual(["vencidos", "hoje", "proximos7"]);
    expect(grupos[0].itens).toHaveLength(2);
    expect(grupos[0].total).toBe(300);
    // Mais urgente primeiro dentro do grupo.
    expect(grupos[0].itens[0].dias).toBe(-3);
    expect(resumoSino(grupos)).toEqual({
      totalItens: 4,
      vencidos: 2,
      proximos: 2,
      totalValor: 370,
    });
  });

  it("fixa de cartao nunca alerta item solto, paga ou nao; vai na fatura", () => {
    const cartao = { type: "CARTAO" };
    // Paga na fatura (Google Drive/Meli+) e nao paga ainda na aberta
    // (Hermanos/Apple): nenhuma vira vencida/proxima no sino.
    expect(contaEhAlerta(conta({ name: "Google Drive", conta: cartao, pagoEsteMes: true, vencido: true, diasAteVencer: -13 }))).toBe(false);
    expect(contaEhAlerta(conta({ name: "Meli +", conta: cartao, vencido: true, diasAteVencer: -11 }))).toBe(false);
    expect(contaEhAlerta(conta({ name: "Vivo", conta: cartao, diasAteVencer: 0 }))).toBe(false);
    // Molde sem origem caindo em cartao pelo fallback idem.
    expect(contaEhAlerta(conta({ conta: null, contaFallback: cartao, vencido: true }))).toBe(false);
    // Conta nao-cartao vencida continua alertando.
    expect(contaEhAlerta(conta({ conta: { type: "CORRENTE" }, vencido: true, diasAteVencer: -1 }))).toBe(true);
    expect(
      agruparSino([conta({ conta: cartao, vencido: true, diasAteVencer: -5 })], []),
    ).toEqual([]);
  });

  it("fatura aberta/futura nao alerta; so fechada, parcial ou vencida", () => {
    const cartoes = [
      {
        id: "a",
        name: "Cartao A",
        configurado: true,
        faturas: [
          { restante: 10, status: "aberta", vencimento: "2026-12-25", mesFatura: "2026-12" },
          { restante: 20, status: "futura", vencimento: "2026-12-25", mesFatura: "2026-12" },
          { restante: 30, status: "paga", vencimento: "2026-12-25", mesFatura: "2026-12" },
          { restante: 40, status: "fechada", vencimento: "2026-12-25", mesFatura: "2026-12" },
          { restante: 50, status: "parcial", vencimento: "2026-12-20", mesFatura: "2026-12" },
          { restante: 60, status: "vencida", vencimento: "2026-12-19", mesFatura: "2026-12" },
        ],
      },
    ];
    expect(faturasAlerta(cartoes, "2026-12-23").map((f) => f.valor)).toEqual([60, 50, 40]);
  });

  it("salario/receita nunca alerta como a pagar", () => {
    expect(contaEhAlerta(conta({ name: "Salário", tipo: "receita", amount: -4145.56, vencido: true }))).toBe(false);
    expect(agruparSino([conta({ tipo: "receita", vencido: true })], [])).toEqual([]);
  });

  it("receita fixa/salario: secao separada a receber, atrasada/hoje/7 dias", () => {
    const receita = (parcial: Partial<ReceitaAlerta>): ReceitaAlerta => ({
      id: "r1",
      descricao: "Salário",
      valor: 4000,
      vencimento: "2026-12-23",
      status: "a_receber",
      conta: "Mercado Pago",
      ...parcial,
    });
    const hoje = "2026-12-23";
    expect(receitaEhAlerta(receita({ vencimento: "2026-12-20", status: "atrasada" }), hoje)).toBe(true);
    expect(receitaEhAlerta(receita({ vencimento: "2026-12-23" }), hoje)).toBe(true);
    expect(receitaEhAlerta(receita({ vencimento: "2026-12-30" }), hoje)).toBe(true);
    expect(receitaEhAlerta(receita({ vencimento: "2026-12-31" }), hoje)).toBe(false);
    expect(receitaEhAlerta(receita({ status: "recebida", vencimento: "2026-12-20" }), hoje)).toBe(false);

    const grupos = agruparReceitasSino(
      [
        receita({ id: "atrasada", valor: 1000, vencimento: "2026-12-20", status: "atrasada" }),
        receita({ id: "hoje", valor: 4000, vencimento: "2026-12-23" }),
        receita({ id: "depois", valor: 500, vencimento: "2026-12-28" }),
        receita({ id: "longe", valor: 999, vencimento: "2027-01-05" }),
        receita({ id: "recebida", valor: 888, vencimento: "2026-12-23", status: "recebida" }),
      ],
      hoje,
    );
    expect(grupos.map((g) => g.chave)).toEqual(["atrasadas", "hoje", "proximos7"]);
    expect(grupos.map((g) => g.titulo)).toEqual([
      "Atrasadas",
      "Recebe hoje",
      "Próximos 7 dias",
    ]);
    expect(resumoReceitasSino(grupos)).toEqual({
      totalItens: 3,
      atrasadas: 1,
      proximas: 2,
      totalValor: 5500,
    });
    // E continua fora dos grupos a pagar.
    expect(agruparSino([conta({ tipo: "receita", vencido: true })], [])).toEqual([]);
  });

  it("sem nada vencendo, nenhum grupo", () => {
    expect(agruparSino([conta({ diasAteVencer: 30 })], [])).toEqual([]);
    expect(resumoSino([])).toEqual({
      totalItens: 0,
      vencidos: 0,
      proximos: 0,
      totalValor: 0,
    });
  });
});
