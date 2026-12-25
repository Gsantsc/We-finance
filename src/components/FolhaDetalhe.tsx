"use client";

// Tela sobreposta de detalhe (sheet): tocar numa conta, cartão ou
// cofrinho abre esta folha por cima da tela, sem trocar de página.
// É a casca única das folhas de detalhe — fatura, movimentos da
// conta, rendimento do cofrinho e lançamento rápido usam a mesma,
// para fechar/safe-area/teclado se comportarem igual em todas.
//
// - Fecha tocando fora, no ✕ (sempre visível no cabeçalho fixo) ou Esc.
// - Respeita env(safe-area-inset-*) em cima, embaixo e nas laterais
//   (app instalado no iPhone, notch e barra de gestos).
// - Teclado: a folha acompanha o visualViewport (encolhe quando o
//   teclado abre, inclusive no iOS, onde 100dvh não encolhe) e o
//   campo focado rola para o meio da área visível.
// - Foco entra na folha, Tab fica preso nela e volta para quem abriu
//   ao fechar; o fundo não rola enquanto a folha está aberta.

import { useEffect, useRef, useState, type ReactNode } from "react";

export default function FolhaDetalhe({
  eyebrow,
  titulo,
  subtitulo,
  aoFechar,
  children,
}: {
  eyebrow?: string;
  titulo: string;
  subtitulo?: ReactNode;
  aoFechar: () => void;
  children: ReactNode;
}) {
  const painelRef = useRef<HTMLDivElement>(null);
  const corpoRef = useRef<HTMLDivElement>(null);
  // aoFechar costuma vir inline (() => setX(null)): se o efeito abaixo
  // dependesse dele, cada render do pai remontaria a folha, roubaria
  // o foco do campo e fecharia o teclado no meio da digitacao.
  const aoFecharRef = useRef(aoFechar);
  aoFecharRef.current = aoFechar;
  // Altura/posição da área realmente visível (desconta o teclado).
  const [visivel, setVisivel] = useState<{ altura: number; topo: number } | null>(null);

  useEffect(() => {
    const focoAnterior = document.activeElement;
    painelRef.current?.focus();
    const overflowAnterior = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const vv = window.visualViewport;
    function medir() {
      if (vv) setVisivel({ altura: vv.height, topo: vv.offsetTop });
    }
    medir();
    vv?.addEventListener("resize", medir);
    vv?.addEventListener("scroll", medir);

    function aoTeclar(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        aoFecharRef.current();
        return;
      }
      if (e.key !== "Tab" || !painelRef.current) return;
      const itens = Array.from(
        painelRef.current.querySelectorAll<HTMLElement>(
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
      if (focoAnterior instanceof HTMLElement) focoAnterior.focus();
    };
    // So' na montagem: ver aoFecharRef acima.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      className="fixed inset-x-0 top-0 z-[70] h-dvh bg-ink/45"
      style={
        visivel
          ? { height: `${visivel.altura}px`, transform: `translateY(${visivel.topo}px)` }
          : undefined
      }
      onMouseDown={(e) => {
        // Só o toque no fundo fecha; arrastar/selecionar dentro, não.
        if (e.target === e.currentTarget) aoFechar();
      }}
    >
      <div
        ref={painelRef}
        role="dialog"
        aria-modal="true"
        aria-label={titulo}
        tabIndex={-1}
        className="absolute inset-x-0 bottom-0 flex max-h-full flex-col rounded-t-3xl bg-ivory shadow-xl outline-none sm:inset-x-auto sm:bottom-6 sm:right-6 sm:top-16 sm:w-[520px] sm:rounded-3xl"
      >
        {/* Cabeçalho fixo: o ✕ nunca some rolando a folha. */}
        <div className="shrink-0 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] sm:pt-4">
          <div
            aria-hidden="true"
            className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-pine/20 sm:hidden"
          />
          <div className="flex items-start justify-between gap-3 pb-3">
            <div className="min-w-0">
              {eyebrow && <p className="eyebrow">{eyebrow}</p>}
              <h2 className="font-serif text-2xl text-ink">{titulo}</h2>
              {subtitulo && <div className="text-sm text-sage">{subtitulo}</div>}
            </div>
            <button
              type="button"
              aria-label="Fechar"
              onClick={aoFechar}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-pine/[0.07] text-xl text-ink"
            >
              ×
            </button>
          </div>
        </div>
        <div
          ref={corpoRef}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-pb-28 px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]"
          onFocus={(e) => {
            // Com o teclado aberto, traz o campo para a área visível
            // em vez de deixá-lo escondido atrás do teclado.
            const alvo = e.target as HTMLElement;
            if (alvo.matches("input, select, textarea")) {
              window.setTimeout(
                () => alvo.scrollIntoView({ block: "center", behavior: "smooth" }),
                80
              );
            }
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
