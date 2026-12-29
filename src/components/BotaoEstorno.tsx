"use client";

// Botao discreto ↩ do estorno em 1 toque, o mesmo em todas as
// listas (Extrato, ultimos lancamentos, movimentos da conta, itens
// da fatura). So renderize quando a despesa for elegivel
// (podeEstornar em @/lib/estorno): receita, transferencia, estorno,
// rendimento e pagamento de fatura nunca ganham o botao, e despesa
// ja estornada tambem nao (a marca vem da varredura do vinculo no
// servidor). Tocar cria o estorno AUTOMATICAMENTE - sem formulario:
// valor integral, data de hoje, mesma conta/cartao, categoria
// "Estorno" - e o aviso "Estornado · Desfazer" aparece. Parcela de
// compra parcelada (parcelado) pergunta o escopo antes (NOVO-07).

import { useState } from "react";
import { estornarLancamentoCliente } from "@/lib/estornarLancamento";
import { mensagemDeErro } from "@/lib/http";

export default function BotaoEstorno({
  id,
  descricao,
  parcelado = false,
  parcelasTotal,
  aoEstornou,
  aoErro,
}: {
  id: string;
  descricao: string;
  /** NOVO-07: parcela de compra parcelada - pergunta o escopo antes. */
  parcelado?: boolean;
  parcelasTotal?: number | null;
  /** Recarregar a lista depois de estornar. */
  aoEstornou: () => void;
  aoErro?: (mensagem: string) => void;
}) {
  const [ocupado, setOcupado] = useState(false);
  return (
    <button
      type="button"
      disabled={ocupado}
      aria-label={`Estornar ${descricao}`}
      title="Estornar"
      onClick={async (e) => {
        e.stopPropagation();
        if (ocupado) return;
        setOcupado(true);
        try {
          const estornou = await estornarLancamentoCliente(id, {
            parcelado,
            descricao,
            parcelasTotal,
          });
          // Cancelou na pergunta do escopo: nada mudou, nada recarrega.
          if (estornou) aoEstornou();
        } catch (err) {
          aoErro?.(mensagemDeErro(err));
        } finally {
          setOcupado(false);
        }
      }}
      onKeyDown={(e) => e.stopPropagation()}
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sage transition-colors hover:bg-pine/6 hover:text-pine disabled:opacity-50"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5A5.5 5.5 0 0 1 20 14.5 5.5 5.5 0 0 1 14.5 20H11" /></svg>
    </button>
  );
}
