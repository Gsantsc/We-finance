// Regras puras das contas a pagar. Sem I/O, sem SQL, sem React.
//
// O status ficava na view (v_contas_a_pagar). Saiu de la e veio para ca por um
// motivo: em SQL ele nao tem teste. Como o app ja filtra em JavaScript, manter a
// derivacao no banco significava DUAS fontes possiveis para a mesma resposta -
// a hora em que elas divergissem, ninguem perceberia.

import { modoPadraoDaCategoria } from "./rules";

export type StatusConta = "pago" | "atrasado" | "em_aberto";
export type OrigemConta = "recorrente" | "emprestimo" | "parcela" | "avulsa";

// Status nao e' campo gravado, e' consequencia. Gravado a mao, "em aberto"
// continuaria "em aberto" no dia seguinte ao vencimento, a menos que alguem
// rodasse um job para corrigir. Aqui ele muda sozinho quando o dia passa.
export function statusDaConta(
  vencimento: string,
  pagoEm: string | null | undefined,
  hoje: string
): StatusConta {
  if (pagoEm) return "pago";
  // Comparacao de string funciona porque as datas sao ISO 'YYYY-MM-DD', que
  // ordena igual a data. Nada de Date aqui - Date traria fuso de volta.
  return vencimento.slice(0, 10) < hoje.slice(0, 10) ? "atrasado" : "em_aberto";
}

export function diasDeAtraso(vencimento: string, hoje: string): number {
  if (vencimento.slice(0, 10) >= hoje.slice(0, 10)) return 0;
  // Meio-dia dos dois lados: imuniza contra horario de verao, que faria uma das
  // pontas ter 23 ou 25 horas e arredondar para o dia errado.
  const a = new Date(`${vencimento.slice(0, 10)}T12:00:00Z`).getTime();
  const b = new Date(`${hoje.slice(0, 10)}T12:00:00Z`).getTime();
  return Math.round((b - a) / 86_400_000);
}

// Dia 31 num mes de 30 cai no ULTIMO dia, nao vira o mes seguinte. Sem o clamp,
// "vence todo dia 31" geraria 01/03 em fevereiro - um vencimento no mes errado.
export function vencimentoNoMes(mes: string, diaDoMes: number): string {
  const [ano, m] = mes.split("-").map(Number);
  const ultimoDia = new Date(ano, m, 0).getDate();
  const dia = Math.min(Math.max(Math.trunc(diaDoMes), 1), ultimoDia);
  return `${mes}-${String(dia).padStart(2, "0")}`;
}

// A recorrencia vale naquele mes? inicio/fim sao 'YYYY-MM' e podem ser nulos
// (null = sem limite daquele lado).
export function recorrenciaValeNoMes(
  mes: string,
  inicio: string | null | undefined,
  fim: string | null | undefined,
  ativa = true
): boolean {
  if (!ativa) return false;
  if (inicio && mes < inicio) return false;
  if (fim && mes > fim) return false;
  return true;
}

export function origemDaConta(item: {
  billId?: string | null;
  groupId?: string | null;
  modoDoPlano?: string | null;
  categoriaNome?: string | null;
}): OrigemConta {
  if (item.billId) return "recorrente";
  // NOVO-17: modo "fixed" NAO e' sinonimo de emprestimo - ele so diz
  // que o valor digitado era o de cada parcela. Compra parcelada nesse
  // modo (e todo parcelado importado, cujo plano nasce "fixed") ganhava
  // o selo "Emprestimo 1/3" sem ser emprestimo. Emprestimo de verdade
  // e' o da categoria de emprestimo/financiamento/consorcio (a mesma
  // lista de rules.modoPadraoDaCategoria); o resto e' "Parcela X/Y".
  if (item.modoDoPlano === "fixed" && modoPadraoDaCategoria(item.categoriaNome) === "fixed") {
    return "emprestimo";
  }
  if (item.groupId) return "parcela";
  return "avulsa";
}

// ---------- Saldo x pagamento ----------
//
// paid_at e' o fato "o dinheiro moveu". Quem debita/credita o saldo e'
// sempre a transicao desse fato, nunca a criacao sozinha:
//
// - Conta de banco: a avulsa manual nasce paga (debitou na criacao);
//   recorrente, parcela e boleto nascem pendentes e debitam ao marcar
//   pago (e devolvem ao desmarcar).
// - Cartao: a compra avulsa debita o saldo do cartao na criacao; parcela
//   de cartao nao debita (quem paga e a fatura, via transferencia).
//   Marcar pago numa linha de cartao so vira o paid_at - o dinheiro do
//   banco sai pelo pagamento da fatura, nao por aqui.
//
// Esta funcao e' a unica fonte dessa regra: criacao, edicao, exclusao e
// marcar/desmarcar pagamento perguntam a ela se o saldo ja moveu.

export type LancamentoSaldo = {
  type: string;
  paidAt: string | null | undefined;
  installmentGroupId?: string | null;
  contaTipo?: string | null;
};

/** Valor com sinal em centavos: gasto negativo, receita positiva. */
export function sinalDoLancamento(type: string, amountCents: number): number {
  return type === "expense" ? -Math.abs(amountCents) : Math.abs(amountCents);
}

/** O saldo da conta ja refletiu este lancamento? */
export function lancamentoMoveuSaldo(l: LancamentoSaldo): boolean {
  if (l.type !== "expense" && l.type !== "income") return false;
  if (l.contaTipo === "CARTAO") return !l.installmentGroupId;
  return Boolean(l.paidAt);
}

/**
 * Delta de saldo (centavos, com sinal) ao marcar/desmarcar o pagamento.
 * Zero quando a transicao nao move dinheiro: ja estava no estado alvo,
 * linha de cartao (a fatura e' quem move) ou tipo sem saldo proprio
 * (transferencia/estorno tem caminhos proprios).
 */
export function deltaAoMarcarPagamento(
  l: LancamentoSaldo & { amountCents: number },
  pago: boolean
): number {
  if (l.type !== "expense" && l.type !== "income") return 0;
  if (l.contaTipo === "CARTAO") return 0;
  const sinal = sinalDoLancamento(l.type, l.amountCents);
  if (pago && !l.paidAt) return sinal;
  if (!pago && l.paidAt) return -sinal;
  return 0;
}

export type ResumoContas = {
  total: number;
  pago: number;
  emAberto: number;
  atrasado: number;
  quantidade: number;
};

// Os totais sao sempre do MES INTEIRO, nunca do que sobrou depois do filtro:
// quem filtra por "atrasado" ainda precisa saber quanto e' o mes todo, senao o
// resumo no topo contradiz a propria tela.
export function resumirContas(
  itens: { valor: number; status: StatusConta }[]
): ResumoContas {
  const soma = (f: (i: { status: StatusConta }) => boolean) =>
    itens.filter(f).reduce((s, i) => s + i.valor, 0);
  return {
    total: soma(() => true),
    pago: soma((i) => i.status === "pago"),
    emAberto: soma((i) => i.status === "em_aberto"),
    atrasado: soma((i) => i.status === "atrasado"),
    quantidade: itens.length,
  };
}
