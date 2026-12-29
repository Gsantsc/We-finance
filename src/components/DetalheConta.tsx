"use client";

// Folha de detalhe da conta (tocar no card em Contas e cartões):
// saldo e de onde ele vem, ações (lançar, transferir, ajustar,
// editar, extrato) e os movimentos da conta, mais recentes primeiro,
// reaproveitando GET /api/transacoes?accountId=… que já existia.
// Conta de investimento mostra também o rendimento do cofrinho
// (GET /api/cofrinho, o mesmo do card) antes dos movimentos.

import { useCallback, useEffect, useState } from "react";
import FolhaDetalhe from "@/components/FolhaDetalhe";
import Money from "@/components/Money";
import ErroBanner from "@/components/ErroBanner";
import { getJson, mensagemDeErro } from "@/lib/http";
import { formatDateBR } from "@/lib/formato";
import { resumoMovimentos, rotuloMovimento } from "@/lib/contasCartoes";
import { FolhaLancamento, type LancamentoDetalheDados } from "@/components/DetalheLancamento";
import { apagarLancamento } from "@/lib/apagarLancamento";
import BotaoEstorno from "@/components/BotaoEstorno";
import { motivoNaoEstornar, podeEstornar } from "@/lib/estorno";
import { estornarLancamentoCliente } from "@/lib/estornarLancamento";
import EditarLancamentoFolha from "@/components/EditarLancamento";
import { BotaoPreviaPdf } from "@/components/PreviaPdf";

export type ContaDetalhe = {
  id: string;
  name: string;
  type: string;
  balance: number;
  composicao?: { inicial: number; entrou: number; saiu: number; ajustes: number; atual: number };
  institution?: string | null;
  isManual: boolean;
  entity?: { id: string; name: string } | null;
};

type Movimento = {
  id: string;
  accountId?: string | null;
  categoryId?: string | null;
  description: string;
  amount: number;
  date: string;
  type?: string | null;
  transferGroupId?: string | null;
  transferDirection?: string | null;
  estornoOfId?: string | null;
  temEstorno?: boolean;
  installmentNumber?: number | null;
  installmentTotal?: number | null;
  installmentGroupId?: string | null;
  category?: { name: string; icon?: string | null } | null;
};

type CofrinhoResumo = {
  accountId: string;
  configurado: boolean;
  pctCdi: number;
  teto?: number | null;
  pctCdiAcimaTeto?: number;
  ativo: boolean;
  rendimentoTotal: number;
  rendimentoMes: number;
  projecao6Meses?: number | null;
  projecao12Meses?: number | null;
  iofRetiradaTotal?: number;
};

const PAGINA = 50;

export function FolhaConta({
  conta,
  rotuloTipo,
  aoFechar,
  aoLancar,
  aoTransferir,
  aoAjustarSaldo,
  aoEditar,
  aoMudar,
}: {
  conta: ContaDetalhe;
  rotuloTipo: string;
  aoFechar: () => void;
  aoLancar: () => void;
  aoTransferir: () => void;
  aoAjustarSaldo?: () => void;
  aoEditar: () => void;
  /** Movimento apagado na folha de detalhe: a tela recarrega os saldos. */
  aoMudar?: () => void;
}) {
  const [movimentos, setMovimentos] = useState<Movimento[] | null>(null);
  const [fim, setFim] = useState(false);
  const [carregandoMais, setCarregandoMais] = useState(false);
  const [erro, setErro] = useState("");
  const [cofrinho, setCofrinho] = useState<CofrinhoResumo | null>(null);
  const [erroCofrinho, setErroCofrinho] = useState("");
  const [detalhe, setDetalhe] = useState<Movimento | null>(null);
  const [editando, setEditando] = useState<Movimento | null>(null);

  const carregar = useCallback(
    async (offset: number) => {
      const pagina = await getJson<Movimento[]>(
        `/api/transacoes?accountId=${encodeURIComponent(conta.id)}&limit=${PAGINA}&offset=${offset}`
      );
      setFim(pagina.length < PAGINA);
      setMovimentos((atual) => {
        if (offset === 0) return pagina;
        // Offset pode repetir linha se algo entrou no meio: não duplica.
        const vistos = new Set((atual ?? []).map((m) => m.id));
        return [...(atual ?? []), ...pagina.filter((m) => !vistos.has(m.id))];
      });
    },
    [conta.id]
  );

  useEffect(() => {
    let vivo = true;
    carregar(0).catch((e) => {
      if (vivo) setErro(mensagemDeErro(e));
    });
    if (conta.type === "INVESTIMENTO") {
      getJson<{ contas: CofrinhoResumo[] }>("/api/cofrinho")
        .then((estado) => {
          if (vivo) {
            setCofrinho(estado.contas.find((c) => c.accountId === conta.id) ?? null);
          }
        })
        .catch((e) => {
          if (vivo) setErroCofrinho(mensagemDeErro(e));
        });
    }
    return () => {
      vivo = false;
    };
  }, [carregar, conta.type, conta.id]);

  async function verMais() {
    if (!movimentos || carregandoMais) return;
    setCarregandoMais(true);
    setErro("");
    try {
      await carregar(movimentos.length);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setCarregandoMais(false);
    }
  }

  const resumo = movimentos ? resumoMovimentos(movimentos) : null;
  const comp = conta.composicao;

  return (
    <FolhaDetalhe
      eyebrow={conta.type === "INVESTIMENTO" ? "Investimento / cofrinho" : "Conta"}
      titulo={conta.name}
      subtitulo={
        <>
          {rotuloTipo}
          {conta.entity ? ` · ${conta.entity.name}` : ""}
          {conta.institution ? ` · ${conta.institution}` : ""}
          {conta.isManual ? "" : " · Pluggy"}
        </>
      }
      aoFechar={aoFechar}
    >
      {/* Desktop: saldo/ações à esquerda, movimentos à direita.
          Celular: ordem de sempre (contents + order). */}
      <div className="flex flex-col lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-start lg:gap-8">
      <div className="contents lg:block">
      <div className="order-1">
      <p className="font-serif text-3xl text-ink">
        <Money valor={conta.balance} fluxo="auto" />
      </p>
      <p className="text-xs text-sage">Saldo atual</p>
      </div>
      {comp && (
        <dl className="order-2 mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4 lg:grid-cols-2">
          <div>
            <dt className="text-xs text-sage">Inicial</dt>
            <dd><Money valor={comp.inicial} fluxo="neutro" semCor /></dd>
          </div>
          <div>
            <dt className="text-xs text-sage">Entrou</dt>
            <dd><Money valor={comp.entrou} fluxo="entrada" /></dd>
          </div>
          <div>
            <dt className="text-xs text-sage">Saiu</dt>
            <dd><Money valor={comp.saiu} fluxo="saida" /></dd>
          </div>
          {comp.ajustes !== 0 && (
            <div>
              <dt className="text-xs text-sage">Ajustes</dt>
              <dd><Money valor={comp.ajustes} fluxo="auto" /></dd>
            </div>
          )}
        </dl>
      )}

      {/* Ações: as mesmas do card, sem precisar fechar e caçar. */}
      <div className="order-3 mt-4 flex flex-wrap gap-2">
        <button type="button" className="btn-primary" onClick={aoLancar}>
          + Lançar nesta conta
        </button>
        <button type="button" className="btn-ghost" onClick={aoTransferir}>
          Transferir
        </button>
        {aoAjustarSaldo && (
          <button type="button" className="btn-ghost" onClick={aoAjustarSaldo}>
            Ajustar saldo
          </button>
        )}
        <button type="button" className="btn-ghost" onClick={aoEditar}>
          Editar conta
        </button>
        <BotaoPreviaPdf
          className="btn-ghost"
          titulo={`Extrato — ${conta.name}`}
          href={`/api/extrato/exportar?formato=pdf&escopo=conta&contaId=${encodeURIComponent(conta.id)}&atalho=tudo`}
        >
          Extrato em PDF
        </BotaoPreviaPdf>
      </div>

      {cofrinho && (
        <section className="card order-4 mt-5 p-4" aria-label="Rendimento do cofrinho">
          <h3 className="font-medium text-ink">Rendimento do cofrinho</h3>
          {cofrinho.configurado ? (
            <>
              <p className="mt-1 text-sm text-ink/80">
                Rendendo {cofrinho.pctCdi.toLocaleString("pt-BR")}% do CDI
                {cofrinho.teto != null && (
                  <> até <Money valor={cofrinho.teto} fluxo="neutro" semCor /> (acima, {(cofrinho.pctCdiAcimaTeto ?? 100).toLocaleString("pt-BR")}% do CDI)</>
                )}
                {cofrinho.ativo ? "" : " (pausado)"} · já rendeu{" "}
                <Money valor={cofrinho.rendimentoTotal} fluxo="entrada" /> no total,{" "}
                <Money valor={cofrinho.rendimentoMes} fluxo="neutro" semCor /> neste mês.
              </p>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-sage">Projeção 6 meses</dt>
                  <dd>
                    {cofrinho.projecao6Meses == null ? (
                      "—"
                    ) : (
                      <Money valor={cofrinho.projecao6Meses} fluxo="entrada" />
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-sage">Projeção 12 meses</dt>
                  <dd>
                    {cofrinho.projecao12Meses == null ? (
                      "—"
                    ) : (
                      <Money valor={cofrinho.projecao12Meses} fluxo="entrada" />
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-sage">IOF se retirar tudo hoje (estimado)</dt>
                  <dd><Money valor={cofrinho.iofRetiradaTotal ?? 0} fluxo="neutro" semCor /></dd>
                </div>
              </dl>
              <p className="mt-2 text-xs text-sage">
                Para mudar o % do CDI, toque no card do cofrinho na tela de Contas.
              </p>
            </>
          ) : (
            <p className="mt-1 text-sm text-ink/80">
              Ainda não rende: toque no card do cofrinho na tela de Contas e informe o % do CDI
              para começar.
            </p>
          )}
        </section>
      )}

      </div>

      <div className="contents lg:block">
      <h3 className="order-5 mt-6 font-medium text-ink lg:mt-0">Movimentos</h3>
      {resumo && resumo.quantidade > 0 && (
        <p className="order-6 mt-1 text-sm text-sage">
          Nos {resumo.quantidade} movimentos mostrados: entrou{" "}
          <Money valor={resumo.entrouCents / 100} fluxo="entrada" /> · saiu{" "}
          <Money valor={resumo.saiuCents / 100} fluxo="saida" /> · saldo do recorte{" "}
          <Money valor={resumo.saldoCents / 100} fluxo="auto" />
        </p>
      )}

      <div className="order-7 empty:hidden"><ErroBanner mensagem={erro} />
      {erroCofrinho && (
        <p role="alert" className="order-2 mt-2 rounded-xl border border-clay/25 bg-clay/8 px-3 py-2 text-sm text-clay">
          ⚠ Não consegui carregar o rendimento do cofrinho ({erroCofrinho}). Os movimentos abaixo estão certos.
        </p>
      )}</div>

      {movimentos === null && !erro && (
        <p className="card order-8 mt-3 px-5 py-6 text-center text-sm text-sage" aria-busy="true">
          Carregando os movimentos…
        </p>
      )}
      {movimentos !== null && movimentos.length === 0 && (
        <p className="card order-8 mt-3 px-5 py-6 text-center text-sm text-sage">
          Nenhum movimento nesta conta ainda. Toque em “+ Lançar nesta conta” para começar.
        </p>
      )}
      {movimentos !== null && movimentos.length > 0 && (
        <ul className="card order-8 mt-3 divide-y divide-pine/8 overflow-hidden">
          {movimentos.map((m) => (
            <li key={m.id} className="flex items-start gap-1 px-4 py-3 transition-colors hover:bg-pine/[0.03]">
              <button
                type="button"
                onClick={() => setDetalhe(m)}
                aria-label={`Ver detalhe de ${m.description}`}
                className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 text-left text-sm active:bg-pine/[0.05]"
              >
                <span className="min-w-0">
                  <span className="block break-normal font-medium leading-snug text-ink [hyphens:none]">
                    {m.description}
                  </span>
                  <span className="mt-0.5 block break-normal text-xs leading-relaxed text-sage [hyphens:none]">
                    {formatDateBR(m.date)}
                    {m.category?.name
                      ? ` · ${m.category.icon ? `${m.category.icon} ` : ""}${m.category.name}`
                      : ""}
                  </span>
                  <span className="mt-1.5 flex flex-wrap gap-1.5">
                    <span className="chip bg-pine/8 text-pine/70">{rotuloMovimento(m)}</span>
                    {m.installmentTotal != null && m.installmentTotal > 1 && (
                      <span className="chip bg-pine/8 text-pine/70">
                        {m.installmentNumber}/{m.installmentTotal}
                      </span>
                    )}
                  </span>
                </span>
                <span className="shrink-0 whitespace-nowrap text-right font-semibold tabular-nums">
                  <Money valor={m.amount} fluxo="auto" />
                </span>
              </button>
              {podeEstornar({ type: m.type, temEstorno: m.temEstorno }) && (
                <BotaoEstorno
                  id={m.id}
                  descricao={m.description}
                  parcelado={Boolean(m.installmentGroupId) && (m.installmentTotal ?? 0) > 1}
                  parcelasTotal={m.installmentTotal}
                  aoEstornou={() => {
                    void carregar(0).catch((e) => setErro(mensagemDeErro(e)));
                    aoMudar?.();
                  }}
                  aoErro={setErro}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {movimentos !== null && movimentos.length > 0 && !fim && (
        <button
          type="button"
          className="btn-ghost order-9 mt-3 w-full"
          onClick={verMais}
          disabled={carregandoMais}
        >
          {carregandoMais ? "Carregando…" : "Ver movimentos mais antigos"}
        </button>
      )}
      {erro && movimentos === null && (
        <button
          type="button"
          className="btn-ghost order-9 mt-3"
          onClick={() => {
            setErro("");
            carregar(0).catch((e) => setErro(mensagemDeErro(e)));
          }}
        >
          Tentar de novo
        </button>
      )}
      {detalhe && (
        <FolhaLancamento
          lancamento={{
            id: detalhe.id,
            description: detalhe.description,
            amount: detalhe.amount,
            date: detalhe.date,
            type: detalhe.type,
            transferGroupId: detalhe.transferGroupId,
            transferDirection: detalhe.transferDirection,
            estornoOfId: detalhe.estornoOfId,
            temEstorno: detalhe.temEstorno,
            installmentNumber: detalhe.installmentNumber,
            installmentTotal: detalhe.installmentTotal,
            accountName: conta.name,
            accountType: conta.type,
            entityName: conta.entity?.name,
            categoryName: detalhe.category?.name,
            categoryIcon: detalhe.category?.icon,
          } satisfies LancamentoDetalheDados}
          aoFechar={() => setDetalhe(null)}
          aoEditar={() => setEditando(detalhe)}
          aoEstornar={
            podeEstornar({ type: detalhe.type, temEstorno: detalhe.temEstorno })
              ? async () => {
                  try {
                    const estornou = await estornarLancamentoCliente(detalhe.id, {
                      parcelado: (detalhe.installmentTotal ?? 0) > 1,
                      descricao: detalhe.description,
                      parcelasTotal: detalhe.installmentTotal,
                    });
                    if (!estornou) return; // cancelou na pergunta do escopo (NOVO-07)
                    setDetalhe(null);
                    await carregar(0);
                    aoMudar?.();
                  } catch (e) {
                    setErro(mensagemDeErro(e));
                  }
                }
              : undefined
          }
          motivoEstornar={
            motivoNaoEstornar({ type: detalhe.type, temEstorno: detalhe.temEstorno }) ?? undefined
          }
          aoApagar={async () => {
            const exclusaoId = await apagarLancamento({
              id: detalhe.id,
              description: detalhe.description,
              amount: detalhe.amount,
              date: detalhe.date,
              type: detalhe.type,
              transferGroupId: detalhe.transferGroupId,
              installmentNumber: detalhe.installmentNumber,
              installmentTotal: detalhe.installmentTotal,
            });
            if (exclusaoId !== null) {
              setMovimentos((atual) => (atual ?? []).filter((m) => m.id !== detalhe.id));
              aoMudar?.();
            }
            return exclusaoId;
          }}
        />
      )}
      {editando && (
        <EditarLancamentoFolha
          lancamento={{
            id: editando.id,
            description: editando.description,
            amount: editando.amount,
            date: editando.date,
            type: editando.type,
            transferGroupId: editando.transferGroupId,
            transferDirection: editando.transferDirection,
            installmentNumber: editando.installmentNumber,
            installmentTotal: editando.installmentTotal,
            accountName: conta.name,
            accountType: conta.type,
            entityName: conta.entity?.name,
            categoryName: editando.category?.name,
            categoryIcon: editando.category?.icon,
            accountId: editando.accountId ?? conta.id,
            categoryId: editando.categoryId,
          }}
          aoFechar={() => setEditando(null)}
          aoSalvar={async () => {
            await carregar(0).catch(() => {});
            aoMudar?.();
          }}
        />
      )}
      </div>
      </div>
    </FolhaDetalhe>
  );
}
