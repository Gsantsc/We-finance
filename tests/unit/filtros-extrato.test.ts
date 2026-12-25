import { describe, expect, it } from "vitest";
import {
  FILTROS_EXTRATO_VAZIOS,
  centsDoParametro,
  contarFiltrosAtivos,
  filtrosValidos,
  lancamentoPendente,
  linhaPassaNosFiltros,
  normalizarTextoBusca,
  queryDosFiltros,
  totaisDoRecorte,
  type LinhaExtratoFiltro,
} from "@/lib/filtrosExtrato";

const linha = (p: Partial<LinhaExtratoFiltro>): LinhaExtratoFiltro => ({
  description: "Mercado",
  amount: -100,
  type: "expense",
  paidAt: "2026-12-01",
  account: { id: "a1", name: "Conta principal", type: "CORRENTE" },
  category: { id: "c1", name: "Alimentação" },
  ...p,
});

describe("busca sem acento", () => {
  it("normaliza acento, caixa e espaços", () => {
    expect(normalizarTextoBusca("  Açaí   da Ana ")).toBe("acai da ana");
  });
  it("acha por descrição, conta, categoria e pessoa da divisão", () => {
    const l = linha({
      description: "Açaí",
      divisoes: [{ pessoa: "José" }],
    });
    expect(linhaPassaNosFiltros(l, { ...FILTROS_EXTRATO_VAZIOS, busca: "acai" })).toBe(true);
    expect(linhaPassaNosFiltros(l, { ...FILTROS_EXTRATO_VAZIOS, busca: "alimentacao" })).toBe(true);
    expect(linhaPassaNosFiltros(l, { ...FILTROS_EXTRATO_VAZIOS, busca: "jose acai" })).toBe(true);
    expect(linhaPassaNosFiltros(l, { ...FILTROS_EXTRATO_VAZIOS, busca: "pizza" })).toBe(false);
  });
});

describe("filtros do recorte", () => {
  it("conta, categoria e tipo", () => {
    const l = linha({});
    expect(linhaPassaNosFiltros(l, { ...FILTROS_EXTRATO_VAZIOS, accountId: "a1" })).toBe(true);
    expect(linhaPassaNosFiltros(l, { ...FILTROS_EXTRATO_VAZIOS, accountId: "a2" })).toBe(false);
    expect(linhaPassaNosFiltros(l, { ...FILTROS_EXTRATO_VAZIOS, categoryId: "c2" })).toBe(false);
    expect(linhaPassaNosFiltros(l, { ...FILTROS_EXTRATO_VAZIOS, tipo: "despesa" })).toBe(true);
    expect(linhaPassaNosFiltros(l, { ...FILTROS_EXTRATO_VAZIOS, tipo: "receita" })).toBe(false);
    expect(
      linhaPassaNosFiltros(linha({ type: "transfer", amount: -50 }), {
        ...FILTROS_EXTRATO_VAZIOS,
        tipo: "transferencia",
      })
    ).toBe(true);
    expect(
      linhaPassaNosFiltros(linha({ type: "estorno", amount: 50 }), {
        ...FILTROS_EXTRATO_VAZIOS,
        tipo: "estorno",
      })
    ).toBe(true);
  });

  it("faixa de valor usa o valor absoluto, inclusive nas pontas", () => {
    const l = linha({ amount: -100.5 });
    const f = { ...FILTROS_EXTRATO_VAZIOS, valorMinCents: 10050, valorMaxCents: 10050 };
    expect(linhaPassaNosFiltros(l, f)).toBe(true);
    expect(linhaPassaNosFiltros(l, { ...f, valorMinCents: 10051 })).toBe(false);
    expect(linhaPassaNosFiltros(l, { ...f, valorMinCents: null, valorMaxCents: 10049 })).toBe(false);
  });

  it("pago/pendente: boleto pendente, cartão não é pendente, transferência é fato", () => {
    expect(lancamentoPendente({ type: "expense", paidAt: null, accountType: "CORRENTE" })).toBe(true);
    expect(lancamentoPendente({ type: "income", paidAt: null, accountType: "CORRENTE" })).toBe(true);
    expect(lancamentoPendente({ type: "expense", paidAt: "2026-12-01", accountType: "CORRENTE" })).toBe(false);
    // Compra no cartão: paid_at vazio para sempre; pendente é a fatura.
    expect(lancamentoPendente({ type: "expense", paidAt: null, accountType: "CARTAO" })).toBe(false);
    expect(lancamentoPendente({ type: "transfer", paidAt: null, accountType: "CORRENTE" })).toBe(false);
    expect(lancamentoPendente({ type: "estorno", paidAt: null, accountType: "CARTAO" })).toBe(false);

    const boleto = linha({ paidAt: null });
    expect(linhaPassaNosFiltros(boleto, { ...FILTROS_EXTRATO_VAZIOS, status: "pendente" })).toBe(true);
    expect(linhaPassaNosFiltros(boleto, { ...FILTROS_EXTRATO_VAZIOS, status: "pago" })).toBe(false);
  });
});

describe("totais do recorte batem com as linhas", () => {
  it("entrou/saiu/resultado sem transferência; estorno abate o saiu; soma fecha", () => {
    const t = totaisDoRecorte([
      { amount: 1000, type: "income" },
      { amount: -300.25, type: "expense" },
      { amount: 50.25, type: "estorno" },
      { amount: -200, type: "transfer" },
      { amount: 200, type: "transfer" },
    ]);
    expect(t.quantidade).toBe(5);
    expect(t.entrouCents).toBe(100000);
    expect(t.saiuCents).toBe(25000);
    expect(t.resultadoCents).toBe(75000);
    expect(t.somaCents).toBe(75000);
  });
  it("recorte só de transferências: resultado zero, soma mostra os lados", () => {
    const t = totaisDoRecorte([{ amount: -200, type: "transfer" }]);
    expect(t.resultadoCents).toBe(0);
    expect(t.somaCents).toBe(-20000);
  });
});

describe("estado dos filtros", () => {
  it("conta ativos e monta a query", () => {
    const f = {
      ...FILTROS_EXTRATO_VAZIOS,
      busca: "açaí",
      tipo: "despesa" as const,
      valorMinCents: 1000,
    };
    expect(contarFiltrosAtivos(f)).toBe(3);
    expect(contarFiltrosAtivos(FILTROS_EXTRATO_VAZIOS)).toBe(0);
    const q = queryDosFiltros(f);
    expect(q).toContain("tipo=despesa");
    expect(q).toContain("valorMin=1000");
    expect(queryDosFiltros(FILTROS_EXTRATO_VAZIOS)).toBe("");
  });
  it("faixa invertida ou inválida é corrigida uma vez só", () => {
    const f = filtrosValidos({
      ...FILTROS_EXTRATO_VAZIOS,
      valorMinCents: 5000,
      valorMaxCents: 1000,
    });
    expect(f.valorMinCents).toBe(1000);
    expect(f.valorMaxCents).toBe(5000);
    expect(
      filtrosValidos({ ...FILTROS_EXTRATO_VAZIOS, valorMinCents: -1 }).valorMinCents
    ).toBeNull();
  });
});

describe("parametro de faixa ausente", () => {
  it("ausente/vazio/zero = sem limite, nunca faixa 0..0 (Extrato vazio)", () => {
    expect(centsDoParametro(null)).toBeNull();
    expect(centsDoParametro(undefined)).toBeNull();
    expect(centsDoParametro("")).toBeNull();
    expect(centsDoParametro("0")).toBeNull();
    expect(centsDoParametro("1500")).toBe(1500);
    expect(filtrosValidos({ ...FILTROS_EXTRATO_VAZIOS, valorMaxCents: 0 }).valorMaxCents).toBeNull();
  });
});
