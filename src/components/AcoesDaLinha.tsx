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
  tipo,
  nome,
  consequencia,
  ocupado = false,
  rotuloEditar = "Editar",
}: {
  aoEditar?: () => void;
  /** Apaga e, se a API devolveu, retorna o exclusaoId do Desfazer. */
  aoApagar?: () => string | void | Promise<string | void>;
  /** "a meta", "a conta" - entra na frase "Apagar a meta \"X\"?" */
  tipo: string;
  nome: string;
  /** O que acontece junto, quando não é óbvio. */
  consequencia?: string;
  ocupado?: boolean;
  rotuloEditar?: string;
}) {
  const [confirmando, setConfirmando] = useState(false);
  const [apagando, setApagando] = useState(false);

  async function apagar() {
    if (!aoApagar) return;
    setApagando(true);
    try {
      const exclusaoId = await aoApagar();
      setConfirmando(false);
      if (typeof exclusaoId === "string") avisarApagado(exclusaoId);
    } finally {
      setApagando(false);
    }
  }

  const texto = textoConfirmarExclusao({ tipo, nome, consequencia });
  const [pergunta, ...resto] = texto.split("\n\n");

  return (
    <span className="flex items-center justify-end gap-3 whitespace-nowrap">
      {aoEditar && (
        <button onClick={aoEditar} disabled={ocupado} className="link-honey disabled:opacity-50">
          {rotuloEditar}
        </button>
      )}
      {aoApagar && (
        <button
          onClick={() => setConfirmando(true)}
          disabled={ocupado}
          className="text-sage transition-colors hover:text-clay disabled:opacity-50"
        >
          Apagar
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
