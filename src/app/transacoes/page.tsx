"use client";

// Extrato: achar e conferir (Pacote 2).
// - Busca sem acento + filtros (conta/cartão segregado, categoria
//   segregada por tipo, tipo, pago/pendente, faixa de valor) com o
//   recorte feito no servidor, antes da paginação, e total do recorte
//   inteiro conferindo com as linhas.
// - Celular: filtros recolhíveis (+/−), grade fixa sem espremer.
//   Desktop: barra de filtros larga, sempre aberta.
// - Novo lançamento e edição usam o MESMO formulário do Lançar
//   (LancamentoForm / EditarLancamentoFolha): o tipo define o sinal,
//   nada de digitar menos nem categoria misturada.
// - Carregando, vazio e erro são estados diferentes: falha nunca vira
//   "nenhuma transação".

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import CampoMoeda from "@/components/CampoMoeda";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import NavBar from "@/components/NavBar";
import ErroBanner from "@/components/ErroBanner";
import { EstadoCarregando, EstadoErro, EstadoVazio } from "@/components/EstadoLista";
import { getJson, postJson, mensagemDeErro } from "@/lib/http";
import { formatDateBR } from "@/lib/formato";
import { t as tr, tituloDoMes } from "@/lib/i18n";
import { addMonthKey, dataDeHojeSP, lerValorBR, mesDeHojeSP } from "@/lib/rules";
import AcoesDaLinha from "@/components/AcoesDaLinha";
import { avisarSemAcao } from "@/components/AvisoSemAcao";
import Money from "@/components/Money";
import OpcoesContasAgrupadas from "@/components/OpcoesContas";
import { agruparLancamentosPorDia } from "@/lib/inicio";
import { idiomaAtual, moedaAtual } from "@/lib/dinheiro";
import { BotaoPreviaPdf } from "@/components/PreviaPdf";
import { FolhaLancamento, type LancamentoDetalheDados } from "@/components/DetalheLancamento";
import { apagarLancamento } from "@/lib/apagarLancamento";
import { motivoNaoEditar } from "@/lib/detalheLancamento";
import FolhaDetalhe from "@/components/FolhaDetalhe";
import EditarLancamentoFolha from "@/components/EditarLancamento";
import LancamentoForm from "@/components/LancamentoForm";
import {
  FILTROS_EXTRATO_VAZIOS,
  contarFiltrosAtivos,
  lancamentoPendente,
  queryDosFiltros,
  type FiltrosExtrato,
  type StatusFiltroExtrato,
  type TipoFiltroExtrato,
  type TotaisRecorte,
} from "@/lib/filtrosExtrato";

type Category = { id: string; name: string; icon: string; isIncome?: boolean };
type Account = {
  id: string;
  name: string;
  type?: string;
  closingDay?: number | null;
  dueDay?: number | null;
  entity?: { id: string; name: string } | null;
};
type Divisao = { id: string; pessoa: string; parte: number; status: string };
type Transaction = {
  id: string;
  description: string;
  amount: number;
  date: string;
  type?: string;
  paidAt?: string | null;
  transferGroupId?: string | null;
  transferDirection?: string | null;
  estornoOfId?: string | null;
  account: Account;
  category?: Category | null;
  installmentNumber?: number | null;
  installmentTotal?: number | null;
  divisoes?: Divisao[];
};

const PAGINA = 50;

const ROTULO_TIPO: Record<TipoFiltroExtrato, string> = {
  despesa: "Despesa",
  receita: "Receita",
  transferencia: "Transferência",
  estorno: "Estorno",
};

function TransacoesLista() {
  const params = useSearchParams();
  const editarId = params.get("editar") ?? "";
  // A URL manda quando vem de fora (clique numa categoria do gráfico):
  // vira o filtro de categoria inicial, visível e limpável no painel.
  const [filtros, setFiltros] = useState<FiltrosExtrato>(() => ({
    ...FILTROS_EXTRATO_VAZIOS,
    categoryId: params.get("categoria") ?? "",
    accountId: params.get("conta") ?? "",
  }));
  const [buscaTexto, setBuscaTexto] = useState("");
  const [valorTexto, setValorTexto] = useState({ min: "", max: "" });
  const [filtrosAbertos, setFiltrosAbertos] = useState(false);
  const [mes, setMes] = useState(() => params.get("mes") || mesDeHojeSP());
  const [verTudo, setVerTudo] = useState(false);
  // Exportar claro (2026-12-23): 4 modos explicados, com previa de
  // contagem/total antes de gerar. Fatura completa nunca e' cortada
  // por periodo/filtro - era o PDF de cartao saindo incompleto.
  type ModoExportar = "geral" | "fatura" | "conta" | "cartao";
  const [modoExportar, setModoExportar] = useState<ModoExportar>("geral");
  const [contaExportarId, setContaExportarId] = useState("");
  const [cartaoExportarId, setCartaoExportarId] = useState("");
  const [mesFaturaExportar, setMesFaturaExportar] = useState(() => addMonthKey(mesDeHojeSP(), 1));
  const [previaExportar, setPreviaExportar] = useState<{
    escopoRotulo: string;
    periodoRotulo: string;
    fatura: { total: number; pago: number; restante: number; vencimento: string } | null;
    totais: { receitas: number; gastosLiquidos: number; saldoPeriodo: number; quantidade: number };
  } | null>(null);
  const [previaCarregando, setPreviaCarregando] = useState(false);
  const [previaErro, setPreviaErro] = useState("");
  // BUG-06: versao dos dados da tela. Toda mutacao (editar, apagar,
  // estornar, lancar, desfazer) recarrega a lista via load(), que sobe
  // esta versao; a previa de exportacao depende dela e RECALCULA -
  // antes ela so dependia da query do recorte e ficava com o valor
  // velho (editou R$ 40 -> R$ 4.000 e a previa/PDF saiam com R$ 40).
  const [dadosVersao, setDadosVersao] = useState(0);
  const exportarInicializado = useRef(false);

  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [resumo, setResumo] = useState<TotaisRecorte | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [jaCarregou, setJaCarregou] = useState(false);
  const [carregandoMais, setCarregandoMais] = useState(false);
  // Erro da LISTA (vira estado com tentar de novo) separado do erro de
  // ação (apagar/estornar) e do erro dos seletores de filtro.
  const [erroLista, setErroLista] = useState("");
  const [erroFiltros, setErroFiltros] = useState("");
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [apagandoId, setApagandoId] = useState<string | null>(null);
  const [lancando, setLancando] = useState(false);
  const [editando, setEditando] = useState<Transaction | null>(null);
  const [detalhe, setDetalhe] = useState<Transaction | null>(null);
  const [estornando, setEstornando] = useState<Transaction | null>(null);
  const [estornoForm, setEstornoForm] = useState({ valor: "", data: dataDeHojeSP() });
  const [salvandoEstorno, setSalvandoEstorno] = useState(false);
  const [erroEstorno, setErroEstorno] = useState("");
  const [editarAberto, setEditarAberto] = useState(false);
  const pedidoRef = useRef(0);

  const qsBase = (verTudo ? "" : `&mes=${mes}`) + queryDosFiltros(filtros);
  // Exportar o MESMO recorte da tela (Extrato unificado): PDF/CSV/
  // imprimir saem dos filtros atuais, sem tela separada.
  const qsExportar = (() => {
    const p = new URLSearchParams();
    p.set("escopo", modoExportar);
    if (modoExportar === "fatura") {
      // So cartao + mes da fatura: periodo e filtros nao entram, para
      // a fatura sair COMPLETA com todos os itens e o total oficial.
      if (cartaoExportarId) p.set("contaId", cartaoExportarId);
      p.set("mesFatura", mesFaturaExportar);
    } else {
      if (modoExportar === "conta" && contaExportarId) p.set("contaId", contaExportarId);
      if (modoExportar === "cartao" && cartaoExportarId) p.set("contaId", cartaoExportarId);
      if (!verTudo) {
        const [ano, m] = mes.split("-").map(Number);
        p.set("de", `${mes}-01`);
        p.set("ate", `${mes}-${String(new Date(ano, m, 0).getDate()).padStart(2, "0")}`);
      } else p.set("atalho", "tudo");
      // Filtros da tela valem nestes modos (e a previa mostra o efeito).
      if (filtros.busca) p.set("busca", filtros.busca);
      if (filtros.categoryId) p.set("categoriaId", filtros.categoryId);
      if (filtros.tipo) p.set("tipo", filtros.tipo === "despesa" ? "gasto" : filtros.tipo);
      if (filtros.status) p.set("status", filtros.status);
      if (filtros.valorMinCents != null) p.set("valorMin", String(filtros.valorMinCents));
      if (filtros.valorMaxCents != null) p.set("valorMax", String(filtros.valorMaxCents));
    }
    p.set("moeda", moedaAtual());
    p.set("idioma", idiomaAtual());
    return p.toString();
  })();
  const exportarPronto =
    modoExportar === "geral" ||
    (modoExportar === "conta" && !!contaExportarId) ||
    ((modoExportar === "cartao" || modoExportar === "fatura") && !!cartaoExportarId);

  // Padroes do exportar quando as contas chegam: se a tela abriu
  // filtrada num cartao, o modo ja nasce Fatura completa nele.
  useEffect(() => {
    if (exportarInicializado.current || accounts.length === 0) return;
    exportarInicializado.current = true;
    const primeiraConta = accounts.find((a) => a.type !== "CARTAO");
    const primeiroCartao = accounts.find((a) => a.type === "CARTAO");
    if (primeiraConta) setContaExportarId(primeiraConta.id);
    if (primeiroCartao) setCartaoExportarId(primeiroCartao.id);
    const filtrada = accounts.find((a) => a.id === filtros.accountId);
    if (filtrada?.type === "CARTAO") {
      setCartaoExportarId(filtrada.id);
      setModoExportar("fatura");
    } else if (filtrada) {
      setContaExportarId(filtrada.id);
      setModoExportar("conta");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accounts]);

  // Previa antes de gerar: contagem e total do arquivo, do mesmo
  // calculo do servidor (formato=json leve). Erro vira explicacao,
  // nunca zero enganoso; previa velha nao libera download.
  useEffect(() => {
    if (!exportarPronto) {
      setPreviaExportar(null);
      setPreviaErro("");
      return;
    }
    let vivo = true;
    setPreviaCarregando(true);
    const id = setTimeout(() => {
      getJson<typeof previaExportar>(`/api/extrato/exportar?formato=json&leve=1&${qsExportar}`)
        .then((d) => {
          if (!vivo) return;
          setPreviaExportar(d);
          setPreviaErro("");
        })
        .catch((e) => {
          if (!vivo) return;
          setPreviaExportar(null);
          setPreviaErro(mensagemDeErro(e));
        })
        .finally(() => {
          if (vivo) setPreviaCarregando(false);
        });
    }, 300);
    return () => {
      vivo = false;
      clearTimeout(id);
    };
    // dadosVersao no deps: mutacao na tela invalida a previa (BUG-06).
  }, [qsExportar, exportarPronto, dadosVersao]);

  const filtrosAtivos = contarFiltrosAtivos(filtros);
  const fim = resumo != null && transactions.length >= resumo.quantidade;

  const load = useCallback(async () => {
    const pedido = ++pedidoRef.current;
    setCarregando(true);
    const [txRes, accRes, catRes] = await Promise.allSettled([
      getJson<{ itens: Transaction[]; resumo: TotaisRecorte }>(
        `/api/transacoes?limit=${PAGINA}&resumo=1${qsBase}`
      ),
      getJson<Account[]>("/api/contas"),
      getJson<Category[]>("/api/categorias"),
    ]);
    if (pedido !== pedidoRef.current) return; // resposta velha não sobrescreve
    if (txRes.status === "fulfilled") {
      setTransactions(txRes.value.itens ?? []);
      setResumo(txRes.value.resumo ?? null);
      setErroLista("");
      // Lista nova na tela = previa de exportacao velha: invalida (BUG-06).
      setDadosVersao((v) => v + 1);
    } else {
      // Falha não apaga o que já estava na tela nem finge lista vazia.
      setErroLista(mensagemDeErro(txRes.reason));
    }
    const falhasFiltro: string[] = [];
    if (accRes.status === "fulfilled") setAccounts(accRes.value);
    else falhasFiltro.push("as contas e cartões");
    if (catRes.status === "fulfilled") setCategories(catRes.value);
    else falhasFiltro.push("as categorias");
    setErroFiltros(
      falhasFiltro.length
        ? `Não consegui carregar ${falhasFiltro.join(" e ")} dos filtros. Os seletores podem estar incompletos — tente de novo.`
        : ""
    );
    setCarregando(false);
    setJaCarregou(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qsBase]);

  useEffect(() => {
    load();
  }, [load]);

  // Busca e faixa de valor aplicam com uma pausa curta, para não
  // disparar uma consulta por tecla.
  useEffect(() => {
    const id = setTimeout(() => {
      setFiltros((f) => (f.busca === buscaTexto.trim() ? f : { ...f, busca: buscaTexto.trim() }));
    }, 350);
    return () => clearTimeout(id);
  }, [buscaTexto]);
  useEffect(() => {
    const id = setTimeout(() => {
      const cents = (v: string) => {
        const n = lerValorBR(v);
        return n == null || n < 0 ? null : Math.round(n * 100);
      };
      const min = cents(valorTexto.min);
      const max = cents(valorTexto.max);
      setFiltros((f) =>
        f.valorMinCents === min && f.valorMaxCents === max
          ? f
          : { ...f, valorMinCents: min, valorMaxCents: max }
      );
    }, 500);
    return () => clearTimeout(id);
  }, [valorTexto]);

  async function carregarMais() {
    setCarregandoMais(true);
    try {
      const mais = await getJson<{ itens: Transaction[]; resumo: TotaisRecorte }>(
        `/api/transacoes?limit=${PAGINA}&offset=${transactions.length}&resumo=1${qsBase}`
      );
      setTransactions((atual) => {
        const vistos = new Set(atual.map((t) => t.id));
        return [...atual, ...(mais.itens ?? []).filter((t) => !vistos.has(t.id))];
      });
      setResumo(mais.resumo ?? resumo);
      setErroLista("");
    } catch (e) {
      setErroLista(mensagemDeErro(e));
    } finally {
      setCarregandoMais(false);
    }
  }

  function limparFiltros() {
    setFiltros(FILTROS_EXTRATO_VAZIOS);
    setBuscaTexto("");
    setValorTexto({ min: "", max: "" });
  }

  function paraDetalhe(t: Transaction): LancamentoDetalheDados & {
    accountId?: string;
    categoryId?: string;
  } {
    return {
      id: t.id,
      description: t.description,
      amount: t.amount,
      date: t.date,
      type: t.type,
      transferGroupId: t.transferGroupId,
      transferDirection: t.transferDirection,
      estornoOfId: t.estornoOfId,
      installmentNumber: t.installmentNumber,
      installmentTotal: t.installmentTotal,
      accountId: t.account?.id,
      categoryId: t.category?.id,
      accountName: t.account?.name,
      accountType: t.account?.type,
      entityName: t.account?.entity?.name,
      categoryName: t.category?.name,
      categoryIcon: t.category?.icon,
      divisoes: t.divisoes,
    };
  }

  async function apagar(t: Transaction) {
    setApagandoId(t.id);
    try {
      const exclusaoId = await apagarLancamento(paraDetalhe(t));
      if (exclusaoId !== null) {
        await load();
        setErro("");
      }
      return exclusaoId;
    } catch (e) {
      setErro(mensagemDeErro(e));
      return null;
    } finally {
      setApagandoId(null);
    }
  }

  function abrirEdicao(t: Transaction) {
    if (t.type === "estorno") {
      avisarSemAcao("Estorno não se edita: apague e registre de novo se o valor estiver errado.");
      return;
    }
    setDetalhe(null);
    setEditando(t);
  }

  async function confirmarEstorno(e: React.FormEvent) {
    e.preventDefault();
    if (!estornando || salvandoEstorno) return;
    const valor = lerValorBR(estornoForm.valor);
    if (valor == null || valor <= 0) {
      setErroEstorno(tr("extrato.erroValorDevolvido"));
      return;
    }
    setErroEstorno("");
    setSalvandoEstorno(true);
    try {
      await postJson("/api/estornos", {
        transactionId: estornando.id,
        amount: valor,
        date: estornoForm.data,
      });
      setEstornando(null);
      setDetalhe(null);
      await load();
      setErro("");
    } catch (err) {
      // Dentro da folha do estorno, nao atras dela (Pacote 1).
      setErroEstorno(mensagemDeErro(err));
    } finally {
      setSalvandoEstorno(false);
    }
  }

  // Chegou com ?editar=id: abre a folha de edição já preenchida.
  useEffect(() => {
    if (!editarId || editarAberto || carregando) return;
    const alvo = transactions.find((t) => t.id === editarId);
    if (alvo && !motivoNaoEditar(paraDetalhe(alvo))) {
      setEditarAberto(true);
      setEditando(alvo);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editarId, editarAberto, carregando, transactions]);

  const transacoesPorDia = agruparLancamentosPorDia(transactions, dataDeHojeSP(), idiomaAtual());
  const contaFiltrada = accounts.find((a) => a.id === filtros.accountId);
  const recorteTemCartao =
    contaFiltrada?.type === "CARTAO" ||
    transactions.some((t) => t.account?.type === "CARTAO");
  const nomeCategoriaFiltrada = categories.find((c) => c.id === filtros.categoryId)?.name;
  const catsDespesa = categories.filter((c) => !c.isIncome);
  const catsReceita = categories.filter((c) => c.isIncome);
  const moedaChip = (cents: number) =>
    (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

  const chipsAtivos: string[] = [
    ...(filtros.busca ? [`“${filtros.busca}”`] : []),
    ...(contaFiltrada ? [contaFiltrada.name] : []),
    ...(filtros.categoryId ? [nomeCategoriaFiltrada ?? "Categoria escolhida"] : []),
    ...(filtros.tipo ? [ROTULO_TIPO[filtros.tipo]] : []),
    ...(filtros.status ? [filtros.status === "pago" ? "Pago" : "Pendente"] : []),
    ...(filtros.valorMinCents != null || filtros.valorMaxCents != null
      ? [
          `Valor${filtros.valorMinCents != null ? ` de ${moedaChip(filtros.valorMinCents)}` : ""}${filtros.valorMaxCents != null ? ` até ${moedaChip(filtros.valorMaxCents)}` : ""}`,
        ]
      : []),
  ];

  const campoFiltro = "input w-full";
  const rotuloFiltro = "mb-1 block text-xs font-medium text-sage";

  return (
    <div>
      <NavBar />
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-serif text-3xl text-ink">{tr("nav.extrato")}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/categorias" className="btn-ghost">{tr("nav.categorias")}</Link>
            <a href="#exportar-extrato" className="btn-ghost">Exportar ↓</a>
            <Link href="/importar-extrato" className="btn-ghost">{tr("nav.importarExtrato")}</Link>
            <Link href="/novo?modo=transferir" className="btn-ghost">{tr("comum.transferir")}</Link>
            <button onClick={() => setLancando(true)} className="btn-primary">
              {tr("extrato.novoLancamento")}
            </button>
          </div>
        </div>

        <ErroBanner mensagem={erro} />
        {aviso && (
          <p className="rounded-xl bg-pine/10 px-4 py-3 text-sm font-medium text-pine">{aviso}</p>
        )}

        {estornando && (
          <FolhaDetalhe tamanho="media" eyebrow="Estorno" titulo="Estornar compra" aoFechar={() => setEstornando(null)}>
          <form onSubmit={confirmarEstorno} className="grid gap-3">
            {erroEstorno && (
              <ErroBanner
                mensagem={erroEstorno}
                aoTentarDeNovo={() =>
                  confirmarEstorno({ preventDefault: () => {} } as React.FormEvent)
                }
              />
            )}
            <p className="text-sm text-ink">
              Estornar <strong>{estornando.description}</strong> — o banco devolveu o dinheiro
              (compra cancelada, por exemplo). O valor sai da fatura do cartão, o acerto de quem
              dividiu é recalculado e o estorno não conta como receita.
            </p>
            <label className="text-sm">
              <span className="mb-1 block text-sage">{tr("extrato.valorDevolvido")}</span>
              <CampoMoeda
                valor={estornoForm.valor}
                aoMudar={(v) => setEstornoForm({ ...estornoForm, valor: v })}
                className="input w-full"
              />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-sage">{tr("extrato.dataEstorno")}</span>
              <input
                type="date"
                value={estornoForm.data}
                onChange={(e) => setEstornoForm({ ...estornoForm, data: e.target.value })}
                className="input w-full"
              />
            </label>
            <div className="flex items-end gap-2">
              <button type="submit" disabled={salvandoEstorno} className="btn-primary disabled:opacity-60">
                {salvandoEstorno ? tr("extrato.registrando") : tr("extrato.confirmarEstorno")}
              </button>
              <button type="button" onClick={() => setEstornando(null)} className="btn-ghost">
                {tr("comum.cancelar")}
              </button>
            </div>
          </form>
          </FolhaDetalhe>
        )}

        {/* Mesma navegação do painel e de contas a pagar. */}
        <section className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => { setVerTudo(false); setMes((m) => addMonthKey(m, -1)); }}
            className="btn-ghost"
            aria-label={tr("comum.mesAnterior")}
            disabled={verTudo}
          >
            ‹
          </button>
          <span className="min-w-[150px] text-center font-medium text-ink">
            {verTudo ? tr("extrato.todosMeses") : tituloDoMes(mes)}
          </span>
          <button
            onClick={() => { setVerTudo(false); setMes((m) => addMonthKey(m, 1)); }}
            className="btn-ghost"
            aria-label={tr("comum.proximoMes")}
            disabled={verTudo}
          >
            ›
          </button>
          {!verTudo && mes !== mesDeHojeSP() && (
            <button onClick={() => setMes(mesDeHojeSP())} className="link-honey text-sm">
              {tr("comum.voltarMesAtual")}
            </button>
          )}
          <button onClick={() => setVerTudo((v) => !v)} className="btn-ghost text-sm">
            {verTudo ? tr("extrato.verPorMes") : tr("extrato.verHistoricoTodo")}
          </button>
        </section>

        {/* Busca + filtros. Celular: recolhível com +/− e selo de ativos,
            sem espremer a grade da lista. Desktop: barra larga aberta. */}
        <section className="card overflow-hidden" aria-label="Buscar e filtrar lançamentos">
          <div className="flex items-center gap-2 px-4 py-3">
            <label className="min-w-0 flex-1">
              <span className="sr-only">Buscar lançamento</span>
              <input
                type="search"
                value={buscaTexto}
                onChange={(e) => setBuscaTexto(e.target.value)}
                placeholder="Buscar: mercado, açaí, nome da pessoa…"
                className="input w-full"
              />
            </label>
            <button
              type="button"
              onClick={() => setFiltrosAbertos((v) => !v)}
              aria-expanded={filtrosAbertos}
              className="btn-ghost shrink-0 lg:hidden"
            >
              Filtros{filtrosAtivos > 0 ? ` (${filtrosAtivos})` : ""}{" "}
              <span aria-hidden="true">{filtrosAbertos ? "−" : "+"}</span>
            </button>
          </div>

          {chipsAtivos.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 px-4 pb-3">
              <span className="text-xs text-sage">Mostrando só:</span>
              {chipsAtivos.map((chip) => (
                <span key={chip} className="chip bg-honey/15 text-honey-deep">{chip}</span>
              ))}
              <button type="button" onClick={limparFiltros} className="link-honey text-sm">
                Limpar filtros
              </button>
            </div>
          )}

          <div className={`${filtrosAbertos ? "block" : "hidden"} border-t border-pine/8 px-4 py-4 lg:block`}>
            {erroFiltros && (
              <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-clay/25 bg-clay/8 px-3 py-2 text-sm text-clay">
                <span>⚠ {erroFiltros}</span>
                <button type="button" onClick={load} className="font-semibold underline underline-offset-2">
                  Tentar de novo
                </button>
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
              <label className="text-sm">
                <span className={rotuloFiltro}>Conta ou cartão</span>
                <select
                  value={filtros.accountId}
                  onChange={(e) => setFiltros({ ...filtros, accountId: e.target.value })}
                  className={campoFiltro}
                >
                  <option value="">Todas</option>
                  <OpcoesContasAgrupadas contas={accounts} />
                </select>
              </label>
              <label className="text-sm">
                <span className={rotuloFiltro}>Categoria</span>
                <select
                  value={filtros.categoryId}
                  onChange={(e) => setFiltros({ ...filtros, categoryId: e.target.value })}
                  className={campoFiltro}
                >
                  <option value="">Todas</option>
                  {catsDespesa.length > 0 && (
                    <optgroup label="Despesas">
                      {catsDespesa.map((c) => (
                        <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
                      ))}
                    </optgroup>
                  )}
                  {catsReceita.length > 0 && (
                    <optgroup label="Receitas">
                      {catsReceita.map((c) => (
                        <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </label>
              <label className="text-sm">
                <span className={rotuloFiltro}>Tipo</span>
                <select
                  value={filtros.tipo}
                  onChange={(e) =>
                    setFiltros({ ...filtros, tipo: e.target.value as TipoFiltroExtrato | "" })
                  }
                  className={campoFiltro}
                >
                  <option value="">Todos</option>
                  {(Object.keys(ROTULO_TIPO) as TipoFiltroExtrato[]).map((tipo) => (
                    <option key={tipo} value={tipo}>{ROTULO_TIPO[tipo]}</option>
                  ))}
                </select>
              </label>
              <label className="text-sm">
                <span className={rotuloFiltro}>Pago ou pendente</span>
                <select
                  value={filtros.status}
                  onChange={(e) =>
                    setFiltros({ ...filtros, status: e.target.value as StatusFiltroExtrato | "" })
                  }
                  className={campoFiltro}
                >
                  <option value="">Todos</option>
                  <option value="pago">Pago</option>
                  <option value="pendente">Pendente</option>
                </select>
              </label>
              <label className="text-sm">
                <span className={rotuloFiltro}>Valor de</span>
                <CampoMoeda
                  valor={valorTexto.min}
                  aoMudar={(v) => setValorTexto((atual) => ({ ...atual, min: v }))}
                  className={campoFiltro}
                  aria-label="Valor mínimo"
                />
              </label>
              <label className="text-sm">
                <span className={rotuloFiltro}>Valor até</span>
                <CampoMoeda
                  valor={valorTexto.max}
                  aoMudar={(v) => setValorTexto((atual) => ({ ...atual, max: v }))}
                  className={campoFiltro}
                  aria-label="Valor máximo"
                />
              </label>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs leading-relaxed text-sage">
                <p>
                  <strong className="text-ink">Como os filtros funcionam:</strong> todos valem
                  juntos (E) e recortam a lista e a exportação nos modos Geral, Conta e Cartão.
                  Busca acha por descrição/categoria, sem acento. Conta ou cartão limita a uma
                  origem. Tipo separa despesa, receita, transferência e estorno. Valor de/até é
                  faixa pelo valor absoluto, sem sinal.
                </p>
                <p className="mt-1">
                  Pago ou pendente: pendente é o que ainda não moveu dinheiro (boleto a pagar,
                  receita a receber). Compra no cartão já está na fatura — pendente é a fatura,
                  em A pagar. <strong className="text-ink">Nenhum filtro corta a Fatura completa.</strong>
                </p>
              </div>
              {filtrosAtivos > 0 && (
                <button type="button" onClick={limparFiltros} className="btn-ghost shrink-0 text-sm">
                  Limpar filtros
                </button>
              )}
            </div>
          </div>
        </section>


        {/* Exportar claro: 4 modos, cada um explicado, com previa de
            contagem/total antes de gerar. Fatura completa ignora
            periodo e filtros - todos os itens, total oficial. */}
        <section id="exportar-extrato" className="card scroll-mt-24 px-4 py-4" aria-label="Exportar extrato">
          <h2 className="font-serif text-xl text-ink">Exportar extrato</h2>
          <p className="mt-1 text-sm text-sage">
            Escolha o que vai no arquivo. A prévia abaixo mostra quantos itens e qual total
            saem, antes de gerar.
          </p>

          {contaFiltrada?.type === "CARTAO" && modoExportar !== "fatura" && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-honey/40 bg-honey/10 px-3 py-2 text-sm text-ink">
              <span>
                Você filtrou o cartão <strong>{contaFiltrada.name}</strong>. Exportando pelo
                período, compras de outros meses ficam fora. Para o PDF da fatura inteira:
              </span>
              <button
                type="button"
                className="btn-primary shrink-0"
                onClick={() => {
                  setCartaoExportarId(contaFiltrada.id);
                  setModoExportar("fatura");
                }}
              >
                Fatura completa
              </button>
            </div>
          )}

          <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4" role="radiogroup" aria-label="Modo de exportação">
            {(
              [
                ["geral", "Geral do período", "Tudo o que aparece na lista: todas as contas e cartões no período escolhido, com os filtros da tela."],
                ["fatura", "Fatura completa", "Um cartão, um mês de fatura: TODOS os itens e o total oficial. Período e filtros não cortam nada."],
                ["conta", "Conta", "Só uma conta (corrente, carteira ou cofrinho) no período escolhido, com os filtros da tela."],
                ["cartao", "Cartão no período", "Compras de um cartão pela data da compra no período. Não é a fatura — para a fatura, use o modo ao lado."],
              ] as const
            ).map(([modo, titulo, ajuda]) => (
              <button
                key={modo}
                type="button"
                role="radio"
                aria-checked={modoExportar === modo}
                onClick={() => setModoExportar(modo)}
                className={`rounded-xl border px-3 py-3 text-left transition-colors ${
                  modoExportar === modo
                    ? "border-pine bg-pine/[0.06] ring-1 ring-pine"
                    : "border-pine/15 hover:bg-pine/[0.03]"
                }`}
              >
                <span className="block font-medium text-ink">
                  {modoExportar === modo ? "● " : "○ "}{titulo}
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-sage">{ajuda}</span>
              </button>
            ))}
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {modoExportar === "conta" && (
              <label className="text-sm">
                <span className={rotuloFiltro}>Conta</span>
                <select value={contaExportarId} onChange={(e) => setContaExportarId(e.target.value)} className={campoFiltro}>
                  <option value="">Escolha a conta…</option>
                  {accounts.filter((a) => a.type !== "CARTAO").map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </label>
            )}
            {(modoExportar === "cartao" || modoExportar === "fatura") && (
              <label className="text-sm">
                <span className={rotuloFiltro}>Cartão</span>
                <select value={cartaoExportarId} onChange={(e) => setCartaoExportarId(e.target.value)} className={campoFiltro}>
                  <option value="">Escolha o cartão…</option>
                  {accounts.filter((a) => a.type === "CARTAO").map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </label>
            )}
            {modoExportar === "fatura" && (
              <label className="text-sm">
                <span className={rotuloFiltro}>Mês da fatura (vencimento)</span>
                <select value={mesFaturaExportar} onChange={(e) => setMesFaturaExportar(e.target.value)} className={campoFiltro}>
                  {Array.from({ length: 19 }, (_, i) => addMonthKey(mesDeHojeSP(), i - 12)).map((m) => (
                    <option key={m} value={m}>{tituloDoMes(m)}</option>
                  ))}
                </select>
              </label>
            )}
            {modoExportar !== "fatura" && (
              <p className="self-end text-xs leading-relaxed text-sage">
                Período: <strong className="text-ink">{verTudo ? "histórico todo" : tituloDoMes(mes)}</strong>
                {filtrosAtivos > 0 ? ` · ${filtrosAtivos} filtro(s) da tela valendo` : " · sem filtros"}.
                Troque o mês nas setas acima.
              </p>
            )}
          </div>

          <div className="mt-3 rounded-xl bg-pine/[0.04] px-3 py-3 text-sm" aria-live="polite">
            {!exportarPronto ? (
              <span className="text-sage">Escolha {modoExportar === "conta" ? "a conta" : "o cartão"} para ver a prévia.</span>
            ) : previaCarregando ? (
              <span className="text-sage">Calculando a prévia…</span>
            ) : previaErro ? (
              <span className="text-clay">
                ⚠ {previaErro}
                {modoExportar === "fatura" ? " Confira o cartão e o mês da fatura (vencimento)." : ""}
              </span>
            ) : previaExportar ? (
              <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
                <span className="font-medium text-ink">
                  Prévia: {previaExportar.totais.quantidade} item(ns) · {previaExportar.escopoRotulo}
                  {modoExportar !== "fatura" ? ` · ${previaExportar.periodoRotulo}` : ""}
                </span>
                {previaExportar.fatura ? (
                  <>
                    <span className="text-sage">
                      Total da fatura{" "}
                      <strong className="text-clay"><Money valor={previaExportar.fatura.total} fluxo="neutro" semCor /></strong>
                    </span>
                    <span className="text-sage">
                      Falta pagar{" "}
                      <strong className="text-ink"><Money valor={previaExportar.fatura.restante} fluxo="neutro" semCor /></strong>
                    </span>
                    <span className="text-xs text-sage">Todos os itens, sem corte de período ou filtro.</span>
                  </>
                ) : (
                  <>
                    <span className="text-sage">
                      Entrou <strong className="text-pine-600"><Money valor={previaExportar.totais.receitas} fluxo="neutro" semCor /></strong>
                    </span>
                    <span className="text-sage">
                      Saiu <strong className="text-clay"><Money valor={previaExportar.totais.gastosLiquidos} fluxo="saida" semCor /></strong>
                    </span>
                    <span className="text-sage">
                      Resultado <strong className="text-ink"><Money valor={previaExportar.totais.saldoPeriodo} fluxo="auto" /></strong>
                    </span>
                  </>
                )}
              </div>
            ) : (
              <span className="text-sage">Prévia indisponível.</span>
            )}
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            {previaExportar && !previaCarregando && !previaErro ? (
              <>
                <BotaoPreviaPdf href={`/api/extrato/exportar?formato=pdf&${qsExportar}`} titulo={modoExportar === "fatura" ? "Fatura completa WeFinance" : "Extrato WeFinance"} className="btn-primary">
                  Gerar PDF
                </BotaoPreviaPdf>
                <a href={`/api/extrato/exportar?formato=csv&${qsExportar}`} className="btn-ghost">Baixar CSV</a>
                <BotaoPreviaPdf href={`/api/extrato/exportar?formato=pdf&${qsExportar}`} titulo="Extrato WeFinance" className="btn-ghost">
                  Imprimir
                </BotaoPreviaPdf>
              </>
            ) : (
              <button
                type="button"
                className="btn-primary opacity-60"
                onClick={() =>
                  avisarSemAcao(
                    previaErro
                      ? `Ainda não dá para gerar: ${previaErro}`
                      : "Espere a prévia terminar de calcular para gerar o arquivo certo."
                  )
                }
              >
                Gerar PDF
              </button>
            )}
          </div>
        </section>

        {/* Total do recorte inteiro (não só da página), conferindo com a
            lista filtrada. Enquanto recarrega ou se falhou, nenhum zero
            enganoso: some o total e fica o estado de verdade. */}
        {!carregando && !erroLista && resumo && (
          <section className="card px-4 py-3 text-sm" aria-label="Total do recorte">
            <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
              <span className="font-medium text-ink">
                {filtrosAtivos > 0 ? "Total do recorte" : "Total do período"}:{" "}
                {resumo.quantidade} lançamento(s)
              </span>
              <span className="text-sage">
                Entrou{" "}
                <strong className="text-pine-600">
                  <Money valor={resumo.entrouCents / 100} fluxo="neutro" semCor />
                </strong>
              </span>
              <span className="text-sage">
                Saiu{" "}
                <strong className="text-clay">
                  <Money valor={resumo.saiuCents / 100} fluxo="saida" semCor />
                </strong>
              </span>
              <span className="text-sage">
                Resultado{" "}
                <strong className="text-ink">
                  <Money valor={resumo.resultadoCents / 100} fluxo="auto" />
                </strong>
              </span>
              {resumo.somaCents !== resumo.resultadoCents && (
                <span className="text-sage">
                  Soma das linhas{" "}
                  <strong className="text-ink">
                    <Money valor={resumo.somaCents / 100} fluxo="auto" />
                  </strong>
                </span>
              )}
            </div>
            {filtrosAtivos > 0 && recorteTemCartao && (
              <p className="mt-1.5 text-xs text-sage">
                Isto é um recorte do extrato: os itens de cartão acima são só os que casam com
                o filtro. A fatura completa, com todos os itens, fica em Contas e cartões.
              </p>
            )}
          </section>
        )}
        {carregando && jaCarregou && (
          <p className="text-sm text-sage" aria-live="polite">Atualizando a lista…</p>
        )}

        {/* Grade fixa espelho Meu Controle: descrição/meta no centro,
            valor e ações sempre à direita, segregado por dia. */}
        <div
          className={`card overflow-hidden text-sm ${carregando && jaCarregou ? "pointer-events-none opacity-60" : ""}`}
          aria-busy={carregando}
        >
          {carregando && !jaCarregou && <EstadoCarregando rotulo="Carregando lançamentos…" />}
          {!carregando && erroLista && transactions.length === 0 && (
            <EstadoErro
              titulo="Não consegui carregar os lançamentos."
              mensagem={erroLista}
              aoTentarDeNovo={load}
            />
          )}
          {erroLista && transactions.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-b border-clay/20 bg-clay/8 px-4 py-2.5 text-sm text-clay">
              <span>⚠ Não consegui atualizar a lista ({erroLista}). Mostrando o que já estava aqui.</span>
              <button type="button" onClick={load} className="font-semibold underline underline-offset-2">
                Tentar de novo
              </button>
            </div>
          )}
          {transacoesPorDia.map((grupo) => (
            <section key={grupo.chave}>
              <h2 className="border-t border-pine/8 bg-pine/[0.03] px-4 pb-1 pt-3">
                <span className="eyebrow">{grupo.rotulo}</span>
              </h2>
              <div className="divide-y divide-pine/8">
                {grupo.itens.map((t) => {
                  const pendente = lancamentoPendente({
                    type: t.type,
                    paidAt: t.paidAt,
                    accountType: t.account?.type,
                  });
                  return (
                    <article
                      key={t.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`Ver detalhe de ${t.description}`}
                      onClick={() => setDetalhe(t)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setDetalhe(t);
                        }
                      }}
                      className="grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 px-4 py-3 transition-colors hover:bg-pine/[0.03] active:bg-pine/[0.05]"
                    >
                      <div className="min-w-0">
                        <p className="break-normal font-medium leading-snug text-ink [hyphens:none]">
                          {t.description}
                          {t.installmentTotal && t.installmentTotal > 1 && (
                            <span className="ml-2 chip bg-pine/8 text-pine/70">
                              {t.installmentNumber}/{t.installmentTotal}
                            </span>
                          )}
                        </p>
                        <p className="mt-0.5 break-normal text-xs leading-relaxed text-sage [hyphens:none]">
                          {formatDateBR(t.date)}
                          {t.account?.name ? ` · ${t.account.name}` : ""}
                          {t.account?.entity?.name ? ` · ${t.account.entity.name}` : ""}
                          {" · "}
                          {t.type === "transfer"
                            ? tr("lancar.transferencia")
                            : t.category
                            ? `${t.category.icon} ${t.category.name}`
                            : "-"}
                        </p>
                        {(pendente ||
                          t.type === "transfer" ||
                          t.type === "estorno" ||
                          (t.divisoes && t.divisoes.length > 0)) && (
                          <p className="mt-1.5 flex flex-wrap gap-1.5">
                            {pendente && (
                              <span className="chip bg-honey/15 text-honey-deep">Pendente</span>
                            )}
                            {t.type === "transfer" && (
                              <span className="chip bg-honey/15 text-honey-deep">
                                {t.transferDirection === "saida"
                                  ? tr("extrato.transferenciaSaiu")
                                  : tr("extrato.transferenciaEntrou")}
                              </span>
                            )}
                            {t.type === "estorno" && (
                              <span className="chip bg-pine/8 text-pine/80">{tr("extrato.estornoChip")}</span>
                            )}
                            {t.divisoes && t.divisoes.length > 0 && (
                              <Link href="/dividir" onClick={(e) => e.stopPropagation()} className="chip bg-pine/8 text-pine/70">
                                {tr("extrato.divididoCom", { pessoas: t.divisoes.map((d) => d.pessoa).join(", ") })}
                              </Link>
                            )}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-0.5">
                        <span
                          className={`whitespace-nowrap text-right font-semibold tabular-nums ${
                            t.type === "transfer"
                              ? "text-honey-deep"
                              : t.amount < 0
                              ? "text-clay"
                              : "text-pine-600"
                          }`}
                        >
                          <Money valor={t.amount} fluxo="auto" />
                        </span>
                        <div
                          className="flex items-center justify-end"
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                        >
                          {t.type === "estorno" && (
                            <button
                              onClick={() =>
                                avisarSemAcao(
                                  "Isso já é o estorno — o dinheiro já voltou para a fatura. Para desfazer, apague esta linha."
                                )
                              }
                              aria-label={`Estornar ${t.description}`}
                              title={tr("extrato.estornar")}
                              className="flex h-9 w-9 items-center justify-center rounded-full text-sage transition-colors hover:bg-pine/6 hover:text-pine"
                            >
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5A5.5 5.5 0 0 1 20 14.5 5.5 5.5 0 0 1 14.5 20H11" /></svg>
                            </button>
                          )}
                          {t.type === "expense" && t.account?.type === "CARTAO" && (
                            <button
                              onClick={() => {
                                setErroEstorno("");
                                setEstornando(t);
                                setEstornoForm({ valor: String(Math.abs(t.amount)), data: dataDeHojeSP() });
                                setErro("");
                              }}
                              aria-label={`${tr("extrato.estornar")} ${t.description}`}
                              title={tr("extrato.estornar")}
                              className="flex h-9 w-9 items-center justify-center rounded-full text-sage transition-colors hover:bg-pine/6 hover:text-pine"
                            >
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5A5.5 5.5 0 0 1 20 14.5 5.5 5.5 0 0 1 14.5 20H11" /></svg>
                            </button>
                          )}
                          <AcoesDaLinha
                            icones
                            tipo={t.type === "transfer" ? "a transferência" : t.type === "estorno" ? "o estorno" : "o lançamento"}
                            nome={t.description}
                            consequencia={
                              t.type === "transfer"
                                ? "Os dois lados da transferência serão apagados e os saldos voltam."
                                : t.type === "estorno"
                                ? "A fatura volta a cobrar este valor e o acerto volta ao combinado original."
                                : t.installmentTotal && t.installmentTotal > 1
                                ? `É a parcela ${t.installmentNumber}/${t.installmentTotal}. Só ela será apagada — para apagar as futuras, use A pagar.`
                                : "O saldo da conta volta ao que era antes."
                            }
                            ocupado={apagandoId === t.id}
                            aoEditar={() => abrirEdicao(t)}
                            aoApagar={() => apagar(t)}
                          />
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
          {!carregando && !erroLista && transactions.length === 0 && (
            filtrosAtivos > 0 ? (
              <EstadoVazio
                titulo="Nenhum lançamento com esses filtros."
                ajuda="Não é erro: a busca voltou sem nada neste período. Ajuste ou limpe os filtros para ver o resto."
                acao={
                  <button type="button" onClick={limparFiltros} className="btn-primary">
                    Limpar filtros
                  </button>
                }
              />
            ) : (
              <EstadoVazio
                titulo={tr("extrato.nenhumaTransacao")}
                ajuda={
                  verTudo
                    ? "Quando você lançar algo, ele aparece aqui."
                    : "Nada neste mês ainda. Lance o primeiro ou veja o histórico todo."
                }
                acao={
                  <button type="button" onClick={() => setLancando(true)} className="btn-primary">
                    {tr("extrato.novoLancamento")}
                  </button>
                }
              />
            )
          )}
        </div>

        {!carregando && !erroLista && resumo && resumo.quantidade > 0 && (
          <div className="flex flex-wrap items-center justify-center gap-3 text-sm text-sage">
            <span>
              Mostrando {transactions.length} de {resumo.quantidade} lançamento(s)
              {filtrosAtivos > 0 ? " do recorte" : ""}
            </span>
            {!fim && (
              <button onClick={carregarMais} disabled={carregandoMais} className="btn-ghost">
                {carregandoMais ? tr("comum.carregando") : tr("extrato.carregarMais")}
              </button>
            )}
          </div>
        )}
      </main>

      {/* Novo lançamento: o mesmo formulário do Lançar, em folha
          sobreposta no local — tipo define o sinal, categorias
          segregadas, dividir abaixo de à vista/parcelado. */}
      {lancando && (
        <FolhaDetalhe eyebrow="Lançamento" titulo={tr("extrato.novoLancamento")} aoFechar={() => setLancando(false)}>
          <LancamentoForm
            duasColunas
            aoSalvar={async (m) => {
              setLancando(false);
              setAviso(m);
              setTimeout(() => setAviso(""), 3000);
              await load();
            }}
          />
        </FolhaDetalhe>
      )}
      {detalhe && (
        <FolhaLancamento
          lancamento={paraDetalhe(detalhe)}
          aoFechar={() => setDetalhe(null)}
          ocupado={apagandoId === detalhe.id}
          aoEditar={() => abrirEdicao(detalhe)}
          aoEstornar={
            detalhe.type === "expense" && detalhe.account?.type === "CARTAO"
              ? () => {
                  setErroEstorno(""); setEstornando(detalhe);
                  setEstornoForm({ valor: String(Math.abs(detalhe.amount)), data: dataDeHojeSP() });
                  setErro("");
                }
              : undefined
          }
          motivoEstornar={
            detalhe.type === "estorno"
              ? "Isso já é o estorno — o dinheiro já voltou para a fatura. Para desfazer, apague esta linha."
              : undefined
          }
          aoApagar={() => apagar(detalhe)}
        />
      )}
      {editando && (
        <EditarLancamentoFolha
          lancamento={paraDetalhe(editando)}
          aoFechar={() => setEditando(null)}
          aoSalvar={load}
        />
      )}
    </div>
  );
}

export default function TransacoesPage() {
  // useSearchParams exige Suspense no App Router.
  return (
    <Suspense>
      <TransacoesLista />
    </Suspense>
  );
}
