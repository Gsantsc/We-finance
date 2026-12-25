"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

type Props = {
  href: string;
  titulo: string;
  className?: string;
  title?: string;
  disabled?: boolean;
  children: ReactNode;
};

/**
 * Abre o PDF dentro do proprio app, sem navegar para o visualizador do
 * navegador (que no app instalado prendia a pessoa sem voltar).
 * Fechar/Voltar/Esc/botao voltar do aparelho retornam para a tela de origem;
 * baixar e compartilhar usam o mesmo arquivo ja gerado.
 */
export function BotaoPreviaPdf({ href, titulo, className, title, disabled, children }: Props) {
  const [aberta, setAberta] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);
  const urlRef = useRef<string | null>(null);
  const fechandoPorHistorico = useRef(false);

  function limparArquivo() {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    setUrl(null);
    setArquivo(null);
  }

  async function carregar() {
    setCarregando(true);
    setErro("");
    try {
      const resp = await fetch(href);
      if (!resp.ok) throw new Error("Não foi possível gerar o PDF agora.");
      const blob = await resp.blob();
      const nome =
        resp.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ??
        "wefinance.pdf";
      const file = new File([blob], nome, { type: "application/pdf" });
      limparArquivo();
      const objectUrl = URL.createObjectURL(file);
      urlRef.current = objectUrl;
      setArquivo(file);
      setUrl(objectUrl);
    } catch {
      setErro("Não foi possível gerar o PDF agora. Tente de novo.");
    } finally {
      setCarregando(false);
    }
  }

  function abrir() {
    if (disabled) return;
    setAberta(true);
    // Entrada no historico: o voltar do navegador/aparelho fecha a previa
    // em vez de sair do app ou ficar preso no visualizador.
    window.history.pushState({ previaPdf: true }, "", window.location.href);
    void carregar();
  }

  function fechar() {
    if (!aberta) return;
    if (window.history.state?.previaPdf) {
      fechandoPorHistorico.current = true;
      window.history.back();
    } else {
      setAberta(false);
      limparArquivo();
    }
  }

  useEffect(() => {
    if (!aberta) return;
    const aoVoltar = () => {
      fechandoPorHistorico.current = false;
      setAberta(false);
      limparArquivo();
    };
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === "Escape") fechar();
    };
    window.addEventListener("popstate", aoVoltar);
    window.addEventListener("keydown", aoTeclar);
    const overflowAnterior = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("popstate", aoVoltar);
      window.removeEventListener("keydown", aoTeclar);
      document.body.style.overflow = overflowAnterior;
    };
    // fechar usa o estado atual da previa aberta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberta]);

  useEffect(() => () => limparArquivo(), []);

  function baixar() {
    if (!url || !arquivo) return;
    const a = document.createElement("a");
    a.href = url;
    a.download = arquivo.name;
    a.click();
  }

  async function compartilhar() {
    if (!arquivo) return;
    try {
      if (navigator.canShare?.({ files: [arquivo] })) {
        await navigator.share({ files: [arquivo], title: titulo, text: titulo });
      } else {
        baixar();
      }
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") baixar();
    }
  }

  return (
    <>
      <button
        type="button"
        className={className}
        title={title}
        disabled={disabled}
        aria-disabled={disabled}
        onClick={abrir}
      >
        {children}
      </button>
      {aberta &&
        createPortal(
          <div
            className="fixed inset-0 z-[120] flex flex-col bg-[#10241c] text-white"
            role="dialog"
            aria-modal="true"
            aria-label={`Prévia: ${titulo}`}
            style={{
              paddingTop: "env(safe-area-inset-top)",
              paddingBottom: "env(safe-area-inset-bottom)",
            }}
          >
            <header className="flex flex-wrap items-center gap-2 px-3 py-2 sm:px-4">
              <button type="button" className="rounded-full border border-white/70 bg-white/15 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white" onClick={fechar}>
                ← Voltar
              </button>
              <p className="min-w-0 flex-1 truncate font-medium">{titulo}</p>
              <button
                type="button"
                className="rounded-full border border-white/70 bg-white/15 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:cursor-not-allowed disabled:opacity-60"
                onClick={baixar}
                disabled={!arquivo}
              >
                Baixar
              </button>
              <button
                type="button"
                className="rounded-full border border-amber-200 bg-amber-300 px-4 py-2 text-sm font-bold text-[#10241c] shadow-sm transition hover:bg-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:cursor-not-allowed disabled:opacity-60"
                onClick={() => void compartilhar()}
                disabled={!arquivo}
              >
                Compartilhar
              </button>
              <button
                type="button"
                className="rounded-full border border-white/70 bg-white/15 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                onClick={fechar}
                aria-label="Fechar prévia do PDF"
              >
                ✕ Fechar
              </button>
            </header>
            <div className="min-h-0 flex-1 bg-neutral-200">
              {carregando && (
                <p className="flex h-full items-center justify-center text-sm text-neutral-700">
                  Gerando PDF…
                </p>
              )}
              {!carregando && erro && (
                <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center text-sm text-neutral-700">
                  <p>{erro}</p>
                  <button type="button" className="btn-primary text-sm" onClick={() => void carregar()}>
                    Tentar de novo
                  </button>
                </div>
              )}
              {!carregando && !erro && url && (
                <iframe title={titulo} src={url} className="h-full w-full border-0 bg-white" />
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
