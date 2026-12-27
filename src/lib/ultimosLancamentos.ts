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

/** Rotulo "1/48" da linha agrupada (parcela atual/total). */
export function rotuloParcela<T extends ItemComParcela>(item: T): string | null {
  if (!item.installmentTotal || item.installmentTotal <= 1) return null;
  return `${item.installmentNumber ?? 1}/${item.installmentTotal}`;
}
