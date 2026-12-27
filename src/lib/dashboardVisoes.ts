// Dashboard de visoes: agregados do periodo escolhido x periodo anterior
// de mesmo tamanho, para graficos interativos com drill-down.
// Regras: despesa liquida de estorno; transferencia nao e receita/despesa;
// D0 respeitado via v_transaction_scope.
import { sql } from "./db";
import { addMonthKey } from "./rules";
import { janelaPeriodo, mesesDesdePrimeiroLancamento } from "./dashboardVisoesCalc";
import { listBills, listCartoes, listGoals, projecaoContasAPagar } from "./repo";

const reais = (c: unknown) => Number(c ?? 0) / 100;


export async function visoesDashboard(householdId: string, mesFim: string, meses: number) {
  const j = janelaPeriodo(mesFim, meses);
  const [serie, categorias, contas, fluxoDiario, itens, cartoes, metas, bills, projecao] =
    await Promise.all([
      sql`SELECT month,
            coalesce(sum(amount_cents) FILTER (WHERE type='income'),0)::bigint AS receitas,
            greatest(coalesce(sum(amount_cents) FILTER (WHERE type='expense'),0)
              - coalesce(sum(amount_cents) FILTER (WHERE type='estorno'),0),0)::bigint AS despesas
          FROM v_transaction_scope
          WHERE household_id=${householdId} AND month>=${j.inicioAnterior} AND month<=${j.fim}
          GROUP BY month ORDER BY month`,
      sql`SELECT s.category_id AS id, c.name AS nome, c.icon AS icone,
            coalesce(sum(CASE WHEN s.type='expense' THEN s.amount_cents WHEN s.type='estorno' THEN -s.amount_cents ELSE 0 END)
              FILTER (WHERE s.month>=${j.inicio}),0)::bigint AS atual,
            coalesce(sum(CASE WHEN s.type='expense' THEN s.amount_cents WHEN s.type='estorno' THEN -s.amount_cents ELSE 0 END)
              FILTER (WHERE s.month<${j.inicio}),0)::bigint AS anterior,
            count(*) FILTER (WHERE s.month>=${j.inicio} AND s.type IN ('expense','estorno'))::int AS qtd
          FROM v_transaction_scope s LEFT JOIN categories c ON c.id=s.category_id
          WHERE s.household_id=${householdId} AND s.month>=${j.inicioAnterior} AND s.month<=${j.fim}
            AND s.type IN ('expense','estorno')
          GROUP BY s.category_id, c.name, c.icon
          HAVING coalesce(sum(CASE WHEN s.type='expense' THEN s.amount_cents ELSE -s.amount_cents END)
              FILTER (WHERE s.month>=${j.inicio}),0) > 0
          ORDER BY atual DESC LIMIT 15`,
      sql`SELECT a.id, a.name AS nome, a.type AS tipo, a.balance, a.card_limit_cents,
            coalesce(sum(s.amount_cents) FILTER (WHERE s.type='income' AND s.month>=${j.inicio}),0)::bigint AS entradas,
            greatest(coalesce(sum(s.amount_cents) FILTER (WHERE s.type='expense' AND s.month>=${j.inicio}),0)
              - coalesce(sum(s.amount_cents) FILTER (WHERE s.type='estorno' AND s.month>=${j.inicio}),0),0)::bigint AS saidas,
            greatest(coalesce(sum(s.amount_cents) FILTER (WHERE s.type='expense' AND s.month<${j.inicio}),0)
              - coalesce(sum(s.amount_cents) FILTER (WHERE s.type='estorno' AND s.month<${j.inicio}),0),0)::bigint AS saidas_anterior,
            coalesce(sum(s.amount_cents) FILTER (WHERE s.source='cofrinho'),0)::bigint AS rendimento
          FROM accounts a LEFT JOIN v_transaction_scope s
            ON s.account_id=a.id AND s.month>=${j.inicioAnterior} AND s.month<=${j.fim}
          WHERE a.household_id=${householdId} AND a.archived=false
          GROUP BY a.id, a.name, a.type, a.balance, a.card_limit_cents, a.created_at
          ORDER BY a.created_at`,
      sql`SELECT date,
            coalesce(sum(amount_cents) FILTER (WHERE type='income'),0)::bigint AS entradas,
            greatest(coalesce(sum(amount_cents) FILTER (WHERE type='expense'),0)
              - coalesce(sum(amount_cents) FILTER (WHERE type='estorno'),0),0)::bigint AS saidas
          FROM v_transaction_scope
          WHERE household_id=${householdId} AND month=${mesFim}
          GROUP BY date ORDER BY date`,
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
