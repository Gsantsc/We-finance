"use client";

// "O que voce quer extratar?" (1.4.0): monta o extrato em PDF/CSV com
// escopo, periodo e filtros, mostrando a previa com os mesmos totais
// que vao para o arquivo. A previa e o arquivo saem da mesma rota
// (/api/extrato/exportar) - o que a pessoa ve e' o que ela baixa.

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import NavBar from "@/components/NavBar";
import ErroBanner from "@/components/ErroBanner";
import Money from "@/components/Money";
import { getJson, mensagemDeErro } from "@/lib/http";
import { formatDateBR, rotuloMesCurto } from "@/lib/formato";
import { dataDeHojeSP } from "@/lib/rules";
import { idiomaAtual, moedaAtual } from "@/lib/dinheiro";
import {
  ROTULO_NATUREZA,
  ROTULO_TIPO,
  type EscopoExtrato,
} from "@/lib/extrato";

type Conta = { id: string; name: string; type: string };
type Categoria = { id: string; name: string; icon?: string };
type Entidade = { id: string; name: string; type?: string };
type FaturaOpcao = { mesFatura: string; vencimento: string; total: number; status: string };
type Cartao = { id: string; name: string; configurado: boolean; faturas: FaturaOpcao[] };
type Item = {
  id: string;
  data: string;
  descricao: string;
  tipo: string;
  natureza: string;
  status: string;
  valor: number;
  direcao: string | null;
  contaNome: string;
  divisaoNome: string | null;
  categoriaNome: string | null;
  parcela: number | null;
  parcelaTotal: number | null;
};
type Previa = {
  escopoRotulo: string;
  periodoRotulo: string;
  fatura: {
    cartao: string;
    mesFatura: string;
    fechamento: string;
    vencimento: string;
    total: number;
    pago: number;
    restante: number;
    status: string;
  } | null;
  itens: Item[];
  totais: {
    receitas: number;
    gastos: number;
    gastosLiquidos: number;
    estornos: number;
    transferencias: number;
    saldoPeriodo: number;
    quantidade: number;
  };
};

const ESCOPOS: { id: EscopoExtrato; titulo: string; texto: string }[] = [
  { id: "geral", titulo: "Geral do período", texto: "Tudo que entrou e saiu, de todas as contas." },
  { id: "fatura", titulo: "Fatura específica", texto: "O PDF de uma fatura do cartão, com compras e estornos." },
  { id: "conta", titulo: "Uma conta", texto: "Só os lançamentos de uma conta." },
  { id: "cartao", titulo: "Um cartão", texto: "Só as compras e estornos de um cartão." },
  { id: "divisao", titulo: "Uma divisão", texto: "Casa, Pessoal ou PJ, separados." },
];

function sinalDoItem(i: Item): number {
  if (i.tipo === "gasto") return -i.valor;
  if (i.tipo === "transferencia") return i.direcao === "saida" ? -i.valor : i.valor;
  return i.valor;
}

function GerarExtrato() {
  const params = useSearchParams();
  const [escopo, setEscopo] = useState<EscopoExtrato>(
    (params.get("escopo") as EscopoExtrato) || "geral"
  );
  const [contaId, setContaId] = useState(params.get("contaId") ?? "");
  const [divisaoId, setDivisaoId] = useState("");
  const [mesFatura, setMesFatura] = useState(params.get("mesFatura") ?? "");
  const [atalho, setAtalho] = useState<"este-mes" | "mes-anterior" | "tudo" | "personalizado">("este-mes");
  const [de, setDe] = useState("");
  const [ate, setAte] = useState(dataDeHojeSP());
  const [tipo, setTipo] = useState("");
  const [natureza, setNatureza] = useState("");
  const [status, setStatus] = useState("");
  const [categoriaId, setCategoriaId] = useState("");
  const [busca, setBusca] = useState("");

  const [contas, setContas] = useState<Conta[]>([]);
  const [cartoes, setCartoes] = useState<Cartao[]>([]);
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [entidades, setEntidades] = useState<Entidade[]>([]);
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [compartilhando, setCompartilhando] = useState(false);
  const [erro, setErro] = useState("");

  useEffect(() => {
    Promise.all([
      getJson<Conta[]>("/api/contas"),
      // A rota devolve { cartoes: [...] } (mesmo contrato das outras
      // telas); ler como array puro quebrava a pagina no .filter.
      getJson<{ cartoes: Cartao[] }>("/api/cartoes"),
      getJson<Categoria[]>("/api/categorias"),
      getJson<Entidade[]>("/api/entidades"),
    ])
      .then(([c, cart, cat, ent]) => {
        setContas(c);
        setCartoes(cart.cartoes);
        setCategorias(cat);
        setEntidades(ent);
      })
      .catch((e) => setErro(mensagemDeErro(e)));
  }, []);

  const cartoesConfigurados = cartoes.filter((c) => c.configurado);
  const faturasDoCartao = useMemo(
    () => cartoesConfigurados.find((c) => c.id === contaId)?.faturas ?? [],
    [cartoesConfigurados, contaId]
  );

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    p.set("escopo", escopo);
    if ((escopo === "conta" || escopo === "cartao" || escopo === "fatura") && contaId) {
      p.set("contaId", contaId);
    }
    if (escopo === "fatura" && mesFatura) p.set("mesFatura", mesFatura);
    if (escopo === "divisao" && divisaoId) p.set("divisaoId", divisaoId);
    if (escopo !== "fatura") {
      if (atalho === "personalizado") {
        if (de) p.set("de", de);
        if (ate) p.set("ate", ate);
      } else {
        p.set("atalho", atalho);
      }
    }
    if (tipo) p.set("tipo", tipo);
    if (natureza) p.set("natureza", natureza);
    if (status) p.set("status", status);
    if (categoriaId) p.set("categoriaId", categoriaId);
    if (busca.trim()) p.set("busca", busca.trim());
    // PDF sai na moeda/idioma escolhidos, sem converter valores.
    p.set("moeda", moedaAtual());
    p.set("idioma", idiomaAtual());
    return p.toString();
  }, [escopo, contaId, divisaoId, mesFatura, atalho, de, ate, tipo, natureza, status, categoriaId, busca]);

  const faltaEscolha =
    ((escopo === "conta" || escopo === "cartao" || escopo === "fatura") && !contaId) ||
    (escopo === "fatura" && !mesFatura) ||
    (escopo === "divisao" && !divisaoId);

  useEffect(() => {
    if (faltaEscolha) {
      setPrevia(null);
      return;
    }
    let cancelado = false;
    setCarregando(true);
    const t = setTimeout(() => {
      getJson<Previa>(`/api/extrato/exportar?formato=json&${qs}`)
        .then((r) => {
          if (cancelado) return;
          setPrevia(r);
          setErro("");
        })
        .catch((e) => {
          if (cancelado) return;
          setPrevia(null);
          setErro(mensagemDeErro(e));
        })
        .finally(() => {
          if (!cancelado) setCarregando(false);
        });
    }, 250);
    return () => {
      cancelado = true;
      clearTimeout(t);
    };
  }, [qs, faltaEscolha]);

  async function compartilharPdf() {
    if (faltaEscolha || compartilhando) return;
    setCompartilhando(true);
    setErro("");
    try {
      const resp = await fetch(`/api/extrato/exportar?formato=pdf&${qs}`);
      if (!resp.ok) throw new Error("Não foi possível gerar o PDF agora.");
      const blob = await resp.blob();
      const nome =
        resp.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ??
        (escopo === "fatura" ? "fatura-wefinance.pdf" : "extrato-wefinance.pdf");
      const arquivo = new File([blob], nome, { type: "application/pdf" });
      const titulo = escopo === "fatura" ? "Fatura WeFinance" : "Extrato WeFinance";
      if (navigator.canShare?.({ files: [arquivo] })) {
        await navigator.share({ files: [arquivo], title: titulo, text: titulo });
        return;
      }
      // Sem compartilhamento de arquivo (desktop/navegador antigo):
      // abre o PDF para salvar, imprimir ou compartilhar pelo visualizador.
      const url = URL.createObjectURL(blob);
      const janela = window.open(url, "_blank", "noopener,noreferrer");
      if (!janela) {
        const a = document.createElement("a");
        a.href = url;
        a.download = nome;
        a.click();
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") setErro(mensagemDeErro(e));
    } finally {
      setCompartilhando(false);
    }
  }

  return (
    <div>
      <NavBar />
      <main className="mx-auto max-w-4xl space-y-6 px-4 py-8">
        <div>
          <h1 className="font-serif text-3xl text-ink">O que você quer extratar?</h1>
          <p className="mt-1 text-sm text-sage">
            Escolha o recorte e os filtros. A prévia mostra exatamente o que vai para o arquivo.
          </p>
        </div>

        <ErroBanner mensagem={erro} />

        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Escopo do extrato">
          {ESCOPOS.map((e) => (
            <button
              key={e.id}
              onClick={() => setEscopo(e.id)}
              aria-pressed={escopo === e.id}
              className={`rounded-xl border px-4 py-3 text-left transition-colors ${
                escopo === e.id
                  ? "border-pine bg-pine/[0.06]"
                  : "border-pine/15 bg-white/60 hover:bg-pine/[0.03]"
              }`}
            >
              <span className="font-medium text-ink">{e.titulo}</span>
              <span className="mt-0.5 block text-xs text-sage">{e.texto}</span>
            </button>
          ))}
        </section>

        {(escopo === "conta" || escopo === "cartao" || escopo === "fatura") && (
          <section className="card grid gap-3 p-4 sm:grid-cols-2">
            <label className="text-sm">
              <span className="mb-1 block text-sage">{escopo === "conta" ? "Conta" : "Cartão"}</span>
              <select
                value={contaId}
                onChange={(e) => {
                  setContaId(e.target.value);
                  setMesFatura("");
                }}
                className="input w-full"
              >
                <option value="">Escolha…</option>
                {(escopo === "conta" ? contas : cartoes).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            {escopo === "fatura" && (
              <label className="text-sm">
                <span className="mb-1 block text-sage">Fatura (mês do vencimento)</span>
                <select
                  value={mesFatura}
                  onChange={(e) => setMesFatura(e.target.value)}
                  className="input w-full"
                  disabled={!contaId}
                >
                  <option value="">Escolha…</option>
                  {faturasDoCartao.map((f) => (
                    <option key={f.mesFatura} value={f.mesFatura}>
                      {rotuloMesCurto(f.mesFatura)} — vence {formatDateBR(f.vencimento)}
                    </option>
                  ))}
                </select>
                {contaId && faturasDoCartao.length === 0 && (
                  <span className="mt-1 block text-xs text-clay">
                    Este cartão ainda não tem fechamento e vencimento cadastrados.{" "}
                    <Link href="/contas" className="link-honey">Configurar em Contas e cartões</Link>
                  </span>
                )}
              </label>
            )}
          </section>
        )}

        {escopo === "divisao" && (
          <section className="card p-4">
            <label className="text-sm">
              <span className="mb-1 block text-sage">Divisão</span>
              <select
                value={divisaoId}
                onChange={(e) => setDivisaoId(e.target.value)}
                className="input w-full sm:w-72"
              >
                <option value="">Escolha…</option>
                {entidades.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </label>
          </section>
        )}

        {escopo !== "fatura" && (
          <section className="card space-y-3 p-4">
            <p className="text-sm font-medium text-ink">Período</p>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["este-mes", "Este mês"],
                  ["mes-anterior", "Mês anterior"],
                  ["tudo", "Tudo"],
                  ["personalizado", "Escolher datas"],
                ] as const
              ).map(([id, rotulo]) => (
                <button
                  key={id}
                  onClick={() => setAtalho(id)}
                  aria-pressed={atalho === id}
                  className={`rounded-full px-3 py-1.5 text-sm ${
                    atalho === id ? "bg-pine text-cream" : "bg-pine/[0.06] text-ink hover:bg-pine/10"
                  }`}
                >
                  {rotulo}
                </button>
              ))}
            </div>
            {atalho === "personalizado" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm">
                  <span className="mb-1 block text-sage">De</span>
                  <input type="date" value={de} onChange={(e) => setDe(e.target.value)} className="input w-full" />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-sage">Até</span>
                  <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} className="input w-full" />
                </label>
              </div>
            )}
          </section>
        )}

        <section className="card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-sm">
            <span className="mb-1 block text-sage">Tipo</span>
            <select value={tipo} onChange={(e) => setTipo(e.target.value)} className="input w-full">
              <option value="">Todos</option>
              {Object.entries(ROTULO_TIPO).map(([id, rotulo]) => (
                <option key={id} value={id}>{rotulo}</option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-sage">Natureza</span>
            <select value={natureza} onChange={(e) => setNatureza(e.target.value)} className="input w-full">
              <option value="">Todas</option>
              {Object.entries(ROTULO_NATUREZA).map(([id, rotulo]) => (
                <option key={id} value={id}>{rotulo}</option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-sage">Status</span>
            <select value={status} onChange={(e) => setStatus(e.target.value)} className="input w-full">
              <option value="">Todos</option>
              <option value="pago">Pago</option>
              <option value="pendente">Pendente</option>
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-sage">Categoria</span>
            <select value={categoriaId} onChange={(e) => setCategoriaId(e.target.value)} className="input w-full">
              <option value="">Todas</option>
              {categorias.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.icon ? `${c.icon} ` : ""}{c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm sm:col-span-2">
            <span className="mb-1 block text-sage">Buscar por descrição ou categoria</span>
            <input
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Ex.: mercado, uber, farmácia…"
              className="input w-full"
            />
          </label>
        </section>

        <section className="card space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="eyebrow">Prévia</h2>
              <p className="mt-1 text-sm text-sage">
                {faltaEscolha
                  ? "Faça a escolha acima para ver a prévia."
                  : carregando
                    ? "Montando a prévia…"
                    : previa
                      ? `${previa.escopoRotulo} · ${previa.periodoRotulo} · ${previa.totais.quantidade} lançamento(s)`
                      : "Nenhuma prévia ainda."}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={compartilharPdf}
                disabled={faltaEscolha || compartilhando}
                data-motivo-sem-acao={faltaEscolha ? "Faça a escolha acima primeiro (conta, cartão, fatura ou divisão); aí o PDF libera para compartilhar." : undefined}
                className={`btn-primary text-sm ${faltaEscolha || compartilhando ? "opacity-50" : ""}`}
              >
                {compartilhando ? "Gerando PDF…" : "Compartilhar PDF"}
              </button>
              <a
                href={faltaEscolha ? undefined : `/api/extrato/exportar?formato=pdf&${qs}`}
                download
                aria-disabled={faltaEscolha}
                data-motivo-sem-acao={faltaEscolha ? "Faça a escolha acima primeiro (conta, cartão, fatura ou divisão); aí o PDF libera." : undefined}
                tabIndex={faltaEscolha ? 0 : undefined}
                className={`btn-ghost text-sm ${faltaEscolha ? "opacity-50" : ""}`}
              >
                Baixar PDF
              </a>
              <a
                href={faltaEscolha ? undefined : `/api/extrato/exportar?formato=csv&${qs}`}
                aria-disabled={faltaEscolha}
                data-motivo-sem-acao={faltaEscolha ? "Faça a escolha acima primeiro (conta, cartão, fatura ou divisão); aí o arquivo libera." : undefined}
                tabIndex={faltaEscolha ? 0 : undefined}
                className={`btn-ghost text-sm ${faltaEscolha ? "opacity-50" : ""}`}
              >
                Baixar CSV
              </a>
              <a
                href={faltaEscolha ? undefined : `/api/extrato/exportar?formato=pdf&${qs}`}
                target="_blank"
                rel="noreferrer"
                aria-disabled={faltaEscolha}
                data-motivo-sem-acao={faltaEscolha ? "Faça a escolha acima primeiro (conta, cartão, fatura ou divisão); aí o arquivo libera." : undefined}
                tabIndex={faltaEscolha ? 0 : undefined}
                className={`btn-ghost text-sm ${faltaEscolha ? "opacity-50" : ""}`}
              >
                Abrir para imprimir
              </a>
            </div>
          </div>

          {previa?.fatura && (
            <div className="grid gap-3 rounded-lg bg-pine/[0.04] px-4 py-3 text-sm sm:grid-cols-4">
              <p>
                <span className="block text-xs text-sage">Fechamento</span>
                {formatDateBR(previa.fatura.fechamento)}
              </p>
              <p>
                <span className="block text-xs text-sage">Vencimento</span>
                {formatDateBR(previa.fatura.vencimento)}
              </p>
              <p>
                <span className="block text-xs text-sage">Total da fatura</span>
                <Money valor={previa.fatura.total} fluxo="neutro" semCor />
              </p>
              <p>
                <span className="block text-xs text-sage">Falta pagar</span>
                <Money valor={previa.fatura.restante} fluxo="neutro" semCor />
              </p>
            </div>
          )}

          {previa && (
            <>
              <div className="grid gap-3 text-sm sm:grid-cols-4">
                <p>
                  <span className="block text-xs text-sage">Receitas</span>
                  <Money valor={previa.totais.receitas} fluxo="entrada" />
                </p>
                <p>
                  <span className="block text-xs text-sage">Gastos{previa.totais.estornos > 0 ? " líquidos" : ""}</span>
                  <Money valor={-previa.totais.gastosLiquidos} fluxo="saida" />
                </p>
                {previa.totais.estornos > 0 && (
                  <p>
                    <span className="block text-xs text-sage">Estornos</span>
                    <Money valor={previa.totais.estornos} fluxo="entrada" />
                  </p>
                )}
                <p>
                  <span className="block text-xs text-sage">Saldo do período</span>
                  <Money valor={previa.totais.saldoPeriodo} fluxo="auto" />
                </p>
              </div>

              <div className="max-h-96 overflow-y-auto rounded-lg border border-pine/10">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-pine/[0.05] text-left text-xs text-sage">
                    <tr>
                      <th className="px-3 py-2 font-medium">Data</th>
                      <th className="px-3 py-2 font-medium">Descrição</th>
                      <th className="px-3 py-2 font-medium">Tipo</th>
                      <th className="px-3 py-2 text-right font-medium">Valor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previa.itens.slice(0, 200).map((i) => (
                      <tr key={i.id} className="border-t border-pine/8">
                        <td className="whitespace-nowrap px-3 py-2">{formatDateBR(i.data)}</td>
                        <td className="px-3 py-2">
                          {i.descricao}
                          {i.parcela != null && i.parcelaTotal != null && (
                            <span className="text-xs text-sage"> ({i.parcela}/{i.parcelaTotal})</span>
                          )}
                          <span className="block text-xs text-sage">
                            {i.categoriaNome ?? "Sem categoria"} · {i.contaNome}
                            {i.status === "pendente" ? " · pendente" : ""}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-xs">
                          {ROTULO_TIPO[i.tipo as keyof typeof ROTULO_TIPO] ?? i.tipo}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                          <Money valor={sinalDoItem(i)} fluxo="auto" />
                        </td>
                      </tr>
                    ))}
                    {previa.itens.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-3 py-8 text-center text-sage">
                          Nenhum lançamento com estes filtros.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {previa.itens.length > 200 && (
                <p className="text-xs text-sage">
                  Mostrando os primeiros 200 de {previa.itens.length} — o arquivo traz todos.
                </p>
              )}
              <p className="text-xs text-sage">
                Transferências e estornos aparecem identificados, mas não contam como receita nem
                gasto nos totais.
              </p>
            </>
          )}
        </section>
      </main>
    </div>
  );
}

export default function GerarExtratoPage() {
  return (
    <Suspense fallback={null}>
      <GerarExtrato />
    </Suspense>
  );
}
