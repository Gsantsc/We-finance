// Busca e filtros do Extrato (Pacote 2 — achar/conferir).
//
// Funções puras, usadas pela tela (estado, totais do recorte carregado),
// pela API (validação dos parâmetros) e pelos testes. O recorte de
// verdade acontece no servidor (repo.listTransactions), para a paginação
// vir DEPOIS do filtro — filtrar só a página carregada esconderia
// lançamento antigo e o total não bateria com a busca.

export type TipoFiltroExtrato = "despesa" | "receita" | "transferencia" | "estorno";
export type StatusFiltroExtrato = "pago" | "pendente";

export type FiltrosExtrato = {
  /** Texto livre, sem acento e sem caixa ("acai" acha "Açaí"). */
  busca: string;
  accountId: string;
  categoryId: string;
  tipo: TipoFiltroExtrato | "";
  status: StatusFiltroExtrato | "";
  /** Faixa de valor absoluto, em centavos; null = sem limite. */
  valorMinCents: number | null;
  valorMaxCents: number | null;
};

export const FILTROS_EXTRATO_VAZIOS: FiltrosExtrato = {
  busca: "",
  accountId: "",
  categoryId: "",
  tipo: "",
  status: "",
  valorMinCents: null,
  valorMaxCents: null,
};

/** Tipo do filtro (PT, como a pessoa fala) -> tipo gravado na linha. */
export const TIPO_BANCO_DO_FILTRO: Record<TipoFiltroExtrato, string> = {
  despesa: "expense",
  receita: "income",
  transferencia: "transfer",
  estorno: "estorno",
};

export function ehTipoFiltro(v: string | null | undefined): v is TipoFiltroExtrato {
  return v === "despesa" || v === "receita" || v === "transferencia" || v === "estorno";
}

export function ehStatusFiltro(v: string | null | undefined): v is StatusFiltroExtrato {
  return v === "pago" || v === "pendente";
}

/** Minúsculas, sem acento, espaços aparados — "Açaí  da  Ana" -> "acai da ana". */
export function normalizarTextoBusca(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Pago/pendente no Extrato.
 *
 * Pendente é o lançamento que ainda não moveu dinheiro: despesa ou
 * receita em conta comum sem paid_at (boleto a pagar, receita a
 * receber, parcela futura). Compra no cartão NÃO é "pendente" aqui —
 * ela já entrou na fatura; quem fica pendente é a fatura, em A pagar
 * (paid_at da compra fica vazio para sempre, quem paga é a fatura).
 * Transferência, estorno e ajuste são fatos consumados: pagos.
 */
export function lancamentoPendente(l: {
  type?: string | null;
  paidAt?: string | null;
  accountType?: string | null;
}): boolean {
  if (l.type !== "expense" && l.type !== "income") return false;
  if (l.accountType === "CARTAO") return false;
  return !l.paidAt;
}

export type LinhaExtratoFiltro = {
  description: string;
  amount: number;
  type?: string | null;
  paidAt?: string | null;
  account?: { id: string; name: string; type?: string | null; entity?: { name: string } | null } | null;
  category?: { id: string; name: string } | null;
  divisoes?: { pessoa: string }[];
};

/** A linha entra no recorte? (mesma regra do SQL do servidor). */
export function linhaPassaNosFiltros(l: LinhaExtratoFiltro, f: FiltrosExtrato): boolean {
  const busca = normalizarTextoBusca(f.busca);
  if (busca) {
    const alvo = normalizarTextoBusca(
      [
        l.description,
        l.account?.name ?? "",
        l.account?.entity?.name ?? "",
        l.category?.name ?? "",
        ...(l.divisoes ?? []).map((d) => d.pessoa),
      ].join(" ")
    );
    // Cada palavra precisa aparecer (ordem livre): "mercado ana".
    if (!busca.split(" ").every((palavra) => alvo.includes(palavra))) return false;
  }
  if (f.accountId && l.account?.id !== f.accountId) return false;
  if (f.categoryId && l.category?.id !== f.categoryId) return false;
  if (f.tipo && l.type !== TIPO_BANCO_DO_FILTRO[f.tipo]) return false;
  if (f.status) {
    const pendente = lancamentoPendente({
      type: l.type,
      paidAt: l.paidAt,
      accountType: l.account?.type,
    });
    if (f.status === "pendente" && !pendente) return false;
    if (f.status === "pago" && pendente) return false;
  }
  const cents = Math.round(Math.abs(l.amount) * 100);
  if (f.valorMinCents != null && cents < f.valorMinCents) return false;
  if (f.valorMaxCents != null && cents > f.valorMaxCents) return false;
  return true;
}

export type TotaisRecorte = {
  quantidade: number;
  /** Receitas (type income), em centavos. */
  entrouCents: number;
  /** Despesas líquidas de estorno, em centavos positivos. */
  saiuCents: number;
  /** entrou - saiu: o resultado do recorte, sem transferência/estorno. */
  resultadoCents: number;
  /** Soma com sinal de TODAS as linhas exibidas (bate com a lista). */
  somaCents: number;
};

/**
 * Totais do recorte em centavos exatos. Entrou/saiu seguem a língua do
 * resto do app (transferência não é receita nem gasto; estorno abate a
 * despesa, não vira receita) e a soma das linhas fecha a conferência
 * com o que está na tela, inclusive filtrando só transferências.
 */
export function totaisDoRecorte(
  linhas: { amount: number; type?: string | null }[]
): TotaisRecorte {
  let entrou = 0;
  let saiu = 0;
  let soma = 0;
  for (const l of linhas) {
    const cents = Math.round(l.amount * 100);
    soma += cents;
    if (l.type === "income") entrou += Math.abs(cents);
    else if (l.type === "expense") saiu += Math.abs(cents);
    else if (l.type === "estorno") saiu -= Math.abs(cents);
  }
  return {
    quantidade: linhas.length,
    entrouCents: entrou,
    saiuCents: saiu,
    resultadoCents: entrou - saiu,
    somaCents: soma,
  };
}

/** Quantos filtros estão ativos (para o selo do botão recolhível). */
export function contarFiltrosAtivos(f: FiltrosExtrato): number {
  let n = 0;
  if (normalizarTextoBusca(f.busca)) n++;
  if (f.accountId) n++;
  if (f.categoryId) n++;
  if (f.tipo) n++;
  if (f.status) n++;
  if (f.valorMinCents != null || f.valorMaxCents != null) n++;
  return n;
}

/**
 * Parâmetros de URL do recorte (sem mês/paginação, que a tela já monta).
 * Faixa invertida (mín > máx) é corrigida aqui, uma vez só, para tela,
 * API e total falarem do mesmo recorte.
 */
export function filtrosValidos(f: FiltrosExtrato): FiltrosExtrato {
  let { valorMinCents, valorMaxCents } = f;
  if (valorMinCents != null && (!Number.isFinite(valorMinCents) || valorMinCents <= 0)) {
    valorMinCents = null;
  }
  if (valorMaxCents != null && (!Number.isFinite(valorMaxCents) || valorMaxCents <= 0)) {
    valorMaxCents = null;
  }
  if (valorMinCents != null && valorMaxCents != null && valorMinCents > valorMaxCents) {
    [valorMinCents, valorMaxCents] = [valorMaxCents, valorMinCents];
  }
  return { ...f, busca: f.busca.trim(), valorMinCents, valorMaxCents };
}

/** Parametro de faixa ausente/vazio = sem limite (nunca 0: Number(null)
 * e' 0 e a faixa 0..0 esvaziava o Extrato inteiro). Zero explicito
 * tambem nao e' faixa util. */
export function centsDoParametro(v: string | null | undefined): number | null {
  if (v == null || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
}

export function queryDosFiltros(f: FiltrosExtrato): string {
  const v = filtrosValidos(f);
  const p = new URLSearchParams();
  if (v.busca) p.set("q", v.busca);
  if (v.accountId) p.set("accountId", v.accountId);
  if (v.categoryId) p.set("categoryId", v.categoryId);
  if (v.tipo) p.set("tipo", v.tipo);
  if (v.status) p.set("status", v.status);
  if (v.valorMinCents != null) p.set("valorMin", String(v.valorMinCents));
  if (v.valorMaxCents != null) p.set("valorMax", String(v.valorMaxCents));
  const s = p.toString();
  return s ? `&${s}` : "";
}
