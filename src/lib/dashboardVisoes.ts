// Dashboard de visoes: agregados do periodo escolhido x periodo anterior
// de mesmo tamanho, para graficos interativos com drill-down.
// Regras: despesa liquida de estorno; transferencia nao e receita/despesa;
// D0 respeitado via v_transaction_scope.
//
// RESULTADO DO MES (NOVO-05): a serie/totais leem a MESMA fonte do
// Inicio - v_monthly_overview (linha do total da casa), que implementa
// a regra unica de resultadoMes.ts. Antes a serie somava o valor CHEIO
// de v_transaction_scope e divergia do Inicio em despesa dividida e
// estorno com divisao. Fluxo, categorias e contas usam as expressoes
// "da casa" abaixo, espelho das da view, para os recortes baterem com
// o total.
import { sql } from "./db";
import { addMonthKey } from "./rules";
import { janelaPeriodo, mesesDesdePrimeiroLancamento } from "./dashboardVisoesCalc";
import { listBills, listCartoes, listGoals, projecaoContasAPagar } from "./repo";

const reais = (c: unknown) => Number(c ?? 0) / 100;

// Valor da casa de um lancamento `s` de v_transaction_scope: cheio
// menos a parte dividida com outra pessoa (espelho de meu_cents da
// v_monthly_overview / valorDaCasa de resultadoMes.ts).
const VALOR_DA_CASA = sql`greatest(s.amount_cents - coalesce((SELECT sum(sp.share_cents) FROM transaction_splits sp WHERE sp.transaction_id = s.id), 0), 0)`;
// Estorno da casa: valor + ajuste da divisao (espelho de
// meu_estorno_cents da view / estornoDaCasa de resultadoMes.ts).
const ESTORNO_DA_CASA = sql`greatest(s.amount_cents + coalesce((SELECT sum(ea.delta_cents) FROM estorno_split_adjustments ea WHERE ea.estorno_id = s.id), 0), 0)`;


export async function visoesDashboard(householdId: string, mesFim: string, meses: number) {
  const j = janelaPeriodo(mesFim, meses);
  const [serie, categorias, contas, fluxoDiario, itens, cartoes, metas, bills, projecao] =
    await Promise.all([
      // NOVO-05: mesma fonte do Inicio (dashboardMonth) - a linha do
      // total da casa da v_monthly_overview. income_cents/expense_cents
      // ja sao liquidos de divisao e de estorno, com fixa pendente
      // dentro e transferencia/pagamento de fatura fora.
      sql`SELECT month,
            income_cents AS receitas,
            expense_cents AS despesas
          FROM v_monthly_overview
          WHERE household_id=${householdId} AND is_household_total
            AND month>=${j.inicioAnterior} AND month<=${j.fim}
          ORDER BY month`,
      sql`SELECT s.category_id AS id, c.name AS nome, c.icon AS icone,
            coalesce(sum(CASE WHEN s.type='expense' THEN ${VALOR_DA_CASA} WHEN s.type='estorno' THEN -${ESTORNO_DA_CASA} ELSE 0 END)
              FILTER (WHERE s.month>=${j.inicio}),0)::bigint AS atual,
            coalesce(sum(CASE WHEN s.type='expense' THEN ${VALOR_DA_CASA} WHEN s.type='estorno' THEN -${ESTORNO_DA_CASA} ELSE 0 END)
              FILTER (WHERE s.month<${j.inicio}),0)::bigint AS anterior,
            count(*) FILTER (WHERE s.month>=${j.inicio} AND s.type IN ('expense','estorno'))::int AS qtd
          FROM v_transaction_scope s LEFT JOIN categories c ON c.id=s.category_id
          WHERE s.household_id=${householdId} AND s.month>=${j.inicioAnterior} AND s.month<=${j.fim}
            AND s.type IN ('expense','estorno')
          GROUP BY s.category_id, c.name, c.icon
          HAVING coalesce(sum(CASE WHEN s.type='expense' THEN ${VALOR_DA_CASA} ELSE -${ESTORNO_DA_CASA} END)
              FILTER (WHERE s.month>=${j.inicio}),0) > 0
          ORDER BY atual DESC LIMIT 15`,
      sql`SELECT a.id, a.name AS nome, a.type AS tipo, a.balance, a.card_limit_cents,
            coalesce(sum(${VALOR_DA_CASA}) FILTER (WHERE s.type='income' AND s.month>=${j.inicio}),0)::bigint AS entradas,
            greatest(coalesce(sum(${VALOR_DA_CASA}) FILTER (WHERE s.type='expense' AND s.month>=${j.inicio}),0)
              - coalesce(sum(${ESTORNO_DA_CASA}) FILTER (WHERE s.type='estorno' AND s.month>=${j.inicio}),0),0)::bigint AS saidas,
            greatest(coalesce(sum(${VALOR_DA_CASA}) FILTER (WHERE s.type='expense' AND s.month<${j.inicio}),0)
              - coalesce(sum(${ESTORNO_DA_CASA}) FILTER (WHERE s.type='estorno' AND s.month<${j.inicio}),0),0)::bigint AS saidas_anterior,
            coalesce(sum(s.amount_cents) FILTER (WHERE s.source='cofrinho'),0)::bigint AS rendimento
          FROM accounts a LEFT JOIN v_transaction_scope s
            ON s.account_id=a.id AND s.month>=${j.inicioAnterior} AND s.month<=${j.fim}
          WHERE a.household_id=${householdId} AND a.archived=false
          GROUP BY a.id, a.name, a.type, a.balance, a.card_limit_cents, a.created_at
          ORDER BY a.created_at`,
      // Fluxo diario com os valores da casa (NOVO-05): o acumulado do
      // ultimo dia do mes bate com o resultado da serie/Inicio. O piso
      // zero da despesa e' do MES (na view), nao do dia - por isso
      // aqui o dia pode ficar negativo e quem fecha a conta e' a soma.
      sql`SELECT s.date,
            coalesce(sum(${VALOR_DA_CASA}) FILTER (WHERE s.type='income'),0)::bigint AS entradas,
            (coalesce(sum(${VALOR_DA_CASA}) FILTER (WHERE s.type='expense'),0)
              - coalesce(sum(${ESTORNO_DA_CASA}) FILTER (WHERE s.type='estorno'),0))::bigint AS saidas
          FROM v_transaction_scope s
          WHERE s.household_id=${householdId} AND s.month=${mesFim}
          GROUP BY s.date ORDER BY s.date`,
      sql`SELECT s.id, s.date, s.type, s.amount_cents, s.category_id, s.account_id, s.month,
            t.description, c.name AS categoria, a.name AS conta
          FROM v_transaction_scope s
          JOIN transactions t ON t.id=s.id
          JOIN accounts a ON a.id=s.account_id
          LEFT JOIN categories c ON c.id=s.category_id
          WHERE s.household_id=${householdId} AND s.month>=${j.inicio} AND s.month<=${j.fim}
            AND s.type IN ('income','expense','estorno')
          ORDER BY s.amount_cents DESC LIMIT 300`,
      listCartoes(householdId, { leve: true }),
      listGoals(householdId),
      listBills(householdId),
      projecaoContasAPagar(householdId, mesFim, 6),
    ]);

  const porMes = new Map(serie.map((r) => [r.month as string, r]));
  const montar = (ini: string) =>
    Array.from({ length: j.meses }, (_, i) => {
      const m = addMonthKey(ini, i);
      const r = porMes.get(m);
      const receitas = reais(r?.receitas), despesas = reais(r?.despesas);
      return { month: m, receitas, despesas, liquido: receitas - despesas };
    });
  const atual = montar(j.inicio), anterior = montar(j.inicioAnterior);
  const soma = (xs: typeof atual, k: "receitas" | "despesas" | "liquido") =>
    xs.reduce((s, x) => s + x[k], 0);
  // BUG-10: divisor da media = meses desde o primeiro lancamento da
  // casa, nao o tamanho da janela (mes vazio antes de comecar a usar
  // nao dilui a media).
  const [primeiro] = await sql`SELECT min(month) AS primeiro_mes FROM v_transaction_scope WHERE household_id=${householdId}`;
  const primeiroMes = (primeiro?.primeiro_mes as string | null) ?? null;
  const mesesMedia = mesesDesdePrimeiroLancamento(j.inicio, j.fim, primeiroMes);
  const mesesMediaAnterior = mesesDesdePrimeiroLancamento(j.inicioAnterior, j.fimAnterior, primeiroMes);

  const totais = {
    receitas: soma(atual, "receitas"), despesas: soma(atual, "despesas"), liquido: soma(atual, "liquido"),
    receitasAnterior: soma(anterior, "receitas"), despesasAnterior: soma(anterior, "despesas"),
    liquidoAnterior: soma(anterior, "liquido"),
    mesesMedia, mesesMediaAnterior,
  };

  // Fluxo diario acumulado do mes final (saldo do fluxo, nao saldo bancario).
  let acumulado = 0;
  const fluxo = fluxoDiario.map((r) => {
    const entradas = reais(r.entradas), saidas = reais(r.saidas);
    acumulado += entradas - saidas;
    return { date: r.date as string, entradas, saidas, acumulado };
  });

  return {
    periodo: j, totais, serie: atual, serieAnterior: anterior, fluxo, projecao,
    categorias: categorias.map((r) => ({
      id: r.id, nome: r.nome ?? "Sem categoria", icone: r.icone,
      atual: reais(r.atual), anterior: reais(r.anterior), qtd: Number(r.qtd),
    })),
    contas: contas.map((r) => ({
      id: r.id, nome: r.nome, tipo: r.tipo, saldo: reais(r.balance),
      limite: r.card_limit_cents == null ? null : reais(r.card_limit_cents),
      entradas: reais(r.entradas), saidas: reais(r.saidas),
      saidasAnterior: reais(r.saidas_anterior), rendimento: reais(r.rendimento),
    })),
    cartoes, metas,
    recorrencias: bills.map((b) => ({
      id: b.id, nome: b.name, valor: b.amount, tipo: b.tipo ?? "despesa",
      dia: b.dueDay, estado: b.estado ?? (b.ativa === false ? "pausada" : "ativa"),
      conta: b.conta?.name ?? null, categoria: b.categoria?.name ?? null,
      pagas: b.parcelasPagas ?? null, totalParcelas: b.parcelasTotal ?? null, faltam: b.parcelasFaltam ?? null,
    })),
    itens: itens.map((r) => ({
      id: r.id, date: r.date, month: r.month, type: r.type,
      valor: reais(r.amount_cents), descricao: r.description,
      categoriaId: r.category_id, categoria: r.categoria ?? "Sem categoria",
      contaId: r.account_id, conta: r.conta,
    })),
  };
}
