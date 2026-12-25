"use client";

// "Editar · Apagar" - o mesmo par, no mesmo lugar, em todas as telas.
//
// Antes cada tela resolvia do seu jeito: umas so tinham "remover", outras so
// "Editar", e o texto mudava de tela para tela. Quem aprendeu numa nao sabia
// onde clicar na outra. Padrao unico e' o que faz a interface ficar previsivel -
// depois de usar uma vez, todas as outras ja sao conhecidas.
//
// Apagar fica em cor de alerta e SEMPRE passa por confirmacao no Modal
// proprio (2.2.0 Fatia 3a - nada de confirm() nativo), escrita em
// textoConfirmarExclusao para nao mudar de tom entre telas: confirmacao que
// varia ensina a clicar no automatico, que e' o oposto do que ela serve.
// Depois de apagar, se a API devolveu um exclusaoId, o aviso global
// "Apagado · Desfazer" aparece (AvisoDesfazer, montado no NavBar).

import { useState } from "react";
import { textoConfirmarExclusao } from "@/lib/exclusao";
import Modal from "./Modal";
import { avisarApagado } from "./AvisoDesfazer";

export default function AcoesDaLinha({
  aoEditar,
  aoApagar,
  aoApagou,
  tipo,
  nome,
  consequencia,
  ocupado = false,
  rotuloEditar = "Editar",
  icones = false,
}: {
  aoEditar?: () => void;
  /** Apaga e, se a API devolveu, retorna o exclusaoId do Desfazer.
      null = desistiu no meio (ex.: pergunta de escopo): nada apagou. */
  aoApagar?: () => string | void | null | Promise<string | void | null>;
  /** Depois de apagar de verdade (ex.: fechar a folha de detalhe para
      o aviso Desfazer aparecer por cima da lista, não atrás dela). */
  aoApagou?: () => void;
  /** "a meta", "a conta" - entra na frase "Apagar a meta \"X\"?" */
  tipo: string;
  nome: string;
  /** O que acontece junto, quando não é óbvio. */
  consequencia?: string;
  ocupado?: boolean;
  rotuloEditar?: string;
  /** Grade compacta (Extrato): lapis/lixeira com area de toque, sem texto. */
  icones?: boolean;
}) {
  const [confirmando, setConfirmando] = useState(false);
  const [apagando, setApagando] = useState(false);

  async function apagar() {
    if (!aoApagar) return;
    setApagando(true);
    try {
      const exclusaoId = await aoApagar();
      setConfirmando(false);
      if (exclusaoId !== null) {
        aoApagou?.();
        if (typeof exclusaoId === "string") avisarApagado(exclusaoId);
      }
    } finally {
      setApagando(false);
    }
  }

  const texto = textoConfirmarExclusao({ tipo, nome, consequencia });
  const [pergunta, ...resto] = texto.split("\n\n");

  return (
    <span className={`flex items-center justify-end whitespace-nowrap ${icones ? "gap-1" : "gap-3"}`}>
      {aoEditar && (
        <button
          onClick={aoEditar}
          disabled={ocupado}
          data-motivo-sem-acao="Aguarde um instante: esta linha já está sendo atualizada."
          aria-label={icones ? `${rotuloEditar} ${nome}` : undefined}
          title={icones ? rotuloEditar : undefined}
          className={icones
            ? "flex h-9 w-9 items-center justify-center rounded-full text-sage transition-colors hover:bg-pine/6 hover:text-pine disabled:opacity-50"
            : "link-honey disabled:opacity-50"}
        >
          {icones ? (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" /></svg>
          ) : rotuloEditar}
        </button>
      )}
      {aoApagar && (
        <button
          onClick={() => setConfirmando(true)}
          disabled={ocupado}
          data-motivo-sem-acao="Aguarde um instante: esta linha já está sendo atualizada."
          aria-label={icones ? `Apagar ${nome}` : undefined}
          title={icones ? "Apagar" : undefined}
          className={icones
            ? "flex h-9 w-9 items-center justify-center rounded-full text-sage transition-colors hover:bg-clay/10 hover:text-clay disabled:opacity-50"
            : "text-sage transition-colors hover:text-clay disabled:opacity-50"}
        >
          {icones ? (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18" /><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /></svg>
          ) : "Apagar"}
        </button>
      )}
      <Modal
        aberto={confirmando}
        titulo={pergunta}
        aoFechar={() => !apagando && setConfirmando(false)}
      >
        {resto.length > 0 && (
          <p className="text-sm text-ink/80">{resto.join("\n\n")}</p>
        )}
        <p className="mt-2 text-sm text-sage">
          Se apagar sem querer, dá para desfazer logo em seguida.
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            onClick={() => setConfirmando(false)}
            disabled={apagando}
            className="btn-ghost text-sm disabled:opacity-60"
          >
            Não apagar
          </button>
          <button
            onClick={apagar}
            disabled={apagando}
            className="btn-primary text-sm disabled:opacity-60"
          >
            {apagando ? "Apagando..." : "Apagar"}
          </button>
        </div>
      </Modal>
    </span>
  );
}
