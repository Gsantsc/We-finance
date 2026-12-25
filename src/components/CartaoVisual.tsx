"use client";

import { useRef, useState } from "react";
import CampoMoeda from "./CampoMoeda";
import Link from "next/link";
import { postJson, mensagemDeErro } from "@/lib/http";
import { dataDeHojeSP, lerValorBR } from "@/lib/rules";
import { formatDateBR } from "@/lib/formato";
import Money from "./Money";
import ErroBanner from "./ErroBanner";
import OpcoesContasAgrupadas from "./OpcoesContas";
import { avisarSemAcao } from "./AvisoSemAcao";
import { BotaoPreviaPdf } from "./PreviaPdf";

export type ItemFatura = {
  id: string;
  descricao: string;
  data: string;
  valor: number;
  tipo: "compra" | "estorno";
  parcela?: number | null;
  parcelaTotal?: number | null;
  estornoDeId?: string | null;
  categoria?: string | null;
  categoriaIcone?: string | null;
  /** Legado importado futuro/pré-D0: some ao restaurar o backup de novo. */
  legado?: boolean;
};

export type Fatura = {
  mesFatura: string;
  fechamento: string;
  vencimento: string;
  total: number;
  pago: number;
  restante: number;
  /** Parte do total que é legado importado aguardando limpeza do restore. */
  legado?: number;
  /** Restante sem o legado: decide vencida/alerta do sino. */
  restanteReal?: number;
  status: "aberta" | "fechada" | "vencida" | "parcial" | "paga" | "futura";
  itens: ItemFatura[];
};

export type CartaoResumo = {
  id: string;
  name: string;
  institution?: string | null;
  cardLimit?: number | null;
  closingDay?: number | null;
  dueDay?: number | null;
  configurado: boolean;
  resumo: {
    devido: number;
    limiteDisponivel: number | null;
    usoLimitePct: number | null;
    faturaAberta: Fatura | null;
    faturaAPagar: Fatura | null;
    futuras: number;
  } | null;
  faturas: Fatura[];
};

type ContaSimples = { id: string; name: string; type: string };

const ROTULO_STATUS: Record<Fatura["status"], string> = {
  aberta: "Aberta — ainda dá pra comprar nela",
  fechada: "Fechada — pronta pra pagar",
  vencida: "Vencida — pague o quanto antes",
  parcial: "Parcialmente paga",
  paga: "Paga",
  futura: "Futura",
};

const CHIP_STATUS: Record<Fatura["status"], string> = {
  aberta: "bg-pine/8 text-pine/80",
  fechada: "bg-honey/20 text-honey-deep",
  vencida: "bg-clay/15 text-clay",
  parcial: "bg-honey/20 text-honey-deep",
  paga: "bg-pine/8 text-pine/60",
  futura: "bg-pine/8 text-pine/60",
};

function nomeMes(mesFatura: string): string {
  const [ano, mes] = mesFatura.split("-").map(Number);
  const nome = new Date(Date.UTC(ano, mes - 1, 1)).toLocaleDateString("pt-BR", {
    month: "long",
    timeZone: "UTC",
  });
  return `${nome} de ${ano}`;
}

// Cartao visual (1.2.0), como no Meu Controle: a frente mostra limite
// disponivel e a fatura do mes; tocar vira e mostra fechamento,
// vencimento e o que vem depois. O botao "Ver detalhes" faz o mesmo
// para quem navega por teclado/leitor de tela - o aviso nunca depende
// so da cor (o texto diz "limite quase no fim").
export default function CartaoVisual({
  cartao,
  contas = [],
  variante = "contas",
  aoAtualizar,
  aoConfigurar,
}: {
  cartao: CartaoResumo;
  contas?: ContaSimples[];
  variante?: "inicio" | "contas";
  aoAtualizar?: () => void;
  aoConfigurar?: () => void;
}) {
  const [virado, setVirado] = useState(false);
  const [hover, setHover] = useState(false);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mostrandoVerso = virado || hover;
  const [erro, setErro] = useState("");
  const [pagandoFatura, setPagandoFatura] = useState<string | null>(null);
  const [estornando, setEstornando] = useState<ItemFatura | null>(null);
  const [filtroFatura, setFiltroFatura] = useState<"a_pagar"|"pagos"|"todas">("a_pagar");
  const [mesSel, setMesSel] = useState<string>("");

  const resumo = cartao.resumo;
  const faturaAtual = resumo?.faturaAberta ?? resumo?.faturaAPagar ?? null;
  const pct = resumo?.usoLimitePct ?? null;
  const limiteQuaseNoFim = pct !== null && pct >= 80;

  if (!cartao.configurado) {
    return (
      <div className="card p-5">
        <p className="font-medium text-ink">{cartao.name}</p>
        <p className="mt-1 text-sm text-ink/70">
          Para ver a fatura e o limite disponível, informe o dia de fechamento e o dia de
          vencimento deste cartão.
        </p>
        {aoConfigurar ? (
          <button onClick={aoConfigurar} className="btn-primary mt-3">
            Configurar cartão
          </button>
        ) : (
          <Link href="/contas#cartoes" className="btn-primary mt-3 inline-flex">
            Configurar cartão
          </Link>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <ErroBanner mensagem={erro} />

      {/* O cartao em si: tocar/clicar vira. */}
      <div className="[perspective:1200px]" onMouseEnter={(e) => { if (e.buttons === 0 && window.matchMedia("(hover: hover) and (pointer: fine)").matches) hoverTimer.current = setTimeout(() => setHover(true), 140); }} onMouseLeave={() => { if (hoverTimer.current) clearTimeout(hoverTimer.current); setHover(false); }}>
        <button
          type="button"
          onClick={() => setVirado((v) => !v)}
          aria-expanded={mostrandoVerso}
          aria-label={`${cartao.name}. ${mostrandoVerso ? "Mostrando o verso do cartão" : "Toque para ver fechamento e vencimento"}`}
          className="relative block w-full text-left [transform-style:preserve-3d] transition-transform duration-500 motion-reduce:transition-none"
          style={{ transform: mostrandoVerso ? "rotateY(180deg)" : "rotateY(0deg)" }}
        >
          {/* Frente */}
          <div className={`relative min-h-[248px] overflow-hidden rounded-2xl bg-pine p-4 text-cream shadow-hero [backface-visibility:hidden] ${mostrandoVerso ? "pointer-events-none" : ""}`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-serif text-lg leading-tight">{cartao.name}</p>
                <p className="text-xs text-cream/60">
                  {cartao.institution || "Cartão de crédito"}
                </p>
              </div>
              <span className="chip bg-cream/10 text-cream/80">toque para virar</span>
            </div>

            <p className="mt-3 text-xs uppercase tracking-wide text-cream/60">Limite disponível</p>
            <p className="text-[28px] leading-tight font-semibold tabular-nums">
              {resumo?.limiteDisponivel != null ? (
                <Money valor={resumo.limiteDisponivel} fluxo="neutro" semCor />
              ) : (
                "sem limite informado"
              )}
            </p>

            {pct !== null && (
              <div className="mt-3">
                <div
                  className="h-2 overflow-hidden rounded-full bg-cream/15"
                  role="progressbar"
                  aria-valuenow={Math.round(pct)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`Limite usado: ${Math.round(pct)} por cento`}
                >
                  <div
                    className={`h-full rounded-full ${limiteQuaseNoFim ? "bg-clay" : "bg-honey-soft"}`}
                    style={{ width: `${Math.min(pct, 100)}%` }}
                  />
                </div>
                <p className="mt-1 text-xs text-cream/70">
                  {Math.round(pct)}% do limite usado
                  {limiteQuaseNoFim ? " — limite quase no fim" : ""}
                  {cartao.cardLimit != null && (
                    <>
                      {" "}de <Money valor={cartao.cardLimit} fluxo="neutro" semCor />
                    </>
                  )}
                </p>
              </div>
            )}

            <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-sm">
              <span>
                Fatura atual:{" "}
                <strong className="tabular-nums">
                  {faturaAtual ? <Money valor={faturaAtual.total} fluxo="neutro" semCor /> : "—"}
                </strong>
              </span>
              {faturaAtual && (
                <span className="text-cream/70">vence {formatDateBR(faturaAtual.vencimento)}</span>
              )}
            </div>
          </div>

          {/* Verso */}
          <div
            className={`absolute inset-0 flex flex-col overflow-hidden rounded-2xl bg-pine-deep p-4 text-cream shadow-hero [backface-visibility:hidden] [transform:rotateY(180deg)] ${mostrandoVerso ? "" : "pointer-events-none"}`}
            aria-hidden={!mostrandoVerso}
          >
            <p className="truncate font-serif text-lg leading-tight">{cartao.name}</p>
            <dl className="mt-3 space-y-1.5 text-sm leading-5">
              <div className="flex justify-between gap-3">
                <dt className="text-cream/60">Fecha todo dia</dt>
                <dd className="font-medium">{cartao.closingDay}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-cream/60">Vence todo dia</dt>
                <dd className="font-medium">{cartao.dueDay}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-cream/60">A pagar agora</dt>
                <dd className="font-medium tabular-nums">
                  {resumo?.faturaAPagar ? (
                    <Money valor={resumo.faturaAPagar.restante} fluxo="neutro" semCor />
                  ) : (
                    "nada vencendo"
                  )}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-cream/60">Faturas futuras</dt>
                <dd className="font-medium tabular-nums">
                  <Money valor={resumo?.futuras ?? 0} fluxo="neutro" semCor />
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-cream/60">Total devido</dt>
                <dd className="font-medium tabular-nums">
                  <Money valor={resumo?.devido ?? 0} fluxo="neutro" semCor />
                </dd>
              </div>
            </dl>
            <p className="mt-auto pt-3 text-xs text-cream/60">Toque para voltar</p>
          </div>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => { setVirado((v) => !v); setHover(false); }}
          aria-expanded={mostrandoVerso}
          className="btn-ghost text-sm"
        >
          {mostrandoVerso ? "Ver a frente do cartão" : "Ver detalhes do cartão"}
        </button>
        {variante === "inicio" && (
          <Link href="/contas#cartoes" className="link-honey text-sm">
            Ver faturas e pagar
          </Link>
        )}
      </div>

      {variante === "contas" && (
        <div className="space-y-3">
          {cartao.faturas.length === 0 && (
            <p className="card px-5 py-6 text-center text-sm text-sage">
              Nenhuma compra neste cartão ainda. As faturas aparecem aqui conforme você lança.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Filtrar faturas">
            {([["a_pagar","A pagar"],["pagos","Pagos"],["todas","Todas"]] as const).map(([v,r])=>(
              <button key={v} role="tab" aria-selected={filtroFatura===v} onClick={()=>setFiltroFatura(v)} className={`chip px-3 py-1.5 ${filtroFatura===v?"bg-pine text-cream":"bg-pine/[0.06] text-ink/75"}`}>{r}</button>))}
            <select aria-label="Mês da fatura" value={mesSel} onChange={e=>setMesSel(e.target.value)} className="input w-auto py-1.5">
              <option value="">Todos os meses</option>
              {cartao.faturas.map(f=><option key={f.mesFatura} value={f.mesFatura}>{nomeMes(f.mesFatura)}</option>)}
            </select>
          </div>
          {cartao.faturas.filter(f=>(!mesSel||f.mesFatura===mesSel)&&(filtroFatura==="todas"||(filtroFatura==="pagos"?f.status==="paga":f.restante>0))).map((f) => (
            <div key={f.mesFatura} className="card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <div>
                  <p className="font-medium capitalize text-ink">Fatura de {nomeMes(f.mesFatura)}</p>
                  <p className="text-xs text-sage">
                    fecha {formatDateBR(f.fechamento)} · vence {formatDateBR(f.vencimento)}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className={`chip ${CHIP_STATUS[f.status]}`}>{ROTULO_STATUS[f.status]}</span>
                  <span className="font-semibold tabular-nums">
                    <Money valor={f.total} fluxo="neutro" semCor />
                  </span>
                </div>
              </div>

              <ul className="divide-y divide-pine/8 border-t border-pine/8">
                {f.itens.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5 text-sm">
                    <span className="text-sage">{formatDateBR(item.data)}</span>
                    <span className="min-w-0 flex-1">
                      {item.descricao}
                      {item.parcelaTotal && item.parcelaTotal > 1 && (
                        <span className="ml-2 chip bg-pine/8 text-pine/70">
                          {item.parcela}/{item.parcelaTotal}
                        </span>
                      )}
                      {item.tipo === "estorno" && (
                        <span className="ml-2 chip bg-pine/8 text-pine/80">
                          Estorno — dinheiro de volta
                        </span>
                      )}
                    </span>
                    <span className={`font-medium tabular-nums ${item.tipo === "estorno" ? "text-pine-600" : ""}`}>
                      <Money valor={item.tipo === "estorno" ? Math.abs(item.valor) : item.valor} fluxo={item.tipo === "estorno" ? "entrada" : "neutro"} semCor={item.tipo !== "estorno"} />
                    </span>
                    {item.tipo === "estorno" ? (
                      <button
                        type="button"
                        onClick={() =>
                          avisarSemAcao(
                            "Isso já é o estorno — o dinheiro já voltou para a fatura. Para desfazer, apague este estorno no Extrato."
                          )
                        }
                        className="btn-ghost text-xs"
                      >
                        Estornar
                      </button>
                    ) : (() => {
                      const jaEstornado = f.itens
                        .filter((i) => i.tipo === "estorno" && i.estornoDeId === item.id)
                        .reduce((soma, i) => soma + Math.abs(i.valor), 0);
                      const faltaEstornar = item.valor - jaEstornado;
                      return faltaEstornar <= 0.001 ? (
                        <button
                          type="button"
                          onClick={() =>
                            avisarSemAcao(
                              "Esta compra já foi estornada por completo — não há mais valor para devolver."
                            )
                          }
                          className="btn-ghost text-xs"
                        >
                          Estornar
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEstornando(item);
                            setPagandoFatura(null);
                            setErro("");
                          }}
                          className="btn-ghost text-xs"
                        >
                          Estornar
                        </button>
                      );
                    })()}
                  </li>
                ))}
                {f.itens.length === 0 && (
                  <li className="px-5 py-3 text-sm text-sage">Sem compras nesta fatura.</li>
                )}
              </ul>

              {estornando && f.itens.some((i) => i.id === estornando.id) && (
                <EstornoForm
                  item={estornando}
                  fatura={f}
                  aoSalvar={() => {
                    setEstornando(null);
                    aoAtualizar?.();
                  }}
                  aoCancelar={() => setEstornando(null)}
                  aoErrar={setErro}
                />
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-pine/8 px-5 py-3 text-sm">
                <span className="text-sage">
                  {f.pago > 0 && (
                    <>
                      Já pago <Money valor={f.pago} fluxo="neutro" semCor /> ·{" "}
                    </>
                  )}
                  Falta pagar{" "}
                  <strong className="tabular-nums text-ink">
                    <Money valor={f.restante} fluxo="neutro" semCor />
                  </strong>
                </span>
                <span className="flex flex-wrap gap-2">
                  <BotaoPreviaPdf
                    href={`/api/extrato/exportar?formato=pdf&escopo=fatura&contaId=${cartao.id}&mesFatura=${f.mesFatura}`}
                    className="btn-ghost text-sm"
                    titulo={`Fatura — ${cartao.name} · ${f.mesFatura}`}
                  >
                    PDF da fatura
                  </BotaoPreviaPdf>
                  {f.restante > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setPagandoFatura(pagandoFatura === f.mesFatura ? null : f.mesFatura);
                        setEstornando(null);
                        setErro("");
                      }}
                      className="btn-primary"
                    >
                      {pagandoFatura === f.mesFatura ? "Cancelar" : "Pagar fatura"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        avisarSemAcao(
                          f.total > 0
                            ? "Esta fatura já está paga — não há nada para pagar aqui."
                            : "Esta fatura não tem compras — não há nada para pagar aqui."
                        )
                      }
                      className="btn-ghost text-sm"
                    >
                      Fatura já paga
                    </button>
                  )}
                </span>
              </div>

              {pagandoFatura === f.mesFatura && (
                <PagarFaturaForm
                  cartao={cartao}
                  fatura={f}
                  contas={contas}
                  aoSalvar={() => {
                    setPagandoFatura(null);
                    aoAtualizar?.();
                  }}
                  aoCancelar={() => setPagandoFatura(null)}
                  aoErrar={setErro}
                />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function PagarFaturaForm({
  cartao,
  fatura,
  contas,
  aoSalvar,
  aoCancelar,
}: {
  cartao: CartaoResumo;
  fatura: Fatura;
  contas: ContaSimples[];
  aoSalvar: () => void;
  aoCancelar: () => void;
  /** Legado: o erro agora mora dentro do formulario (Pacote 1). */
  aoErrar?: (m: string) => void;
}) {
  const origens = contas.filter((c) => c.id !== cartao.id);
  const [deContaId, setDeContaId] = useState(origens[0]?.id ?? "");
  const [valor, setValor] = useState(String(fatura.restante));
  const [data, setData] = useState(dataDeHojeSP());
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (salvando) return;
    const v = lerValorBR(valor);
    if (v == null || v <= 0) {
      setErro("Informe o valor do pagamento.");
      return;
    }
    if (!deContaId) {
      setErro("Escolha de qual conta sai o pagamento.");
      return;
    }
    setErro("");
    setSalvando(true);
    try {
      await postJson("/api/cartoes", {
        accountId: cartao.id,
        fromAccountId: deContaId,
        faturaMonth: fatura.mesFatura,
        amount: v,
        date: data,
      });
      aoSalvar();
    } catch (err) {
      setErro(mensagemDeErro(err));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-3 border-t border-pine/8 bg-pine/[0.03] px-5 py-4 sm:grid-cols-3">
      {erro && (
        <div className="sm:col-span-3">
          <ErroBanner
            mensagem={erro}
            aoTentarDeNovo={() =>
              handleSubmit({ preventDefault: () => {} } as React.FormEvent)
            }
          />
        </div>
      )}
      <label className="text-sm">
        <span className="mb-1 block text-sage">Pagar com</span>
        <select value={deContaId} onChange={(e) => setDeContaId(e.target.value)} className="input w-full">
          <option value="">Escolha a conta</option>
          <OpcoesContasAgrupadas contas={origens} />
        </select>
      </label>
      <label className="text-sm">
        <span className="mb-1 block text-sage">Valor (pode ser parte da fatura)</span>
        <CampoMoeda valor={valor} aoMudar={setValor} className="input w-full" />
      </label>
      <label className="text-sm">
        <span className="mb-1 block text-sage">Data do pagamento</span>
        <input type="date" value={data} onChange={(e) => setData(e.target.value)} className="input w-full" />
      </label>
      <div className="flex gap-2 sm:col-span-3">
        <button type="submit" disabled={salvando} className="btn-primary disabled:opacity-60">
          {salvando ? "Pagando…" : "Confirmar pagamento"}
        </button>
        <button type="button" onClick={aoCancelar} className="btn-ghost">
          Cancelar
        </button>
      </div>
      <p className="text-xs text-sage sm:col-span-3">
        Pagar a fatura só move o dinheiro da conta para o cartão — as compras já contaram como
        gasto no mês em que foram feitas.
      </p>
    </form>
  );
}

export function EstornoForm({
  item,
  fatura,
  aoSalvar,
  aoCancelar,
}: {
  item: ItemFatura;
  fatura: Fatura;
  aoSalvar: () => void;
  aoCancelar: () => void;
  /** Legado: o erro agora mora dentro do formulario (Pacote 1). */
  aoErrar?: (m: string) => void;
}) {
  const jaEstornado = fatura.itens
    .filter((i) => i.tipo === "estorno" && i.estornoDeId === item.id)
    .reduce((s, i) => s + Math.abs(i.valor), 0);
  const maximo = Math.max(item.valor - jaEstornado, 0);
  const [valor, setValor] = useState(String(maximo));
  const [data, setData] = useState(dataDeHojeSP());
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (salvando) return;
    const v = lerValorBR(valor);
    if (v == null || v <= 0) {
      setErro("Informe o valor que o banco devolveu.");
      return;
    }
    if (v > maximo + 0.001) {
      setErro("O estorno não pode passar do valor que falta estornar desta compra.");
      return;
    }
    setErro("");
    setSalvando(true);
    try {
      await postJson("/api/estornos", {
        transactionId: item.id,
        amount: v,
        date: data,
      });
      aoSalvar();
    } catch (err) {
      setErro(mensagemDeErro(err));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-3 border-t border-pine/8 bg-pine/[0.03] px-5 py-4 sm:grid-cols-3">
      {erro && (
        <div className="sm:col-span-3">
          <ErroBanner
            mensagem={erro}
            aoTentarDeNovo={() =>
              handleSubmit({ preventDefault: () => {} } as React.FormEvent)
            }
          />
        </div>
      )}
      <p className="text-sm text-ink sm:col-span-3">
        Estornar <strong>{item.descricao}</strong> — o banco devolveu o dinheiro (compra
        cancelada, por exemplo). O valor sai da fatura e não conta como receita.
        {jaEstornado > 0 && (
          <>
            {" "}Já foram estornados <Money valor={jaEstornado} fluxo="neutro" semCor /> desta compra.
          </>
        )}
      </p>
      <label className="text-sm">
        <span className="mb-1 block text-sage">Valor devolvido</span>
        <CampoMoeda valor={valor} aoMudar={setValor} className="input w-full" />
      </label>
      <label className="text-sm">
        <span className="mb-1 block text-sage">Data do estorno</span>
        <input type="date" value={data} onChange={(e) => setData(e.target.value)} className="input w-full" />
      </label>
      <div className="flex items-end gap-2">
        <button type="submit" disabled={salvando} className="btn-primary disabled:opacity-60">
          {salvando ? "Registrando…" : "Confirmar estorno"}
        </button>
        <button type="button" onClick={aoCancelar} className="btn-ghost">
          Cancelar
        </button>
      </div>
    </form>
  );
}
