"use client";

// Estornar em 1 toque pelo botao ↩: a API cria o estorno pronto
// (valor integral, data de hoje, categoria "Estorno") e devolve o
// exclusaoId do retrato - o aviso global "Estornado · Desfazer"
// aparece (AvisoDesfazer, montado no NavBar) e o Desfazer restaura
// o lancamento original inteiro pelo retrato.
//
// NOVO-07: quando o lancamento faz parte de uma compra parcelada,
// antes de estornar a pessoa escolhe o escopo no modal padrao do app
// (EscolhaEscopoEstorno, montado no NavBar): "So esta parcela" ou
// "A compra inteira" (todas as parcelas ainda nao estornadas, num
// Desfazer so que restaura todas). Cancelar a pergunta nao estorna
// nada - quem chamou recebe `false` e nao fecha tela nenhuma.

import { postJson } from "@/lib/http";
import { avisarApagado } from "@/components/AvisoDesfazer";

export type EscopoEstorno = "parcela" | "compra";

export const EVENTO_ESCOPO_ESTORNO = "wefinance:estorno-escopo";

export type PedidoEscopoEstorno = {
  descricao: string;
  parcelasTotal?: number | null;
  resolver: (escopo: EscopoEstorno | null) => void;
};

/** Abre o modal de escopo e espera a escolha (null = cancelou). */
export function escolherEscopoEstornoParcelado(
  descricao: string,
  parcelasTotal?: number | null
): Promise<EscopoEstorno | null> {
  return new Promise((resolve) => {
    window.dispatchEvent(
      new CustomEvent<PedidoEscopoEstorno>(EVENTO_ESCOPO_ESTORNO, {
        detail: { descricao, parcelasTotal, resolver: resolve },
      })
    );
  });
}

/**
 * Estorna o lancamento. Devolve true quando estornou de verdade;
 * false quando a pessoa cancelou na pergunta do escopo (nada mudou).
 */
export async function estornarLancamentoCliente(
  id: string,
  opcoes?: {
    /** O lancamento faz parte de uma compra parcelada? */
    parcelado?: boolean;
    descricao?: string;
    parcelasTotal?: number | null;
  }
): Promise<boolean> {
  let escopo: EscopoEstorno = "parcela";
  if (opcoes?.parcelado) {
    const escolha = await escolherEscopoEstornoParcelado(
      opcoes.descricao ?? "esta compra",
      opcoes.parcelasTotal
    );
    if (!escolha) return false;
    escopo = escolha;
  }
  const r = await postJson<{ exclusaoId?: string }>("/api/estornos", {
    transactionId: id,
    ...(escopo === "compra" ? { escopo } : {}),
  });
  avisarApagado(r?.exclusaoId, escopo === "compra" ? "Compra estornada." : "Estornado.");
  return true;
}
