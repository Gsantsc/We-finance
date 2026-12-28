import { describe, expect, it } from "vitest";
import {
  agruparContas,
  composicaoFatura,
  faturaPrincipal,
  filtrarFaturas,
  gastosPorCategoriaFatura,
  categoriaEfetivaItemFatura,
  resumoMovimentos,
  rotuloMovimento,
  rotuloStatusFatura,
  type FaturaSimples,
} from "@/lib/contasCartoes";
import { ehLegadoImportado, montarFaturas, resumirCartao, type ConfigCartao } from "@/lib/cartao";
import { fixaVigenteNoMes } from "@/lib/rules";
import { contaEhAlerta, faturasAlerta } from "@/lib/sino";

const cfg: ConfigCartao = { limiteCents: 100000, diaFechamento: 10, diaVencimento: 17 };

function fatura(parcial: Partial<FaturaSimples> & { mesFatura: string }): FaturaSimples {
  return {
    vencimento: `${parcial.mesFatura}-17`,
    total: 0,
    pago: 0,
    restante: 0,
    status: "fechada",
    itens: [],
    ...parcial,
  };
}

describe("agruparContas", () => {
  it("separa Contas, Cartões de crédito e Investimento/CDI", () => {
    const g = agruparContas([
      { id: "1", type: "CORRENTE" },
      { id: "2", type: "CARTAO" },
      { id: "3", type: "INVESTIMENTO" },
      { id: "4", type: "VALE_ALIMENTACAO" },
      { id: "5", type: "POUPANCA" },
    ]);
    expect(g.contas.map((c) => c.id)).toEqual(["1", "4", "5"]);
    expect(g.cartoes.map((c) => c.id)).toEqual(["2"]);
    expect(g.investimentos.map((c) => c.id)).toEqual(["3"]);
  });
});

describe("filtrarFaturas (abas A pagar/Pagos/Todas)", () => {
  const faturas = [
    fatura({ mesFatura: "2026-11", status: "paga", restante: 0 }),
    fatura({ mesFatura: "2026-12", status: "vencida", restante: 100 }),
    fatura({ mesFatura: "2027-01", status: "aberta", restante: 50 }),
    fatura({ mesFatura: "2027-02", status: "futura", restante: 30 }),
  ];
  it("A pagar mostra só quem falta pagar, mais recente primeiro", () => {
    expect(filtrarFaturas(faturas, "a_pagar", null).map((f) => f.mesFatura)).toEqual([
      "2027-02",
      "2027-01",
      "2026-12",
    ]);
  });
  it("Pagos mostra só quitadas; Todas mostra tudo; mês filtra uma só", () => {
    expect(filtrarFaturas(faturas, "pagos", null).map((f) => f.mesFatura)).toEqual(["2026-11"]);
    expect(filtrarFaturas(faturas, "todas", null)).toHaveLength(4);
    expect(filtrarFaturas(faturas, "todas", "2026-12").map((f) => f.mesFatura)).toEqual(["2026-12"]);
    expect(filtrarFaturas(faturas, "pagos", "2026-12")).toEqual([]);
  });
});

describe("composicaoFatura", () => {
  it("compras − estornos = total e pago + restante = total, ao centavo", () => {
    const c = composicaoFatura(
      fatura({
        mesFatura: "2026-12",
        total: 123.45,
        pago: 23.45,
        restante: 100,
        itens: [
          { valor: 100.1, tipo: "compra" },
          { valor: 33.35, tipo: "compra" },
          { valor: -10, tipo: "estorno" },
        ],
      })
    );
    expect(c.comprasCents).toBe(13345);
    expect(c.estornosCents).toBe(1000);
    expect(c.bate).toBe(true);
  });
  it("crédito a favor entra na conta sem quebrar a soma", () => {
    const c = composicaoFatura(
      fatura({
        mesFatura: "2026-12",
        total: -20,
        pago: 30,
        restante: 0,
        itens: [
          { valor: 10, tipo: "compra" },
          { valor: -30, tipo: "estorno" },
        ],
      })
    );
    expect(c.creditoCents).toBe(5000);
    expect(c.bate).toBe(true);
  });
  it("aponta quando não bate (não inventa ajuste)", () => {
    const c = composicaoFatura(
      fatura({ mesFatura: "2026-12", total: 999, restante: 999, itens: [{ valor: 10, tipo: "compra" }] })
    );
    expect(c.bate).toBe(false);
  });
});

describe("faturaPrincipal", () => {
  it("prefere a fatura a pagar, depois a aberta, depois a mais recente a pagar", () => {
    const aPagar = fatura({ mesFatura: "2026-12", restante: 10 });
    const aberta = fatura({ mesFatura: "2027-01", restante: 5, status: "aberta" });
    expect(
      faturaPrincipal({ resumo: { faturaAPagar: aPagar, faturaAberta: aberta }, faturas: [aberta, aPagar] })
    ).toBe(aPagar);
    expect(faturaPrincipal({ resumo: null, faturas: [aPagar, aberta] })).toBe(aberta);
    expect(faturaPrincipal({ resumo: null, faturas: [] })).toBeNull();
  });

  it("NOVO-08: sem resumo, abre na fatura em aberto - nunca na ultima fatura do parcelamento", () => {
    const paga = fatura({ mesFatura: "2026-11", status: "paga", restante: 0 });
    const aberta = fatura({ mesFatura: "2027-01", status: "aberta", restante: 50 });
    const futuras = [
      fatura({ mesFatura: "2027-02", status: "futura", restante: 30 }),
      fatura({ mesFatura: "2027-03", status: "futura", restante: 30 }),
      fatura({ mesFatura: "2027-12", status: "futura", restante: 30 }),
    ];
    const escolhida = faturaPrincipal({ resumo: null, faturas: [paga, aberta, ...futuras] });
    expect(escolhida?.mesFatura).toBe("2027-01");
  });

  it("NOVO-08: sem fatura aberta, abre na proxima a vencer com valor a pagar", () => {
    const paga = fatura({ mesFatura: "2026-12", status: "paga", restante: 0 });
    const fechada = fatura({ mesFatura: "2027-01", status: "fechada", restante: 80 });
    const futura = fatura({ mesFatura: "2027-06", status: "futura", restante: 30 });
    const escolhida = faturaPrincipal({ resumo: null, faturas: [futura, paga, fechada] });
    expect(escolhida?.mesFatura).toBe("2027-01");
  });
});

describe("legado importado futuro/pré-D0 nunca vira vencida", () => {
  it("ehLegadoImportado: pré-D0 e futuro na importação sim; parcela e manual não", () => {
    const base = { fingerprint: "mc-lanc-x", criadoEm: "2026-12-20" };
    expect(ehLegadoImportado({ ...base, data: "2026-10-05" }, "2026-11")).toBe(true); // pré-D0
    expect(ehLegadoImportado({ ...base, data: "2027-02-05", billId: "b1" }, "2026-11")).toBe(true); // fixa futura
    expect(ehLegadoImportado({ ...base, data: "2027-02-05", installmentGroupId: "g1" }, "2026-11")).toBe(false);
    expect(ehLegadoImportado({ ...base, data: "2027-02-05", parcelaTotal: 3 }, "2026-11")).toBe(false);
    expect(ehLegadoImportado({ data: "2026-10-05", fingerprint: null }, "2026-11")).toBe(false); // manual
    expect(ehLegadoImportado({ ...base, data: "2026-12-05" }, "2026-11")).toBe(false); // importado normal
    // Item futuro da fatura ABERTA na importacao (fecha 18, vence 25;
    // importado 22/12, item de 10/01 cai na aberta de janeiro): a
    // conversao preserva de proposito, nao e' legado. O de 23/01 cai
    // na fatura de fevereiro e continua legado.
    const cartao = { diaFechamento: 18, diaVencimento: 25 };
    expect(
      ehLegadoImportado({ ...base, criadoEm: "2026-12-22", data: "2027-01-10", billId: "b1", ...cartao }, "2026-11")
    ).toBe(false);
    expect(
      ehLegadoImportado({ ...base, criadoEm: "2026-12-22", data: "2026-12-23", billId: "b1", ...cartao }, "2026-11")
    ).toBe(false);
    expect(
      ehLegadoImportado({ ...base, criadoEm: "2026-12-22", data: "2027-01-23", billId: "b1", ...cartao }, "2026-11")
    ).toBe(true);
    // Ocorrência gerada antes do molde começar a gerar também é legado.
    expect(
      ehLegadoImportado(
        { data: "2026-10-05", billId: "b1", occurrenceMonth: "2026-10", gerarAPartirDe: "2026-11" },
        null
      )
    ).toBe(true);
  });

  it("fatura só de legado vencida no calendário fica fechada, restante intacto", () => {
    const faturas = montarFaturas(
      [{ id: "leg", descricao: "Fixa antiga", data: "2026-10-05", valorCents: 30000, tipo: "compra", legado: true }],
      [],
      cfg,
      "2026-12-22"
    );
    expect(faturas[0].status).toBe("fechada");
    expect(faturas[0].restanteCents).toBe(30000);
    expect(faturas[0].legadoCents).toBe(30000);
    expect(faturas[0].restanteRealCents).toBe(0);
    // E não é escolhida como fatura a pagar agora.
    expect(resumirCartao(faturas, cfg, "2026-12-22").faturaAPagar).toBeNull();
    expect(
      rotuloStatusFatura({
        status: faturas[0].status,
        legado: 300,
        restante: 300,
        restanteReal: 0,
      })
    ).toContain("a conferir");
  });

  it("fatura mista: só a parte real vencida chama de vencida", () => {
    const faturas = montarFaturas(
      [
        { id: "leg", descricao: "Legado", data: "2026-11-20", valorCents: 30000, tipo: "compra", legado: true },
        { id: "real", descricao: "Compra", data: "2026-11-21", valorCents: 10000, tipo: "compra" },
      ],
      [],
      cfg,
      "2026-12-22"
    );
    expect(faturas[0].status).toBe("vencida");
    expect(faturas[0].restanteRealCents).toBe(10000);
    // Pagando a parte real, sobra só legado: deixa de ser vencida/parcial.
    const pagas = montarFaturas(
      [
        { id: "leg", descricao: "Legado", data: "2026-11-20", valorCents: 30000, tipo: "compra", legado: true },
        { id: "real", descricao: "Compra", data: "2026-11-21", valorCents: 10000, tipo: "compra" },
      ],
      [{ mesFatura: "2026-12", valorCents: 10000, data: "2026-12-18" }],
      cfg,
      "2026-12-22"
    );
    expect(pagas[0].status).toBe("fechada");
    expect(pagas[0].restanteRealCents).toBe(0);
  });

  it("sino: fatura só de legado não alerta; mista alerta só o restante real", () => {
    const cartoes = [
      {
        id: "c1",
        name: "Cartão",
        configurado: true,
        faturas: [
          { mesFatura: "2026-12", vencimento: "2026-12-17", restante: 300, restanteReal: 0 },
          { mesFatura: "2027-01", vencimento: "2026-12-25", restante: 400, restanteReal: 100 },
        ],
      },
    ];
    const alertas = faturasAlerta(cartoes, "2026-12-22");
    expect(alertas).toHaveLength(1);
    expect(alertas[0]).toMatchObject({ mesFatura: "2027-01", valor: 100, vencida: false });
  });

  it("sino/contas: fixa futura, pausada ou encerrada não é vencida", () => {
    expect(fixaVigenteNoMes({ ativa: true, gerarAPartirDe: "2027-01" }, "2026-12")).toBe(false);
    expect(fixaVigenteNoMes({ ativa: true, inicio: "2027-02" }, "2026-12")).toBe(false);
    expect(fixaVigenteNoMes({ ativa: true, fim: "2026-11" }, "2026-12")).toBe(false);
    expect(fixaVigenteNoMes({ ativa: false }, "2026-12")).toBe(false);
    expect(fixaVigenteNoMes({ ativa: true, inicio: "2026-11", gerarAPartirDe: "2026-11" }, "2026-12")).toBe(true);

    const vencida = {
      id: "b1",
      name: "Fixa",
      amount: 100,
      pagoEsteMes: false,
      vencido: true,
      diasAteVencer: -5,
    };
    expect(contaEhAlerta({ ...vencida, gerarAPartirDe: "2027-01" }, "2026-12")).toBe(false);
    expect(contaEhAlerta({ ...vencida, estado: "encerrada" }, "2026-12")).toBe(false);
    expect(contaEhAlerta({ ...vencida, ativa: false }, "2026-12")).toBe(false);
    expect(contaEhAlerta(vencida, "2026-12")).toBe(true);
  });
});

describe("resumoMovimentos (folha de detalhe da conta)", () => {
  it("entrou, saiu e saldo do recorte batem ao centavo", () => {
    const r = resumoMovimentos([
      { amount: 1000.1, type: "income" },
      { amount: -250.25, type: "expense" },
      { amount: -0.05, type: "expense" },
      { amount: 49.9, type: "transfer", transferDirection: "in" },
    ]);
    expect(r.entrouCents).toBe(105000);
    expect(r.saiuCents).toBe(25030);
    expect(r.saldoCents).toBe(105000 - 25030);
    expect(r.quantidade).toBe(4);
  });
  it("lista vazia zera tudo", () => {
    expect(resumoMovimentos([])).toEqual({
      entrouCents: 0,
      saiuCents: 0,
      saldoCents: 0,
      quantidade: 0,
    });
  });
});

describe("rotuloMovimento", () => {
  it("transferência, estorno, entrada e saída na linguagem do dia a dia", () => {
    expect(rotuloMovimento({ amount: 10, type: "transfer", transferDirection: "in" })).toContain("entrou");
    expect(rotuloMovimento({ amount: -10, type: "transfer", transferDirection: "out" })).toContain("saiu");
    expect(rotuloMovimento({ amount: 10, type: "estorno" })).toContain("Estorno");
    expect(rotuloMovimento({ amount: 10, estornoOfId: "x" })).toContain("Estorno");
    expect(rotuloMovimento({ amount: 10, type: "income" })).toBe("Entrou");
    expect(rotuloMovimento({ amount: -10, type: "expense" })).toBe("Saiu");
    expect(rotuloMovimento({ amount: -10 })).toBe("Saiu");
  });
});

describe("gastosPorCategoriaFatura", () => {
  it("líquido de estorno na categoria da compra, percentual e ordem", () => {
    const itens = [
      { id: "a", valor: 100, tipo: "compra" as const, categoria: "Alimentação", categoriaIcone: "🍽️" },
      { id: "b", valor: 50, tipo: "compra" as const, categoria: "Transporte" },
      { id: "e", valor: -20, tipo: "estorno" as const, categoria: "Estorno", estornoDeId: "a" },
      { id: "c", valor: 10, tipo: "compra" as const, categoria: null },
    ];
    const g = gastosPorCategoriaFatura(itens);
    expect(g.map((x) => [x.categoria, x.liquidoCents])).toEqual([
      ["Alimentação", 8000],
      ["Transporte", 5000],
      ["Sem categoria", 1000],
    ]);
    expect(g[0].percentual).toBeCloseTo(57.142857);
    expect(g[0].estornosCents).toBe(2000);
    expect(categoriaEfetivaItemFatura(itens[2], itens)).toBe("Alimentação");
  });
});
