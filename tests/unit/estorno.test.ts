import { describe, expect, it } from "vitest";
import {
  camposRemovidosAoRestaurar,
  ehParcelaDeCompra,
  linhaRestaurada,
  montarEstornoAutomatico,
  motivoNaoEstornar,
  parcelasParaEstornarCompra,
  podeEstornar,
  retratoDaLinha,
} from "@/lib/estorno";

// Estorno em 1 toque: regras puras de elegibilidade, montagem do
// estorno automatico e o ciclo estornar -> desfazer com retrato
// (o Desfazer restaura o original INTEIRO, inclusive a data - o bug
// do app de origem era a data ficar a do estorno depois do desfazer).

describe("podeEstornar", () => {
  it("despesa comum pode", () => {
    expect(podeEstornar({ type: "expense" })).toBe(true);
  });

  it("parcela individual pode (estorno e' por parcela)", () => {
    expect(podeEstornar({ type: "expense", temEstorno: false })).toBe(true);
  });

  it.each(["income", "transfer", "estorno", "ajuste"])(
    "tipo %s nunca pode (receita, transferencia, estorno, rendimento/ajuste, pagamento de fatura)",
    (type) => {
      expect(podeEstornar({ type })).toBe(false);
    }
  );

  it("despesa ja estornada nao pode de novo (marca pela varredura do vinculo)", () => {
    expect(podeEstornar({ type: "expense", temEstorno: true })).toBe(false);
    expect(motivoNaoEstornar({ type: "expense", temEstorno: true })).toMatch(/já foi estornada/);
  });

  it("item legado nao pode", () => {
    expect(podeEstornar({ type: "expense", legado: true })).toBe(false);
    expect(motivoNaoEstornar({ type: "expense", legado: true })).toMatch(/importação antiga/);
  });

  it("a propria linha de estorno explica que ja e' o estorno", () => {
    expect(motivoNaoEstornar({ type: "estorno" })).toMatch(/já é o estorno/);
  });
});

describe("montarEstornoAutomatico", () => {
  const original = {
    id: "tx1",
    description: "Shopee",
    amountCents: 25990,
    accountId: "cartao1",
    contaTipo: "CARTAO",
    paidAt: null as string | null,
    installmentGroupId: "grupo1",
    installmentNumber: 2,
    installmentTotal: 3,
  };

  it("nasce pronto: hoje, valor integral, mesma conta, descricao e categoria Estorno", () => {
    const e = montarEstornoAutomatico(original, "cat-estorno", "2026-12-27");
    expect(e).toMatchObject({
      description: "Estorno · Shopee",
      type: "estorno",
      amountCents: 25990,
      date: "2026-12-27",
      accountId: "cartao1",
      categoryId: "cat-estorno",
      estornoOfId: "tx1",
      installmentGroupId: "grupo1",
      installmentNumber: 2,
      installmentTotal: 3,
    });
  });

  it("cartao: entra como nao pago (paidAt nulo)", () => {
    const e = montarEstornoAutomatico(original, "cat", "2026-12-27");
    expect(e.paidAt).toBeNull();
  });

  it("conta: herda o status pago do original", () => {
    const pago = montarEstornoAutomatico(
      { ...original, contaTipo: "CONTA", paidAt: "2026-12-05T10:00:00.000Z" },
      "cat",
      "2026-12-27"
    );
    expect(pago.paidAt).toBe("2026-12-05T10:00:00.000Z");
    const pendente = montarEstornoAutomatico(
      { ...original, contaTipo: "CONTA", paidAt: null },
      "cat",
      "2026-12-27"
    );
    expect(pendente.paidAt).toBeNull();
  });
});

// Simulacao em memoria do ciclo que o repo executa no banco:
// estornar grava o retrato ANTES e cria a linha do estorno; desfazer
// apaga a linha do estorno e restaura o original pelo retrato.
type Linha = Record<string, unknown>;

function cicloEstornarDesfazer(mutarNoMeio?: (original: Linha) => void) {
  const banco = new Map<string, Linha>();
  const original: Linha = {
    id: "tx1",
    account_id: "conta1",
    category_id: "cat-compras",
    description: "Loteria",
    type: "expense",
    amount_cents: 2000,
    date: "2026-12-25", // data original DIFERENTE de hoje
    paid_at: "2026-12-25T12:00:00.000Z",
    installment_group_id: null,
    estorno_of_id: null,
    notes: null,
  };
  banco.set("tx1", { ...original });

  // --- estornar (hoje = 2026-12-27) ---
  const retrato = retratoDaLinha(banco.get("tx1")!);
  const campos = montarEstornoAutomatico(
    {
      id: "tx1",
      description: "Loteria",
      amountCents: 2000,
      accountId: "conta1",
      contaTipo: "CONTA",
      paidAt: "2026-12-25T12:00:00.000Z",
    },
    "cat-estorno",
    "2026-12-27"
  );
  banco.set("est1", {
    id: "est1",
    account_id: campos.accountId,
    category_id: campos.categoryId,
    description: campos.description,
    type: campos.type,
    amount_cents: campos.amountCents,
    date: campos.date,
    paid_at: campos.paidAt,
    estorno_of_id: campos.estornoOfId,
  });

  // Mutacao intermediaria simulada (ex.: merge de sincronizacao).
  if (mutarNoMeio) mutarNoMeio(banco.get("tx1")!);

  // --- desfazer ---
  banco.delete("est1");
  const restaurada = linhaRestaurada(banco.get("tx1") ?? null, retrato);
  banco.set("tx1", restaurada);
  return { banco, retrato, original };
}

describe("ciclo estornar -> desfazer com retrato", () => {
  it("sem mutacao: original volta identico e o estorno some", () => {
    const { banco, original } = cicloEstornarDesfazer();
    expect(banco.has("est1")).toBe(false);
    expect(banco.get("tx1")).toEqual(original);
  });

  it("com mutacao intermediaria na DATA: desfazer volta a data ORIGINAL, nao a de hoje", () => {
    const { banco } = cicloEstornarDesfazer((linha) => {
      // O bug original: algo trocava a data do lancamento para a
      // data do estorno (hoje) e o desfazer mantinha a troca.
      linha.date = "2026-12-27";
    });
    expect(banco.get("tx1")!.date).toBe("2026-12-25");
  });

  it("com mutacao em varios campos: TODOS voltam ao retrato", () => {
    const { banco, original } = cicloEstornarDesfazer((linha) => {
      linha.date = "2026-12-27";
      linha.amount_cents = 9999;
      linha.description = "Descricao trocada";
      linha.paid_at = null;
      linha.category_id = "outra-categoria";
    });
    expect(banco.get("tx1")).toEqual(original);
  });

  it("campo que nao existia no retrato e' APAGADO na restauracao", () => {
    const { banco, original } = cicloEstornarDesfazer((linha) => {
      linha.campo_novo_da_sincronizacao = "x";
    });
    const restaurada = banco.get("tx1")!;
    expect("campo_novo_da_sincronizacao" in restaurada).toBe(false);
    expect(restaurada).toEqual(original);
    expect(
      camposRemovidosAoRestaurar(
        { ...original, campo_novo_da_sincronizacao: "x" },
        original
      )
    ).toEqual(["campo_novo_da_sincronizacao"]);
  });

  it("o retrato e' copia profunda: mexer no original depois nao o contamina", () => {
    const linha: Linha = { id: "a", date: "2026-12-25", aninhado: { x: 1 } };
    const retrato = retratoDaLinha(linha);
    (linha.aninhado as { x: number }).x = 2;
    linha.date = "2026-12-27";
    expect(retrato.date).toBe("2026-12-25");
    expect((retrato.aninhado as { x: number }).x).toBe(1);
  });
});

describe("estorno de compra parcelada: escopo (NOVO-07)", () => {
  it("só parcela de compra (grupo + total > 1) pergunta o escopo", () => {
    expect(ehParcelaDeCompra({ installmentGroupId: "g1", installmentTotal: 12 })).toBe(true);
    expect(ehParcelaDeCompra({ installmentGroupId: "g1", installmentTotal: 1 })).toBe(false);
    expect(ehParcelaDeCompra({ installmentGroupId: null, installmentTotal: 12 })).toBe(false);
    expect(ehParcelaDeCompra({ installmentGroupId: null, installmentTotal: null })).toBe(false);
  });

  it("compra inteira: estorna só as parcelas ainda não estornadas e não legadas", () => {
    const parcelas = [
      { id: "p1", temEstorno: true }, // já estornada: fora
      { id: "p2" },
      { id: "p3", legado: true }, // legado: fora
      { id: "p4", temEstorno: false, legado: false },
    ];
    expect(parcelasParaEstornarCompra(parcelas).map((p) => p.id)).toEqual(["p2", "p4"]);
  });

  it("compra inteira com tudo pendente devolve todas, na ordem", () => {
    const parcelas = [{ id: "p1" }, { id: "p2" }, { id: "p3" }];
    expect(parcelasParaEstornarCompra(parcelas).map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
  });
});
