"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import Link from "next/link";
import Money from "@/components/Money";
import NavIcon from "@/components/NavIcons";
import { getJson, postJson } from "@/lib/http";
import {
  agruparReceitasSino,
  agruparSino,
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
  type ReceitaAlerta,
} from "@/lib/sino";
import {
  CHAVE_NOVIDADES_LIDAS,
  NOVIDADES_3_0,
  VERSAO_ATUAL,
  novidadesNaoLidas,
} from "@/lib/novidades";

// Sininho: vencidos + proximos 7 dias reais PRIMEIRO (prioridade), em
// secao "A pagar"; receitas fixas/salario a receber na mesma janela em
// secao SEPARADA "A receber", com botao "Recebi" que credita a conta;
// novidades da versao DEPOIS. Badge conta pagar + receber; novidade nao
// lida ganha pontinho discreto. Pagar rapido de conta ja existia e fica.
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
  ])
    .then(([contas, cartoes, receitas]) => {
      const hoje = hojeISO();
      const dados: DadosSino = {
        contas: (contas ?? []).filter(contaEhAlerta),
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

  useEffect(() => {
    try {
      setNovidadeNova(
        novidadesNaoLidas(window.localStorage.getItem(CHAVE_NOVIDADES_LIDAS)),
      );
    } catch {
      setNovidadeNova(false);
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
      await postJson("/api/contas-a-pagar", { id, pagar: true });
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
      <li key={`receita-${r.id}`} className="flex items-center gap-2 px-4 py-3">
        <Link
          href="/vencimentos"
          prefetch={false}
          onClick={() => setAberto(false)}
          className="min-w-0 flex-1"
        >
          <p className="truncate text-sm font-medium text-ink">{r.descricao}</p>
          <p className={`text-xs ${item.dias < 0 ? "font-semibold text-clay" : "text-sage"}`}>
            {textoStatusReceita(item)}
            {r.conta ? ` · cai em ${r.conta}` : ""}
          </p>
          <p className="mt-0.5 text-sm font-semibold tnum text-pine">
            <Money valor={r.valor} fluxo="entrada" />
          </p>
        </Link>
        <button
          disabled={recebendo === r.id}
          onClick={() => receberRapido(r.id)}
          className="shrink-0 rounded-lg bg-honey px-3 py-1.5 text-xs font-semibold text-pine-deep transition-opacity disabled:opacity-60"
        >
          {recebendo === r.id ? "Recebendo..." : "Recebi"}
        </button>
      </li>
    );
  }

  function linha(item: ItemSino) {
    if (item.tipo === "conta") {
      const b = item.conta;
      return (
        <li key={`conta-${b.id}`} className="flex items-center gap-2 px-4 py-3">
          <Link
            href="/vencimentos"
            prefetch={false}
            onClick={() => setAberto(false)}
            className="min-w-0 flex-1"
          >
            <p className="truncate text-sm font-medium text-ink">{b.name}</p>
            <p className={`text-xs ${item.dias < 0 ? "font-semibold text-clay" : "text-sage"}`}>
              {textoStatus(item)}
              {b.entity?.name ? ` · ${b.entity.name}` : ""}
            </p>
            <p className="mt-0.5 text-sm font-semibold tnum text-ink">
              <Money valor={b.amount} fluxo="saida" />
            </p>
          </Link>
          <button
            disabled={pagando === b.id}
            onClick={() => pagarRapido(b.id)}
            className="shrink-0 rounded-lg bg-pine px-3 py-1.5 text-xs font-semibold text-cream transition-opacity disabled:opacity-60"
          >
            {pagando === b.id ? "Pagando..." : "Pagar agora"}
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
          className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-pine/[0.03]"
        >
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-ink">Fatura {f.cartao}</p>
            <p className={`text-xs ${item.dias < 0 ? "font-semibold text-clay" : "text-sage"}`}>
              {textoStatus(item)}
            </p>
          </div>
          <span className="shrink-0 text-sm font-semibold tnum text-ink">
            <Money valor={f.valor} fluxo="saida" />
          </span>
        </Link>
      </li>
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
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-pine/10 px-4 py-3">
              <div>
                <p className="eyebrow">Vencimentos e recebimentos</p>
                {nPagar > 0 && (
                  <p className="mt-1 text-xs leading-snug text-sage">
                    <span className="font-semibold text-ink">A pagar:</span>{" "}
                    {resumo.vencidos > 0 && (
                      <span className="font-semibold text-clay">
                        {resumo.vencidos} vencida{resumo.vencidos === 1 ? "" : "s"}
                      </span>
                    )}
                    {resumo.vencidos > 0 && resumo.proximos > 0 && " · "}
                    {resumo.proximos > 0 &&
                      `${resumo.proximos} nos próximos 7 dias`}
                    {" · total "}
                    <span className="font-semibold tnum text-ink">
                      <Money valor={resumo.totalValor} fluxo="saida" />
                    </span>
                  </p>
                )}
                {nReceber > 0 && (
                  <p className="mt-0.5 text-xs leading-snug text-sage">
                    <span className="font-semibold text-pine">A receber:</span>{" "}
                    {resumoReceitas.atrasadas > 0 && (
                      <span className="font-semibold text-clay">
                        {resumoReceitas.atrasadas} atrasada
                        {resumoReceitas.atrasadas === 1 ? "" : "s"}
                      </span>
                    )}
                    {resumoReceitas.atrasadas > 0 && resumoReceitas.proximas > 0 && " · "}
                    {resumoReceitas.proximas > 0 &&
                      `${resumoReceitas.proximas} nos próximos 7 dias`}
                    {" · total "}
                    <span className="font-semibold tnum text-pine">
                      <Money valor={resumoReceitas.totalValor} fluxo="entrada" />
                    </span>
                  </p>
                )}
              </div>
              <button
                onClick={() => setAberto(false)}
                aria-label="Fechar"
                className="rounded-full p-1.5 text-sage transition-colors hover:bg-pine/5 hover:text-ink"
              >
                <NavIcon nome="fechar" tamanho={17} />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {carregando && n === 0 ? (
                <div className="space-y-3 px-4 py-4" aria-busy="true">
                  <div className="h-9 animate-pulse rounded-md bg-pine/10" />
                  <div className="h-9 animate-pulse rounded-md bg-pine/10" />
                </div>
              ) : n === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-sage">
                  {erro
                    ? "Não consegui conferir agora. Tente de novo em instantes."
                    : "Nada a pagar nem a receber nos próximos 7 dias."}
                </p>
              ) : (
                <>
                {nPagar > 0 && (
                  <p className="px-4 pb-0 pt-3 text-[0.72rem] font-bold uppercase tracking-[0.14em] text-ink">
                    A pagar
                  </p>
                )}
                {grupos.map((grupo) => (
                  <div key={grupo.chave}>
                    <div className="flex items-baseline justify-between px-4 pb-1 pt-3">
                      <p
                        className={`text-[0.68rem] font-semibold uppercase tracking-[0.14em] ${
                          grupo.chave === "vencidos" ? "text-clay" : "text-sage"
                        }`}
                      >
                        {grupo.titulo}
                      </p>
                      <p className="text-xs font-semibold tnum text-ink/70">
                        <Money valor={grupo.total} fluxo="saida" />
                      </p>
                    </div>
                    <ul className="divide-y divide-pine/[0.07]">{grupo.itens.map(linha)}</ul>
                  </div>
                ))}
                {nReceber > 0 && (
                  <div className={nPagar > 0 ? "mt-1 border-t border-pine/10" : ""}>
                    <p className="px-4 pb-0 pt-3 text-[0.72rem] font-bold uppercase tracking-[0.14em] text-pine">
                      A receber
                    </p>
                    {gruposReceitas.map((grupo) => (
                      <div key={grupo.chave}>
                        <div className="flex items-baseline justify-between px-4 pb-1 pt-3">
                          <p
                            className={`text-[0.68rem] font-semibold uppercase tracking-[0.14em] ${
                              grupo.chave === "atrasadas" ? "text-clay" : "text-sage"
                            }`}
                          >
                            {grupo.titulo}
                          </p>
                          <p className="text-xs font-semibold tnum text-pine/80">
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
                </>
              )}
              {erro && n > 0 && (
                <p className="px-4 py-2 text-center text-xs text-clay">
                  Não consegui atualizar agora; mostrando a última conferência.
                </p>
              )}

              <div className="border-t border-pine/10 px-4 py-3">
                <button
                  type="button"
                  aria-expanded={novidadesAbertas}
                  onClick={() => {
                    setNovidadesAbertas((v) => !v);
                    marcarNovidadesLidas();
                  }}
                  className="flex w-full items-center justify-between gap-3 text-left"
                >
                  <span>
                    <span className="block text-sm font-semibold text-ink">
                      ✨ Novas atualizações · versão {VERSAO_ATUAL}
                    </span>
                    <span className="mt-0.5 block text-xs text-sage">
                      {novidadeNova
                        ? "Toque para ver tudo o que mudou nesta versão."
                        : "Tudo o que mudou nesta versão."}
                    </span>
                  </span>
                  <span aria-hidden="true" className="shrink-0 text-honey-deep">
                    {novidadesAbertas ? "−" : "+"}
                  </span>
                </button>
                {novidadesAbertas && (
                  <>
                    <ul className="mt-3 space-y-3">
                      {NOVIDADES_3_0.map((item) => (
                        <li key={item.titulo}>
                          <p className="text-sm font-semibold text-ink">{item.titulo}</p>
                          <p className="mt-0.5 text-xs leading-relaxed text-sage">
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
                  </>
                )}
              </div>
            </div>

            <Link
              href="/vencimentos"
              prefetch={false}
              onClick={() => setAberto(false)}
              className="block shrink-0 border-t border-pine/10 px-4 py-3 text-center text-sm font-semibold text-honey-deep hover:bg-pine/[0.03]"
            >
              Ver em A pagar / Fixos e Recorrentes
            </Link>
          </div>
        </>
      )}
    </div>
  );
}
