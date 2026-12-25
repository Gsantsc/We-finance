import { describe, expect, it } from "vitest";
import { converterBackupMeuControle } from "@/lib/meuControleBackup";
import { validarBackup } from "@/lib/backupRestore";
import { parseModeloMatriz, resolverTipo, valorComSinalDoTipo } from "@/lib/importacao";
import {
  antesDoInicioControle,
  clampMesD0,
  ehCategoriaReceita,
} from "@/lib/inicioControle";
import { billCreateSchema, billUpdateSchema } from "@/lib/schemas";
import { montarFaturas, type LancamentoCartao } from "@/lib/cartao";
import { baldeDaFatura, calcularSaldoComprometido } from "@/lib/saldo";

// Regressao (Cleyton): salarios entrando negativos + passado pre-D0
// sujando o presente. Simulacao com backup no formato real do Meu
// Controle: D0 = 2026-11, saldoInicial = saldo na data de corte,
// salario gravado negativo na origem, pendente/compra/pagamento
// pre-D0 que nao podem mexer em saldo/resultado/pendente/fatura.
const backupReal = {
  app: "meu-controle-financeiro",
  exportedAt: "2026-12-22T22:00:00.000Z", // 22/12 19h SP
  db: {
    inicio: "2026-11",
    cats: ["Salário", "Moradia", "Alimentação"],
    contas: [
      { id: "c1", nome: "Conta", tipo: "Conta", saldoInicial: 1000 },
      { id: "c2", nome: "Cartão", tipo: "Cartão", saldoInicial: 0, limite: 5000, fech: 18, venc: 25 },
      { id: "c3", nome: "Cofrinho", tipo: "Investimento", saldoInicial: 5000, cdiPct: 130, cdiAcum: 0, cdiTaxa: 0.05 },
    ],
    lanc: [
      // Pre-D0 (outubro): passado, nao conta em nada do presente.
      { id: "preSal", data: "2026-10-30", tipo: "R", cat: "Salário", desc: "Salário out", valor: 4000, conta: "c1", pago: true, rec: "rSal" },
      { id: "preAlu", data: "2026-10-10", tipo: "D", cat: "Moradia", desc: "Aluguel out", valor: 1000, conta: "c1", pago: true, rec: "rAlu" },
      { id: "prePend", data: "2026-10-15", tipo: "D", cat: "Moradia", desc: "Conta antiga", valor: 200, conta: "c1", pago: false },
      { id: "preCartao", data: "2026-10-05", tipo: "D", cat: "Alimentação", desc: "Compra antiga", valor: 400, conta: "c2", pago: false },
      { id: "preCofre", data: "2026-10-20", tipo: "T", cat: "Transferência", desc: "Guardar out", valor: 900, conta: "c1", dest: "c3", pago: true },
      // Novembro (>= D0): salario com valor NEGATIVO na origem.
      { id: "salNov", data: "2026-11-30", tipo: "R", cat: "Salário", desc: "Salário - D30", valor: -4000, conta: "c1", pago: true, rec: "rSal" },
      { id: "aluNov", data: "2026-11-10", tipo: "D", cat: "Moradia", desc: "Aluguel", valor: 1000, conta: "c1", pago: true, rec: "rAlu" },
      { id: "pendNov", data: "2026-11-15", tipo: "D", cat: "Moradia", desc: "Conta atrasada", valor: 300, conta: "c1", pago: false },
      { id: "cartaoNov", data: "2026-11-05", tipo: "D", cat: "Alimentação", desc: "Mercado", valor: 600, conta: "c2", pago: false },
      { id: "cofreNov", data: "2026-11-20", tipo: "T", cat: "Transferência", desc: "Guardar", valor: 500, conta: "c1", dest: "c3", pago: true },
      // Dezembro: compra na fatura aberta + salario futuro da fixa.
      { id: "cartaoDez", data: "2026-12-20", tipo: "D", cat: "Alimentação", desc: "Mercado dez", valor: 200, conta: "c2", pago: false },
      { id: "salDez", data: "2026-12-30", tipo: "R", cat: "Salário", desc: "Salário - D30", valor: -4000, conta: "c1", pago: false, rec: "rSal" },
    ],
    rec: [
      { id: "rSal", tipo: "R", desc: "Salário - D30", cat: "Salário", valor: -4000, dia: 30, conta: "c1", inicio: "2026-08", parcelas: 0 },
      { id: "rAlu", tipo: "D", desc: "Aluguel", cat: "Moradia", valor: 1000, dia: 10, conta: "c1", inicio: "2026-08", parcelas: 0 },
      { id: "rCurso", tipo: "D", desc: "Curso", cat: "Educação", valor: 389, dia: 5, conta: "c2", inicio: "2026-01", parcelas: 6 },
    ],
    metas: [],
    pag: [
      { id: "pPre", cid: "c2", conta: "c1", k: "2026-10", valor: 400, data: "2026-10-25" },
    ],
    orc: {},
  },
};

type Tx = Record<string, any>;
const convertido = converterBackupMeuControle(backupReal);
const txs: Tx[] = convertido.transacoes;
const porId = new Map(txs.map((t) => [t.id, t]));

describe("salario pelo tipo (importacao/fixas/backup)", () => {
  it("fixa salario vira receita positiva, gerando so a partir do D0", () => {
    const sal = convertido.contasAPagar.find((b: Tx) => b.name === "Salário - D30");
    expect(sal).toMatchObject({
      tipo: "receita",
      amount: "400000",
      gerar_a_partir_de: "2026-11",
      ativa: true,
    });
    const curso = convertido.contasAPagar.find((b: Tx) => b.name === "Curso");
    expect(curso).toMatchObject({ fim: "2026-06", ativa: false }); // encerrou pre-D0
  });

  it("lancamento salario negativo na origem entra income positivo", () => {
    expect(porId.get("mc-lanc-salNov")).toMatchObject({
      type: "income",
      amount_cents: "400000",
    });
    // Ocorrencia futura nao importa (nasce do molde, receita +).
    expect(porId.has("mc-lanc-salDez")).toBe(false);
    expect(convertido.removerTransacoesMc).toContain("mc-lanc-salDez");
  });

  it("categoria Salario ganha fatia do painel e is_income", () => {
    const cat = convertido.categorias.find((c: Tx) => c.name === "Salário");
    expect(cat).toMatchObject({ is_income: true, painel_fatia: "SALARIO" });
  });

  it("importacao com modelo: tipo/categoria definem o sinal", () => {
    expect(valorComSinalDoTipo("receita", -4000)).toBe(4000);
    expect(valorComSinalDoTipo("despesa", 1000)).toBe(-1000);
    expect(resolverTipo("Receita", -4000).tipo).toBe("receita");
    expect(resolverTipo(null, -4000, "Salário").tipo).toBe("receita");
    expect(resolverTipo(null, -4000, "Moradia").tipo).toBe("despesa");
    const { linhas } = parseModeloMatriz([
      ["Data", "Descrição", "Valor", "Tipo", "Categoria", "Conta/Cartão"],
      ["30/11/2026", "Salário", "-4.000,00", "Receita", "Salário", "Conta"],
      ["30/12/2026", "Salário", "-4.000,00", "", "Salário", "Conta"],
      ["10/12/2026", "Aluguel", "1.000,00", "Despesa", "Moradia", "Conta"],
    ]);
    expect(linhas.map((l) => [l.tipo, l.amount])).toEqual([
      ["receita", 4000],
      ["receita", 4000],
      ["despesa", -1000],
    ]);
  });

  it("schema de fixa aceita salario negativo e normaliza magnitude", () => {
    const criada = billCreateSchema.parse({
      entityId: "e1", tipo: "receita", name: "Salário",
      amount: -4000, dueDay: 30, recurring: true,
    });
    expect(criada.amount).toBe(4000);
    expect(billUpdateSchema.parse({ id: "b1", amount: -4000 }).amount).toBe(4000);
    expect(() =>
      billCreateSchema.parse({ entityId: "e1", name: "X", amount: 0, dueDay: 1 })
    ).toThrow();
  });

  it("backup WeFinance com fixa/transacao negativas normaliza pelo tipo", () => {
    const validado = validarBackup({
      formato: "we-finance/v1",
      inicioControle: "2026-11",
      casa: { id: "casa-x", name: "Casa" },
      membros: [],
      entidades: [{ id: "e1", household_id: "casa-x", name: "Pessoal", type: "PESSOAL" }],
      contas: [{ id: "a1", household_id: "casa-x", entity_id: "e1", name: "Conta", type: "CORRENTE", balance: "0", initial_balance_cents: "100000" }],
      contasAPagar: [{
        id: "b1", household_id: "casa-x", entity_id: "e1", name: "Salário",
        amount: "-400000", due_day: 30, tipo: "receita", account_id: "a1",
        inicio: "2026-08", gerar_a_partir_de: "2026-11",
      }],
      transacoes: [{
        id: "t1", account_id: "a1", description: "Salário", type: "income",
        amount_cents: "-400000", date: "2026-11-30", paid_at: "2026-11-30",
      }],
    });
    expect(validado.inicioControle).toBe("2026-11");
    expect(validado.secoes.contasAPagar[0].amount).toBe("400000");
    expect(validado.secoes.transacoes[0].amount_cents).toBe("400000");
  });
});

describe("D0: passado nao suja o presente (simulacao backup real)", () => {
  it("helpers de corte", () => {
    expect(antesDoInicioControle("2026-10-31", "2026-11")).toBe(true);
    expect(antesDoInicioControle("2026-11-01", "2026-11")).toBe(false);
    expect(antesDoInicioControle("2020-01-01", null)).toBe(false);
    expect(clampMesD0("2026-08", "2026-11")).toBe("2026-11");
    expect(clampMesD0(null, "2026-11")).toBe("2026-11");
    expect(ehCategoriaReceita("Salário")).toBe(true);
    expect(convertido.inicioControle).toBe("2026-11");
    expect(validarBackup(backupReal).inicioControle).toBe("2026-11");
  });

  it("pre-D0 nao entra: lancamento, pendente, compra e pagamento de fatura", () => {
    for (const id of ["preSal", "preAlu", "prePend", "preCartao", "preCofre"]) {
      expect(porId.has(`mc-lanc-${id}`)).toBe(false);
      expect(convertido.removerTransacoesMc).toContain(`mc-lanc-${id}`);
    }
    expect(porId.has("mc-pagfat-pPre-saida")).toBe(false);
    expect(convertido.removerTransacoesMc).toContain("mc-pagfat-pPre-saida");
    expect(txs.every((t) => String(t.date).slice(0, 7) >= "2026-11")).toBe(true);
  });

  it("saldo = inicial na data de corte + movimentos >= D0", () => {
    // Conta: 1000 (corte) + salario 4000 - aluguel 1000 - guardar 500.
    // Salario/aluguel/pagamento/cofre pre-D0 nao mexem de novo.
    const delta = (t: Tx) => {
      const v = Number(t.amount_cents);
      if (t.account_id !== "mc-conta-c1") return 0;
      if (t.type === "income" && t.paid_at) return v;
      if (t.type === "expense" && t.paid_at) return -v;
      if (t.type === "transfer") return t.transfer_direction === "entrada" ? v : -v;
      return 0;
    };
    const saldoConta = 100000 + txs.reduce((s, t) => s + delta(t), 0);
    expect(saldoConta).toBe(350000);
    // Cofrinho: 5000 (corte) + 500 de novembro; os 900 pre-D0 ja
    // estavam no saldoInicial, nao duplicam.
    expect(convertido.cofrinhoConfig[0].saldo_inicial_cents).toBe("550000");
  });

  it("resultado e pendentes de novembro sem o passado", () => {
    const nov = txs.filter((t) => String(t.date).slice(0, 7) === "2026-11");
    const receitas = nov
      .filter((t) => t.type === "income")
      .reduce((s, t) => s + Number(t.amount_cents), 0);
    const despesas = nov
      .filter((t) => t.type === "expense")
      .reduce((s, t) => s + Number(t.amount_cents), 0);
    expect(receitas).toBe(400000); // salario positivo
    expect(despesas).toBe(190000); // aluguel 1000 + pendente 300 + cartao 600
    expect(receitas - despesas).toBe(210000);
    const pendentes = txs.filter(
      (t) => t.type === "expense" && !t.paid_at && t.account_id === "mc-conta-c1"
    );
    expect(pendentes.map((t) => t.id)).toEqual(["mc-lanc-pendNov"]); // 300, sem os 200 pre-D0
  });

  it("fatura sem item pre-D0 e saldo disponivel fechando a conta", () => {
    const itens: LancamentoCartao[] = txs
      .filter((t) => t.account_id === "mc-conta-c2" && t.type === "expense")
      .map((t) => ({
        id: t.id,
        descricao: t.description,
        data: t.date,
        valorCents: Number(t.amount_cents),
        tipo: "compra" as const,
        pago: !!t.paid_at,
      }));
    const faturas = montarFaturas(
      itens,
      [],
      { limiteCents: 500000, diaFechamento: 18, diaVencimento: 25 },
      "2026-12-22"
    );
    // Compra de 05/11 fecha 18/11 e vence 25/11: so os 600 de
    // novembro, sem os 400 pre-D0. A de 20/12 e' a aberta/reserva.
    expect(faturas.map((f) => [f.mesFatura, f.totalCents, f.restanteCents])).toEqual([
      ["2026-11", 60000, 60000],
      ["2027-01", 20000, 20000],
    ]);
    let fechadas = 0;
    let aberta = 0;
    for (const f of faturas) {
      const balde = baldeDaFatura(f, "2026-12-22");
      if (balde === "fechada") fechadas += f.restanteCents;
      if (balde === "aberta") aberta += f.restanteCents;
    }
    const saldo = calcularSaldoComprometido({
      saldoContasCents: 350000,
      pendentesCents: 30000,
      faturasFechadasCents: fechadas,
      faturaAbertaCents: aberta,
      hoje: "2026-12-22",
    });
    // 3500 - 300 pendente - 600 fechada - 200 aberta = 2400.
    expect(saldo.disponivelCents).toBe(240000);
  });
});
