"use client";

// NOVO-07: modal padrao do app (o mesmo Modal das confirmacoes) que
// pergunta o escopo do estorno de uma compra parcelada: "So esta
// parcela" ou "A compra inteira". Montado no NavBar para existir em
// todas as telas; quem estorna dispara o evento com um resolver e
// espera a escolha (ver escolherEscopoEstornoParcelado em
// @/lib/estornarLancamento). Fechar sem escolher = cancelar: nada
// e' estornado.

import { useEffect, useRef, useState } from "react";
import Modal from "./Modal";
import {
  EVENTO_ESCOPO_ESTORNO,
  type EscopoEstorno,
  type PedidoEscopoEstorno,
} from "@/lib/estornarLancamento";

export default function EscolhaEscopoEstorno() {
  const [pedido, setPedido] = useState<PedidoEscopoEstorno | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const pedidoRef = useRef<PedidoEscopoEstorno | null>(null);
  pedidoRef.current = pedido;

  useEffect(() => {
    function aoPedir(e: Event) {
      const detalhe = (e as CustomEvent<PedidoEscopoEstorno>).detail;
      if (!detalhe?.resolver) return;
      // Um pedido por vez: um segundo toque enquanto o modal esta
      // aberto cancela o novo (o modal atual continua valendo).
      if (pedidoRef.current) {
        detalhe.resolver(null);
        return;
      }
      setOcupado(false);
      setPedido(detalhe);
    }
    window.addEventListener(EVENTO_ESCOPO_ESTORNO, aoPedir);
    return () => window.removeEventListener(EVENTO_ESCOPO_ESTORNO, aoPedir);
  }, []);

  function responder(escopo: EscopoEstorno | null) {
    if (!pedido || ocupado) return;
    if (escopo === null) {
      pedido.resolver(null);
      setPedido(null);
      return;
    }
    // Mantem o modal aberto (ocupado) ate o estorno terminar: quem
    // chamou fecha/recarrega por cima quando a promessa resolve.
    setOcupado(true);
    pedido.resolver(escopo);
    setPedido(null);
  }

  if (!pedido) return null;

  return (
    <Modal
      aberto
      titulo="Estornar compra parcelada"
      aoFechar={() => responder(null)}
    >
      <p className="text-sm text-ink/80">
        “{pedido.descricao}”
        {pedido.parcelasTotal ? ` é uma compra em ${pedido.parcelasTotal}x` : " faz parte de uma compra parcelada"}.
        O que você quer estornar?
      </p>
      <p className="mt-2 text-sm text-sage">
        O estorno cai com a data de hoje, na mesma conta/cartão, e dá para desfazer logo em seguida.
      </p>
      <div className="mt-5 flex flex-col gap-2">
        <button
          type="button"
          onClick={() => responder("compra")}
          disabled={ocupado}
          className="btn-primary w-full text-sm disabled:opacity-60"
        >
          A compra inteira (todas as parcelas que faltam)
        </button>
        <button
          type="button"
          onClick={() => responder("parcela")}
          disabled={ocupado}
          className="btn-ghost w-full text-sm disabled:opacity-60"
        >
          Só esta parcela
        </button>
        <button
          type="button"
          onClick={() => responder(null)}
          disabled={ocupado}
          className="w-full py-1 text-sm text-sage transition-colors hover:text-ink disabled:opacity-60"
        >
          Não estornar
        </button>
      </div>
    </Modal>
  );
}
