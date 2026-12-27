"use client";

// Modal proprio do app (2.2.0 Fatia 3a) - substitui confirm()/prompt()
// nativos, que sao inertes, nao mostram consequencia e ensinam a
// clicar no automatico.
//
// Acessibilidade: role="dialog" + aria-modal, titulo ligado por
// aria-labelledby, foco vai para dentro ao abrir (primeiro elemento
// focavel) e volta para quem abriu ao fechar, Esc fecha SEM executar
// a acao, clique no fundo fecha. Tab fica preso dentro do modal.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export default function Modal({
  aberto,
  titulo,
  aoFechar,
  children,
}: {
  aberto: boolean;
  titulo: string;
  aoFechar: () => void;
  children: React.ReactNode;
}) {
  const caixaRef = useRef<HTMLDivElement>(null);
  const focoAnteriorRef = useRef<Element | null>(null);
  // aoFechar inline muda a cada render do pai; depender dele no efeito
  // roubava o foco (e fechava o teclado) a cada tecla digitada.
  const aoFecharRef = useRef(aoFechar);
  aoFecharRef.current = aoFechar;
  // Area visivel de verdade (teclado aberto encolhe; ver FolhaDetalhe).
  const [visivel, setVisivel] = useState<{ altura: number; topo: number } | null>(null);

  useEffect(() => {
    if (!aberto) return;
    focoAnteriorRef.current = document.activeElement;
    const overflowAnterior = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const vv = window.visualViewport;
    const medir = () => {
      if (vv) setVisivel({ altura: vv.height, topo: vv.offsetTop });
    };
    medir();
    vv?.addEventListener("resize", medir);
    vv?.addEventListener("scroll", medir);
    const caixa = caixaRef.current;
    const focaveis = caixa?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), [href], select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    (focaveis?.[0] ?? caixa)?.focus();

    function aoTeclar(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        aoFecharRef.current();
        return;
      }
      if (e.key !== "Tab" || !caixa) return;
      const itens = Array.from(
        caixa.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [href], select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      );
      if (itens.length === 0) return;
      const primeiro = itens[0];
      const ultimo = itens[itens.length - 1];
      if (e.shiftKey && document.activeElement === primeiro) {
        e.preventDefault();
        ultimo.focus();
      } else if (!e.shiftKey && document.activeElement === ultimo) {
        e.preventDefault();
        primeiro.focus();
      }
    }
    document.addEventListener("keydown", aoTeclar);
    return () => {
      document.removeEventListener("keydown", aoTeclar);
      vv?.removeEventListener("resize", medir);
      vv?.removeEventListener("scroll", medir);
      document.body.style.overflow = overflowAnterior;
      if (focoAnteriorRef.current instanceof HTMLElement) {
        focoAnteriorRef.current.focus();
      }
    };
  }, [aberto]);

  if (!aberto) return null;

  // VIS-13: portal no <body> + fixed inset-0 (fundo cobre a tela inteira,
  // sem faixa clara no topo por ancestral com transform).
  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-ink/40 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:items-center"
      style={
        visivel
          ? { height: `${visivel.altura}px`, transform: `translateY(${visivel.topo}px)` }
          : undefined
      }
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) aoFechar();
      }}
    >
      <div
        ref={caixaRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-titulo"
        tabIndex={-1}
        className="card max-h-full w-full max-w-md overflow-y-auto overscroll-contain p-5 shadow-xl outline-none"
      >
        <h2 id="modal-titulo" className="font-serif text-xl text-ink">
          {titulo}
        </h2>
        <div className="mt-3">{children}</div>
      </div>
    </div>,
    document.body
  );
}
