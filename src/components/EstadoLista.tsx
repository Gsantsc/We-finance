"use client";

// Estado de uma lista principal: carregando / erro / vazio nunca se
// misturam (Pacote 2). Falha de rede NÃO vira "nenhuma conta" nem zero
// enganoso: mostra o que falhou e um "Tentar de novo" no lugar da lista.
// Vazio de verdade (a busca voltou sem nada) é outra frase, sem alarme.

import { SkeletonLinha } from "@/components/Skeleton";

export function EstadoCarregando({ rotulo = "Carregando…" }: { rotulo?: string }) {
  return (
    <div className="space-y-2 px-4 py-4" aria-busy="true" aria-label={rotulo}>
      {Array.from({ length: 3 }, (_, i) => (
        <SkeletonLinha key={i} className="h-6 w-full" />
      ))}
      <p className="pt-1 text-center text-sm text-sage">{rotulo}</p>
    </div>
  );
}

export function EstadoErro({
  titulo,
  mensagem,
  aoTentarDeNovo,
  tentando = false,
}: {
  titulo: string;
  mensagem?: string;
  aoTentarDeNovo: () => void;
  tentando?: boolean;
}) {
  return (
    <div role="alert" className="px-4 py-6 text-center">
      <p className="font-medium text-clay">⚠ {titulo}</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-sage">
        {mensagem ||
          "Não consegui carregar agora. Isso não quer dizer que esteja vazio — tente de novo."}
      </p>
      <button
        type="button"
        onClick={aoTentarDeNovo}
        disabled={tentando}
        className="btn-primary mt-4 disabled:opacity-60"
      >
        {tentando ? "Tentando…" : "Tentar de novo"}
      </button>
    </div>
  );
}

export function EstadoVazio({
  titulo,
  ajuda,
  acao,
}: {
  titulo: string;
  ajuda?: string;
  acao?: React.ReactNode;
}) {
  return (
    <div className="px-4 py-6 text-center">
      <p className="font-medium text-ink">{titulo}</p>
      {ajuda && <p className="mx-auto mt-1 max-w-md text-sm text-sage">{ajuda}</p>}
      {acao && <div className="mt-4">{acao}</div>}
    </div>
  );
}
