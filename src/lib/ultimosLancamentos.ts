// "Ultimos lancamentos" do + Lancar (UX-04): um emprestimo de 48x
// ocupava 48 linhas identicas e empurrava todo o resto para fora da
// lista. Aqui as parcelas de uma mesma compra viram UMA linha (a
// primeira do grupo, que ja vem ordenada 1/N pelo servidor) com a
// contagem do grupo; tocar nela abre o detalhe daquela compra.

export type ItemComParcela = {
  id: string;
  installmentGroupId?: string | null;
  installmentNumber?: number | null;
  installmentTotal?: number | null;
  /** Hora de criacao (ISO) - a ordem dos "Ultimos" e' por ela (NOVO-06). */
  createdAt?: string | null;
};

export type LinhaUltimos<T> = {
  /** Lancamento representativo (a parcela 1, quando parcelado). */
  item: T;
  /** Quantas parcelas o grupo tem na lista (0 = nao parcelado). */
  parcelasDoGrupo: number;
};

export function agruparParcelasUltimos<T extends ItemComParcela>(itens: T[]): LinhaUltimos<T>[] {
  const linhas: LinhaUltimos<T>[] = [];
  const porGrupo = new Map<string, LinhaUltimos<T>>();
  for (const item of itens) {
    const grupo = item.installmentGroupId ?? null;
    if (grupo && (item.installmentTotal ?? 0) > 1) {
      const existente = porGrupo.get(grupo);
      if (existente) {
        existente.parcelasDoGrupo += 1;
        continue;
      }
      const linha: LinhaUltimos<T> = { item, parcelasDoGrupo: 1 };
      porGrupo.set(grupo, linha);
      linhas.push(linha);
    } else {
      linhas.push({ item, parcelasDoGrupo: 0 });
    }
  }
  return linhas;
}

/**
 * NOVO-06: compra nova nao aparecia nos "Ultimos lancamentos".
 * A lista chegava ja cortada no limite de LINHAS (50 parcelas soltas
 * ocupavam o limite inteiro) e ordenada pela DATA das parcelas - a
 * compra parcelada recem-lancada, com parcelas espalhadas pelos
 * meses seguintes, ficava fora do corte ou longe do topo.
 *
 * Aqui a ordem e' outra: primeiro ordena por HORA DE CRIACAO
 * (created_at, mais recente primeiro - foi lancada agora, aparece
 * agora), depois AGRUPA as parcelas da mesma compra e so entao
 * aplica o limite sobre as LINHAS agrupadas. O representativo do
 * grupo e' a parcela 1 (e' ela que a linha mostra, com o rotulo 1/N),
 * mesmo que outra parcela tenha sido criada um instante depois.
 * Sem created_at (registro antigo/cliente velho), vale a ordem em
 * que a lista chegou (ordenacao estavel).
 */
export function prepararUltimosLancamentos<T extends ItemComParcela>(
  itens: T[],
  limite = 50
): LinhaUltimos<T>[] {
  const ordenados = [...itens].sort((a, b) => {
    const ca = a.createdAt ?? "";
    const cb = b.createdAt ?? "";
    if (ca === cb) return 0;
    return ca < cb ? 1 : -1; // ISO ordena como texto: maior = mais recente
  });
  const grupos = new Map<string, T[]>();
  const avulsos: T[] = [];
  for (const item of ordenados) {
    const grupo = item.installmentGroupId ?? null;
    if (grupo && (item.installmentTotal ?? 0) > 1) {
      const lista = grupos.get(grupo) ?? [];
      lista.push(item);
      grupos.set(grupo, lista);
    } else {
      avulsos.push(item);
    }
  }
  type LinhaComChave = LinhaUltimos<T> & { chave: string };
  const linhas: LinhaComChave[] = [];
  for (const parcelas of grupos.values()) {
    const representante =
      parcelas.find((p) => (p.installmentNumber ?? 0) === 1) ?? parcelas[0];
    linhas.push({
      item: representante,
      parcelasDoGrupo: parcelas.length,
      // A posicao do grupo e' a da parcela criada por ultimo (a compra
      // foi lancada de uma vez; o grupo sobe inteiro para o topo).
      chave: parcelas.reduce((max, p) => ((p.createdAt ?? "") > max ? (p.createdAt ?? "") : max), ""),
    });
  }
  for (const item of avulsos) {
    linhas.push({ item, parcelasDoGrupo: 0, chave: item.createdAt ?? "" });
  }
  linhas.sort((a, b) => (a.chave === b.chave ? 0 : a.chave < b.chave ? 1 : -1));
  const corte = Number.isFinite(limite) && limite > 0 ? Math.trunc(limite) : 50;
  return linhas.slice(0, corte).map(({ item, parcelasDoGrupo }) => ({ item, parcelasDoGrupo }));
}

/** Rotulo "1/48" da linha agrupada (parcela atual/total). */
export function rotuloParcela<T extends ItemComParcela>(item: T): string | null {
  if (!item.installmentTotal || item.installmentTotal <= 1) return null;
  return `${item.installmentNumber ?? 1}/${item.installmentTotal}`;
}
