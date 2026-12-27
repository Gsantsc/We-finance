// Detalhe de um lançamento (tocar na linha, em qualquer lista):
// o que a linha é, por que ela entra (ou não) nos números e o que dá
// para fazer com ela. Funções puras para a folha de detalhe
// (DetalheLancamento) falar a mesma língua no Extrato, no Início, nos
// movimentos da conta e nos itens da fatura — sem cada tela inventar
// uma explicação.

export type LancamentoDetalheDados = {
  id: string;
  description: string;
  /** Com sinal: gasto negativo, entrada positiva, transferência pelo lado. */
  amount: number;
  date: string;
  type?: string | null;
  transferGroupId?: string | null;
  transferDirection?: string | null;
  estornoOfId?: string | null;
  /** Ja existe estorno vinculado a este lancamento (varredura do servidor). */
  temEstorno?: boolean | null;
  installmentNumber?: number | null;
  installmentTotal?: number | null;
  accountName?: string | null;
  accountType?: string | null;
  entityName?: string | null;
  categoryName?: string | null;
  categoryIcon?: string | null;
  divisoes?: { pessoa: string; parte: number; status: string }[];
  /** Item de importação antiga (pré-D0): não entra nos números de verdade. */
  legado?: boolean;
};

export function ehPagamentoDeFatura(l: LancamentoDetalheDados): boolean {
  return l.type === "transfer" && /^pagamento da fatura/i.test(l.description.trim());
}

export function rotuloTipoLancamento(l: LancamentoDetalheDados): string {
  if (ehPagamentoDeFatura(l)) return "Pagamento de fatura";
  if (l.type === "transfer") return "Transferência";
  if (l.type === "estorno") return "Estorno";
  if (l.type === "ajuste") return "Ajuste de saldo";
  if (l.type === "income" || (l.type == null && l.amount > 0)) return "Receita";
  return "Despesa";
}

/** A frase que responde "o que é isso e onde entra nos números?". */
export function explicacaoLancamento(l: LancamentoDetalheDados): string {
  if (l.legado) {
    return "Este item veio de importação antiga, de antes do início do controle. Ele fica só como registro e não entra no saldo, no resultado nem na fatura de verdade.";
  }
  if (ehPagamentoDeFatura(l)) {
    return l.transferDirection === "saida"
      ? "É o pagamento da fatura saindo da conta: quita a fatura do cartão. Não é um gasto novo — as compras já entraram quando foram lançadas — e não conta de novo no resultado do mês."
      : "É o pagamento chegando no cartão: quita a fatura. Não é receita — o dinheiro saiu da conta para pagar as compras que já estavam na fatura.";
  }
  if (l.type === "transfer") {
    return l.transferDirection === "saida"
      ? "Transferência saindo desta conta para outra sua. Não é gasto: o dinheiro continua seu, só mudou de lugar — por isso não entra no resultado do mês."
      : "Transferência entrando nesta conta, vinda de outra sua. Não é receita: o dinheiro já era seu, só mudou de lugar — por isso não entra no resultado do mês.";
  }
  if (l.type === "estorno") {
    return "Dinheiro que o banco devolveu (compra cancelada, por exemplo). Abate a fatura do cartão e não conta como receita. Para desfazer, apague esta linha.";
  }
  if (l.type === "ajuste") {
    return "Ajuste de saldo: acertou o saldo da conta para bater com o banco. Não é gasto nem receita e não entra no resultado do mês.";
  }
  if (l.type === "income" || (l.type == null && l.amount > 0)) {
    return "Dinheiro que entrou. Conta no \"entrou\" e no resultado do mês.";
  }
  if (l.accountType === "CARTAO") {
    return "Compra no cartão: entra na fatura e só sai da conta quando a fatura for paga. Conta no \"saiu\" do mês da compra.";
  }
  return "Dinheiro que saiu desta conta. Conta no \"saiu\" e no resultado do mês.";
}

/**
 * Por que o Editar não abre formulário aqui (null = pode editar).
 * Transferência edita na folha sobreposta (os dois lados juntos);
 * estorno/ajuste/legado explicam o motivo no popup.
 */
export function motivoNaoEditar(l: LancamentoDetalheDados): string | null {
  if (l.legado) {
    return "Este item é de importação antiga (antes do início do controle) e não entra nos números — por isso não dá para editar aqui.";
  }
  if (l.type === "estorno") {
    return "Estorno não se edita: apague e registre de novo se o valor estiver errado.";
  }
  if (l.type === "ajuste") {
    return "Ajuste de saldo não se edita: se o saldo estiver errado, faça um novo ajuste em Contas e cartões.";
  }
  return null;
}

export function consequenciaApagarLancamento(l: LancamentoDetalheDados): string {
  if (l.type === "transfer") {
    return ehPagamentoDeFatura(l)
      ? "Os dois lados do pagamento serão apagados: o dinheiro volta para a conta e a fatura volta a ficar em aberto."
      : "Os dois lados da transferência serão apagados e os saldos voltam ao que eram.";
  }
  if (l.type === "estorno") {
    return "A fatura volta a cobrar este valor e o acerto volta ao combinado original.";
  }
  if (l.installmentTotal != null && l.installmentTotal > 1) {
    return `É a parcela ${l.installmentNumber ?? "?"}/${l.installmentTotal}. Ao apagar, você escolhe se sai só ela, ela e as próximas ou todas.`;
  }
  return "O saldo da conta volta ao que era antes.";
}
