"use client";

// Contas e cartões (modernização): card compacto de cartão (sem tabela,
// pensado para o celular) e a folha de fatura que abre ao tocar no
// cartão — fatura por mês, abas A pagar/Pagos/Todas, composição batendo
// ao centavo e pagar fatura reaproveitando o formulário que já existia.
// Linguagem simples, igual ao resto da tela. O Início não usa isto.

import { useState, type ReactNode } from "react";
import { avisarSemAcao } from "./AvisoSemAcao";
import Money from "@/components/Money";
import ErroBanner from "@/components/ErroBanner";
import FolhaDetalhe from "@/components/FolhaDetalhe";
import {
  EstornoForm,
  PagarFaturaForm,
  type CartaoResumo,
  type Fatura,
  type ItemFatura,
} from "@/components/CartaoVisual";
import {
  composicaoFatura,
  faturaPrincipal,
  filtrarFaturas,
  rotuloStatusFatura,
  type AbaFatura,
} from "@/lib/contasCartoes";
import { formatDateBR, nomesMeses } from "@/lib/formato";
import { FolhaLancamento, type LancamentoDetalheDados } from "@/components/DetalheLancamento";
import EditarLancamentoFolha from "@/components/EditarLancamento";
import { apagarLancamento } from "@/lib/apagarLancamento";

type ContaSimples = { id: string; name: string; type: string };

function nomeMes(mesFatura: string): string {
  const [ano, mes] = mesFatura.split("-").map(Number);
  return `${nomesMeses[mes - 1] ?? mes} de ${ano}`;
}

const CHIP_STATUS: Record<Fatura["status"], string> = {
  aberta: "bg-pine/8 text-pine/80",
  fechada: "bg-honey/20 text-honey-deep",
  vencida: "bg-clay/15 text-clay",
  parcial: "bg-honey/20 text-honey-deep",
  paga: "bg-pine/8 text-pine/60",
  futura: "bg-pine/8 text-pine/60",
};

function chipStatus(f: Fatura) {
  const soLegado = (f.legado ?? 0) > 0 && (f.restanteReal ?? f.restante) <= 0 && f.restante > 0;
  return (
    <span className={`chip ${soLegado ? "bg-pine/8 text-pine/70" : CHIP_STATUS[f.status]}`}>
      {rotuloStatusFatura(f)}
    </span>
  );
}

/** Botão + discreto: área de toque de 44px, círculo pequeno translúcido. */
export function BotaoLancamentoRapido({
  rotulo,
  aoClicar,
  claro = false,
  tabIndex,
}: {
  rotulo: string;
  aoClicar: () => void;
  claro?: boolean;
  tabIndex?: number;
}) {
  return (
    <button
      type="button"
      aria-label={rotulo}
      tabIndex={tabIndex}
      title="Lançamento rápido"
      onClick={(e) => {
        e.stopPropagation();
        aoClicar();
      }}
      className="absolute right-1 top-1 z-20 flex h-11 w-11 items-center justify-center"
    >
      <span
        className={`flex h-7 w-7 items-center justify-center rounded-full text-lg font-medium ${
          claro ? "bg-cream/25 text-cream backdrop-blur-sm" : "bg-pine/[0.07] text-pine"
        }`}
      >
        +
      </span>
    </button>
  );
}

export function CartaoCompacto({
  cartao,
  aoAbrir,
  aoLancar,
  aoConfigurar,
  acoes,
}: {
  cartao: CartaoResumo;
  aoAbrir: () => void;
  aoLancar: () => void;
  aoConfigurar: () => void;
  acoes?: ReactNode;
}) {
  const principal = faturaPrincipal(cartao);
  const resumo = cartao.resumo;
  const pct = resumo?.usoLimitePct ?? null;
  const faltaReal = principal ? (principal.restanteReal ?? principal.restante) : 0;

  return (
    <div className="card relative p-4">
      <BotaoLancamentoRapido
        rotulo={`Lançar rápido no cartão ${cartao.name}`}
        aoClicar={aoLancar}
      />
      <button
        type="button"
        onClick={aoAbrir}
        aria-label={
          cartao.configurado
            ? `${cartao.name}: tocar para ver a fatura`
            : `${cartao.name}: tocar para configurar o cartão`
        }
        className="block w-full text-left"
      >
        <p className="pr-10 font-medium text-ink">{cartao.name}</p>
        <p className="text-xs text-sage">{cartao.institution || "Cartão de crédito"}</p>

        {!cartao.configurado ? (
          <p className="mt-3 text-sm text-ink/75">
            Informe o dia de fechamento e o dia de vencimento para ver a fatura e o limite
            disponível.
          </p>
        ) : (
          <>
            <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-sm text-sage">
                {principal ? `Fatura de ${nomeMes(principal.mesFatura).toLowerCase()}` : "Fatura"}
              </span>
              <span className="font-serif text-2xl text-ink">
                {principal ? <Money valor={principal.total} fluxo="neutro" semCor /> : "—"}
              </span>
              {principal && chipStatus(principal)}
            </div>
            <p className="mt-1 text-sm text-ink/80">
              {principal ? (
                <>
                  {faltaReal > 0 ? (
                    <>
                      Falta pagar <Money valor={faltaReal} fluxo="neutro" semCor /> ·{" "}
                    </>
                  ) : (
                    "Nada a pagar agora · "
                  )}
                  vence {formatDateBR(principal.vencimento)}
                </>
              ) : (
                "Nenhuma compra neste cartão ainda."
              )}
            </p>
            <p className="mt-2 text-sm text-ink/80">
              Limite disponível{" "}
              <strong className="tabular-nums">
                {resumo?.limiteDisponivel != null ? (
                  <Money valor={resumo.limiteDisponivel} fluxo="neutro" semCor />
                ) : (
                  "sem limite informado"
                )}
              </strong>
              {cartao.cardLimit != null && (
                <span className="text-sage">
                  {" "}
                  de <Money valor={cartao.cardLimit} fluxo="neutro" semCor />
                </span>
              )}
            </p>
            {pct !== null && (
              <div
                className="mt-2 h-1.5 overflow-hidden rounded-full bg-pine/10"
                role="progressbar"
                aria-valuenow={Math.round(pct)}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`Limite usado: ${Math.round(pct)} por cento`}
              >
                <div
                  className={`h-full rounded-full ${pct >= 80 ? "bg-clay" : "bg-honey-soft"}`}
                  style={{ width: `${Math.min(pct, 100)}%` }}
                />
              </div>
            )}
            <p className="mt-2 text-xs text-sage">
              Fecha todo dia {cartao.closingDay} · vence todo dia {cartao.dueDay} · toque para ver
              a fatura
            </p>
          </>
        )}
      </button>
      {!cartao.configurado && (
        <button type="button" onClick={aoConfigurar} className="btn-primary mt-3">
          Configurar cartão
        </button>
      )}
      {acoes}
    </div>
  );
}

export function FolhaFatura({
  cartao,
  contas,
  aoFechar,
  aoAtualizar,
  aoLancar,
}: {
  cartao: CartaoResumo;
  contas: ContaSimples[];
  aoFechar: () => void;
  aoAtualizar: () => void;
  /** Lançamento rápido já neste cartão (fecha a folha e abre o formulário). */
  aoLancar?: () => void;
}) {
  const principal = faturaPrincipal(cartao);
  const [aba, setAba] = useState<AbaFatura>(
    principal && principal.restante > 0 ? "a_pagar" : "todas"
  );
  const [mes, setMes] = useState<string>(principal?.mesFatura ?? "");
  const [erro, setErro] = useState("");
  const [pagandoFatura, setPagandoFatura] = useState<string | null>(null);
  const [estornando, setEstornando] = useState<ItemFatura | null>(null);
  const [detalheItem, setDetalheItem] = useState<{ item: ItemFatura; fatura: Fatura } | null>(null);
  const [editandoItem, setEditandoItem] = useState<ItemFatura | null>(null);

  function motivoEstornarItem(f: Fatura, item: ItemFatura): string | null {
    const jaEstornado = f.itens
      .filter((i) => i.tipo === "estorno" && i.estornoDeId === item.id)
      .reduce((soma, i) => soma + Math.abs(i.valor), 0);
    return item.tipo === "estorno"
      ? "Isso já é o estorno — o dinheiro já voltou para a fatura. Para desfazer, apague este estorno no Extrato."
      : item.legado
      ? "Este item é de importação antiga (antes do início do controle) e não entra na fatura de verdade — por isso não dá para estornar aqui."
      : item.valor - jaEstornado <= 0.001
      ? "Esta compra já foi estornada por completo — não há mais valor para devolver."
      : null;
  }

  function paraDetalhe(item: ItemFatura): LancamentoDetalheDados {
    return {
      id: item.id,
      description: item.descricao,
      amount: item.tipo === "estorno" ? Math.abs(item.valor) : -Math.abs(item.valor),
      date: item.data,
      type: item.tipo === "estorno" ? "estorno" : "expense",
      estornoOfId: item.estornoDeId,
      installmentNumber: item.parcela,
      installmentTotal: item.parcelaTotal,
      accountName: cartao.name,
      accountType: "CARTAO",
      categoryName: item.categoria,
      categoryIcon: item.categoriaIcone,
      legado: item.legado,
    };
  }

  const meses = [...cartao.faturas]
    .sort((a, b) => b.mesFatura.localeCompare(a.mesFatura))
    .map((f) => f.mesFatura);
  const visiveis = filtrarFaturas(cartao.faturas, aba, mes || null);

  return (
    <FolhaDetalhe
      eyebrow="Fatura do cartão"
      titulo={cartao.name}
      subtitulo={
        <>
          Fecha todo dia {cartao.closingDay} · vence todo dia {cartao.dueDay}
          {cartao.resumo?.limiteDisponivel != null && (
            <>
              {" "}· limite disponível{" "}
              <Money valor={cartao.resumo.limiteDisponivel} fluxo="neutro" semCor />
            </>
          )}
          {cartao.cardLimit != null && (
            <>
              {" "}de <Money valor={cartao.cardLimit} fluxo="neutro" semCor />
            </>
          )}
        </>
      }
      aoFechar={aoFechar}
    >
        {aoLancar && (
          <button type="button" className="btn-primary mb-4" onClick={aoLancar}>
            + Lançar neste cartão
          </button>
        )}

        <ErroBanner mensagem={erro} />

        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Filtrar faturas">
          {(
            [
              ["a_pagar", "A pagar"],
              ["pagos", "Pagos"],
              ["todas", "Todas"],
            ] as const
          ).map(([valor, rotulo]) => (
            <button
              key={valor}
              type="button"
              role="tab"
              aria-selected={aba === valor}
              onClick={() => setAba(valor)}
              className={`chip px-3 py-1.5 ${aba === valor ? "bg-pine text-cream" : "bg-pine/[0.06] text-ink/75"}`}
            >
              {rotulo}
            </button>
          ))}
          <select
            aria-label="Mês da fatura"
            value={mes}
            onChange={(e) => setMes(e.target.value)}
            className="input w-auto py-1.5"
          >
            <option value="">Todos os meses</option>
            {meses.map((m) => (
              <option key={m} value={m}>
                {nomeMes(m)}
              </option>
            ))}
          </select>
        </div>

        <div className="mt-4 space-y-4">
          {cartao.faturas.length === 0 && (
            <p className="card px-5 py-6 text-center text-sm text-sage">
              Nenhuma compra neste cartão ainda. As faturas aparecem aqui conforme você lança.
            </p>
          )}
          {cartao.faturas.length > 0 && visiveis.length === 0 && (
            <div className="card px-5 py-6 text-center text-sm text-sage">
              <p>Nenhuma fatura aqui neste filtro.</p>
              <button
                type="button"
                className="btn-ghost mt-3 text-sm"
                onClick={() => {
                  setAba("todas");
                  setMes("");
                }}
              >
                Ver todas as faturas
              </button>
            </div>
          )}

          {visiveis.map((f) => {
            const comp = composicaoFatura(f);
            const faltaReal = f.restanteReal ?? f.restante;
            const soLegado = (f.legado ?? 0) > 0 && faltaReal <= 0 && f.restante > 0;
            return (
              <section key={f.mesFatura} className="card overflow-hidden lg:grid lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]" aria-label={`Fatura de ${nomeMes(f.mesFatura)}`}>
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 lg:col-span-2">
                  <div>
                    <p className="font-medium text-ink">Fatura de {nomeMes(f.mesFatura).toLowerCase()}</p>
                    <p className="text-xs text-sage">
                      fecha {formatDateBR(f.fechamento)} · vence {formatDateBR(f.vencimento)}
                    </p>
                  </div>
                  {chipStatus(f)}
                </div>

                <ul className="divide-y divide-pine/8 border-t border-pine/8 lg:row-span-2 lg:border-r lg:border-pine/8">
                  {f.itens.map((item) => (
                    <li
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`Ver detalhe de ${item.descricao}`}
                      onClick={() => setDetalheItem({ item, fatura: f })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setDetalheItem({ item, fatura: f });
                        }
                      }}
                      className="grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 px-4 py-3 text-sm transition-colors hover:bg-pine/[0.03] active:bg-pine/[0.05]"
                    >
                      <div className="min-w-0">
                        <p className="break-normal font-medium leading-snug text-ink [hyphens:none]">
                          {item.descricao}
                        </p>
                        <p className="mt-0.5 text-xs leading-relaxed text-sage">
                          {formatDateBR(item.data)}
                        </p>
                        {(item.parcelaTotal != null && item.parcelaTotal > 1) || item.tipo === "estorno" || item.legado ? (
                          <p className="mt-1.5 flex flex-wrap gap-1.5">
                            {item.parcelaTotal != null && item.parcelaTotal > 1 && (
                              <span className="chip bg-pine/8 text-pine/70">
                                {item.parcela}/{item.parcelaTotal}
                              </span>
                            )}
                            {item.tipo === "estorno" && (
                              <span className="chip bg-pine/8 text-pine/80">Estorno — dinheiro de volta</span>
                            )}
                            {item.legado && (
                              <span className="chip bg-pine/8 text-pine/70">importado antigo</span>
                            )}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-0.5">
                        <span className="whitespace-nowrap text-right font-semibold tabular-nums">
                          <Money
                            valor={Math.abs(item.valor)}
                            fluxo={item.tipo === "estorno" ? "entrada" : "neutro"}
                            semCor={item.tipo !== "estorno"}
                          />
                        </span>
                      {(() => {
                        const semAcao = motivoEstornarItem(f, item);
                        return (
                          <button
                            type="button"
                            aria-label={`Estornar ${item.descricao}`}
                            title="Estornar"
                            className="flex h-9 w-9 items-center justify-center rounded-full text-sage transition-colors hover:bg-pine/6 hover:text-pine"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (semAcao) return avisarSemAcao(semAcao);
                              setEstornando(item);
                              setPagandoFatura(null);
                              setErro("");
                            }}
                            onKeyDown={(e) => e.stopPropagation()}
                          >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5A5.5 5.5 0 0 1 20 14.5 5.5 5.5 0 0 1 14.5 20H11" /></svg>
                          </button>
                        );
                        })()}
                      </div>
                    </li>
                  ))}
                  {f.itens.length === 0 && (
                    <li className="px-4 py-3 text-sm text-sage">Sem compras nesta fatura.</li>
                  )}
                </ul>

                {estornando && f.itens.some((i) => i.id === estornando.id) && (
                  <FolhaDetalhe
                    tamanho="media"
                    eyebrow="Estorno"
                    titulo="Estornar compra"
                    subtitulo={estornando.descricao}
                    aoFechar={() => setEstornando(null)}
                  >
                  <EstornoForm
                    item={estornando}
                    fatura={f}
                    aoSalvar={() => {
                      setEstornando(null);
                      aoAtualizar();
                    }}
                    aoCancelar={() => setEstornando(null)}
                    aoErrar={setErro}
                  />
                  </FolhaDetalhe>
                )}

                {/* Composição: compras − estornos = total; já pago + falta = total. */}
                <dl className="space-y-1 border-t border-pine/8 bg-pine/[0.03] px-4 py-3 text-sm lg:self-start">
                  <div className="flex justify-between gap-3">
                    <dt className="text-sage">Compras</dt>
                    <dd><Money valor={comp.comprasCents / 100} fluxo="neutro" semCor /></dd>
                  </div>
                  {comp.estornosCents > 0 && (
                    <div className="flex justify-between gap-3">
                      <dt className="text-sage">Estornos (dinheiro de volta)</dt>
                      <dd>− <Money valor={comp.estornosCents / 100} fluxo="neutro" semCor /></dd>
                    </div>
                  )}
                  <div className="flex justify-between gap-3 font-semibold text-ink">
                    <dt>Total da fatura</dt>
                    <dd><Money valor={comp.totalCents / 100} fluxo="neutro" semCor /></dd>
                  </div>
                  {comp.pagoCents > 0 && (
                    <div className="flex justify-between gap-3">
                      <dt className="text-sage">Já pago</dt>
                      <dd><Money valor={comp.pagoCents / 100} fluxo="neutro" semCor /></dd>
                    </div>
                  )}
                  {comp.creditoCents > 0 && (
                    <div className="flex justify-between gap-3">
                      <dt className="text-sage">Crédito a favor (abate a próxima)</dt>
                      <dd><Money valor={comp.creditoCents / 100} fluxo="entrada" /></dd>
                    </div>
                  )}
                  <div className="flex justify-between gap-3 font-semibold text-ink">
                    <dt>Falta pagar</dt>
                    <dd><Money valor={comp.restanteCents / 100} fluxo="neutro" semCor /></dd>
                  </div>
                  {(f.legado ?? 0) > 0 && (
                    <p className="pt-1 text-xs text-sage">
                      <Money valor={f.legado ?? 0} fluxo="neutro" semCor /> desta fatura é de
                      importação antiga (lançamento futuro ou de antes do início do controle).
                      Não conta como vencida e some ao restaurar o backup de novo.
                    </p>
                  )}
                </dl>

                <div className="flex flex-wrap justify-end gap-2 border-t border-pine/8 px-4 py-3 lg:self-end">
                  <a
                    href={`/api/extrato/exportar?formato=pdf&escopo=fatura&contaId=${cartao.id}&mesFatura=${f.mesFatura}`}
                    className="btn-ghost text-sm"
                  >
                    PDF da fatura
                  </a>
                  {faltaReal > 0 ? (
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => {
                        setPagandoFatura(pagandoFatura === f.mesFatura ? null : f.mesFatura);
                        setEstornando(null);
                        setErro("");
                      }}
                    >
                      {pagandoFatura === f.mesFatura ? "Cancelar" : "Pagar fatura"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn-ghost text-sm"
                      onClick={() =>
                        avisarSemAcao(
                          soLegado
                            ? "Nada a pagar: o que resta nesta fatura é só importado antigo, de antes do início do controle."
                            : f.total > 0
                            ? "Esta fatura já está paga — não há nada para pagar aqui."
                            : "Esta fatura não tem compras — não há nada para pagar aqui."
                        )
                      }
                    >
                      Fatura já paga
                    </button>
                  )}
                </div>

                {pagandoFatura === f.mesFatura && (
                  <FolhaDetalhe
                    tamanho="media"
                    eyebrow="Fatura do cartão"
                    titulo={`Pagar fatura de ${nomeMes(f.mesFatura).toLowerCase()}`}
                    subtitulo={cartao.name}
                    aoFechar={() => setPagandoFatura(null)}
                  >
                  <PagarFaturaForm
                    cartao={cartao}
                    fatura={{ ...f, restante: faltaReal }}
                    contas={contas.filter((c) => c.type !== "CARTAO")}
                    aoSalvar={() => {
                      setPagandoFatura(null);
                      aoAtualizar();
                    }}
                    aoCancelar={() => setPagandoFatura(null)}
                    aoErrar={setErro}
                  />
                  </FolhaDetalhe>
                )}
              </section>
            );
          })}
        </div>
      {detalheItem && (
        <FolhaLancamento
          lancamento={paraDetalhe(detalheItem.item)}
          aoFechar={() => setDetalheItem(null)}
          aoEditar={() => setEditandoItem(detalheItem.item)}
          aoEstornar={
            motivoEstornarItem(detalheItem.fatura, detalheItem.item)
              ? undefined
              : () => {
                  setEstornando(detalheItem.item);
                  setPagandoFatura(null);
                  setErro("");
                }
          }
          motivoEstornar={motivoEstornarItem(detalheItem.fatura, detalheItem.item) ?? undefined}
          motivoApagar={
            detalheItem.item.legado
              ? "Este item é de importação antiga (antes do início do controle) e não entra na fatura de verdade. Ele some ao restaurar o backup de novo."
              : undefined
          }
          aoApagar={
            detalheItem.item.legado
              ? undefined
              : async () => {
                  const exclusaoId = await apagarLancamento(paraDetalhe(detalheItem.item));
                  if (exclusaoId !== null) aoAtualizar();
                  return exclusaoId;
                }
          }
        />
      )}
      {editandoItem && (
        <EditarLancamentoFolha
          lancamento={{ ...paraDetalhe(editandoItem), accountId: cartao.id }}
          aoFechar={() => setEditandoItem(null)}
          aoSalvar={aoAtualizar}
        />
      )}
    </FolhaDetalhe>
  );
}
