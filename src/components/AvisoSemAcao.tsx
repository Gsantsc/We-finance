"use client";

// Popup/toast do "botao sem acao": tocar num botaozinho que nao faz
// nada agora (disabled, aria-disabled ou estado ja resolvido) explica
// o motivo em vez de ficar mudo. Montado no layout raiz para existir
// em todas as telas, inclusive login e folhas sobrepostas.
//
// Como funciona:
// - avisarSemAcao(mensagem, link?) dispara o aviso de qualquer lugar.
// - Uma rede de seguranca global escuta o toque (pointerdown/click em
//   captura) em button:disabled e [aria-disabled="true"]: mesmo os
//   botoes que ninguem anotou explicam o porque, deduzido do rotulo
//   (motivoSemAcao) ou de data-motivo-sem-acao quando a tela sabe.

import { useEffect, useRef, useState } from "react";
import { motivoSemAcao } from "@/lib/motivoSemAcao";

type Aviso = { mensagem: string; link?: { href: string; rotulo: string } };

export function avisarSemAcao(mensagem: string, link?: Aviso["link"]) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<Aviso>("wefinance:sem-acao", { detail: { mensagem, link } })
  );
}

export default function AvisoSemAcao() {
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    function mostrar(a: Aviso) {
      setAviso(a);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setAviso(null), 6000);
    }

    function aoAvisar(e: Event) {
      const detalhe = (e as CustomEvent<Aviso>).detail;
      if (detalhe?.mensagem) mostrar(detalhe);
    }

    function alvoSemAcao(e: Event): HTMLElement | null {
      const alvo = e.target as HTMLElement | null;
      if (!alvo?.closest) return null;
      return alvo.closest<HTMLElement>(
        'button:disabled, [aria-disabled="true"]'
      );
    }

    function aoTocar(e: Event) {
      const el = alvoSemAcao(e);
      if (!el) return;
      // Link aria-disabled nao pode navegar; botao disabled ja nao age.
      e.preventDefault();
      e.stopPropagation();
      const rotulo =
        el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || "";
      mostrar({
        mensagem: motivoSemAcao(rotulo, el.getAttribute("data-motivo-sem-acao")),
      });
    }

    function aoTeclar(e: KeyboardEvent) {
      if (e.key !== "Enter" && e.key !== " ") return;
      const el = alvoSemAcao(e);
      if (!el || el.tagName === "BUTTON") return; // disabled nem recebe foco
      aoTocar(e);
    }

    window.addEventListener("wefinance:sem-acao", aoAvisar);
    // pointerdown em captura: pega o toque mesmo quando o navegador
    // nao dispara click em controle disabled.
    document.addEventListener("pointerdown", aoTocar, true);
    document.addEventListener("click", aoTocar, true);
    document.addEventListener("keydown", aoTeclar, true);
    return () => {
      window.removeEventListener("wefinance:sem-acao", aoAvisar);
      document.removeEventListener("pointerdown", aoTocar, true);
      document.removeEventListener("click", aoTocar, true);
      document.removeEventListener("keydown", aoTeclar, true);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  if (!aviso) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+5.75rem)] z-[90] mx-auto flex max-w-md items-start gap-3 rounded-2xl bg-ink px-4 py-3 text-sm leading-snug text-white shadow-xl lg:bottom-6"
    >
      <span aria-hidden="true" className="mt-0.5 shrink-0 text-honey">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5" />
          <circle cx="12" cy="8" r="0.5" fill="currentColor" />
        </svg>
      </span>
      <span className="min-w-0 flex-1">
        {aviso.mensagem}
        {aviso.link && (
          <>
            {" "}
            <a
              href={aviso.link.href}
              className="font-medium text-honey underline underline-offset-2"
            >
              {aviso.link.rotulo}
            </a>
          </>
        )}
      </span>
      <button
        type="button"
        onClick={() => setAviso(null)}
        aria-label="Fechar aviso"
        className="shrink-0 rounded-full px-1 text-white/70 hover:text-white"
      >
        ×
      </button>
    </div>
  );
}
