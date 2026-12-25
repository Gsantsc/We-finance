"use client";

// Cards de cartao interativos no Inicio (espelho Meu Controle):
// carrossel que desliza de lado (snap, um cartao por vez no celular,
// espiando o proximo), fatura/limite/vencimento na frente, tocar abre
// a folha de fatura por cima da tela e o + discreto abre o lancamento
// ja neste cartao. Os numeros da frente vem do payload leve do
// dashboard; a folha busca o cartao completo (itens) so ao tocar.

import { useRef, useState } from "react";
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
  // Na frente: a fechada que ainda falta pagar; senao a aberta atual.
  const aPagar = cartao.resumo?.faturaAPagar;
  const principal =
    aPagar && (aPagar.restanteReal ?? aPagar.restante) > 0
      ? aPagar
      : (cartao.resumo?.faturaAberta ??
        faturaPrincipal(cartao as unknown as CartaoResumo));
  const resumo = cartao.resumo;
  const pct = resumo?.usoLimitePct ?? null;
  const faltaReal = principal ? (principal.restanteReal ?? principal.restante) : 0;

  return (
    <div className="relative h-full overflow-hidden rounded-3xl bg-gradient-to-br from-pine to-pine-deep p-4 text-cream shadow-card">
      <BotaoLancamentoRapido
        claro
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
        className="block h-full w-full text-left"
      >
        <p className="pr-10 font-medium">{cartao.name}</p>
        <p className="text-xs text-cream/65">{cartao.institution || "Cartão de crédito"}</p>

        {!cartao.configurado ? (
          <p className="mt-4 text-sm text-cream/85">
            Informe o dia de fechamento e o dia de vencimento para ver a fatura e o limite
            disponível. Toque para configurar.
          </p>
        ) : (
          <>
            <p className="mt-4 text-xs uppercase tracking-[0.14em] text-cream/60">
              {principal ? `Fatura de ${nomeMes(principal.mesFatura).toLowerCase()}` : "Fatura"}
            </p>
            <p className="font-serif text-3xl leading-tight">
              {principal ? <Money valor={principal.total} fluxo="neutro" semCor /> : "—"}
            </p>
            <p className="mt-1 text-sm text-cream/85">
              {principal ? (
                faltaReal > 0 ? (
                  <>
                    Falta pagar <Money valor={faltaReal} fluxo="neutro" semCor /> · vence{" "}
                    {formatDateBR(principal.vencimento)}
                  </>
                ) : (
                  <>Nada a pagar agora · fecha {formatDateBR(principal.fechamento)}</>
                )
              ) : (
                "Nenhuma compra neste cartão ainda."
              )}
            </p>
            <div className="mt-4">
              <p className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                <span className="text-cream/70">Limite disponível</span>
                <strong className="tabular-nums">
                  {resumo?.limiteDisponivel != null ? (
                    <Money valor={resumo.limiteDisponivel} fluxo="neutro" semCor />
                  ) : (
                    "sem limite informado"
                  )}
                  {cartao.cardLimit != null && (
                    <span className="font-normal text-cream/60">
                      {" "}
                      de <Money valor={cartao.cardLimit} fluxo="neutro" semCor />
                    </span>
                  )}
                </strong>
              </p>
              {pct !== null && (
                <div
                  className="mt-2 h-1.5 overflow-hidden rounded-full bg-cream/20"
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
              <p className="mt-2 flex items-center justify-between gap-2 text-xs text-cream/60">
                <span>
                  Fecha todo dia {cartao.closingDay} · vence todo dia {cartao.dueDay}
                </span>
                <span className="shrink-0 font-semibold text-honey-soft">Ver fatura ›</span>
              </p>
            </div>
          </>
        )}
      </button>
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

  if (!cartoes || cartoes.length === 0) return null;

  function aoRolar() {
    const el = trilho.current;
    if (!el || el.children.length === 0) return;
    const largura = (el.children[0] as HTMLElement).offsetWidth + 12;
    setAtivo(Math.min(cartoes!.length - 1, Math.round(el.scrollLeft / largura)));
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
        <Link href="/contas#cartoes" className="link-honey text-sm">
          Ver todos
        </Link>
      </div>
      <ErroBanner mensagem={erro} />
      <div
        ref={trilho}
        onScroll={aoRolar}
        className="cartoes-trilho -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0"
        aria-label="Cartões: deslize para o lado para ver os outros"
      >
        {cartoes.map((c) => (
          <div
            key={c.id}
            className="w-[86%] max-w-[340px] shrink-0 snap-start sm:w-[340px]"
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
        <div className="flex justify-center gap-1.5" aria-hidden>
          {cartoes.map((c, i) => (
            <span
              key={c.id}
              className={`h-1.5 rounded-full transition-all ${
                i === ativo ? "w-5 bg-pine" : "w-1.5 bg-pine/25"
              }`}
            />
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
