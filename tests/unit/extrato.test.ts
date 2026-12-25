import { describe, expect, it } from "vitest";
import {
  aplicarFiltrosExtrato,
  montarCsvExtrato,
  periodoDoAtalho,
  totalizarExtrato,
  valorAssinadoCents,
  type ItemExtrato,
} from "@/lib/extrato";

function item(parcial: Partial<ItemExtrato>): ItemExtrato {
  return {
    id: "x",
    data: "2026-12-10",
    descricao: "Mercado",
    tipo: "gasto",
    natureza: "avulso",
    status: "pago",
    valorCents: 10000,
    contaId: "conta1",
    contaNome: "Banco",
    contaTipo: "CORRENTE",
    divisaoId: "casa",
    divisaoNome: "Casa",
    categoriaId: "cat1",
    categoriaNome: "Alimentação",
    ...parcial,
  };
}

const ITENS: ItemExtrato[] = [
  item({ id: "1", descricao: "Salário", tipo: "receita", valorCents: 500000, categoriaNome: "Salário" }),
  item({ id: "2", descricao: "Mercado", valorCents: 30000 }),
  item({ id: "3", descricao: "Aluguel", natureza: "fixa", status: "pendente", valorCents: 150000, categoriaNome: "Moradia" }),
  item({ id: "4", descricao: "TV 3/12", natureza: "parcela", parcela: 3, parcelaTotal: 12, valorCents: 20000, contaId: "cartao1", contaTipo: "CARTAO", mesFatura: "2026-12", categoriaNome: "Casa" }),
  item({ id: "5", descricao: "Estorno TV", tipo: "estorno", natureza: "estorno", valorCents: 20000, contaId: "cartao1", contaTipo: "CARTAO", mesFatura: "2026-12", categoriaNome: "Casa" }),
  item({ id: "6", descricao: "Para a reserva", tipo: "transferencia", natureza: "transferencia", direcao: "saida", valorCents: 50000, categoriaNome: null, categoriaId: null }),
  item({ id: "7", descricao: "Farmácia", data: "2026-11-05", valorCents: 8000, categoriaNome: "Saúde" }),
];

describe("totalizarExtrato", () => {
  it("estorno abate o gasto e nunca vira receita", () => {
    const t = totalizarExtrato(ITENS);
    expect(t.receitasCents).toBe(500000);
    expect(t.gastosCents).toBe(208000);
    expect(t.estornosCents).toBe(20000);
    expect(t.gastosLiquidosCents).toBe(188000);
    expect(t.saldoPeriodoCents).toBe(312000);
  });

  it("transferencia fica fora dos totais de receita e gasto", () => {
    const t = totalizarExtrato(ITENS);
    expect(t.transferenciasCents).toBe(50000);
    expect(t.receitasCents + t.gastosLiquidosCents).toBe(688000);
  });

  it("transferencia conta UM lado so: os dois lados nao dobram o movimentado", () => {
    // Correcao da Fase 1: 800 movimentados apareciam como 1.600 porque
    // o total somava saida + entrada do mesmo par.
    const par: ItemExtrato[] = [
      item({ id: "t1", descricao: "Para a reserva", tipo: "transferencia", natureza: "transferencia", direcao: "saida", valorCents: 80000, categoriaNome: null, categoriaId: null }),
      item({ id: "t2", descricao: "Da conta corrente", tipo: "transferencia", natureza: "transferencia", direcao: "entrada", valorCents: 80000, contaId: "reserva", categoriaNome: null, categoriaId: null }),
    ];
    expect(totalizarExtrato(par).transferenciasCents).toBe(80000);
    // Escopo de uma conta so enxerga um lado: o total e' esse lado.
    expect(totalizarExtrato([par[1]]).transferenciasCents).toBe(80000);
    expect(totalizarExtrato([par[0]]).transferenciasCents).toBe(80000);
  });
});

describe("valorAssinadoCents", () => {
  it("sinal segue tipo e direcao", () => {
    expect(valorAssinadoCents(item({ tipo: "gasto", valorCents: 100 }))).toBe(-100);
    expect(valorAssinadoCents(item({ tipo: "receita", valorCents: 100 }))).toBe(100);
    expect(valorAssinadoCents(item({ tipo: "estorno", valorCents: 100 }))).toBe(100);
    expect(valorAssinadoCents(item({ tipo: "transferencia", direcao: "saida", valorCents: 100 }))).toBe(-100);
    expect(valorAssinadoCents(item({ tipo: "transferencia", direcao: "entrada", valorCents: 100 }))).toBe(100);
  });
});

describe("aplicarFiltrosExtrato", () => {
  it("periodo corta por data, inclusivo nas pontas", () => {
    const r = aplicarFiltrosExtrato(ITENS, { escopo: "geral", de: "2026-12-01", ate: "2026-12-31" });
    expect(r.map((i) => i.id)).toEqual(["1", "2", "3", "4", "5", "6"]);
  });

  it("escopo fatura ignora o periodo e usa a fatura do item", () => {
    const r = aplicarFiltrosExtrato(ITENS, {
      escopo: "fatura",
      contaId: "cartao1",
      mesFatura: "2026-12",
      de: "2027-01-01",
      ate: "2027-01-31",
    });
    expect(r.map((i) => i.id)).toEqual(["4", "5"]);
  });

  it("escopo fatura ignora TODOS os filtros: fatura sempre completa", () => {
    const r = aplicarFiltrosExtrato(ITENS, {
      escopo: "fatura",
      contaId: "cartao1",
      mesFatura: "2026-12",
      de: "2027-01-01",
      ate: "2027-01-31",
      tipo: "receita",
      natureza: "fixa",
      status: "pendente",
      categoriaId: "outra",
      busca: "nada a ver",
      valorMinCents: 999999,
      valorMaxCents: 1,
    });
    expect(r.map((i) => i.id)).toEqual(["4", "5"]);
    const t = totalizarExtrato(r);
    expect(t.gastosCents - t.estornosCents).toBe(0);
  });

  it("filtros combinados: tipo, natureza, status, categoria e busca sem acento", () => {
    expect(aplicarFiltrosExtrato(ITENS, { escopo: "geral", tipo: "gasto", natureza: "fixa" }).map((i) => i.id)).toEqual(["3"]);
    expect(aplicarFiltrosExtrato(ITENS, { escopo: "geral", status: "pendente" }).map((i) => i.id)).toEqual(["3"]);
    expect(aplicarFiltrosExtrato(ITENS, { escopo: "geral", busca: "farmacia" }).map((i) => i.id)).toEqual(["7"]);
    expect(aplicarFiltrosExtrato(ITENS, { escopo: "geral", busca: "ALIMENTACAO" }).map((i) => i.id)).toEqual(["2"]);
  });

  it("escopo divisao e conta recortam pelos ids", () => {
    expect(aplicarFiltrosExtrato(ITENS, { escopo: "divisao", divisaoId: "casa" })).toHaveLength(7);
    expect(aplicarFiltrosExtrato(ITENS, { escopo: "conta", contaId: "cartao1" }).map((i) => i.id)).toEqual(["4", "5"]);
  });
});

describe("periodoDoAtalho", () => {
  it("este mes e mes anterior com ultimo dia certo", () => {
    expect(periodoDoAtalho("este-mes", "2026-12-18")).toEqual({ de: "2026-12-01", ate: "2026-12-31" });
    expect(periodoDoAtalho("mes-anterior", "2026-01-10")).toEqual({ de: "2025-12-01", ate: "2025-12-31" });
    expect(periodoDoAtalho("mes-anterior", "2026-03-05")).toEqual({ de: "2026-02-01", ate: "2026-02-28" });
    expect(periodoDoAtalho("tudo", "2026-12-18")).toEqual({ de: null, ate: null });
  });
});

describe("montarCsvExtrato", () => {
  it("gera cabecalho, linhas com sinal e totais que conferem", () => {
    const csv = montarCsvExtrato(ITENS);
    expect(csv).toContain("Data;Descrição;Tipo;Natureza;Status");
    expect(csv).toContain("10/12/2026;Mercado;Gasto;Avulso;Pago;Alimentação;Banco;Casa;;-300,00");
    expect(csv).toContain("Estornos (abatem os gastos)");
    expect(csv).toContain("Saldo do período");
    expect(csv).toContain("3.120,00");
  });

  it("escapa ponto e virgula na descricao", () => {
    const csv = montarCsvExtrato([item({ descricao: "Compra; teste" })]);
    expect(csv).toContain('"Compra; teste"');
  });
});
