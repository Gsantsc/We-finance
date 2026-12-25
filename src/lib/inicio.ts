// Helpers puros da tela Inicio (espelho Meu Controle).
//
// Nada aqui recalcula dinheiro: os numeros vem prontos do servidor
// (/api/dashboard). Aqui so ordenacao de exibicao, separacao de listas
// que ja vem prontas e o cache de sessao que faz o hero aparecer na
// hora ao voltar para a tela (stale-while-revalidate).

export type VencendoItem = {
  descricao: string;
  valor: number;
  vencimento: string;
  tipo: string;
};

/** "Vencendo em 7 dias" vem misturado (contas + faturas). Na tela nova
 *  pendentes e faturas sao cards separados, entao a lista tambem separa:
 *  fatura nao aparece no card de pendentes e vice-versa. */
export function separarVencendo(itens: VencendoItem[]): {
  pendentes: VencendoItem[];
  faturas: VencendoItem[];
} {
  const pendentes: VencendoItem[] = [];
  const faturas: VencendoItem[] = [];
  for (const item of itens ?? []) {
    (item.tipo === "Fatura" ? faturas : pendentes).push(item);
  }
  const porVencimento = (a: VencendoItem, b: VencendoItem) =>
    a.vencimento.localeCompare(b.vencimento);
  pendentes.sort(porVencimento);
  faturas.sort(porVencimento);
  return { pendentes, faturas };
}

/** Total reservado para cartao = o que o hero ja subtrai, somado dos
 *  dois baldes que o servidor manda (fechadas + aberta). Em centavos
 *  para nao nascer 0,30000000004 na tela. */
export function totalFaturasReservado(fechadas: number, aberta: number): number {
  return (Math.round(fechadas * 100) + Math.round(aberta * 100)) / 100;
}

type LancamentoMinimo = {
  id: string;
  date: string;
  installmentNumber?: number | null;
};

/** Ultimos lancamentos sempre decrescentes (mais recente primeiro),
 *  desempate estavel por id. A API ordena parcelas pelo grupo, o que
 *  pode deixar uma parcela futura no meio da lista; na tela Inicio a
 *  regra do Meu Controle e data decrescente, sem excecao. Nao muta a
 *  lista original. */
export function ordenarUltimosDesc<T extends LancamentoMinimo>(itens: T[]): T[] {
  return [...(itens ?? [])].sort((a, b) => {
    const porData = String(b.date).localeCompare(String(a.date));
    if (porData !== 0) return porData;
    return String(b.id).localeCompare(String(a.id));
  });
}

export type GrupoDia<T> = { chave: string; rotulo: string; itens: T[] };

const RELATIVOS: Record<string, { hoje: string; ontem: string; amanha: string }> = {
  "pt-BR": { hoje: "Hoje", ontem: "Ontem", amanha: "Amanhã" },
  "en-US": { hoje: "Today", ontem: "Yesterday", amanha: "Tomorrow" },
  "es-ES": { hoje: "Hoy", ontem: "Ayer", amanha: "Mañana" },
};

function normalizarIdiomaDia(idioma?: string | null): keyof typeof RELATIVOS {
  const i = (idioma ?? "").toLowerCase();
  if (i.startsWith("en")) return "en-US";
  if (i.startsWith("es")) return "es-ES";
  return "pt-BR";
}

function deslocarDia(iso: string, dias: number): string {
  const [ano, mes, dia] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(ano, mes - 1, dia + dias)).toISOString().slice(0, 10);
}

/** Rotulo espelho Meu Controle: Hoje/Ontem/Amanha com dia/mes; nos
 *  demais dias, dia da semana por extenso e data completa. */
export function rotuloDia(iso: string, hojeIso: string, idioma?: string | null): string {
  const chave = String(iso).slice(0, 10);
  const [ano, mes, dia] = chave.split("-");
  const id = normalizarIdiomaDia(idioma);
  const relativos = RELATIVOS[id];
  if (chave === hojeIso) return `${relativos.hoje} · ${dia}/${mes}`;
  if (chave === deslocarDia(hojeIso, -1)) return `${relativos.ontem} · ${dia}/${mes}`;
  if (chave === deslocarDia(hojeIso, 1)) return `${relativos.amanha} · ${dia}/${mes}`;
  const semana = new Intl.DateTimeFormat(id, { weekday: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(Number(ano), Number(mes) - 1, Number(dia)))
  );
  const semanaCapitalizada = semana.charAt(0).toUpperCase() + semana.slice(1);
  return `${semanaCapitalizada} · ${dia}/${mes}/${ano}`;
}

/** Segregacao por dia das listas (Inicio e Extrato): sempre data
 *  decrescente, grupos na mesma ordem, sem mutar a lista original. */
export function agruparLancamentosPorDia<T extends LancamentoMinimo>(
  itens: T[],
  hojeIso: string,
  idioma?: string | null
): GrupoDia<T>[] {
  const grupos: GrupoDia<T>[] = [];
  for (const item of ordenarUltimosDesc(itens ?? [])) {
    const chave = String(item.date).slice(0, 10);
    const ultimo = grupos[grupos.length - 1];
    if (ultimo?.chave === chave) ultimo.itens.push(item);
    else grupos.push({ chave, rotulo: rotuloDia(chave, hojeIso, idioma), itens: [item] });
  }
  return grupos;
}

// ---------- Cache de sessao do Inicio (percebido < 3s) ----------
//
// Voltar para o Inicio nao pode custar um skeleton de novo: o ultimo
// payload do mes fica em sessionStorage (morre ao fechar a aba) e a
// tela pinta na hora, revalidando em segundo plano. Fresco (< TTL)
// nem busca; velho mostra e busca; sem cache, skeleton curto.

export const TTL_CACHE_INICIO_MS = 60_000;

export type CacheInicio<T> = { dados: T; em: number };

type StorageMinimo = {
  getItem: (chave: string) => string | null;
  setItem: (chave: string, valor: string) => void;
};

export function chaveCacheInicio(mes: string): string {
  return `inicio:dashboard:${mes}`;
}

export function lerCacheInicio<T>(
  storage: StorageMinimo | null | undefined,
  mes: string
): CacheInicio<T> | null {
  if (!storage) return null;
  try {
    const bruto = storage.getItem(chaveCacheInicio(mes));
    if (!bruto) return null;
    const parsed = JSON.parse(bruto) as CacheInicio<T>;
    if (!parsed || typeof parsed.em !== "number" || parsed.dados == null) return null;
    // Payload de outro mes sob o titulo deste seria dinheiro errado.
    const dados = parsed.dados as { month?: unknown };
    if (dados.month !== mes) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function gravarCacheInicio<T>(
  storage: StorageMinimo | null | undefined,
  mes: string,
  dados: T,
  agora: number
): void {
  if (!storage) return;
  try {
    storage.setItem(chaveCacheInicio(mes), JSON.stringify({ dados, em: agora }));
  } catch {
    // sessionStorage cheio/indisponivel: a tela segue sem cache.
  }
}

export function cacheFresco(em: number, agora: number, ttl = TTL_CACHE_INICIO_MS): boolean {
  return agora - em <= ttl;
}
