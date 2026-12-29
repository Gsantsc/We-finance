// Confirmacao pos-salvar do lancamento (UX-06).
//
// Antes, lancar so mostrava o selo generico "✓ Salvo as 12:49" - a
// pessoa nao sabia O QUE foi lancado nem tinha como corrigir na hora.
// Agora quem salva dispara este evento com o texto pronto ("Despesa
// de R$ 715,00 lancada") e o id; o componente AvisoLancado (montado
// no NavBar) mostra a faixa com Desfazer e Editar.

export const EVENTO_LANCADO = "wefinance:lancado";

export type ConfirmacaoLancamento = {
  texto: string;
  /**
   * Id do lancamento criado. No parcelado (UX-06), e' o id da
   * parcela 1 - ele ancora o Desfazer que apaga a compra inteira.
   */
  id?: string;
  /** Tipo da API ("expense" | "income" | "estorno") para o Desfazer. */
  tipoApi?: string;
  /**
   * UX-06: compra parcelada - o Desfazer apaga TODAS as parcelas da
   * compra (escopo "todas"), nao so a parcela do id.
   */
  parcelado?: boolean;
};

export function textoConfirmacaoLancamento(
  tipo: "despesa" | "receita" | "transferencia" | "estorno",
  valorTotalFormatado: string,
  parcelas = 1,
): string {
  const rotulo =
    tipo === "despesa"
      ? "Despesa"
      : tipo === "receita"
        ? "Receita"
        : tipo === "estorno"
          ? "Estorno"
          : "Transferência";
  const verbo = tipo === "receita" || tipo === "despesa" ? "lançada" : tipo === "estorno" ? "lançado" : "registrada";
  const sufixo = parcelas > 1 ? ` em ${parcelas}x` : "";
  return `${rotulo} de ${valorTotalFormatado}${sufixo} ${verbo}.`;
}

export function avisarLancado(c: ConfirmacaoLancamento): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(EVENTO_LANCADO, { detail: c }));
}
