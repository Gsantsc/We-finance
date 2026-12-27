"use client";

// Aviso "Apagado · Desfazer" (2.2.0 Fatia 3a), montado no NavBar para
// existir em todas as telas. Quem apaga dispara o evento
// "wefinance:apagado" com o exclusaoId devolvido pela API; o aviso
// fica 12 segundos e o Desfazer chama POST /api/exclusoes/:id/restaurar
// (o retrato vale 30 dias no servidor - o aviso some, a volta nao).

import { useEffect, useRef, useState } from "react";
import { postJson, mensagemDeErro } from "@/lib/http";

export function avisarApagado(
  exclusaoId: string | null | undefined,
  mensagem?: string
) {
  if (!exclusaoId) return;
  window.dispatchEvent(
    new CustomEvent("wefinance:apagado", { detail: { exclusaoId, mensagem } })
  );
}

export default function AvisoDesfazer() {
  const [exclusaoId, setExclusaoId] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState("Apagado.");
  const [estado, setEstado] = useState<"apagado" | "restaurando" | "restaurado" | "erro">("apagado");
  const [erro, setErro] = useState("");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    function aoApagar(e: Event) {
      const detalhe = (e as CustomEvent<{ exclusaoId?: string; mensagem?: string }>).detail;
      const id = detalhe?.exclusaoId;
      if (!id) return;
      setExclusaoId(id);
      setMensagem(detalhe?.mensagem ?? "Apagado.");
      setEstado("apagado");
      setErro("");
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setExclusaoId(null), 12_000);
    }
    window.addEventListener("wefinance:apagado", aoApagar);
    return () => window.removeEventListener("wefinance:apagado", aoApagar);
  }, []);

  async function desfazer() {
    if (!exclusaoId) return;
    setEstado("restaurando");
    try {
      await postJson(`/api/exclusoes/${exclusaoId}/restaurar`, {});
      setEstado("restaurado");
      // A tela recarrega para mostrar o item de volta com os numeros
      // certos - mais confiavel que cada tela saber se remontar.
      setTimeout(() => window.location.reload(), 600);
    } catch (e) {
      setEstado("erro");
      setErro(mensagemDeErro(e));
    }
  }

  if (!exclusaoId) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-xl bg-ink px-4 py-3 text-sm text-white shadow-xl"
    >
      {estado === "restaurado" ? (
        <span>Restaurado. Voltou como estava.</span>
      ) : estado === "erro" ? (
        <span>{erro}</span>
      ) : (
        <>
          <span>{mensagem}</span>
          <button
            onClick={desfazer}
            disabled={estado === "restaurando"}
            className="font-medium text-honey underline underline-offset-2 disabled:opacity-60"
          >
            {estado === "restaurando" ? "Restaurando..." : "Desfazer"}
          </button>
        </>
      )}
      <button
        onClick={() => setExclusaoId(null)}
        aria-label="Fechar aviso"
        className="text-white/70 hover:text-white"
      >
        ×
      </button>
    </div>
  );
}
