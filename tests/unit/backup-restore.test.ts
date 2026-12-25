import { describe, expect, it } from "vitest";
import {
  BackupInvalidoError,
  idRemapeado,
  planejarRestauracao,
  resumirPlano,
  validarBackup,
  type EstadoExistente,
  type SecaoBackup,
} from "@/lib/backupRestore";

// Restauracao de backup: validacao, previa/contagens, dedup,
// idempotencia e remapeamento de FKs - tudo na lib pura, com dados
// ficticios. A integracao com o banco (transacao, espelhos) vive em
// backupRestoreDb.ts e nao roda aqui.

const AGORA = "2026-12-22T12:00:00.000Z";
const CASA_ATUAL = "casa-atual";

function backupBruto(casaId = "casa-origem") {
  return {
    exportadoEm: "2026-12-20T10:00:00.000Z",
    formato: "we-finance/v1",
    casa: { id: casaId, name: "Casa Exemplo", created_at: AGORA, pix_key: "nao-restaurar" },
    membros: [
      { id: "u1", name: "Eu Exemplo", email: "eu@exemplo.com", role: "owner" },
      { id: "u2", name: "Outra Pessoa", email: "outra@exemplo.com", role: "member" },
    ],
    entidades: [
      { id: "e1", household_id: casaId, name: "Pessoal Outra", type: "PESSOAL", owner_id: "u2", color: "#111111", archived: false, created_at: AGORA },
      { id: "e2", household_id: casaId, name: "Casa", type: "CASA", owner_id: null, color: "#222222", archived: false, created_at: AGORA },
    ],
    contas: [
      {
        id: "a1", household_id: casaId, entity_id: "e2", name: "Conta Exemplo", type: "CORRENTE",
        institution: null, balance: "9500", initial_balance_cents: "10000", currency: "BRL",
        pluggy_item_id: "item-exemplo", pluggy_account_id: "conta-banco-exemplo",
        is_manual: false, archived: false, created_at: AGORA, updated_at: AGORA,
        card_limit_cents: null, closing_day: null, due_day: null,
      },
      {
        id: "a2", household_id: casaId, entity_id: "e2", name: "Cartão Exemplo", type: "CARTAO",
        institution: null, balance: "0", initial_balance_cents: "0", currency: "BRL",
        pluggy_item_id: null, pluggy_account_id: null, is_manual: true, archived: false,
        created_at: AGORA, updated_at: AGORA, card_limit_cents: "100000", closing_day: 10, due_day: 17,
      },
    ],
    lotesDeImportacao: [
      { id: "l1", household_id: casaId, account_id: "a1", filename: "extrato.csv", format: "csv", row_count: 3, created_by_id: "u1", imported_at: AGORA },
    ],
    contasAPagar: [
      {
        id: "b1", household_id: casaId, entity_id: "e2", name: "Internet Exemplo", amount: "10000",
        due_day: 15, recurring: true, last_paid_at: null, category_id: "cat-orfa", account_id: "a1",
        inicio: "2026-01", fim: null, ativa: true, tipo: "despesa", gerar_a_partir_de: "2026-01",
        created_at: AGORA,
      },
    ],
    metas: [
      { id: "m1", household_id: casaId, entity_id: "e2", name: "Reserva Exemplo", target_amount: "100000", current_amount: "20000", monthly_amount: "5000", target_date: null, created_at: AGORA },
    ],
    transacoes: [
      {
        id: "t1", account_id: "a1", category_id: "cat-global", description: "Mercado Exemplo",
        type: "expense", amount_cents: "5000", date: "2026-12-10", due_date: "2026-12-10",
        paid_at: "2026-12-10", source: "manual", is_manual: true, notes: null, created_by_id: "u1",
        pluggy_transaction_id: "tx-banco-exemplo", installment_group_id: null,
        installment_number: null, installment_total: null, import_batch_id: null, fingerprint: null,
        bill_id: null, transfer_group_id: null, transfer_direction: null, estorno_of_id: null,
        created_at: AGORA, updated_at: AGORA,
      },
      {
        id: "t2", account_id: "a1", category_id: "cat-global", description: "Estorno Exemplo",
        type: "estorno", amount_cents: 1000, date: "2026-12-11", due_date: null, paid_at: null,
        source: "manual", is_manual: true, notes: null, created_by_id: "u2",
        pluggy_transaction_id: null, installment_group_id: null, installment_number: null,
        installment_total: null, import_batch_id: null, fingerprint: null, bill_id: null,
        transfer_group_id: null, transfer_direction: null, estorno_of_id: "t1",
        created_at: AGORA, updated_at: AGORA,
      },
      {
        id: "t3", account_id: "a1", category_id: null, description: "Transferência Exemplo",
        type: "transfer", amount_cents: "2000", date: "2026-12-12", due_date: null, paid_at: null,
        source: "transfer", is_manual: true, notes: null, created_by_id: "u1",
        pluggy_transaction_id: null, installment_group_id: null, installment_number: null,
        installment_total: null, import_batch_id: null, fingerprint: null, bill_id: null,
        transfer_group_id: "g1", transfer_direction: "saida", estorno_of_id: null,
        created_at: AGORA, updated_at: AGORA,
      },
      {
        id: "t4", account_id: "a2", category_id: null, description: "Transferência Exemplo",
        type: "transfer", amount_cents: "2000", date: "2026-12-12", due_date: null, paid_at: null,
        source: "transfer", is_manual: true, notes: null, created_by_id: "u1",
        pluggy_transaction_id: null, installment_group_id: null, installment_number: null,
        installment_total: null, import_batch_id: null, fingerprint: null, bill_id: null,
        transfer_group_id: "g1", transfer_direction: "entrada", estorno_of_id: null,
        created_at: AGORA, updated_at: AGORA,
      },
    ],
    aportesDeMetas: [
      { id: "ap1", goal_id: "m1", household_id: casaId, amount_cents: "20000", date: "2026-12-05", note: null, transaction_id: null, created_by_id: "u1", created_at: AGORA },
    ],
    orcamentos: [
      { id: "o1", household_id: casaId, entity_id: "e2", category_id: "cat-orfa", month: 12, year: 2026, amount: "30000", alert_threshold_pct: 80, alert_enabled: true, created_at: AGORA },
      { id: "o2", household_id: casaId, entity_id: "e2", category_id: "cat-global", month: 12, year: 2026, amount: "40000", alert_threshold_pct: 80, alert_enabled: true, created_at: AGORA },
    ],
    regrasDeCategorizacao: [
      { id: "r1", household_id: casaId, match_type: "contains", pattern: "mercado", category_id: "cat-global", priority: 1, active: true, created_at: AGORA },
    ],
    divisoesDeGastos: [
      { id: "s1", household_id: casaId, transaction_id: "t1", person_name: "Outra Pessoa", person_user_id: "u2", share_cents: "2500", status: "pendente", settled_at: null, month: "2026-12", created_at: AGORA },
    ],
    transferenciasProgramadas: [
      { id: "p1", household_id: casaId, from_account_id: "a1", to_account_id: "a2", amount_cents: "3000", description: "Programada Exemplo", scheduled_date: "2027-01-05", bill_id: "b1", status: "pendente", executed_transfer_group_id: null, executed_at: null, created_by_id: "u1", created_at: AGORA },
    ],
    pagamentosDeFatura: [
      { id: "pg1", household_id: casaId, account_id: "a2", from_account_id: "a1", transfer_group_id: "g1", fatura_month: "2026-12", amount_cents: "2000", date: "2026-12-17", created_by_id: "u1", created_at: AGORA },
    ],
    reparosDeImportacao: [
      { id: "rp1", household_id: casaId, tipo: "transferencia", chave: "chave-exemplo", transfer_group_id: "g1", card_payment_id: null, snapshot: { antes: [] }, created_by_id: "u1", created_at: AGORA, undone_at: null },
    ],
    reparosRecusados: [
      { id: "rr1", household_id: casaId, chave: "recusa-exemplo", created_by_id: "u1", created_at: AGORA },
    ],
  };
}

function estadoBase(extra: Partial<EstadoExistente> = {}): EstadoExistente {
  return {
    householdId: CASA_ATUAL,
    userIdAtual: "u-atual",
    membrosAtuais: [{ id: "u-atual", email: "eu@exemplo.com" }],
    idsNaCasa: {},
    idsOcupados: {},
    categoriasUtilizaveis: [{ id: "cat-global", name: "Mercado" }],
    fingerprintsExistentes: new Map(),
    fixasMesesExistentes: new Map(),
    orcamentosExistentes: [],
    chavesRecusadasExistentes: [],
    ...extra,
  };
}

function linhaDoPlano(plano: ReturnType<typeof planejarRestauracao>, secao: SecaoBackup, idOriginal: string, casaId = CASA_ATUAL) {
  const idFinal = idRemapeado(casaId, secao, idOriginal);
  return plano.insercoes.find((i) => i.secao === secao && i.linha.id === idFinal)?.linha;
}

describe("validarBackup", () => {
  it("aceita o formato exportado e normaliza bigint para string", () => {
    const backup = validarBackup(backupBruto());
    expect(backup.casaOrigem?.name).toBe("Casa Exemplo");
    expect(backup.secoes.transacoes).toHaveLength(4);
    expect(backup.secoes.transacoes[1].amount_cents).toBe("1000");
    expect(backup.membros).toHaveLength(2);
  });

  it("rejeita formato desconhecido com erro claro", () => {
    expect(() => validarBackup({ formato: "outro/v9" })).toThrow(BackupInvalidoError);
    expect(() => validarBackup({ formato: "outro/v9" })).toThrow(/Formato não reconhecido/);
    expect(() => validarBackup("texto")).toThrow(/não é um backup/);
    expect(() => validarBackup(null)).toThrow(BackupInvalidoError);
  });

  it("rejeita secao que nao e lista, tipo quebrado e data impossivel", () => {
    const a = backupBruto() as any;
    a.contas = "quebrado";
    expect(() => validarBackup(a)).toThrow(/contas não é uma lista/);

    const b = backupBruto() as any;
    b.transacoes[0].amount_cents = 10.5;
    expect(() => validarBackup(b)).toThrow(/amount_cents inválido/);

    const c = backupBruto() as any;
    c.transacoes[0].date = "2026-02-30";
    expect(() => validarBackup(c)).toThrow(/date inválido/);

    const d = backupBruto() as any;
    d.transacoes[0].type = "desconhecido";
    expect(() => validarBackup(d)).toThrow(/type inválido/);
  });

  it("rejeita estorno sem compra e transferencia sem direcao", () => {
    const a = backupBruto() as any;
    a.transacoes[1].estorno_of_id = null;
    expect(() => validarBackup(a)).toThrow(/estorno sem estorno_of_id/);

    const b = backupBruto() as any;
    b.transacoes[2].transfer_direction = null;
    expect(() => validarBackup(b)).toThrow(/sem transfer_direction/);
  });

  it("rejeita backup vazio e avisa secao/coluna desconhecida sem rejeitar", () => {
    expect(() => validarBackup({ formato: "we-finance/v1" })).toThrow(/nenhum registro/);
    const bruto = backupBruto() as any;
    bruto.secaoFutura = [{ id: "x" }];
    bruto.contas[0].coluna_futura = 1;
    const backup = validarBackup(bruto);
    expect(backup.avisosValidacao.join(" ")).toMatch(/secaoFutura/);
    expect(backup.avisosValidacao.join(" ")).toMatch(/descartados/);
    expect(backup.secoes.contas[0]).not.toHaveProperty("coluna_futura");
  });
});

describe("planejarRestauracao - backup de outra casa", () => {
  const backup = validarBackup(backupBruto());
  const plano = planejarRestauracao(backup, estadoBase(), AGORA);

  it("remapeia ids deterministicamente e as FKs acompanham", () => {
    expect(plano.mesmaCasa).toBe(false);
    const conta = linhaDoPlano(plano, "contas", "a1")!;
    expect(conta.household_id).toBe(CASA_ATUAL);
    expect(conta.entity_id).toBe(idRemapeado(CASA_ATUAL, "entidades", "e2"));

    const compra = linhaDoPlano(plano, "transacoes", "t1")!;
    expect(compra.account_id).toBe(conta.id);
    const estorno = linhaDoPlano(plano, "transacoes", "t2")!;
    expect(estorno.estorno_of_id).toBe(compra.id);

    const divisao = linhaDoPlano(plano, "divisoesDeGastos", "s1")!;
    expect(divisao.transaction_id).toBe(compra.id);
    expect(divisao.household_id).toBe(CASA_ATUAL);

    const aporte = linhaDoPlano(plano, "aportesDeMetas", "ap1")!;
    expect(aporte.goal_id).toBe(idRemapeado(CASA_ATUAL, "metas", "m1"));

    const programada = linhaDoPlano(plano, "transferenciasProgramadas", "p1")!;
    expect(programada.from_account_id).toBe(conta.id);
    expect(programada.bill_id).toBe(idRemapeado(CASA_ATUAL, "contasAPagar", "b1"));

    // O par da transferencia continua um grupo so, mas nao o da origem.
    const saida = linhaDoPlano(plano, "transacoes", "t3")!;
    const entrada = linhaDoPlano(plano, "transacoes", "t4")!;
    expect(saida.transfer_group_id).toBe(entrada.transfer_group_id);
    expect(saida.transfer_group_id).not.toBe("g1");
  });

  it("membro que nao e da casa nao vira login; quem casa por e-mail vincula", () => {
    expect(plano.membros).toEqual({ total: 2, vinculados: 1, naoVinculados: 1 });
    const pessoal = linhaDoPlano(plano, "entidades", "e1")!;
    expect(pessoal.owner_id).toBeNull();
    const compra = linhaDoPlano(plano, "transacoes", "t1")!;
    expect(compra.created_by_id).toBe("u-atual");
    const divisao = linhaDoPlano(plano, "divisoesDeGastos", "s1")!;
    expect(divisao.person_user_id).toBeNull();
    expect(divisao.person_name).toBe("Outra Pessoa");
    expect(plano.avisos.join(" ")).toMatch(/não viram login/);
  });

  it("categoria global fica, orfa vira null e orcamento orfao e ignorado", () => {
    const compra = linhaDoPlano(plano, "transacoes", "t1")!;
    expect(compra.category_id).toBe("cat-global");
    const fixa = linhaDoPlano(plano, "contasAPagar", "b1")!;
    expect(fixa.category_id).toBeNull();
    expect(plano.secoes.orcamentos).toMatchObject({ total: 2, criar: 1, ignorados: 1 });
    expect(plano.secoes.orcamentos.motivos["categoria-orfa"]).toBe(1);
    expect(plano.avisos.join(" ")).toMatch(/sem categoria/);
  });

  it("vinculo Pluggy nao volta e a conta volta manual", () => {
    const conta = linhaDoPlano(plano, "contas", "a1")!;
    expect(conta.pluggy_item_id).toBeNull();
    expect(conta.pluggy_account_id).toBeNull();
    expect(conta.is_manual).toBe(true);
    const compra = linhaDoPlano(plano, "transacoes", "t1")!;
    expect(compra.pluggy_transaction_id).toBeNull();
    expect(plano.avisos.join(" ")).toMatch(/Pluggy/);
  });

  it("reparo de importacao e ignorado; recusa e restaurada", () => {
    expect(plano.secoes.reparosDeImportacao).toMatchObject({ total: 1, criar: 0, ignorados: 1 });
    expect(plano.secoes.reparosRecusados).toMatchObject({ total: 1, criar: 1 });
  });

  it("previa resume contagens por secao e totais", () => {
    const resumo = resumirPlano(backup, plano);
    expect(resumo.origem).toMatchObject({ casa: "Casa Exemplo", mesmaCasa: false });
    expect(resumo.totais.criar).toBe(plano.insercoes.length);
    expect(resumo.totais.ignorados).toBe(2); // orcamento orfao + reparo
    const lancamentos = resumo.secoes.find((s) => s.secao === "transacoes")!;
    expect(lancamentos).toMatchObject({ total: 4, criar: 4, jaExiste: 0 });
  });

  it("restaurar de novo nao duplica (idempotencia pelo id deterministico)", () => {
    const idsNaCasa: EstadoExistente["idsNaCasa"] = {};
    for (const ins of plano.insercoes) {
      (idsNaCasa[ins.secao] as string[] | undefined) ??= [];
      (idsNaCasa[ins.secao] as string[]).push(ins.linha.id as string);
    }
    const segundo = planejarRestauracao(
      backup,
      estadoBase({
        idsNaCasa,
        idsOcupados: idsNaCasa,
        chavesRecusadasExistentes: ["recusa-exemplo"],
      }),
      AGORA
    );
    expect(segundo.insercoes).toHaveLength(0);
    expect(segundo.secoes.transacoes.jaExiste).toBe(4);
    expect(segundo.secoes.contas.jaExiste).toBe(2);
  });
});

describe("planejarRestauracao - backup da propria casa", () => {
  it("preserva ids e ignora o que ja existe", () => {
    const backup = validarBackup(backupBruto(CASA_ATUAL));
    const plano = planejarRestauracao(
      backup,
      estadoBase({
        idsNaCasa: { contas: ["a1"], transacoes: ["t1"], entidades: ["e2"] },
        idsOcupados: { contas: ["a1"], transacoes: ["t1"], entidades: ["e2"] },
      }),
      AGORA
    );
    expect(plano.mesmaCasa).toBe(true);
    expect(plano.secoes.contas).toMatchObject({ criar: 1, jaExiste: 1 });
    expect(plano.secoes.transacoes).toMatchObject({ criar: 3, jaExiste: 1 });
    const estorno = plano.insercoes.find((i) => i.linha.id === "t2")!;
    expect(estorno.linha.estorno_of_id).toBe("t1");
    const saida = plano.insercoes.find((i) => i.linha.id === "t3")!;
    expect(saida.linha.transfer_group_id).toBe("g1");
    expect(plano.idsRemapeados).toBe(0);
  });

  it("id ocupado em outra casa remapeia em vez de colidir", () => {
    const backup = validarBackup(backupBruto(CASA_ATUAL));
    const plano = planejarRestauracao(
      backup,
      estadoBase({ idsOcupados: { contas: ["a1"] } }),
      AGORA
    );
    const conta = linhaDoPlano(plano, "contas", "a1")!;
    expect(conta).toBeDefined();
    const compra = plano.insercoes.find((i) => i.secao === "transacoes" && i.linha.id === "t1")!;
    expect(compra.linha.account_id).toBe(conta.id);
  });
});

describe("planejarRestauracao - dedup e conflitos", () => {
  it("fingerprint de importacao ja existente mapeia para o lancamento atual", () => {
    const bruto = backupBruto(CASA_ATUAL) as any;
    bruto.transacoes[0].source = "import";
    bruto.transacoes[0].fingerprint = "fp-exemplo";
    const backup = validarBackup(bruto);
    const plano = planejarRestauracao(
      backup,
      estadoBase({
        idsNaCasa: { contas: ["a1"] },
        idsOcupados: { contas: ["a1"] },
        fingerprintsExistentes: new Map([["a1|fp-exemplo", "t-existente"]]),
      }),
      AGORA
    );
    expect(plano.secoes.transacoes.motivos["fingerprint-ja-existe"]).toBe(1);
    const divisao = plano.insercoes.find((i) => i.secao === "divisoesDeGastos")!;
    expect(divisao.linha.transaction_id).toBe("t-existente");
    const estorno = plano.insercoes.find((i) => i.linha.id === "t2")!;
    expect(estorno.linha.estorno_of_id).toBe("t-existente");
  });

  it("fixa ja gerada no mes e orcamento ja existente nao duplicam", () => {
    const bruto = backupBruto(CASA_ATUAL) as any;
    bruto.transacoes[0].bill_id = "b1";
    const backup = validarBackup(bruto);
    const plano = planejarRestauracao(
      backup,
      estadoBase({
        fixasMesesExistentes: new Map([["b1|2026-12", "t-outro"]]),
        orcamentosExistentes: ["e2|cat-global|12|2026"],
      }),
      AGORA
    );
    expect(plano.secoes.transacoes.motivos["fixa-ja-gerada-no-mes"]).toBe(1);
    expect(plano.secoes.orcamentos.jaExiste).toBe(1);
  });

  it("ocorrencia importada antecipada vence a gerada duplicada do mes", () => {
    // Meli+ de dezembro datada 28/11 e paga; a geracao ja criou a de
    // 12/12 nao paga (despesas +9,90, fixa paga vencida no sino). A
    // importada entra e a gerada sai na mesma transacao do restore -
    // ignorar a importada mantinha a duplicada.
    const bruto = backupBruto() as any;
    bruto.contasAPagar[0].id = "mc-fixa-meli";
    bruto.transacoes[0] = {
      ...bruto.transacoes[0],
      id: "mc-lanc-gmeli|2026-12",
      description: "Meli +",
      amount_cents: "990",
      date: "2026-11-28",
      due_date: null,
      paid_at: "2026-12-16",
      source: "recurring",
      fingerprint: "mc-lanc-gmeli|2026-12",
      bill_id: "mc-fixa-meli",
      occurrence_month: "2026-12",
    };
    const backup = validarBackup(bruto);
    const chave = `${idRemapeado(CASA_ATUAL, "contasAPagar", "mc-fixa-meli")}|2026-12`;
    const plano = planejarRestauracao(
      backup,
      estadoBase({
        fixasMesesExistentes: new Map([[chave, "gerada-duplicada"]]),
        fixasMesesGeradas: new Set([chave]),
      }),
      AGORA
    );
    expect(plano.secoes.transacoes.motivos["fixa-ja-gerada-no-mes"]).toBeUndefined();
    const meli = linhaDoPlano(plano, "transacoes", "mc-lanc-gmeli|2026-12")!;
    expect(meli).toMatchObject({
      amount_cents: "990",
      date: "2026-11-28",
      paid_at: "2026-12-16",
      occurrence_month: "2026-12",
    });
    // Sem a marca de gerada (existente tambem importada), nao duplica.
    const plano2 = planejarRestauracao(
      backup,
      estadoBase({ fixasMesesExistentes: new Map([[chave, "importada-existente"]]) }),
      AGORA
    );
    expect(plano2.secoes.transacoes.motivos["fixa-ja-gerada-no-mes"]).toBe(1);
  });

  it("linha com pai ausente e ignorada sem derrubar o resto", () => {
    const bruto = backupBruto() as any;
    bruto.transacoes[0].account_id = "conta-que-nao-veio";
    const backup = validarBackup(bruto);
    const plano = planejarRestauracao(backup, estadoBase(), AGORA);
    expect(plano.secoes.transacoes.motivos["conta-ausente"]).toBe(1);
    // O estorno da compra ausente tambem nao entra (FK do banco exige).
    expect(plano.secoes.transacoes.motivos["compra-do-estorno-ausente"]).toBe(1);
    expect(plano.secoes.contas.criar).toBe(2);
  });

  it("categorias no arquivo: recria a da casa e deduplica por nome", () => {
    const bruto = backupBruto() as any;
    bruto.categorias = [
      { id: "cat-casa", name: "Pet Exemplo", icon: "🐾", is_income: false, household_id: "casa-origem", painel_fatia: null },
      { id: "cat-duplicada", name: "mercado", icon: "🛒", is_income: false, household_id: "casa-origem", painel_fatia: null },
    ];
    bruto.transacoes[0].category_id = "cat-casa";
    bruto.orcamentos[0].category_id = "cat-duplicada";
    const backup = validarBackup(bruto);
    const plano = planejarRestauracao(backup, estadoBase(), AGORA);
    expect(plano.secoes.categorias).toMatchObject({ total: 2, criar: 1, jaExiste: 1 });
    const compra = linhaDoPlano(plano, "transacoes", "t1")!;
    expect(compra.category_id).toBe(idRemapeado(CASA_ATUAL, "categorias", "cat-casa"));
    // Orcamento da categoria duplicada aponta para a global existente -
    // e ai colide com o outro orcamento da mesma categoria/mes (unique),
    // entao so um dos dois entra.
    expect(plano.secoes.orcamentos.criar).toBe(1);
    expect(plano.secoes.orcamentos.motivos["duplicado-no-arquivo"]).toBe(1);
    const orcamento = linhaDoPlano(plano, "orcamentos", "o1")!;
    expect(orcamento.category_id).toBe("cat-global");
  });

  it("contatos e cofrinho restauram com dedup pelos uniques", () => {
    const bruto = backupBruto() as any;
    bruto.contatosPessoas = [
      { id: "ct1", household_id: "casa-origem", nome: "Outra Pessoa", nome_normalizado: "outra pessoa", telefone: "5511999990000", pix_key: "pix-exemplo", created_at: AGORA, updated_at: AGORA },
      { id: "ct2", household_id: "casa-origem", nome: "Ja Tenho", nome_normalizado: "ja tenho", telefone: null, pix_key: null, created_at: AGORA, updated_at: AGORA },
    ];
    bruto.cofrinhoConfig = [
      { id: "cc1", household_id: "casa-origem", account_id: "a1", pct_cdi: "130", taxa_dia_manual: null, ativo: true, inicio: "2026-12-01", saldo_inicial_cents: "500000", created_at: AGORA, updated_at: AGORA },
    ];
    bruto.cofrinhoLotes = [
      { id: "cl1", household_id: "casa-origem", account_id: "a1", chave: "inicial", valor_cents: "500000", data_aporte: "2026-12-01", updated_at: AGORA },
    ];
    bruto.cofrinhoCreditos = [
      { id: "cr1", household_id: "casa-origem", account_id: "a1", lote_chave: "inicial", data_credito: "2026-12-02", base_cents: "500000", valor_cents: "755", taxa_dia: "0.00050788", pct_cdi: "130", status: "ajustado", valor_calculado_cents: "252", valor_real_cents: "254", status_antes_ajuste: "oficial", ajustado_em: AGORA, transaction_id: null, created_at: AGORA, reconciliado_em: null },
    ];
    // Lancamento de rendimento do cofrinho tambem valida (source novo).
    bruto.transacoes.push({
      id: "t9", account_id: "a1", category_id: null, description: "Rendimento cofrinho",
      type: "ajuste", amount_cents: "755", date: "2026-12-02", due_date: null, paid_at: "2026-12-02",
      source: "cofrinho", is_manual: false, notes: null, created_by_id: null,
      pluggy_transaction_id: null, installment_group_id: null, installment_number: null,
      installment_total: null, import_batch_id: null, fingerprint: null, bill_id: null,
      transfer_group_id: null, transfer_direction: "entrada", estorno_of_id: null,
      created_at: AGORA, updated_at: AGORA,
    });
    const backup = validarBackup(bruto);
    const plano = planejarRestauracao(
      backup,
      estadoBase({ contatosExistentes: ["ja tenho"] }),
      AGORA
    );
    expect(plano.secoes.contatosPessoas).toMatchObject({ total: 2, criar: 1, jaExiste: 1 });
    expect(plano.secoes.cofrinhoConfig.criar).toBe(1);
    expect(plano.secoes.cofrinhoLotes.criar).toBe(1);
    expect(plano.secoes.cofrinhoCreditos.criar).toBe(1);
    const config = linhaDoPlano(plano, "cofrinhoConfig", "cc1")!;
    expect(config.account_id).toBe(idRemapeado(CASA_ATUAL, "contas", "a1"));
    expect(config.pct_cdi).toBe("130");
  });

  it("backup antigo sem saldo inicial deriva do saldo e dos movimentos", () => {
    const bruto = backupBruto() as any;
    delete bruto.contas[0].initial_balance_cents;
    const backup = validarBackup(bruto);
    const plano = planejarRestauracao(backup, estadoBase(), AGORA);
    const conta = linhaDoPlano(plano, "contas", "a1")!;
    // saldo 9500; movimentos: despesa paga -5000, estorno +1000,
    // transferencia saida -2000 => inicial = 9500 - (-6000) = 15500.
    expect(conta.initial_balance_cents).toBe("15500");
    expect(plano.contasAfetadas).toContain(conta.id);
    expect(plano.metasAfetadas).toContain(idRemapeado(CASA_ATUAL, "metas", "m1"));
  });
});
