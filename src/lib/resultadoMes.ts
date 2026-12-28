// FONTE UNICA do resultado do mes (NOVO-05).
//
// Inicio, Dashboard e Extrato mostravam resultados diferentes para o
// mesmo mes porque cada um somava de um jeito: o Inicio lia a view
// v_monthly_overview (valor liquido da divisao com outra pessoa e do
// estorno), o Dashboard somava o valor CHEIO de v_transaction_scope e
// o Extrato somava o valor cheio dos itens, sem D0 e contando ajuste
// como estorno. A regra e' UMA so, e e' esta - a mesma que a view
// v_monthly_overview implementa em SQL (manter os dois em pe' juntos:
// mudou aqui, muda na view; mudou na view, muda aqui):
//
// - RECEITA: income, pelo valor que e' da casa (amount menos a parte
//   dividida com outra pessoa - transaction_splits). Pendente ENTRA:
//   salario a receber e despesa fixa pendente contam no mes (regra
//   decidida: fixa pendente entra na despesa do mes).
// - DESPESA: expense pelo valor da casa, MENOS estorno (o estorno
//   abate a despesa, nunca vira receita; o valor dele tambem e'
//   ajustado pela parte da divisao - estorno_split_adjustments).
//   Despesa nunca fica negativa no mes (piso zero, igual a view).
// - FORA do resultado: transferencia (dinheiro que so mudou de lugar,
//   incluindo PAGAMENTO DE FATURA, que e' transferencia) e ajuste.
// - Compra de cartao entra pela data da compra; em qual fatura ela
//   cai (fechamento -> fatura seguinte) e' regra de cartao.ts e nao
//   muda o resultado do mes da compra.
//
// Quem chama: totalizarExtrato (extrato.ts) usa esta funcao para o
// resultado canonico; o Dashboard le a serie da propria
// v_monthly_overview; o Inicio idem, via dashboardMonth/resumoDoMes.

export type LancamentoResultado = {
  /** Tipo do ledger: income | expense | estorno | transfer | ajuste | ... */
  type: string;
  /** Valor absoluto em centavos. */
  amountCents: number;
  /**
   * Parte dividida com outra pessoa (soma de transaction_splits),
   * em centavos: nao e' receita/despesa da casa.
   */
  divisaoCents?: number | null;
  /**
   * So estorno: soma de estorno_split_adjustments.delta_cents - o
   * ajuste da parte do estorno que era da outra pessoa (negativo
   * quando parte do estorno nao e' da casa).
   */
  ajusteDivisaoCents?: number | null;
};

export type ResultadoMes = {
  receitasCents: number;
  /** Despesa bruta da casa (antes de abater estorno). */
  despesasBrutasCents: number;
  /** Estorno da casa (abate a despesa). */
  estornosCents: number;
  /** Despesa liquida: bruta − estorno, com piso zero (regra da view). */
  despesasCents: number;
  /** receitas − despesas liquidas. */
  resultadoCents: number;
};

/** Valor que e' da casa: cheio menos a parte dividida, piso zero. */
export function valorDaCasa(l: LancamentoResultado): number {
  return Math.max(0, Math.abs(l.amountCents) - Math.max(0, l.divisaoCents ?? 0));
}

/** Estorno que e' da casa: valor + ajuste da divisao, piso zero. */
export function estornoDaCasa(l: LancamentoResultado): number {
  return Math.max(0, Math.abs(l.amountCents) + (l.ajusteDivisaoCents ?? 0));
}

export function resultadoDoMes(lancamentos: LancamentoResultado[]): ResultadoMes {
  let receitas = 0;
  let brutas = 0;
  let estornos = 0;
  for (const l of lancamentos ?? []) {
    if (l.type === "income") receitas += valorDaCasa(l);
    else if (l.type === "expense") brutas += valorDaCasa(l);
    else if (l.type === "estorno") estornos += estornoDaCasa(l);
    // transfer, ajuste e qualquer outro tipo: fora do resultado.
  }
  const despesas = Math.max(0, brutas - estornos);
  return {
    receitasCents: receitas,
    despesasBrutasCents: brutas,
    estornosCents: estornos,
    despesasCents: despesas,
    resultadoCents: receitas - despesas,
  };
}
