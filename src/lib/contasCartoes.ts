// Regras puras da tela Contas e cartões (modernização): agrupamento,
// fatura principal do card compacto, abas da folha de fatura e a
// composição que tem que bater ao centavo. Sem I/O: a tela só desenha.

export type ContaAgrupavel = { id: string; type?: string | null };

export type GruposContas<T extends ContaAgrupavel> = {
  /** Conta corrente, poupança, dinheiro, VA/VR e outros. */
  contas: T[];
  /** Contas do tipo cartão de crédito. */
  cartoes: T[];
  /** Investimento/cofrinho rendendo CDI. */
  investimentos: T[];
};

export function agruparContas<T extends ContaAgrupavel>(accounts: T[]): GruposContas<T> {
  const grupos: GruposContas<T> = { contas: [], cartoes: [], investimentos: [] };
  for (const a of accounts) {
    if (a.type === "CARTAO") grupos.cartoes.push(a);
    else if (a.type === "INVESTIMENTO") grupos.investimentos.push(a);
    else grupos.contas.push(a);
  }
  return grupos;
}

export type ItemFaturaSimples = {
  id?: string;
  valor: number; // reais; estorno vem negativo ou positivo conforme a origem
  tipo: "compra" | "estorno";
  legado?: boolean;
  categoria?: string | null;
  categoriaIcone?: string | null;
  estornoDeId?: string | null;
};

export type FaturaSimples = {
  mesFatura: string; // 'YYYY-MM' (mês do vencimento)
  vencimento: string;
  total: number;
  pago: number;
  restante: number;
  legado?: number;
  restanteReal?: number;
  status: string;
  itens: ItemFaturaSimples[];
};

const cents = (reais: number) => Math.round(reais * 100);

/**
 * A fatura que o card compacto mostra e que a folha de fatura abre
 * por padrao: a que está para pagar; senão a aberta (recebendo
 * compras). Sem resumo, a mesma ideia direto da lista: a fatura EM
 * ABERTO que vence primeiro; senão a proxima a vencer com valor a
 * pagar; senão a mais recente. Legado sozinho não vira "a pagar".
 *
 * NOVO-08: o desempate antigo ordenava da mais recente para a mais
 * antiga e devolvia a primeira com restante - ou seja, com parcelas
 * futuras o detalhe do cartao abria na ULTIMA fatura (a do fim do
 * parcelamento), nao na fatura atual.
 */
export function faturaPrincipal<T extends FaturaSimples>(cartao: {
  resumo?: { faturaAPagar: T | null; faturaAberta: T | null } | null;
  faturas: T[];
}): T | null {
  if (cartao.resumo?.faturaAPagar) return cartao.resumo.faturaAPagar;
  if (cartao.resumo?.faturaAberta) return cartao.resumo.faturaAberta;
  const porVencimento = [...cartao.faturas].sort(
    (a, b) =>
      a.vencimento.localeCompare(b.vencimento) || a.mesFatura.localeCompare(b.mesFatura)
  );
  return (
    porVencimento.find((f) => f.status === "aberta") ??
    porVencimento.find((f) => (f.restanteReal ?? f.restante) > 0) ??
    porVencimento[porVencimento.length - 1] ??
    null
  );
}

export type AbaFatura = "a_pagar" | "pagos" | "todas";

/**
 * Faturas da folha: aba A pagar = ainda falta pagar; Pagos = quitadas;
 * Todas = tudo. Mês opcional filtra uma fatura só. Sempre da mais
 * recente para a mais antiga (lista decrescente, padrão do app).
 */
export function filtrarFaturas<T extends FaturaSimples>(
  faturas: T[],
  aba: AbaFatura,
  mes: string | null
): T[] {
  return faturas
    .filter((f) => !mes || f.mesFatura === mes)
    .filter((f) =>
      aba === "todas" ? true : aba === "pagos" ? f.status === "paga" : f.restante > 0
    )
    .sort((a, b) => b.mesFatura.localeCompare(a.mesFatura));
}

export type ComposicaoFatura = {
  comprasCents: number;
  estornosCents: number; // positivo: quanto voltou
  totalCents: number;
  pagoCents: number;
  restanteCents: number;
  /** Crédito a favor quando pagou/estornou mais que o total. */
  creditoCents: number;
  /** Parte do total que é legado importado aguardando limpeza do restore. */
  legadoCents: number;
  /** compras − estornos = total E pago + restante − crédito = total. */
  bate: boolean;
};

/**
 * Composição da fatura em centavos (float de reais não soma exato):
 * compras menos estornos tem que dar o total, e já pago mais falta
 * pagar (menos crédito a favor) também. Se não bater, a tela mostra
 * os números do servidor mesmo assim — nunca inventa ajuste.
 */
export function composicaoFatura(f: FaturaSimples): ComposicaoFatura {
  let comprasCents = 0;
  let estornosCents = 0;
  for (const item of f.itens) {
    const v = cents(item.valor);
    if (item.tipo === "estorno") estornosCents += Math.abs(v);
    else comprasCents += v;
  }
  const totalCents = cents(f.total);
  const pagoCents = cents(f.pago);
  const restanteCents = cents(f.restante);
  const creditoCents = Math.max(0, pagoCents + restanteCents - totalCents);
  const legadoCents = cents(f.legado ?? 0);
  const bate =
    comprasCents - estornosCents === totalCents &&
    pagoCents + restanteCents - creditoCents === totalCents;
  return {
    comprasCents,
    estornosCents,
    totalCents,
    pagoCents,
    restanteCents,
    creditoCents,
    legadoCents,
    bate,
  };
}

export type GastoCategoriaFatura = {
  categoria: string;
  icone: string | null;
  comprasCents: number;
  estornosCents: number;
  liquidoCents: number;
  percentual: number;
  quantidade: number;
};

/**
 * Gastos da fatura por categoria, líquidos de estorno. O estorno abate a
 * categoria da compra original (quando ela está nesta fatura), mesmo se o
 * lançamento de estorno tiver outra categoria. Percentual sobre o total
 * líquido positivo das categorias exibidas.
 */
export function gastosPorCategoriaFatura(itens: ItemFaturaSimples[]): GastoCategoriaFatura[] {
  const categoriaPorId = new Map<string, { categoria: string; icone: string | null }>();
  for (const item of itens) {
    if (item.id && item.tipo === "compra") {
      categoriaPorId.set(item.id, {
        categoria: item.categoria?.trim() || "Sem categoria",
        icone: item.categoriaIcone ?? null,
      });
    }
  }
  const grupos = new Map<string, Omit<GastoCategoriaFatura, "percentual">>();
  for (const item of itens) {
    const original = item.tipo === "estorno" && item.estornoDeId ? categoriaPorId.get(item.estornoDeId) : undefined;
    const categoria = original?.categoria ?? item.categoria?.trim() ?? "Sem categoria";
    const nome = categoria || "Sem categoria";
    const grupo = grupos.get(nome) ?? {
      categoria: nome,
      icone: original?.icone ?? item.categoriaIcone ?? null,
      comprasCents: 0,
      estornosCents: 0,
      liquidoCents: 0,
      quantidade: 0,
    };
    const valor = Math.abs(cents(item.valor));
    if (item.tipo === "estorno") grupo.estornosCents += valor;
    else grupo.comprasCents += valor;
    grupo.liquidoCents = grupo.comprasCents - grupo.estornosCents;
    grupo.quantidade += 1;
    if (!grupo.icone) grupo.icone = original?.icone ?? item.categoriaIcone ?? null;
    grupos.set(nome, grupo);
  }
  const positivos = [...grupos.values()].filter((g) => g.liquidoCents > 0);
  const total = positivos.reduce((soma, g) => soma + g.liquidoCents, 0);
  return positivos
    .sort((a, b) => b.liquidoCents - a.liquidoCents || a.categoria.localeCompare(b.categoria, "pt-BR"))
    .map((g) => ({ ...g, percentual: total > 0 ? (g.liquidoCents / total) * 100 : 0 }));
}

/** Categoria efetiva do item para o filtro do gráfico (estorno segue a compra). */
export function categoriaEfetivaItemFatura(
  item: ItemFaturaSimples,
  itens: ItemFaturaSimples[]
): string {
  if (item.tipo === "estorno" && item.estornoDeId) {
    const original = itens.find((i) => i.id === item.estornoDeId && i.tipo === "compra");
    if (original) return original.categoria?.trim() || "Sem categoria";
  }
  return item.categoria?.trim() || "Sem categoria";
}

/** Rótulo simples do status, sem chamar legado de vencida. */
export function rotuloStatusFatura(f: Pick<FaturaSimples, "status" | "legado" | "restanteReal" | "restante">): string {
  const soLegado = (f.legado ?? 0) > 0 && (f.restanteReal ?? f.restante) <= 0 && f.restante > 0;
  if (soLegado) return "Importado antigo — a conferir";
  switch (f.status) {
    case "aberta":
      return "Aberta — ainda dá pra comprar nela";
    case "fechada":
      return "Fechada — pronta pra pagar";
    case "vencida":
      return "Vencida — pague o quanto antes";
    case "parcial":
      return "Parcialmente paga";
    case "paga":
      return "Paga";
    case "futura":
      return "Futura";
    default:
      return f.status;
  }
}

// ---------- Movimentos da conta (folha de detalhe) ----------

/** Linha de /api/transacoes?accountId=… (amount já vem com sinal). */
export type MovimentoSimples = {
  amount: number; // reais, com sinal: + entrou, − saiu
  type?: string | null; // income | expense | transfer | estorno …
  transferDirection?: string | null; // in | out
  estornoOfId?: string | null;
};

export type ResumoMovimentos = {
  entrouCents: number;
  saiuCents: number; // magnitude positiva
  saldoCents: number; // entrou − saiu, ao centavo
  quantidade: number;
};

/**
 * Resumo dos movimentos MOSTRADOS na folha (não é o saldo da conta,
 * que vem pronto do servidor): quanto entrou, quanto saiu e o saldo
 * do recorte, em centavos para não acumular erro de float.
 */
export function resumoMovimentos(movimentos: MovimentoSimples[]): ResumoMovimentos {
  let entrouCents = 0;
  let saiuCents = 0;
  for (const m of movimentos) {
    const v = cents(m.amount);
    if (v >= 0) entrouCents += v;
    else saiuCents += -v;
  }
  return {
    entrouCents,
    saiuCents,
    saldoCents: entrouCents - saiuCents,
    quantidade: movimentos.length,
  };
}

/** Rótulo curto do movimento, na linguagem do dia a dia. */
export function rotuloMovimento(m: MovimentoSimples): string {
  if (m.type === "transfer" || m.transferDirection) {
    return m.transferDirection === "in" || m.amount > 0
      ? "Transferência que entrou"
      : "Transferência que saiu";
  }
  if (m.type === "estorno" || m.estornoOfId) return "Estorno — dinheiro de volta";
  if (m.type === "income") return "Entrou";
  if (m.type === "expense") return "Saiu";
  return m.amount >= 0 ? "Entrou" : "Saiu";
}
