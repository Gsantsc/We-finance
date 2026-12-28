// Regras puras da projecao de meses futuros (NOVO-09).
//
// A projecao agrupava TUDO pelo mes da DATA do lancamento. Para
// cartao isso nao bate com a tela A pagar nem com o Inicio: quem
// manda no cartao e' a FATURA - a compra entra no mes em que a
// fatura VENCE (mesFatura de cartao.ts, a mesma chave que
// contasAPagarDoMes usa ao listar a fatura no mes do vencimento).
// Compra no fim do mes, depois do fechamento, so' e' paga no
// vencimento da fatura seguinte; projetar pelo mes da compra fazia
// a projecao do mes seguinte divergir de A pagar e do Inicio.
//
// Fora de cartao, o mes continua sendo o da data (vencimento e
// competencia caminham juntos nesses lancamentos).

import { faturaDoLancamento, type ConfigCartao } from "./cartao";
import { vencimentoNoMes } from "./contasAPagar";
import { addMonthKey } from "./rules";

export type LancamentoProjecao = {
  /** Data do lancamento ('YYYY-MM-DD'). */
  data: string;
  /** Valor em centavos, ja' com sinal de saida (estorno negativo). */
  cents: number;
  /** Config do cartao quando a conta e' cartao COM fatura; senao null. */
  cartao?: ConfigCartao | null;
};

/** Mes em que o compromisso cai na projecao: cartao -> mes do
 *  vencimento da fatura; qualquer outra conta -> mes da data. */
export function mesDoCompromisso(l: LancamentoProjecao): string {
  if (l.cartao) return faturaDoLancamento(l.data, l.cartao).mesFatura;
  return l.data.slice(0, 7);
}

/**
 * Soma os lancamentos por mes de compromisso, dentro da janela
 * (mesBase, mesBase + meses]. Lancamento de cartao datado no mes
 * base pode cair na fatura do mes seguinte - por isso quem filtra
 * e' o mes do compromisso, nao o da data.
 */
export function agruparProjecaoPorMes(
  lancamentos: LancamentoProjecao[],
  mesBase: string,
  meses: number
): Map<string, number> {
  const ultimo = addMonthKey(mesBase, meses);
  const porMes = new Map<string, number>();
  for (const l of lancamentos ?? []) {
    const m = mesDoCompromisso(l);
    if (m <= mesBase || m > ultimo) continue;
    porMes.set(m, (porMes.get(m) ?? 0) + l.cents);
  }
  return porMes;
}

/**
 * Mes em que uma conta fixa cai na projecao do mes `mes`: fixa de
 * cartao configurado entra pela fatura da ocorrencia (a ocorrencia
 * nasce no dia de vencimento do mes, igual a gerarContasFixasDoMes);
 * fixa de outra conta entra no proprio mes.
 */
export function mesDaFixaNoMes(
  mes: string,
  diaVencimento: number,
  cartao: ConfigCartao | null | undefined
): string {
  if (!cartao) return mes;
  return faturaDoLancamento(vencimentoNoMes(mes, diaVencimento), cartao).mesFatura;
}
