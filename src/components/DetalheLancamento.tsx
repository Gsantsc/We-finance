"use client";

// Folha de detalhe de um lançamento: tocar na linha inteira (Extrato,
// Início, movimentos da conta, itens da fatura, A pagar, Dividir)
// abre isto por cima da tela — o que é, onde entra nos números e as
// ações (editar, estornar, apagar com Desfazer). Quando uma ação não
// existe aqui, o botão continua visível e explica o porquê num popup
// (regra do botão sem ação nunca mudo), com caminho quando há um.

import type { ReactNode } from "react";
import FolhaDetalhe from "@/components/FolhaDetalhe";
import Money from "@/components/Money";
import AcoesDaLinha from "@/components/AcoesDaLinha";
import { avisarSemAcao } from "@/components/AvisoSemAcao";
import { formatDateBR } from "@/lib/formato";
import {
  consequenciaApagarLancamento,
  explicacaoLancamento,
  motivoNaoEditar,
  rotuloTipoLancamento,
  type LancamentoDetalheDados,
} from "@/lib/detalheLancamento";

export type { LancamentoDetalheDados };

export function FolhaLancamento({
  lancamento: l,
  aoFechar,
  aoEditar,
  aoApagar,
  motivoApagar,
  aoEstornar,
  motivoEstornar,
  ocupado = false,
}: {
  lancamento: LancamentoDetalheDados;
  aoFechar: () => void;
  /** Editar em folha sobreposta no local (a tela abre a folha de edição). */
  aoEditar?: () => void;
  /** Apaga pelo caminho do tipo; retorna exclusaoId/null (desistiu). */
  aoApagar?: () => string | void | null | Promise<string | void | null>;
  /** Sem apagar aqui: o botão explica este motivo. */
  motivoApagar?: string;
  aoEstornar?: () => void;
  /** Sem estorno aqui: o botão explica este motivo. */
  motivoEstornar?: string;
  ocupado?: boolean;
}) {
  const motivoEditar = motivoNaoEditar(l);
  const campos: { rotulo: string; valor: ReactNode }[] = [
    {
      rotulo: "Valor",
      valor: (
        <span className="font-semibold">
          <Money valor={l.amount} fluxo="auto" />
        </span>
      ),
    },
    { rotulo: "Data", valor: formatDateBR(l.date) },
  ];
  if (l.accountName) {
    campos.push({
      rotulo: l.accountType === "CARTAO" ? "Cartão" : "Conta",
      valor: l.accountName,
    });
  }
  if (l.entityName) campos.push({ rotulo: "Divisão", valor: l.entityName });
  if (l.categoryName) {
    campos.push({
      rotulo: "Categoria",
      valor: `${l.categoryIcon ? `${l.categoryIcon} ` : ""}${l.categoryName}`,
    });
  }
  if (l.installmentTotal != null && l.installmentTotal > 1) {
    campos.push({
      rotulo: "Parcela",
      valor: `${l.installmentNumber ?? "?"} de ${l.installmentTotal}`,
    });
  }
  if (l.divisoes && l.divisoes.length > 0) {
    campos.push({
      rotulo: "Dividido com",
      valor: l.divisoes
        .map((d) => `${d.pessoa} (${d.status === "acertado" ? "acertado" : "pendente"})`)
        .join(", "),
    });
  }

  return (
    <FolhaDetalhe
      eyebrow={rotuloTipoLancamento(l)}
      titulo={l.description}
      aoFechar={aoFechar}
    >
      {/* Desktop: explicação+ações à esquerda, campos à direita.
          Celular: mesma ordem de antes (contents + order). */}
      <div className="flex flex-col lg:grid lg:grid-cols-2 lg:items-start lg:gap-8">
      <div className="contents lg:block">
      <p className="order-1 rounded-xl bg-pine/[0.05] px-4 py-3 text-sm leading-relaxed text-ink/85">
        {explicacaoLancamento(l)}
      </p>
      </div>

      <div className="contents lg:block">
      <dl className="order-2 mt-4 divide-y divide-pine/8 rounded-xl border border-pine/10 lg:mt-0">
        {campos.map((c) => (
          <div key={c.rotulo} className="flex items-baseline justify-between gap-4 px-4 py-2.5 text-sm">
            <dt className="shrink-0 text-sage">{c.rotulo}</dt>
            <dd className="min-w-0 text-right font-medium text-ink">{c.valor}</dd>
          </div>
        ))}
      </dl>
      </div>

      <div className="contents lg:col-start-1 lg:-mt-2 lg:block">
      <div className="order-3 mt-5 flex flex-wrap items-center gap-2">
        {motivoEditar ? (
          <button
            type="button"
            className="btn-ghost"
            onClick={() => avisarSemAcao(motivoEditar)}
          >
            Editar
          </button>
        ) : aoEditar ? (
          <button
            type="button"
            className="btn-ghost"
            onClick={() => {
              aoFechar();
              aoEditar();
            }}
          >
            Editar
          </button>
        ) : null}

        {(aoEstornar || motivoEstornar) && (
          <button
            type="button"
            className="btn-ghost"
            onClick={() => {
              if (motivoEstornar) return avisarSemAcao(motivoEstornar);
              aoFechar();
              aoEstornar?.();
            }}
          >
            ↩ Estornar
          </button>
        )}

        {motivoApagar && !aoApagar && (
          <button
            type="button"
            className="btn-ghost ml-auto text-clay"
            onClick={() => avisarSemAcao(motivoApagar)}
          >
            Apagar
          </button>
        )}
        {aoApagar && (
          <span className="ml-auto">
            <AcoesDaLinha
              tipo={
                l.type === "transfer"
                  ? "a transferência"
                  : l.type === "estorno"
                  ? "o estorno"
                  : "o lançamento"
              }
              nome={l.description}
              consequencia={consequenciaApagarLancamento(l)}
              ocupado={ocupado}
              aoApagar={aoApagar}
              aoApagou={aoFechar}
            />
          </span>
        )}
      </div>
      {aoApagar && (
        <p className="order-4 mt-3 text-xs text-sage">
          Apagou sem querer? Logo depois de apagar aparece o aviso com
          &ldquo;Desfazer&rdquo;.
        </p>
      )}
      </div>
      </div>
    </FolhaDetalhe>
  );
}

/**
 * Folha genérica para linhas que não são lançamento (A pagar, acerto
 * da divisão): mesma casca, explicação e ações da própria tela.
 */
export function FolhaItem({
  eyebrow,
  titulo,
  explicacao,
  campos,
  acoes,
  aoFechar,
}: {
  eyebrow: string;
  titulo: string;
  explicacao: string;
  campos: { rotulo: string; valor: ReactNode }[];
  acoes?: ReactNode;
  aoFechar: () => void;
}) {
  return (
    <FolhaDetalhe eyebrow={eyebrow} titulo={titulo} aoFechar={aoFechar}>
      <div className="flex flex-col lg:grid lg:grid-cols-2 lg:items-start lg:gap-8">
      <div className="contents lg:block">
      <p className="order-1 rounded-xl bg-pine/[0.05] px-4 py-3 text-sm leading-relaxed text-ink/85">
        {explicacao}
      </p>
      </div>
      <div className="contents lg:block">
      <dl className="order-2 mt-4 divide-y divide-pine/8 rounded-xl border border-pine/10 lg:mt-0">
        {campos.map((c) => (
          <div key={c.rotulo} className="flex items-baseline justify-between gap-4 px-4 py-2.5 text-sm">
            <dt className="shrink-0 text-sage">{c.rotulo}</dt>
            <dd className="min-w-0 text-right font-medium text-ink">{c.valor}</dd>
          </div>
        ))}
      </dl>
      </div>
      {acoes && (
        <div className="order-3 mt-5 flex flex-wrap items-center gap-2 lg:col-start-1 lg:mt-0">{acoes}</div>
      )}
      </div>
    </FolhaDetalhe>
  );
}
