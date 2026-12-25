"use client";

// Cards de cartao interativos no Inicio (espelho Meu Controle):
// carrossel que desliza de lado (snap, um cartao por vez no celular,
// espiando o proximo), card menor que vira (flip): frente fatura/limite,
// verso fechamento/vencimento/composicao/acoes. Hover no desktop,
// toque no celular; Ver fatura abre a folha e o + abre o lancamento
// ja neste cartao. Os numeros da frente vem do payload leve do
// dashboard; a folha busca o cartao completo (itens) so ao tocar.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Money from "@/components/Money";
import ErroBanner from "@/components/ErroBanner";
import FolhaDetalhe from "@/components/FolhaDetalhe";
import LancamentoForm from "@/components/LancamentoForm";
import { BotaoLancamentoRapido, FolhaFatura } from "@/components/ContasCartoes";
import type { CartaoResumo, Fatura } from "@/components/CartaoVisual";
import { faturaPrincipal } from "@/lib/contasCartoes";
import { formatDateBR, nomesMeses } from "@/lib/formato";
import { getJson, mensagemDeErro } from "@/lib/http";

export type CartaoLeveInicio = {
  id: string;
  name: string;
  institution?: string | null;
  cardLimit?: number | null;
  closingDay?: number | null;
  dueDay?: number | null;
  configurado: boolean;
  resumo: {
    devido?: number;
    limiteDisponivel?: number | null;
    usoLimitePct?: number | null;
    faturaAberta: (Omit<Fatura, "itens"> & { itens?: Fatura["itens"] }) | null;
    faturaAPagar: (Omit<Fatura, "itens"> & { itens?: Fatura["itens"] }) | null;
    futuras?: number;
  } | null;
  faturas?: (Omit<Fatura, "itens"> & { itens?: Fatura["itens"] })[];
};

type ContaSimples = { id: string; name: string; type: string };

function nomeMes(mesFatura: string): string {
  const [ano, mes] = mesFatura.split("-").map(Number);
  return `${nomesMeses[mes - 1] ?? mes} de ${ano}`;
}

function CartaoFrente({
  cartao,
  aoAbrir,
  aoLancar,
}: {
  cartao: CartaoLeveInicio;
  aoAbrir: () => void;
  aoLancar: () => void;
}) {
  const [virado, setVirado] = useState(false);
  const [hover, setHover] = useState(false);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mostrandoVerso = virado || hover;
  const aPagar = cartao.resumo?.faturaAPagar;
  const principal =
    aPagar && (aPagar.restanteReal ?? aPagar.restante) > 0
      ? aPagar
      : (cartao.resumo?.faturaAberta ??
        faturaPrincipal(cartao as unknown as CartaoResumo));
  const resumo = cartao.resumo;
  const pct = resumo?.usoLimitePct ?? null;
  const faltaReal = principal ? (principal.restanteReal ?? principal.restante) : 0;
  const podeHover = () =>
    typeof window !== "undefined" &&
    window.matchMedia("(hover: hover) and (pointer: fine)").matches;

  return (
    <div
      className="relative h-[208px] [perspective:1200px]"
      onMouseEnter={(e) => {
        // Hover com intencao: so vira se o mouse ficar sobre o card
        // (passar de raspao ou arrastando o carrossel nao vira).
        if (!podeHover() || e.buttons !== 0) return;
        hoverTimer.current = setTimeout(() => setHover(true), 140);
      }}
      onMouseLeave={() => {
        if (hoverTimer.current) clearTimeout(hoverTimer.current);
        setHover(false);
      }}
    >
      <div
        className="relative h-full transition-transform duration-500 [transform-style:preserve-3d] motion-reduce:transition-none"
        style={{ transform: mostrandoVerso ? "rotateY(180deg)" : "rotateY(0deg)" }}
      >
        {/* Frente: fatura + limite, compacta */}
        <div
          aria-hidden={mostrandoVerso}
          className={`absolute inset-0 overflow-hidden rounded-3xl bg-gradient-to-br from-pine to-pine-deep p-3.5 text-cream shadow-card [backface-visibility:hidden] ${mostrandoVerso ? "pointer-events-none" : ""}`}
        >
          {!mostrandoVerso && (
            <BotaoLancamentoRapido
              claro
              rotulo={`Lançar rápido no cartão ${cartao.name}`}
              aoClicar={aoLancar}
            />
          )}
          <button
            type="button"
            tabIndex={mostrandoVerso ? -1 : 0}
            onClick={() => cartao.configurado ? setVirado(true) : aoAbrir()}
            aria-expanded={mostrandoVerso}
            aria-label={
              cartao.configurado
                ? `${cartao.name}: virar cartão para ver fechamento, vencimento e ações`
                : `${cartao.name}: tocar para configurar o cartão`
            }
            className="flex h-full w-full flex-col text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-honey-soft"
          >
            <p className="truncate pr-10 font-medium leading-5">{cartao.name}</p>
            <p className="truncate text-xs leading-4 text-cream/65">{cartao.institution || "Cartão de crédito"}</p>
            {!cartao.configurado ? (
              <p className="mt-3 text-sm leading-5 text-cream/85">
                Informe fechamento e vencimento para ver fatura e limite. Toque para configurar.
              </p>
            ) : (
              <>
                <p className="mt-2 truncate text-[11px] uppercase leading-4 tracking-[0.14em] text-cream/60">
                  {principal ? `Fatura de ${nomeMes(principal.mesFatura).toLowerCase()}` : "Fatura"}
                </p>
                <p className="truncate font-serif text-[26px] leading-8">
                  {principal ? <Money valor={principal.total} fluxo="neutro" semCor /> : "—"}
                </p>
                <p className="truncate text-[13px] leading-[18px] text-cream/85">
                  {principal ? (
                    faltaReal > 0 ? (
                      <>Falta pagar <Money valor={faltaReal} fluxo="neutro" semCor /> · vence {formatDateBR(principal.vencimento)}</>
                    ) : (
                      <>Nada a pagar agora · fecha {formatDateBR(principal.fechamento)}</>
                    )
                  ) : "Nenhuma compra neste cartão ainda."}
                </p>
                <p className="mt-2 flex flex-nowrap items-baseline justify-between gap-2 text-[12.5px] leading-[18px]">
                  <span className="shrink-0 text-cream/70">Limite disponível</span>
                  <strong className="whitespace-nowrap tabular-nums">
                    {resumo?.limiteDisponivel != null ? <Money valor={resumo.limiteDisponivel} fluxo="neutro" semCor /> : "sem limite"}
                    {cartao.cardLimit != null && <span className="font-normal text-cream/60"> de <Money valor={cartao.cardLimit} fluxo="neutro" semCor /></span>}
                  </strong>
                </p>
                {pct !== null && (
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-cream/20" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={`Limite usado: ${Math.round(pct)} por cento`}>
                    <div className={`h-full rounded-full ${pct >= 80 ? "bg-clay" : "bg-honey-soft"}`} style={{ width: `${Math.min(pct, 100)}%` }} />
                  </div>
                )}
                <p className="mt-auto pt-1.5 text-right text-xs font-semibold leading-4 text-honey-soft">Virar cartão ↻</p>
              </>
            )}
          </button>
        </div>

        {/* Verso: fechamento/vencimento, composição e ações */}
        <div
          aria-hidden={!mostrandoVerso}
          className={`absolute inset-0 flex flex-col overflow-hidden rounded-3xl bg-pine-deep p-3.5 text-cream shadow-card [backface-visibility:hidden] [transform:rotateY(180deg)] ${mostrandoVerso ? "" : "pointer-events-none"}`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate font-medium leading-5">{cartao.name}</p>
              <p className="truncate text-xs leading-4 text-cream/65">
                Fecha dia {cartao.closingDay ?? "—"} · vence dia {cartao.dueDay ?? "—"}
              </p>
            </div>
            <button type="button" tabIndex={mostrandoVerso ? 0 : -1} onClick={() => { setVirado(false); setHover(false); }} aria-label={`Voltar para a frente do cartão ${cartao.name}`} className="shrink-0 rounded-full bg-cream/10 px-2.5 py-1 text-xs font-semibold leading-4 text-honey-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-honey-soft">Voltar ↺</button>
          </div>
          <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2 text-[13px] leading-[18px]">
            <div className="min-w-0"><dt className="truncate text-cream/60">Total da fatura</dt><dd className="truncate font-semibold tabular-nums">{principal ? <Money valor={principal.total} fluxo="neutro" semCor /> : "—"}</dd></div>
            <div className="min-w-0"><dt className="truncate text-cream/60">Já pago</dt><dd className="truncate font-semibold tabular-nums"><Money valor={principal?.pago ?? 0} fluxo="neutro" semCor /></dd></div>
            <div className="min-w-0"><dt className="truncate text-cream/60">Falta pagar</dt><dd className="truncate font-semibold tabular-nums"><Money valor={faltaReal} fluxo="neutro" semCor /></dd></div>
            <div className="min-w-0"><dt className="truncate text-cream/60">Futuras</dt><dd className="truncate font-semibold tabular-nums"><Money valor={resumo?.futuras ?? 0} fluxo="neutro" semCor /></dd></div>
          </dl>
          <div className="mt-auto flex gap-2 pt-3">
            <button type="button" tabIndex={mostrandoVerso ? 0 : -1} onClick={aoAbrir} className="flex-1 rounded-full bg-honey-soft px-3 py-2 text-sm font-semibold text-pine-deep focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cream">Ver fatura ›</button>
            <button type="button" tabIndex={mostrandoVerso ? 0 : -1} onClick={aoLancar} aria-label={`Lançar no cartão ${cartao.name}`} className="rounded-full bg-cream/12 px-3 py-2 text-sm font-semibold text-cream focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cream">+ Lançar</button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function CartoesInicio({
  cartoes,
  aoAtualizar,
}: {
  cartoes?: CartaoLeveInicio[];
  aoAtualizar: () => void;
}) {
  const [ativo, setAtivo] = useState(0);
  const [abrindo, setAbrindo] = useState<string | null>(null);
  const [completo, setCompleto] = useState<CartaoResumo | null>(null);
  const [contas, setContas] = useState<ContaSimples[]>([]);
  const [lancandoEm, setLancandoEm] = useState<CartaoLeveInicio | null>(null);
  const [erro, setErro] = useState("");
  const trilho = useRef<HTMLDivElement>(null);
  const arrasto = useRef<{x:number;scroll:number;moveu:boolean}|null>(null);
  const [arrastando,setArrastando]=useState(false);
  const [podeVoltar,setPodeVoltar]=useState(false);
  const [podeAvancar,setPodeAvancar]=useState(false);
  function atualizarSetas(){const el=trilho.current;if(!el)return;setPodeVoltar(el.scrollLeft>4);setPodeAvancar(el.scrollLeft<el.scrollWidth-el.clientWidth-4)}
  useEffect(()=>{atualizarSetas();window.addEventListener("resize",atualizarSetas);return()=>window.removeEventListener("resize",atualizarSetas)},[cartoes?.length]);
  function irPara(i:number){const el=trilho.current;if(!el||!el.children[i])return;(el.children[i] as HTMLElement).scrollIntoView({behavior:"smooth",inline:"start",block:"nearest"})}
  function passo(dir:number){const el=trilho.current;if(!el)return;const w=(el.children[0] as HTMLElement)?.offsetWidth??320;el.scrollBy({left:dir*(w+12),behavior:"smooth"})}
  // Roda vertical do mouse/trackpad vira rolagem lateral so sobre o trilho
  // (desktop); no fim do trilho devolve a rolagem para a pagina.
  useEffect(()=>{const el=trilho.current;if(!el)return;const onWheel=(e:WheelEvent)=>{if(window.innerWidth<1024)return;const delta=Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY;if(!delta)return;const noInicio=el.scrollLeft<=0&&delta<0;const noFim=el.scrollLeft>=el.scrollWidth-el.clientWidth-1&&delta>0;if(noInicio||noFim)return;e.preventDefault();el.scrollLeft+=delta};el.addEventListener("wheel",onWheel,{passive:false});return()=>el.removeEventListener("wheel",onWheel)},[cartoes?.length]);

  if (!cartoes || cartoes.length === 0) return null;

  function aoRolar() {
    const el = trilho.current;
    if (!el || el.children.length === 0) return;
    const largura = (el.children[0] as HTMLElement).offsetWidth + 12;
    setAtivo(Math.min(cartoes!.length - 1, Math.round(el.scrollLeft / largura))); atualizarSetas();
  }

  async function abrirFatura(cartao: CartaoLeveInicio) {
    if (!cartao.configurado) {
      window.location.href = "/contas#cartoes";
      return;
    }
    setErro("");
    setAbrindo(cartao.id);
    try {
      const [resCartoes, resContas] = await Promise.all([
        getJson<{ cartoes: CartaoResumo[] }>("/api/cartoes"),
        getJson<ContaSimples[]>("/api/contas").catch(() => [] as ContaSimples[]),
      ]);
      const achado = (resCartoes.cartoes ?? []).find((c) => c.id === cartao.id);
      if (!achado) throw new Error("Não achei este cartão agora. Tente de novo.");
      setContas(resContas ?? []);
      setCompleto(achado);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setAbrindo(null);
    }
  }

  async function recarregarCompleto() {
    aoAtualizar();
    if (!completo) return;
    try {
      const res = await getJson<{ cartoes: CartaoResumo[] }>("/api/cartoes");
      const achado = (res.cartoes ?? []).find((c) => c.id === completo.id);
      if (achado) setCompleto(achado);
    } catch {
      // A folha mantem o que tinha; o Inicio revalida por tras.
    }
  }

  return (
    <section aria-label="Meus cartões" className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="eyebrow">Meus cartões</h2>
        <span className="flex items-center gap-2">
          {cartoes.length>1 && <span className="hidden gap-1 lg:flex">
            <button type="button" onClick={()=>passo(-1)} disabled={!podeVoltar} aria-label="Cartão anterior" className="btn-ghost h-8 w-8 rounded-full p-0 disabled:opacity-35">‹</button>
            <button type="button" onClick={()=>passo(1)} disabled={!podeAvancar} aria-label="Próximo cartão" className="btn-ghost h-8 w-8 rounded-full p-0 disabled:opacity-35">›</button>
          </span>}
          <Link href="/contas#cartoes" className="link-honey text-sm">Ver todos</Link>
        </span>
      </div>
      <ErroBanner mensagem={erro} />
      <div
        ref={trilho}
        onScroll={aoRolar}
        className={`cartoes-trilho -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0 ${arrastando?"arrastando":""}`}
        onPointerDown={(e)=>{if(e.pointerType!=="mouse")return;arrasto.current={x:e.clientX,scroll:trilho.current?.scrollLeft??0,moveu:false}}}
        onPointerMove={(e)=>{const a=arrasto.current,el=trilho.current;if(!a||!el||e.pointerType!=="mouse")return;const dx=e.clientX-a.x;if(Math.abs(dx)>6){a.moveu=true;setArrastando(true);el.scrollLeft=a.scroll-dx}}}
        onPointerUp={()=>{setTimeout(()=>{arrasto.current=null;setArrastando(false)},0)}}
        onPointerLeave={()=>{arrasto.current=null;setArrastando(false)}}
        onClickCapture={(e)=>{if(arrasto.current?.moveu){e.preventDefault();e.stopPropagation()}}}
        aria-label="Cartões: deslize para o lado para ver os outros"
      >
        {cartoes.map((c) => (
          <div
            key={c.id}
            className="w-[84%] max-w-[308px] shrink-0 snap-start sm:w-[308px] lg:w-[min(308px,88%)]"
          >
            <CartaoFrente
              cartao={c}
              aoAbrir={() => abrirFatura(c)}
              aoLancar={() => setLancandoEm(c)}
            />
            {abrindo === c.id && (
              <p className="mt-1 text-xs text-sage" aria-live="polite">
                Abrindo a fatura…
              </p>
            )}
          </div>
        ))}
      </div>
      {cartoes.length > 1 && (
        <div className="flex justify-center gap-1">
          {cartoes.map((c, i) => (
            <button key={c.id} type="button" onClick={()=>irPara(i)} aria-label={`Ir para o cartão ${c.name}`} aria-current={i===ativo||undefined} className="flex h-6 items-center px-0.5">
              <span className={`h-1.5 rounded-full transition-all ${i===ativo?"w-5 bg-pine":"w-1.5 bg-pine/25 hover:bg-pine/50"}`}/>
            </button>
          ))}
        </div>
      )}

      {completo && (
        <FolhaFatura
          key={completo.id}
          cartao={completo}
          contas={contas}
          aoFechar={() => setCompleto(null)}
          aoAtualizar={recarregarCompleto}
          aoLancar={() => {
            const leve = cartoes.find((c) => c.id === completo.id);
            setCompleto(null);
            if (leve) setLancandoEm(leve);
          }}
        />
      )}
      {lancandoEm && (
        <FolhaDetalhe
          eyebrow="Lançamento rápido"
          titulo={lancandoEm.name}
          aoFechar={() => setLancandoEm(null)}
        >
          <LancamentoForm
            duasColunas
            contaInicialId={lancandoEm.id}
            aoSalvar={async () => {
              setLancandoEm(null);
              aoAtualizar();
            }}
          />
        </FolhaDetalhe>
      )}
    </section>
  );
}
