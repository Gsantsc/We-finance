"use client";

// Registra o service worker e garante atualizacao do app instalado:
// updateViaCache "none", checagem ao abrir/voltar pro app e a cada
// 30 min, banner "Atualizar" sem recarregar no meio de um lancamento.
// Recarregar nao desloga nem apaga dados.
//
// O banner nao cobre conteudo nem abas: fica acima da barra de abas
// (com folga para o botao central elevado), reserva a propria altura
// no fim da pagina via --wf-banner-atualizacao (globals.css soma no
// padding do body, entao o fim do conteudo rola para fora dele),
// fica abaixo de folha/modal/menu (z-40) e some com o teclado aberto.

import { useEffect, useRef, useState } from "react";

export default function RegistrarSW() {
  const [novaVersao, setNovaVersao] = useState(false);
  const [tecladoAberto, setTecladoAberto] = useState(false);
  const bannerRef = useRef<HTMLDivElement>(null);

  // Reserva de espaco + some com o teclado (lancamento em andamento
  // nao pode ficar atras do aviso nem do teclado).
  useEffect(() => {
    if (!novaVersao) return;
    const raiz = document.documentElement;
    const medir = () => {
      const altura = bannerRef.current?.offsetHeight ?? 0;
      raiz.style.setProperty("--wf-banner-atualizacao", altura ? `${altura + 12}px` : "0px");
    };
    medir();
    const observador = typeof ResizeObserver !== "undefined" ? new ResizeObserver(medir) : null;
    if (bannerRef.current) observador?.observe(bannerRef.current);
    const vv = window.visualViewport;
    const aoRedimensionar = () => {
      setTecladoAberto(!!vv && window.innerHeight - vv.height > 120);
    };
    aoRedimensionar();
    vv?.addEventListener("resize", aoRedimensionar);
    return () => {
      observador?.disconnect();
      vv?.removeEventListener("resize", aoRedimensionar);
      raiz.style.removeProperty("--wf-banner-atualizacao");
      setTecladoAberto(false);
    };
  }, [novaVersao]);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    let registro: ServiceWorkerRegistration | undefined;
    let tinhaControlador = Boolean(navigator.serviceWorker.controller);
    const aoTrocar = () => {
      if (tinhaControlador) setNovaVersao(true);
      tinhaControlador = true;
    };
    navigator.serviceWorker.addEventListener("controllerchange", aoTrocar);
    const checar = () => registro?.update().catch(() => {});
    const aoVoltar = () => {
      if (document.visibilityState === "visible") checar();
    };
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then((reg) => {
        registro = reg;
        // Atualizacao que ja estava instalada esperando antes de o
        // listener existir tambem merece o banner.
        if (reg.waiting && navigator.serviceWorker.controller) setNovaVersao(true);
        checar();
        reg.addEventListener("updatefound", () => {
          const novo = reg.installing;
          novo?.addEventListener("statechange", () => {
            if (novo.state === "installed" && navigator.serviceWorker.controller) setNovaVersao(true);
          });
        });
      })
      .catch((e: unknown) => {
        console.warn(`Falha ao registrar o service worker: ${e instanceof Error ? e.message : String(e)}`);
      });
    document.addEventListener("visibilitychange", aoVoltar);
    window.addEventListener("focus", checar);
    const intervalo = window.setInterval(checar, 30 * 60 * 1000);
    return () => {
      navigator.serviceWorker.removeEventListener("controllerchange", aoTrocar);
      document.removeEventListener("visibilitychange", aoVoltar);
      window.removeEventListener("focus", checar);
      window.clearInterval(intervalo);
    };
  }, []);

  if (!novaVersao) return null;
  return (
    <div
      ref={bannerRef}
      role="status"
      aria-hidden={tecladoAberto || undefined}
      className={`fixed inset-x-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-md items-center justify-between gap-3 rounded-2xl bg-pine px-4 py-3 text-sm text-cream shadow-hero lg:bottom-[calc(1rem+env(safe-area-inset-bottom))] ${
        tecladoAberto ? "invisible pointer-events-none" : ""
      }`}
    >
      <span>Nova versão disponível</span>
      <span className="flex items-center gap-2">
        <button type="button" onClick={() => window.location.reload()} className="rounded-xl bg-honey px-3 py-1.5 font-semibold text-pine-deep">
          Atualizar
        </button>
        <button type="button" aria-label="Fechar aviso de atualização" onClick={() => setNovaVersao(false)} className="rounded-lg px-2 py-1.5 text-cream/80">
          ✕
        </button>
      </span>
    </div>
  );
}
