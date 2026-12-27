"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSession } from "next-auth/react";
import Link from "next/link";
import Money from "@/components/Money";
import NavIcon from "@/components/NavIcons";
import { getJson, postJson } from "@/lib/http";
import {
  agruparReceitasSino,
  agruparSino,
  alertasDeParcelas,
  chaveCacheSino,
  contaEhAlerta,
  faturasAlerta,
  receitaEhAlerta,
  resumoReceitasSino,
  resumoSino,
  type ContaAlerta,
  type FaturaAlerta,
  type ItemReceitaSino,
  type ItemSino,
  type ParcelaSino,
  type ReceitaAlerta,
} from "@/lib/sino";
import {
  CHAVE_NOVIDADES_LIDAS,
  NOVIDADES_3_0,
  VERSAO_ATUAL,
  novidadesComecamAbertas,
  novidadesNaoLidas,
} from "@/lib/novidades";

// Sininho: vencidos + proximos 7 dias reais PRIMEIRO (prioridade), em
// secao "A pagar"; receitas fixas/salario a receber na mesma janela em
// secao SEPARADA "A receber", com botao "Recebi" que credita a conta;
// novidades da versao DEPOIS. Cada secao e compacta e recolhe/expande pelo
// +/- do cabecalho; atualizacao nao lida comeca aberta e, depois de lida,
// nasce recolhida. Badge conta pagar + receber; novidade nao lida ganha
// pontinho discreto. Pagar rapido de conta ja existia e fica.
// Painel rolavel por dentro, com cabecalho/rodape fixos, sem cobrir a barra
// de abas nem estourar a tela (safe-area dos dois lados).
//
// Performance: o NavBar remonta a cada troca de tela; sem cache o sino
// refazia 2 chamadas (/api/contas-a-pagar + /api/cartoes) a cada navegacao,
// disputando com os dados da tela. Cache de modulo (60s) + deduplicacao da
// chamada em voo: trocar de aba nao refaz essas chamadas.

type DadosSino = { contas: ContaAlerta[]; faturas: FaturaAlerta[]; receitas: ReceitaAlerta[]; em: number };

const TTL_MS = 60_000;
// Cache POR usuario+casa (Pacote 1): trocar de conta no mesmo aparelho
// nao pode mostrar os vencimentos da casa anterior. Sair limpa tudo.
const caches = new Map<string, DadosSino>();
const emVoo = new Map<string, Promise<DadosSino>>();

export function limparCacheSino() {
  caches.clear();
  emVoo.clear();
}

function hojeISO(): string {
  const agora = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${agora.getFullYear()}-${pad(agora.getMonth() + 1)}-${pad(agora.getDate())}`;
}

function buscarDados(chave: string): Promise<DadosSino> {
  const cache = caches.get(chave);
  if (cache && Date.now() - cache.em < TTL_MS) return Promise.resolve(cache);
  const voo = emVoo.get(chave);
  if (voo) return voo;
  const promessa = Promise.all([
    getJson<ContaAlerta[]>("/api/contas-a-pagar"),
    getJson<{ cartoes: Parameters<typeof faturasAlerta>[0] }>("/api/cartoes?leve=1"),
    postJson<ReceitaAlerta[]>("/api/sino/receitas", {}),
    // BUG-03: parcelas de conta entram junto das fixas (mesma consulta
    // do card Pendentes do Inicio, via /api/sino/parcelas).
    getJson<ParcelaSino[]>("/api/sino/parcelas").catch(() => [] as ParcelaSino[]),
  ])
    .then(([contas, cartoes, receitas, parcelas]) => {
      const hoje = hojeISO();
      const dados: DadosSino = {
        contas: [...(contas ?? []), ...alertasDeParcelas(parcelas ?? [], hoje)].filter(contaEhAlerta),
        faturas: faturasAlerta(cartoes?.cartoes ?? [], hoje),
        receitas: (receitas ?? []).filter((r) => receitaEhAlerta(r, hoje)),
        em: Date.now(),
      };
      caches.set(chave, dados);
      return dados;
    })
    .finally(() => {
      if (emVoo.get(chave) === promessa) emVoo.delete(chave);
    });
  emVoo.set(chave, promessa);
  return promessa;
}

function textoStatus(item: ItemSino): string {
  if (item.dias < 0) {
    const dias = Math.abs(item.dias);
    return `vencida há ${dias} dia${dias === 1 ? "" : "s"}`;
  }
  if (item.dias === 0) return "vence hoje";
  return `vence em ${item.dias} dia${item.dias === 1 ? "" : "s"}`;
}

function textoStatusReceita(item: ItemReceitaSino): string {
  if (item.dias < 0) {
    const dias = Math.abs(item.dias);
    return `atrasada há ${dias} dia${dias === 1 ? "" : "s"}`;
  }
  if (item.dias === 0) return "recebe hoje";
  return `recebe em ${item.dias} dia${item.dias === 1 ? "" : "s"}`;
}

export default function SinoNotificacoes() {
  const { data: sessao, status } = useSession();
  const chave = chaveCacheSino(
    (sessao?.user as { id?: string } | undefined)?.id,
    (sessao?.user as { householdId?: string | null } | undefined)?.householdId
  );
  const chaveRef = useRef<string | null>(null);
  const [dados, setDados] = useState<DadosSino | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState(false);
  const [aberto, setAberto] = useState(false);
  const [pagando, setPagando] = useState<string | null>(null);
  const [recebendo, setRecebendo] = useState<string | null>(null);
  const [novidadeNova, setNovidadeNova] = useState(false);
  const [novidadesAbertas, setNovidadesAbertas] = useState(false);
  const [pagarAberto, setPagarAberto] = useState(true);
  const [receberAberto, setReceberAberto] = useState(true);

  useEffect(() => {
    try {
      const lidas = window.localStorage.getItem(CHAVE_NOVIDADES_LIDAS);
      setNovidadeNova(novidadesNaoLidas(lidas));
      setNovidadesAbertas(novidadesComecamAbertas(lidas));
    } catch {
      setNovidadeNova(false);
      setNovidadesAbertas(false);
    }
  }, []);

  function marcarNovidadesLidas() {
    try {
      window.localStorage.setItem(CHAVE_NOVIDADES_LIDAS, VERSAO_ATUAL);
    } catch {}
    setNovidadeNova(false);
  }

  const carregar = useCallback(() => {
    if (!chave) return;
    if (!caches.get(chave)) setCarregando(true);
    buscarDados(chave)
      .then((d) => {
        // Resposta de outra conta/casa (troca no meio do voo) nao entra.
        if (chaveRef.current !== chave) return;
        setDados(d);
        setErro(false);
      })
      .catch(() => {
        if (chaveRef.current === chave) setErro(true);
      }) // sino nunca quebra a navegacao
      .finally(() => {
        if (chaveRef.current === chave) setCarregando(false);
      });
  }, [chave]);

  // Troca de conta/casa (ou sair): zera o que esta na tela na hora e so
  // mostra o cache DAQUELA identidade.
  useEffect(() => {
    chaveRef.current = chave;
    if (status === "unauthenticated") limparCacheSino();
    setDados(chave ? caches.get(chave) ?? null : null);
    setCarregando(!!chave && !caches.get(chave));
    setAberto(false);
  }, [chave, status]);

  // Carga inicial em idle: o sino nao pode disputar rede/pool com os
  // dados da tela que a pessoa abriu (Inicio). Abrir o sino antes
  // disso carrega na hora (efeito do `aberto` abaixo). Com cache
  // fresco nem agenda.
  useEffect(() => {
    if (!chave) return;
    const cache = caches.get(chave);
    if (cache && Date.now() - cache.em < TTL_MS) return;
    let idleId: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if ("requestIdleCallback" in window) {
      idleId = window.requestIdleCallback(() => carregar(), { timeout: 3000 });
    } else {
      timer = setTimeout(carregar, 1200);
    }
    return () => {
      if (idleId !== undefined && "cancelIdleCallback" in window) {
        window.cancelIdleCallback(idleId);
      }
      if (timer) clearTimeout(timer);
    };
  }, [carregar, chave]);

  // Ao abrir, se o cache ja venceu, confere de novo (sem piscar a lista).
  useEffect(() => {
    const cache = chave ? caches.get(chave) : undefined;
    if (aberto && chave && (!cache || Date.now() - cache.em >= TTL_MS)) carregar();
  }, [aberto, carregar, chave]);

  useEffect(() => {
    if (!aberto) return;
    function esc(e: KeyboardEvent) {
      if (e.key === "Escape") setAberto(false);
    }
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [aberto]);

  const grupos = useMemo(
    () => agruparSino(dados?.contas ?? [], dados?.faturas ?? []),
    [dados],
  );
  const resumo = useMemo(() => resumoSino(grupos), [grupos]);
  const gruposReceitas = useMemo(
    () => agruparReceitasSino(dados?.receitas ?? [], hojeISO()),
    [dados],
  );
  const resumoReceitas = useMemo(
    () => resumoReceitasSino(gruposReceitas),
    [gruposReceitas],
  );
  const nPagar = resumo.totalItens;
  const nReceber = resumoReceitas.totalItens;
  const n = nPagar + nReceber;

  async function pagarRapido(id: string) {
    setPagando(id);
    try {
      // BUG-03: parcela e' transacao - marca pagamento pelo endpoint de
      // lancamentos; fixa continua pelo de recorrencias.
      const item = dados?.contas.find((c) => c.id === id);
      if (item?.parcela) {
        await postJson("/api/contas-a-pagar/lista", { id, pago: true, data: hojeISO() });
      } else {
        await postJson("/api/contas-a-pagar", { id, pagar: true });
      }
      const cache = chave ? caches.get(chave) : undefined;
      if (chave && cache) {
        const novo = { ...cache, contas: cache.contas.filter((c) => c.id !== id) };
        caches.set(chave, novo);
        setDados(novo);
      }
    } catch {
      setErro(true);
    } finally {
      setPagando(null);
    }
  }

  async function receberRapido(id: string) {
    setRecebendo(id);
    try {
      // Mesma marcacao de A receber: credita a conta na data de hoje.
      await postJson("/api/contas-a-pagar/lista", {
        id,
        pago: true,
        data: hojeISO(),
      });
      const cache = chave ? caches.get(chave) : undefined;
      if (chave && cache) {
        const novo = { ...cache, receitas: cache.receitas.filter((r) => r.id !== id) };
        caches.set(chave, novo);
        setDados(novo);
      }
    } catch {
      setErro(true);
    } finally {
      setRecebendo(null);
    }
  }

  function linhaReceita(item: ItemReceitaSino) {
    const r = item.receita;
    return (
      <li key={`receita-${r.id}`} className="flex items-center gap-2 px-3 py-2.5">
        <Link
          href="/vencimentos"
          prefetch={false}
          onClick={() => setAberto(false)}
          className="flex min-w-0 flex-1 items-center justify-between gap-2"
        >
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium leading-tight text-ink">
              {r.descricao}
            </span>
            <span
              className={`mt-0.5 block truncate text-[0.7rem] leading-tight ${
                item.dias < 0 ? "font-semibold text-clay" : "text-sage"
              }`}
            >
              {textoStatusReceita(item)}
              {r.conta ? ` · cai em ${r.conta}` : ""}
            </span>
          </span>
          <span className="shrink-0 text-[0.82rem] font-semibold tnum text-pine">
            <Money valor={r.valor} fluxo="entrada" />
          </span>
        </Link>
        <button
          disabled={recebendo === r.id}
          onClick={() => receberRapido(r.id)}
          aria-label={`Marcar ${r.descricao} como recebida`}
          className="shrink-0 rounded-lg bg-honey px-2.5 py-1.5 text-xs font-semibold text-pine-deep transition-opacity disabled:opacity-60"
        >
          {recebendo === r.id ? "..." : "Recebi"}
        </button>
      </li>
    );
  }

  function linha(item: ItemSino) {
    if (item.tipo === "conta") {
      const b = item.conta;
      return (
        <li key={`conta-${b.id}`} className="flex items-center gap-2 px-3 py-2.5">
          <Link
            href="/vencimentos"
            prefetch={false}
            onClick={() => setAberto(false)}
            className="flex min-w-0 flex-1 items-center justify-between gap-2"
          >
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium leading-tight text-ink">
                {b.name}
              </span>
              <span
                className={`mt-0.5 block truncate text-[0.7rem] leading-tight ${
                  item.dias < 0 ? "font-semibold text-clay" : "text-sage"
                }`}
              >
                {textoStatus(item)}
                {b.entity?.name ? ` · ${b.entity.name}` : ""}
              </span>
            </span>
            <span className="shrink-0 text-[0.82rem] font-semibold tnum text-ink">
              <Money valor={b.amount} fluxo="saida" />
            </span>
          </Link>
          <button
            disabled={pagando === b.id}
            onClick={() => pagarRapido(b.id)}
            aria-label={`Pagar ${b.name} agora`}
            className="shrink-0 rounded-lg bg-pine px-2.5 py-1.5 text-xs font-semibold text-cream transition-opacity disabled:opacity-60"
          >
            {pagando === b.id ? "..." : "Pagar"}
          </button>
        </li>
      );
    }
    const f = item.fatura;
    return (
      <li key={`fatura-${f.accountId}-${f.mesFatura}`}>
        <Link
          href="/contas#cartoes"
          prefetch={false}
          onClick={() => setAberto(false)}
          className="flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-pine/[0.03]"
        >
          <div className="min-w-0">
            <p className="truncate text-sm font-medium leading-tight text-ink">
              Fatura {f.cartao}
            </p>
            <p
              className={`mt-0.5 truncate text-[0.7rem] leading-tight ${
                item.dias < 0 ? "font-semibold text-clay" : "text-sage"
              }`}
            >
              {textoStatus(item)}
            </p>
          </div>
          <span className="shrink-0 text-[0.82rem] font-semibold tnum text-ink">
            <Money valor={f.valor} fluxo="saida" />
          </span>
        </Link>
      </li>
    );
  }

  function sinal(aberta: boolean) {
    return (
      <span
        aria-hidden="true"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-pine/15 bg-pine/[0.04] text-base font-semibold leading-none text-honey-deep"
      >
        {aberta ? "−" : "+"}
      </span>
    );
  }

  function cabecalhoSecao({
    id,
    titulo,
    detalhe,
    total,
    fluxo,
    aberta,
    alternar,
    destaque,
  }: {
    id: string;
    titulo: ReactNode;
    detalhe: string;
    total: number;
    fluxo: "entrada" | "saida";
    aberta: boolean;
    alternar: () => void;
    destaque?: boolean;
  }) {
    return (
      <button
        type="button"
        aria-expanded={aberta}
        aria-controls={id}
        aria-label={`${aberta ? "Ocultar" : "Expandir"} ${detalhe}`}
        onClick={alternar}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left"
      >
        <span className="min-w-0 flex-1">
          <span
            className={`block truncate text-[0.78rem] font-bold uppercase tracking-[0.12em] ${
              destaque ? "text-pine" : "text-ink"
            }`}
          >
            {titulo}
          </span>
          <span className="mt-0.5 block truncate text-[0.7rem] leading-tight text-sage">
            {detalhe}
          </span>
        </span>
        <span
          className={`shrink-0 text-[0.82rem] font-bold tnum ${
            fluxo === "entrada" ? "text-pine" : "text-ink"
          }`}
        >
          <Money valor={total} fluxo={fluxo} />
        </span>
        {sinal(aberta)}
      </button>
    );
  }

  return (
    <div className="relative">
      <button
        onClick={() => setAberto((v) => !v)}
        aria-label={`Vencimentos e recebimentos${n ? `: ${n}` : ""}`}
        aria-expanded={aberto}
        aria-haspopup="dialog"
        className="relative rounded-lg p-1.5 text-cream/70 transition-colors hover:bg-cream/10 hover:text-cream"
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.7 21a2 2 0 0 1-3.4 0" />
        </svg>
        {n > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-honey px-1 text-[0.65rem] font-bold text-pine-deep">
            {n > 9 ? "9+" : n}
          </span>
        )}
        {n === 0 && novidadeNova && (
          <span
            aria-label="Novidades da versão"
            className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-honey ring-2 ring-pine-deep"
          />
        )}
      </button>

      {aberto && (
        <>
          <button
            aria-label="Fechar"
            onClick={() => setAberto(false)}
            className="fixed inset-0 z-40 cursor-default bg-ink/25"
          />
          <div
            role="dialog"
            aria-label="Vencimentos e recebimentos"
            className="fixed inset-x-3 top-[calc(env(safe-area-inset-top)+4.25rem)] z-50 flex max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-9.5rem)] flex-col overflow-hidden rounded-2xl border border-pine/10 bg-cream text-ink shadow-hero sm:inset-x-auto sm:right-4 sm:w-96"
          >
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-pine/10 px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-sm font-bold leading-tight text-ink">🔔 Avisos</p>
                <p className="mt-0.5 truncate text-[0.7rem] leading-tight text-sage">
                  {n === 0
                    ? "Nada vencendo ou a receber em 7 dias"
                    : [
                        nPagar > 0 ? `${nPagar} a pagar` : null,
                        nReceber > 0 ? `${nReceber} a receber` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                </p>
              </div>
              <button
                onClick={() => setAberto(false)}
                aria-label="Fechar"
                className="shrink-0 rounded-full p-1.5 text-sage transition-colors hover:bg-pine/5 hover:text-ink"
              >
                <NavIcon nome="fechar" tamanho={17} />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {carregando && n === 0 ? (
                <div className="space-y-2 px-3 py-3" aria-busy="true">
                  <div className="h-9 animate-pulse rounded-md bg-pine/10" />
                  <div className="h-9 animate-pulse rounded-md bg-pine/10" />
                </div>
              ) : n === 0 ? (
                <p className="px-3 py-4 text-center text-sm text-sage">
                  {erro
                    ? "Não consegui conferir agora. Tente de novo em instantes."
                    : "Nada a pagar nem a receber nos próximos 7 dias. 🎉"}
                </p>
              ) : (
                <>
                  {nPagar > 0 && (
                    <section aria-label="A pagar">
                      {cabecalhoSecao({
                        id: "sino-a-pagar",
                        titulo: "⏰ A pagar",
                        detalhe: [
                          resumo.vencidos > 0
                            ? `${resumo.vencidos} vencida${resumo.vencidos === 1 ? "" : "s"}`
                            : null,
                          resumo.proximos > 0
                            ? `${resumo.proximos} nos próximos 7 dias`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · "),
                        total: resumo.totalValor,
                        fluxo: "saida",
                        aberta: pagarAberto,
                        alternar: () => setPagarAberto((v) => !v),
                      })}
                      {pagarAberto && (
                        <div id="sino-a-pagar" className="pb-1">
                          {grupos.map((grupo) => (
                            <div key={grupo.chave}>
                              <div className="flex items-baseline justify-between px-3 pb-0.5 pt-1.5">
                                <p
                                  className={`text-[0.65rem] font-semibold uppercase tracking-[0.13em] ${
                                    grupo.chave === "vencidos" ? "text-clay" : "text-sage"
                                  }`}
                                >
                                  {grupo.titulo}
                                </p>
                                <p className="text-[0.7rem] font-semibold tnum text-ink/60">
                                  <Money valor={grupo.total} fluxo="saida" />
                                </p>
                              </div>
                              <ul className="divide-y divide-pine/[0.07]">
                                {grupo.itens.map(linha)}
                              </ul>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  )}

                  {nReceber > 0 && (
                    <section
                      aria-label="A receber"
                      className={nPagar > 0 ? "border-t border-pine/10" : ""}
                    >
                      {cabecalhoSecao({
                        id: "sino-a-receber",
                        titulo: "💰 A receber",
                        detalhe: [
                          resumoReceitas.atrasadas > 0
                            ? `${resumoReceitas.atrasadas} atrasada${resumoReceitas.atrasadas === 1 ? "" : "s"}`
                            : null,
                          resumoReceitas.proximas > 0
                            ? `${resumoReceitas.proximas} nos próximos 7 dias`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · "),
                        total: resumoReceitas.totalValor,
                        fluxo: "entrada",
                        aberta: receberAberto,
                        alternar: () => setReceberAberto((v) => !v),
                        destaque: true,
                      })}
                      {receberAberto && (
                        <div id="sino-a-receber" className="pb-1">
                          {gruposReceitas.map((grupo) => (
                            <div key={grupo.chave}>
                              <div className="flex items-baseline justify-between px-3 pb-0.5 pt-1.5">
                                <p
                                  className={`text-[0.65rem] font-semibold uppercase tracking-[0.13em] ${
                                    grupo.chave === "atrasadas" ? "text-clay" : "text-sage"
                                  }`}
                                >
                                  {grupo.titulo}
                                </p>
                                <p className="text-[0.7rem] font-semibold tnum text-pine/70">
                                  <Money valor={grupo.total} fluxo="entrada" />
                                </p>
                              </div>
                              <ul className="divide-y divide-pine/[0.07]">
                                {grupo.itens.map(linhaReceita)}
                              </ul>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  )}
                </>
              )}

              {erro && n > 0 && (
                <p className="px-3 py-2 text-center text-xs text-clay">
                  Não consegui atualizar agora; mostrando a última conferência.
                </p>
              )}

              <section aria-label="Novas atualizações" className="border-t border-pine/10">
                <button
                  type="button"
                  aria-expanded={novidadesAbertas}
                  aria-controls="sino-novidades"
                  aria-label={`${novidadesAbertas ? "Ocultar" : "Expandir"} todas as atualizações da versão ${VERSAO_ATUAL}`}
                  onClick={() => {
                    setNovidadesAbertas((v) => !v);
                    marcarNovidadesLidas();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-left"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.78rem] font-bold uppercase tracking-[0.12em] text-ink">
                      ✨ Novas atualizações
                    </span>
                    <span className="mt-0.5 block truncate text-[0.7rem] leading-tight text-sage">
                      Versão {VERSAO_ATUAL} · {NOVIDADES_3_0.length} melhorias ·{" "}
                      {novidadeNova ? "nova" : "lida"}
                    </span>
                  </span>
                  {novidadeNova && (
                    <span className="shrink-0 rounded-full bg-honey px-2 py-0.5 text-[0.65rem] font-bold text-pine-deep">
                      nova
                    </span>
                  )}
                  {sinal(novidadesAbertas)}
                </button>
                {novidadesAbertas && (
                  <div id="sino-novidades" className="px-3 pb-3">
                    <ul className="space-y-2">
                      {NOVIDADES_3_0.map((item) => (
                        <li
                          key={item.titulo}
                          className="rounded-xl border border-pine/[0.08] bg-white/45 px-3 py-2.5"
                        >
                          <p className="text-[0.82rem] font-semibold leading-tight text-ink">
                            {item.titulo}
                          </p>
                          <p className="mt-1 text-[0.72rem] leading-relaxed text-sage">
                            {item.texto}
                          </p>
                        </li>
                      ))}
                    </ul>
                    <Link
                      href="/versao-3-0"
                      prefetch={false}
                      onClick={() => setAberto(false)}
                      className="mt-3 block text-center text-sm font-semibold text-honey-deep"
                    >
                      Ver a documentação completa da 3.0
                    </Link>
                  </div>
                )}
              </section>
            </div>

            <Link
              href="/vencimentos"
              prefetch={false}
              onClick={() => setAberto(false)}
              className="block shrink-0 border-t border-pine/10 px-3 py-2.5 text-center text-sm font-semibold text-honey-deep hover:bg-pine/[0.03]"
            >
              Ver em A pagar / Fixos e Recorrentes
            </Link>
          </div>
        </>
      )}
    </div>
  );
}
