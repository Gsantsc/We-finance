import { describe, expect, it, vi } from "vitest";
import { resultadoDoMes, type LancamentoResultado } from "@/lib/resultadoMes";
import { resumoDoMes } from "@/lib/rules";
import { totalizarExtrato, type ItemExtrato } from "@/lib/extrato";

// NOVO-05: Inicio, Dashboard e Extrato tem que dar o MESMO resultado
// para o mesmo mes. Este teste roda os tres caminhos sobre o mesmo
// conjunto ficticio e prova que batem ao centavo:
//
// - Inicio: v_monthly_overview (income_cents/expense_cents) alimenta
//   resumoDoMes em dashboardMonth - aqui simulado com os agregados
//   que a view devolveria para o conjunto (liquidos de divisao).
// - Dashboard: visoesDashboard de verdade, com o banco mockado
//   devolvendo a linha da v_monthly_overview.
// - Extrato: totalizarExtrato sobre os itens do mesmo conjunto.
//
// O conjunto exercita as regras decididas: fixa PENDENTE entra na
// despesa; transferencia e PAGAMENTO DE FATURA ficam fora; compra no
// cartao conta no mes; despesa dividida conta so' a parte da casa;
// estorno abate a despesa (com ajuste da divisao); ajuste de saldo
// fica fora.

const LANCAMENTOS: (LancamentoResultado & { id: string })[] = [
  { id: "salario", type: "income", amountCents: 500000 }, // salario do mes
  { id: "extra", type: "income", amountCents: 10000 }, // outra receita
  { id: "aluguel", type: "expense", amountCents: 150000 }, // fixa PENDENTE: entra
  { id: "mercado", type: "expense", amountCents: 30000, divisaoCents: 10000 }, // dividido: casa paga 20000
  { id: "tv", type: "expense", amountCents: 20000 }, // compra no cartao
  { id: "estorno-tv", type: "estorno", amountCents: 5000, ajusteDivisaoCents: -2000 }, // estorno da casa: 3000
  { id: "transf-sai", type: "transfer", amountCents: 80000 }, // transferencia: fora
  { id: "transf-entra", type: "transfer", amountCents: 80000 }, // outro lado: fora
  { id: "pag-fatura", type: "transfer", amountCents: 20000 }, // pagamento de fatura: fora
  { id: "ajuste", type: "ajuste", amountCents: 7000 }, // ajuste de saldo: fora
];

// O que a v_monthly_overview (total da casa) devolveria para o conjunto:
const RECEITAS_VIEW = 510000; // 500000 + 10000
const DESPESAS_VIEW = 187000; // (150000 + 20000 + 20000) − 3000

describe("NOVO-05 · resultado do mes: Inicio x Dashboard x Extrato", () => {
  it("a regra unica (resultadoMes) bate com os agregados da view", () => {
    const r = resultadoDoMes(LANCAMENTOS);
    expect(r.receitasCents).toBe(RECEITAS_VIEW);
    expect(r.despesasBrutasCents).toBe(190000);
    expect(r.estornosCents).toBe(3000);
    expect(r.despesasCents).toBe(DESPESAS_VIEW);
    expect(r.resultadoCents).toBe(323000);
  });

  it("Inicio: resumoDoMes sobre os agregados da view da' o mesmo resultado", () => {
    // dashboardMonth le income_cents/expense_cents da view e chama
    // resumoDoMes: sobra = receitas − despesas (fatias nao somam).
    const { sobra, entrou, saiu } = resumoDoMes({
      receitas: RECEITAS_VIEW / 100,
      despesas: DESPESAS_VIEW / 100,
      salario: 5000,
      va: 0,
      vr: 0,
      investido: 0,
      parcelas: 170, // compra no cartao liquida do estorno (fatia de despesas)
      contasFixas: 1500, // aluguel (fatia de despesas)
      aportes: 0,
    });
    expect(entrou).toBe(5100);
    expect(saiu).toBe(1870);
    expect(sobra).toBe(3230);
    expect(sobra).toBe(resultadoDoMes(LANCAMENTOS).resultadoCents / 100);
  });

  it("Extrato: totalizarExtrato expoe o mesmo resultado canonico", () => {
    const itens: ItemExtrato[] = LANCAMENTOS.map((l) => ({
      id: l.id,
      data: "2026-12-10",
      descricao: l.id,
      tipo:
        l.type === "income"
          ? "receita"
          : l.type === "expense"
            ? "gasto"
            : l.type === "estorno"
              ? "estorno"
              : "transferencia",
      natureza: l.type === "estorno" ? "estorno" : l.type === "expense" ? "avulso" : "transferencia",
      status: l.id === "aluguel" ? "pendente" : "pago",
      valorCents: l.amountCents,
      direcao: l.type === "transfer" ? (l.id === "transf-sai" ? "saida" : "entrada") : null,
      contaId: "conta1",
      contaNome: "Banco",
      contaTipo: "CORRENTE",
      divisaoId: null,
      divisaoNome: null,
      categoriaId: null,
      categoriaNome: null,
      divisaoCents: l.divisaoCents ?? 0,
      ajusteDivisaoCents: l.ajusteDivisaoCents ?? 0,
    }));
    const t = totalizarExtrato(itens);
    expect(t.receitasMesCents).toBe(RECEITAS_VIEW);
    expect(t.despesasMesCents).toBe(DESPESAS_VIEW);
    expect(t.resultadoMesCents).toBe(resultadoDoMes(LANCAMENTOS).resultadoCents);
    // E o extrato em valor cheio continua sendo extrato (a parte
    // dividida aparece no item; so' o resultado e' o canonico).
    expect(t.gastosCents).toBe(200000);
  });
});

// --- Dashboard de verdade, com o banco mockado ---

const consultas = vi.hoisted(() => ({ textos: [] as string[] }));

vi.mock("@/lib/db", () => ({
  sql: (strings: TemplateStringsArray, ..._valores: unknown[]) => {
    const texto = strings.join(" ? ");
    consultas.textos.push(texto);
    if (texto.includes("v_monthly_overview")) {
      return Promise.resolve([
        { month: "2026-12", receitas: 510000, despesas: 187000 },
      ]);
    }
    if (texto.includes("min(month)")) {
      return Promise.resolve([{ primeiro_mes: "2026-12" }]);
    }
    return Promise.resolve([]);
  },
}));

vi.mock("@/lib/repo", () => ({
  listBills: async () => [],
  listCartoes: async () => [],
  listGoals: async () => [],
  projecaoContasAPagar: async () => [],
}));

describe("NOVO-05 · Dashboard (visoesDashboard)", () => {
  it("le a serie da v_monthly_overview e o liquido bate com Inicio e Extrato", async () => {
    const { visoesDashboard } = await import("@/lib/dashboardVisoes");
    const v = await visoesDashboard("casa-teste", "2026-12", 1);
    expect(
      consultas.textos.some((t) => t.includes("v_monthly_overview") && t.includes("is_household_total"))
    ).toBe(true);
    expect(v.totais.receitas).toBe(5100);
    expect(v.totais.despesas).toBe(1870);
    expect(v.totais.liquido).toBe(3230);
    expect(v.totais.liquido).toBe(resultadoDoMes(LANCAMENTOS).resultadoCents / 100);
    expect(v.serie).toEqual([{ month: "2026-12", receitas: 5100, despesas: 1870, liquido: 3230 }]);
  });
});
