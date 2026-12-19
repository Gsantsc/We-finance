"use client";

// Modal proprio do app (2.2.0 Fatia 3a) - substitui confirm()/prompt()
// nativos, que sao inertes, nao mostram consequencia e ensinam a
// clicar no automatico.
//
// Acessibilidade: role="dialog" + aria-modal, titulo ligado por
// aria-labelledby, foco vai para dentro ao abrir (primeiro elemento
// focavel) e volta para quem abriu ao fechar, Esc fecha SEM executar
// a acao, clique no fundo fecha. Tab fica preso dentro do modal.

import { useEffect, useRef } from "react";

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

  useEffect(() => {
    if (!aberto) return;
    focoAnteriorRef.current = document.activeElement;
    const caixa = caixaRef.current;
    const focaveis = caixa?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), [href], select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    (focaveis?.[0] ?? caixa)?.focus();

    function aoTeclar(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        aoFechar();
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
      if (focoAnteriorRef.current instanceof HTMLElement) {
        focoAnteriorRef.current.focus();
      }
    };
  }, [aberto, aoFechar]);

  if (!aberto) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 p-4 sm:items-center"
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
        className="card w-full max-w-md p-5 shadow-xl outline-none"
      >
        <h2 id="modal-titulo" className="font-serif text-xl text-ink">
          {titulo}
        </h2>
        <div className="mt-3">{children}</div>
      </div>
    </div>
  );
}
