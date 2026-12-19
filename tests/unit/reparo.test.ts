import { describe, expect, it } from "vitest";
import {
  detectarCandidatosReparo,
  simularReparo,
  type ContaReparo,
  type FaturaReparo,
  type LancamentoReparo,
} from "@/lib/reparo";

const contas: ContaReparo[] = [
  { id: "banco1", name: "PagBank", type: "CORRENTE" },
  { id: "banco2", name: "Mercado Pago", type: "CORRENTE" },
  { id: "cartao1", name: "Cartão Azul", type: "CARTAO" },
];

function lanc(p: Partial<LancamentoReparo> & { id: string }): LancamentoReparo {
  return {
    accountId: "banco1",
    type: "expense",
    amountCents: 10000,
    date: "2026-12-10",
    description: "Lançamento",
    paidAt: "2026-12-10",
    installmentGroupId: null,
    estornoOfId: null,
    transferGroupId: null,
    temSplit: false,
    temEstornoFilho: false,
    ...p,
  };
}

const faturaDez: FaturaReparo = {
  accountId: "cartao1",
  mesFatura: "2026-12",
  fechamento: "2026-12-15",
  vencimento: "2026-12-23",
  totalCents: 59073,
  pagoCents: 0,
  restanteCents: 59073,
};

describe("detectarCandidatosReparo — transferências", () => {
  it("acha o par despesa×receita de mesmo valor em contas diferentes", () => {
    const { candidatos } = detectarCandidatosReparo(
      [
        lanc({ id: "s1", amountCents: 553200, date: "2026-12-15", description: "Transferência" }),
        lanc({ id: "e1", accountId: "banco2", type: "income", amountCents: 553200, date: "2026-12-15", description: "Transferência" }),
      ],
      contas,
      [],
      new Set()
    );
    expect(candidatos).toHaveLength(1);
    expect(candidatos[0].tipo).toBe("transferencia");
    expect(candidatos[0].saidaId).toBe("s1");
    expect(candidatos[0].entradaId).toBe("e1");
    expect(candidatos[0].diasDiferenca).toBe(0);
  });

  it("aceita janela de 2 dias e recusa 3", () => {
    const base = [
      lanc({ id: "s1", amountCents: 5000, date: "2026-12-10" }),
      lanc({ id: "e1", accountId: "banco2", type: "income", amountCents: 5000, date: "2026-12-12" }),
    ];
    expect(detectarCandidatosReparo(base, contas, [], new Set()).candidatos).toHaveLength(1);
    const longe = [base[0], { ...base[1], date: "2026-12-13" }];
    expect(detectarCandidatosReparo(longe, contas, [], new Set()).candidatos).toHaveLength(0);
  });

  it("não pareia na mesma conta nem valores diferentes (armadilhas)", () => {
    const { candidatos } = detectarCandidatosReparo(
      [
        lanc({ id: "s1", amountCents: 5000 }),
        lanc({ id: "e1", type: "income", amountCents: 5000 }), // mesma conta
        lanc({ id: "e2", accountId: "banco2", type: "income", amountCents: 5001 }), // valor diferente
      ],
      contas,
      [],
      new Set()
    );
    expect(candidatos).toHaveLength(0);
  });

  it("cada lançamento entra em no máximo um par (vence a menor distância)", () => {
    const { candidatos } = detectarCandidatosReparo(
      [
        lanc({ id: "s1", amountCents: 5000, date: "2026-12-10" }),
        lanc({ id: "e1", accountId: "banco2", type: "income", amountCents: 5000, date: "2026-12-12" }),
        lanc({ id: "e2", accountId: "banco2", type: "income", amountCents: 5000, date: "2026-12-10" }),
      ],
      contas,
      [],
      new Set()
    );
    expect(candidatos).toHaveLength(1);
    expect(candidatos[0].entradaId).toBe("e2");
  });

  it("ignora quem já é transferência, parcela e estorno", () => {
    const { candidatos } = detectarCandidatosReparo(
      [
        lanc({ id: "s1", amountCents: 5000, transferGroupId: "g1", type: "transfer" }),
        lanc({ id: "s2", amountCents: 5000, installmentGroupId: "p1" }),
        lanc({ id: "e1", accountId: "banco2", type: "income", amountCents: 5000 }),
      ],
      contas,
      [],
      new Set()
    );
    expect(candidatos).toHaveLength(0);
  });

  it("recusado não volta a ser sugerido", () => {
    const lancamentos = [
      lanc({ id: "s1", amountCents: 5000 }),
      lanc({ id: "e1", accountId: "banco2", type: "income", amountCents: 5000 }),
    ];
    const recusados = new Set(["transf:s1:e1"]);
    expect(detectarCandidatosReparo(lancamentos, contas, [], recusados).candidatos).toHaveLength(0);
  });
});

describe("detectarCandidatosReparo — faturas", () => {
  it("acha pagamento exato: valor igual ao restante na janela", () => {
    const { candidatos } = detectarCandidatosReparo(
      [lanc({ id: "p1", accountId: "banco2", amountCents: 59073, date: "2026-12-16", description: "Pagamento fatura" })],
      contas,
      [faturaDez],
      new Set()
    );
    expect(candidatos).toHaveLength(1);
    expect(candidatos[0].tipo).toBe("fatura");
    expect(candidatos[0].fatura?.confianca).toBe("exata");
    expect(candidatos[0].fatura?.mesFatura).toBe("2026-12");
  });

  it("respeita a janela: antes do fechamento e depois de vencimento+10 não casam", () => {
    const antes = [lanc({ id: "p1", accountId: "banco2", amountCents: 59073, date: "2026-12-14" })];
    expect(detectarCandidatosReparo(antes, contas, [faturaDez], new Set()).candidatos).toHaveLength(0);
    const depois = [lanc({ id: "p1", accountId: "banco2", amountCents: 59073, date: "2027-01-03" })];
    expect(detectarCandidatosReparo(depois, contas, [faturaDez], new Set()).candidatos).toHaveLength(0);
    const limite = [lanc({ id: "p1", accountId: "banco2", amountCents: 59073, date: "2027-01-02" })];
    expect(detectarCandidatosReparo(limite, contas, [faturaDez], new Set()).candidatos).toHaveLength(1);
  });

  it("provável: perto do restante (98%) entra; longe (50% sem falar de fatura) não", () => {
    const fatura: FaturaReparo = { ...faturaDez, totalCents: 498854, restanteCents: 498854 };
    const perto = [lanc({ id: "p1", accountId: "banco2", amountCents: 490945, date: "2026-12-16", description: "Pagamento fatura PicPay" })];
    const achado = detectarCandidatosReparo(perto, contas, [fatura], new Set()).candidatos;
    expect(achado).toHaveLength(1);
    expect(achado[0].fatura?.confianca).toBe("provavel");

    const longe = [lanc({ id: "p1", accountId: "banco2", amountCents: 200000, date: "2026-12-16", description: "Mercado" })];
    expect(detectarCandidatosReparo(longe, contas, [fatura], new Set()).candidatos).toHaveLength(0);
  });

  it("armadilha: aluguel de 95% do restante sem pista na descrição não vira provável", () => {
    const fatura: FaturaReparo = { ...faturaDez, totalCents: 629733, restanteCents: 629733 };
    const aluguel = [lanc({ id: "d1", amountCents: 600000, date: "2026-12-16", description: "Aluguel" })];
    expect(detectarCandidatosReparo(aluguel, contas, [fatura], new Set()).candidatos).toHaveLength(0);
    // Com pista na descrição, o mesmo valor entra como provável.
    const comPista = [lanc({ id: "d1", amountCents: 600000, date: "2026-12-16", description: "Pagamento fatura cartão" })];
    expect(detectarCandidatosReparo(comPista, contas, [fatura], new Set()).candidatos).toHaveLength(1);
  });

  it("exata suprime provável concorrente da mesma fatura", () => {
    const fatura: FaturaReparo = { ...faturaDez, totalCents: 629733, restanteCents: 629733 };
    const { candidatos } = detectarCandidatosReparo(
      [
        lanc({ id: "d1", amountCents: 600000, date: "2026-12-16", description: "Pagamento fatura cartão" }),
        lanc({ id: "p1", accountId: "banco2", amountCents: 629733, date: "2026-12-17", description: "Pagamento fatura" }),
      ],
      contas,
      [fatura],
      new Set()
    );
    expect(candidatos).toHaveLength(1);
    expect(candidatos[0].saidaId).toBe("p1");
    expect(candidatos[0].fatura?.confianca).toBe("exata");
  });

  it("despesa no próprio cartão nunca é pagamento de fatura", () => {
    const { candidatos } = detectarCandidatosReparo(
      [lanc({ id: "c1", accountId: "cartao1", amountCents: 59073, date: "2026-12-16" })],
      contas,
      [faturaDez],
      new Set()
    );
    expect(candidatos).toHaveLength(0);
  });

  it("duplicado: fatura já paga com despesa importada de mesmo valor", () => {
    const paga: FaturaReparo = { ...faturaDez, pagoCents: 59073, restanteCents: 0 };
    const { candidatos } = detectarCandidatosReparo(
      [lanc({ id: "p1", accountId: "banco2", amountCents: 59073, date: "2026-12-16", description: "Pagamento fatura" })],
      contas,
      [paga],
      new Set()
    );
    expect(candidatos).toHaveLength(1);
    expect(candidatos[0].tipo).toBe("duplicado");
  });

  it("ambíguo: par de transferência que também casa com fatura vira escolha manual", () => {
    const fatura: FaturaReparo = { ...faturaDez, totalCents: 400000, restanteCents: 400000 };
    const { candidatos } = detectarCandidatosReparo(
      [
        lanc({ id: "s1", accountId: "banco2", amountCents: 400000, date: "2026-12-16", description: "Movimento" }),
        lanc({ id: "e1", accountId: "banco1", type: "income", amountCents: 400000, date: "2026-12-16", description: "Movimento" }),
      ],
      contas,
      [fatura],
      new Set()
    );
    expect(candidatos).toHaveLength(1);
    expect(candidatos[0].tipo).toBe("ambiguo");
    expect(candidatos[0].entradaId).toBe("e1");
    expect(candidatos[0].fatura?.mesFatura).toBe("2026-12");
  });
});

describe("detectarCandidatosReparo — revisão manual", () => {
  it("split e estorno vão para revisão manual, não para candidato", () => {
    const { candidatos, revisaoManual } = detectarCandidatosReparo(
      [
        lanc({ id: "s1", amountCents: 5000, temSplit: true }),
        lanc({ id: "e1", accountId: "banco2", type: "income", amountCents: 5000 }),
        lanc({ id: "s2", amountCents: 7000, temEstornoFilho: true }),
        lanc({ id: "e2", accountId: "banco2", type: "income", amountCents: 7000 }),
      ],
      contas,
      [],
      new Set()
    );
    expect(candidatos).toHaveLength(0);
    expect(revisaoManual.map((r) => r.lancamentoId).sort()).toEqual(["s1", "s2"]);
  });

  it("lançamento dividido sem par não polui a revisão manual", () => {
    const { revisaoManual } = detectarCandidatosReparo(
      [lanc({ id: "s1", amountCents: 12345, temSplit: true, description: "Pastel dividido" })],
      contas,
      [],
      new Set()
    );
    expect(revisaoManual).toHaveLength(0);
  });
});

describe("simularReparo", () => {
  it("dezembro completo fecha nos números dourados", () => {
    // Dezembro fictício equivalente ao caso provado: receitas reais
    // 16.422,49 + pares 13.023,84; despesas reais 17.036,18 + pares
    // 13.023,84 + fatura 6.297,33.
    const lancamentos: LancamentoReparo[] = [
      lanc({ id: "r1", type: "income", amountCents: 1642249, date: "2026-12-05", description: "Salários" }),
      lanc({ id: "d1", amountCents: 1703618, date: "2026-12-20", description: "Despesas do mês" }),
      lanc({ id: "s1", amountCents: 1302384, date: "2026-12-15", description: "Transferência" }),
      lanc({ id: "e1", accountId: "banco2", type: "income", amountCents: 1302384, date: "2026-12-15", description: "Transferência" }),
      lanc({ id: "p1", accountId: "banco2", amountCents: 629733, date: "2026-12-16", description: "Pagamento fatura" }),
    ];
    const fatura: FaturaReparo = { ...faturaDez, totalCents: 629733, restanteCents: 629733 };
    const { candidatos } = detectarCandidatosReparo(lancamentos, contas, [fatura], new Set());
    expect(candidatos).toHaveLength(2);
    const resumo = simularReparo(lancamentos, candidatos, new Set(candidatos.map((c) => c.chave)));
    expect(resumo).toHaveLength(1);
    expect(resumo[0].entrouAntesCents).toBe(2944633);
    expect(resumo[0].saiuAntesCents).toBe(3635735);
    expect(resumo[0].entrouDepoisCents).toBe(1642249);
    expect(resumo[0].saiuDepoisCents).toBe(1703618);
    expect(resumo[0].entrouDepoisCents - resumo[0].saiuDepoisCents).toBe(-61369);
  });

  it("seleção parcial só move o que foi confirmado", () => {
    const lancamentos: LancamentoReparo[] = [
      lanc({ id: "s1", amountCents: 5000, date: "2026-12-10" }),
      lanc({ id: "e1", accountId: "banco2", type: "income", amountCents: 5000, date: "2026-12-10" }),
      lanc({ id: "s2", amountCents: 3000, date: "2026-12-11" }),
      lanc({ id: "e2", accountId: "banco2", type: "income", amountCents: 3000, date: "2026-12-11" }),
    ];
    const { candidatos } = detectarCandidatosReparo(lancamentos, contas, [], new Set());
    const resumo = simularReparo(lancamentos, candidatos, new Set(["transf:s1:e1"]));
    expect(resumo[0].entrouDepoisCents).toBe(3000);
    expect(resumo[0].saiuDepoisCents).toBe(3000);
  });

  it("par cruzando o mês tira cada perna do seu mês", () => {
    const lancamentos: LancamentoReparo[] = [
      lanc({ id: "s1", amountCents: 5000, date: "2026-11-30" }),
      lanc({ id: "e1", accountId: "banco2", type: "income", amountCents: 5000, date: "2026-12-01" }),
    ];
    const { candidatos } = detectarCandidatosReparo(lancamentos, contas, [], new Set());
    const resumo = simularReparo(lancamentos, candidatos, new Set(candidatos.map((c) => c.chave)));
    expect(resumo.map((r) => r.mes)).toEqual(["2026-11", "2026-12"]);
    expect(resumo[0].saiuDepoisCents).toBe(0);
    expect(resumo[1].entrouDepoisCents).toBe(0);
  });
});
