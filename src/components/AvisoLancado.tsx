"use client";

// Faixa de confirmacao pos-salvar (UX-06), montada no NavBar como o
// AvisoDesfazer e o SeloSalvo. Mostra o que foi lancado, com Desfazer
// (apaga o lancamento recem-criado pelo caminho normal, que por sua
// vez gera o aviso de restauracao) e Editar (abre o Extrato ja na
// folha de edicao daquele lancamento). Some sozinha em 12 segundos.
// NOVO-14: morava embaixo (bottom-4) e ficava POR CIMA do botao
// "Lancar despesa" no fluxo de lancamento. Agora aparece no topo da
// tela, abaixo do cabecalho, sem cobrir botao nenhum. O AvisoDesfazer
// (fluxo de apagar) continua embaixo - sao avisos diferentes.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { EVENTO_LANCADO, type ConfirmacaoLancamento } from "@/lib/confirmacao";
import { apagarLancamento } from "@/lib/apagarLancamento";
import { deleteJson, mensagemDeErro } from "@/lib/http";

export default function AvisoLancado() {
  const [conf, setConf] = useState<ConfirmacaoLancamento | null>(null);
  const [desfazendo, setDesfazendo] = useState(false);
  const [erro, setErro] = useState("");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    function aoLancar(e: Event) {
      const c = (e as CustomEvent<ConfirmacaoLancamento>).detail;
      if (!c?.texto) return;
      setConf(c);
      setErro("");
      setDesfazendo(false);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setConf(null), 12_000);
    }
    window.addEventListener(EVENTO_LANCADO, aoLancar);
    return () => window.removeEventListener(EVENTO_LANCADO, aoLancar);
  }, []);

  if (!conf) return null;

  const podeDesfazer =
    !!conf.id &&
    (conf.tipoApi === "expense" || conf.tipoApi === "income" || conf.parcelado);

  async function desfazer() {
    if (!conf?.id || desfazendo) return;
    setDesfazendo(true);
    try {
      if (conf.parcelado) {
        // UX-06: desfazer compra parcelada apaga TODAS as parcelas
        // (escopo "todas" pelo id da parcela 1) - direto na API, sem
        // a pergunta de escopo que o apagarLancamento faria.
        await deleteJson(
          `/api/contas-a-pagar/lancamento?id=${encodeURIComponent(conf.id)}&escopo=todas`
        );
      } else {
        await apagarLancamento({
          id: conf.id,
          description: "",
          amount: 0,
          date: "",
          type: conf.tipoApi,
        });
      }
      setConf(null);
      // Recarrega para as listas/saldos refletirem a remocao.
      setTimeout(() => window.location.reload(), 400);
    } catch (e) {
      setErro(mensagemDeErro(e));
      setDesfazendo(false);
    }
  }

  return (
    <div
      role="status"
      className="fixed left-1/2 top-[calc(4rem+env(safe-area-inset-top))] z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-xl bg-ink px-4 py-3 text-sm text-white shadow-xl"
    >
      <span className="min-w-0">
        {conf.texto}
        {erro && <span className="block text-xs text-red-200">{erro}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-3">
        {podeDesfazer && (
          <button
            onClick={desfazer}
            disabled={desfazendo}
            className="font-medium text-honey underline underline-offset-2 disabled:opacity-60"
          >
            {desfazendo ? "Desfazendo..." : "Desfazer"}
          </button>
        )}
        {conf.id && (
          <Link href={`/extrato?editar=${conf.id}`} className="font-medium text-white underline underline-offset-2">
            Editar
          </Link>
        )}
        <button onClick={() => setConf(null)} aria-label="Fechar confirmação" className="text-white/70 hover:text-white">
          ×
        </button>
      </span>
    </div>
  );
}
