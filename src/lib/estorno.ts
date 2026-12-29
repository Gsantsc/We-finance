// Estorno em 1 toque (paridade com o Meu Controle Financeiro):
// nao existe mais guia/tipo "Estorno" na tela de lancar - o estorno
// nasce do botao ↩ numa DESPESA ja lancada, e nasce pronto:
// - data de HOJE, mesmo valor e mesma conta/cartao do original;
// - descricao "Estorno · <descricao original>";
// - categoria "Estorno" (abate despesa/fatura; NUNCA vira receita -
//   o tipo interno 'estorno' continua existindo para importacao,
//   voz e registros antigos);
// - vinculo com o original (estorno_of_id): o original fica marcado
//   como estornado, o botao some nele e duplicar e' bloqueado - a
//   marca e' a VARREDURA pelo vinculo, nao uma flag solta que pode
//   se perder numa sincronizacao;
// - cartao: entra na fatura pela data de hoje, nas regras normais de
//   fechamento, como nao pago; conta: herda o status pago do original;
// - parcelado: o botao pergunta o escopo (NOVO-07) - "So esta
//   parcela" ou "A compra inteira" (todas as parcelas ainda nao
//   estornadas, cada uma com seu estorno proprio, no mesmo retrato
//   de Desfazer).
//
// Desfazer com retrato: ANTES de estornar, guarda-se o retrato
// COMPLETO do lancamento original. O Desfazer apaga o estorno e
// restaura o retrato INTEIRO - data e todos os campos exatamente
// como eram, apagando campos que nao existiam no retrato. (Bug do
// app de origem: o desfazer so apagava o estorno e desmarcava; se
// algo alterasse o original no meio - ex.: um merge de sincronizacao
// trocando a data - o desfazer mantinha a alteracao.)

export type LinhaEstornavel = {
  type?: string | null;
  /** Item de importacao antiga (pre-D0): nao entra nos numeros. */
  legado?: boolean | null;
  /** Ja existe estorno vinculado a este lancamento (varredura). */
  temEstorno?: boolean | null;
};

/**
 * O botao ↩ so aparece em DESPESA elegivel: nada de receita,
 * transferencia, estorno, rendimento, ajuste ou pagamento de fatura
 * (esses tipos nem sao 'expense'), nem em item legado, nem em
 * despesa que ja tem estorno vinculado.
 */
export function podeEstornar(l: LinhaEstornavel): boolean {
  return l.type === "expense" && !l.legado && !l.temEstorno;
}

/**
 * Por que nao da para estornar (null = da). Usado onde o botao
 * continua visivel e precisa explicar - na lista o botao some, na
 * folha de detalhe ele explica.
 */
export function motivoNaoEstornar(l: LinhaEstornavel): string | null {
  if (l.type === "estorno") {
    return "Isso já é o estorno — o dinheiro já voltou. Para desfazer, apague esta linha.";
  }
  if (l.legado) {
    return "Este item é de importação antiga (antes do início do controle) e não entra nos números de verdade — por isso não dá para estornar aqui.";
  }
  if (l.type === "expense" && l.temEstorno) {
    return "Esta despesa já foi estornada — o dinheiro já voltou. Para refazer, apague o estorno dela.";
  }
  return null;
}

export type OriginalParaEstorno = {
  id: string;
  description: string;
  amountCents: number;
  accountId: string;
  contaTipo?: string | null;
  paidAt?: string | null;
  installmentGroupId?: string | null;
  installmentNumber?: number | null;
  installmentTotal?: number | null;
};

/** Os campos do estorno automatico a partir do original. */
export function montarEstornoAutomatico(
  original: OriginalParaEstorno,
  categoriaEstornoId: string | null,
  hoje: string
): {
  description: string;
  type: "estorno";
  amountCents: number;
  date: string;
  accountId: string;
  categoryId: string | null;
  estornoOfId: string;
  paidAt: string | null;
  installmentGroupId: string | null;
  installmentNumber: number | null;
  installmentTotal: number | null;
} {
  return {
    description: `Estorno · ${original.description}`,
    type: "estorno",
    amountCents: Math.abs(original.amountCents),
    date: hoje,
    accountId: original.accountId,
    categoryId: categoriaEstornoId,
    estornoOfId: original.id,
    // Cartao: o estorno entra na fatura como nao pago (a fatura e'
    // quem move o dinheiro). Conta: herda o status pago do original
    // - se o original ja saiu da conta, a devolucao entra nela.
    paidAt: original.contaTipo === "CARTAO" ? null : original.paidAt ?? null,
    installmentGroupId: original.installmentGroupId ?? null,
    installmentNumber: original.installmentNumber ?? null,
    installmentTotal: original.installmentTotal ?? null,
  };
}

// ---------- Estorno de compra parcelada: escopo (NOVO-07) ----------

/**
 * A linha faz parte de uma compra parcelada? So nesse caso o estorno
 * pergunta o escopo ("So esta parcela" ou "A compra inteira").
 */
export function ehParcelaDeCompra(l: {
  installmentGroupId?: string | null;
  installmentTotal?: number | null;
}): boolean {
  return Boolean(l.installmentGroupId) && (l.installmentTotal ?? 0) > 1;
}

export type ParcelaParaEstorno = {
  id: string;
  /** Ja tem estorno vinculado (varredura) - fica fora da compra inteira. */
  temEstorno?: boolean | null;
  /** Item legado (pre-D0) nao entra nos numeros - fica fora tambem. */
  legado?: boolean | null;
};

/**
 * "A compra inteira" estorna todas as parcelas AINDA NAO estornadas
 * (e nao legadas) da compra - parcela ja estornada nao ganha um
 * segundo estorno, e a ordem de devolucao e' a da lista recebida
 * (o servidor manda em ordem de parcela).
 */
export function parcelasParaEstornarCompra<T extends ParcelaParaEstorno>(parcelas: T[]): T[] {
  return parcelas.filter((p) => !p.temEstorno && !p.legado);
}

// ---------- Retrato do original e restauracao (Desfazer) ----------

/** Copia profunda e congelada da linha, como ela era ANTES do estorno. */
export function retratoDaLinha<T extends Record<string, unknown>>(linha: T): T {
  return JSON.parse(JSON.stringify(linha)) as T;
}

/**
 * Campos que existem na linha atual mas NAO existiam no retrato:
 * sao os que a restauracao apaga (a linha volta a ser o retrato,
 * nem um campo a mais).
 */
export function camposRemovidosAoRestaurar(
  atual: Record<string, unknown>,
  retrato: Record<string, unknown>
): string[] {
  return Object.keys(atual).filter((k) => !(k in retrato));
}

/**
 * A linha depois do Desfazer: EXATAMENTE o retrato - inclusive a
 * data original, mesmo que a linha atual tenha sido alterada no
 * meio do caminho (merge de sincronizacao, edicao, qualquer coisa).
 */
export function linhaRestaurada<T extends Record<string, unknown>>(
  _atual: Record<string, unknown> | null,
  retrato: T
): T {
  return retratoDaLinha(retrato);
}
