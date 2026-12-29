"use client";

// Contas a pagar: o que tem que ser pago neste mes e nos proximos.
//
// A lista e' UNIFICADA de proposito. Conta fixa, parcela de compra, parcela de
// emprestimo e despesa avulsa apareciam em telas diferentes, mas para quem paga
// sao a mesma coisa: dinheiro que sai numa data. A origem vira etiqueta, nao
// tela separada.
//
// O status nao e' campo gravado: vem calculado de vencimento x hoje x pagamento.
// Status gravado a mao vira mentira no dia seguinte.

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import CampoMoeda from "@/components/CampoMoeda";
import NavBar from "@/components/NavBar";
import ErroBanner from "@/components/ErroBanner";
import Money from "@/components/Money";
import OpcoesContasAgrupadas from "@/components/OpcoesContas";
import { SkeletonLinha } from "@/components/Skeleton";
import { deleteJson, getJson, postJson, mensagemDeErro } from "@/lib/http";
import Modal from "@/components/Modal";
import { avisarApagado } from "@/components/AvisoDesfazer";
import { formatDateBR, nomesMeses, rotuloMesCurto } from "@/lib/formato";
import { addMonthKey, dataDeHojeSP, lerValorBR, mesDeHojeSP } from "@/lib/rules";
import { divisaoPadraoFixa } from "@/lib/divisoes";
import { FolhaItem } from "@/components/DetalheLancamento";
import { EstadoCarregando, EstadoErro } from "@/components/EstadoLista";

type Status = "pago" | "atrasado" | "em_aberto";
type Origem = "recorrente" | "emprestimo" | "parcela" | "avulsa" | "fatura";

type Item = {
  id: string;
  descricao: string;
  valor: number;
  vencimento: string;
  pagoEm: string | null;
  status: Status;
  origem: Origem;
  categoria: string | null;
  categoriaIcone: string | null;
  categoriaId: string | null;
  conta: string | null;
  dono: string | null;
  donoId: string | null;
  parcela: number | null;
  parcelaTotal: number | null;
  groupId: string | null;
  billId: string | null;
  fatura?: { accountId: string; mesFatura: string; total: number; pago: number; restante: number } | null;
};

type Receita = {
  id: string;
  descricao: string;
  valor: number;
  vencimento: string;
  recebidoEm: string | null;
  status: "recebida" | "a_receber" | "atrasada";
  conta: string | null;
  categoria: string | null;
  billId: string | null;
};

type Dados = {
  month: string;
  itens: Item[];
  receitas: Receita[];
  resumoReceitas: { total: number; recebido: number; aReceber: number };
  resumo: { total: number; pago: number; emAberto: number; atrasado: number; quantidade: number };
  projecao: { month: string; fixas: number; parcelas: number; total: number; receitasFixas: number; liquido: number }[];
};

const ROTULO_STATUS: Record<Status, string> = {
  pago: "Pago",
  atrasado: "Atrasado",
  em_aberto: "Em aberto",
};

const CHIP_STATUS: Record<Status, string> = {
  pago: "bg-pine/10 text-pine",
  atrasado: "bg-clay/15 text-clay",
  em_aberto: "bg-honey/15 text-honey-deep",
};

const ROTULO_ORIGEM: Record<Origem, string> = {
  recorrente: "Recorrente",
  emprestimo: "Empréstimo",
  parcela: "Parcela",
  avulsa: "Avulsa",
  fatura: "Fatura de cartão",
};

function tituloMes(chave: string) {
  const [ano, mes] = chave.split("-");
  return `${nomesMeses[Number(mes) - 1]} de ${ano}`;
}

function ContasAPagar() {
  const pathname = usePathname();
  const focoRecorrencias = pathname === "/recorrencias";
  const [mes, setMes] = useState(mesDeHojeSP);
  const [dados, setDados] = useState<Dados | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [filtroStatus, setFiltroStatus] = useState<"" | Status>("");
  const [filtroCategoria, setFiltroCategoria] = useState("");
  const [filtroDono, setFiltroDono] = useState("");
  const [semConta, setSemConta] = useState<string[]>([]);
  // Item aguardando a escolha do modal de apagar (2.2.0 Fatia 3a).
  const [apagandoItem, setApagandoItem] = useState<Item | null>(null);
  const [recebendo, setRecebendo] = useState<Receita | null>(null);
  const [dividirCom, setDividirCom] = useState("");
  const [editandoItem, setEditandoItem] = useState<Item | null>(null);
  const [edicao, setEdicao] = useState({ description: "", amount: "", escopo: "so_esta" as "so_esta" | "esta_e_futuras" | "todas" });
  const [detalheItem, setDetalheItem] = useState<Item | null>(null);
  const [detalheReceita, setDetalheReceita] = useState<Receita | null>(null);

  const carregar = useCallback(async (chave: string) => {
    setCarregando(true);
    try {
      // Materializa as contas fixas do mes ANTES de listar. E' um POST proprio
      // porque cria dado - o GET da lista so le. Idempotente, entao reabrir o
      // mesmo mes nao duplica nada.
      const g = await postJson<{ semConta: string[] }>(
        `/api/contas-a-pagar/gerar?mes=${chave}`,
        {}
      );
      setSemConta(g.semConta ?? []);
      setDados(await getJson<Dados>(`/api/contas-a-pagar/lista?mes=${chave}`));
      setErro("");
    } catch (e) {
      setErro(mensagemDeErro(e));
      setDados(null);
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    carregar(mes);
  }, [mes, carregar]);

  async function alternarRecebida(r: Receita, comDivisao = false) {
    setOcupado(r.id);
    try {
      await postJson("/api/contas-a-pagar/lista", {
        id: r.id,
        pago: r.status !== "recebida",
        data: r.status !== "recebida" ? dataDeHojeSP() : null,
        divisao:
          comDivisao && dividirCom.trim()
            ? { participantes: [{ nome: dividirCom.trim() }] }
            : null,
      });
      setRecebendo(null);
      setDividirCom("");
      await carregar(mes);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setOcupado(null);
    }
  }

  function abrirEdicaoItem(item: Item) {
    setEditandoItem(item);
    setEdicao({
      description: item.descricao,
      amount: String(item.valor).replace(".", ","),
      escopo: "so_esta",
    });
  }

  async function salvarEdicaoItem() {
    const item = editandoItem;
    if (!item) return;
    setOcupado(item.id);
    try {
      await postJson("/api/contas-a-pagar/lancamento", {
        id: item.id,
        escopo: edicao.escopo,
        description: edicao.description,
        amount: lerValorBR(edicao.amount) ?? 0,
      });
      setEditandoItem(null);
      await carregar(mes);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setOcupado(null);
    }
  }

  async function alternarPago(item: Item) {
    setOcupado(item.id);
    try {
      await postJson("/api/contas-a-pagar/lista", {
        id: item.id,
        pago: item.status !== "pago",
        data: item.status !== "pago" ? dataDeHojeSP() : null,
      });
      await carregar(mes);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setOcupado(null);
    }
  }

  // Em parcela, apagar "esta" e apagar "as futuras" sao acoes
  // diferentes o bastante para merecerem pergunta - no modal proprio,
  // com as tres saidas explicitas. O confirm() antigo tinha a
  // armadilha de "Cancelar" apagar so esta parcela (nao existia
  // "nao apagar nada"); aqui nao apagar e um botao de verdade.
  function excluir(item: Item) {
    setApagandoItem(item);
  }

  async function confirmarExcluir(escopo: "so_esta" | "esta_e_futuras") {
    const item = apagandoItem;
    if (!item) return;
    setOcupado(item.id);
    try {
      const r = await deleteJson<{ exclusaoId?: string | null }>(
        `/api/contas-a-pagar/lancamento?id=${item.id}&escopo=${escopo}`
      );
      setApagandoItem(null);
      avisarApagado(r.exclusaoId);
      await carregar(mes);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setOcupado(null);
    }
  }

  const itens = (dados?.itens ?? [])
    .filter((i) => (filtroStatus ? i.status === filtroStatus : true))
    .filter((i) => (filtroCategoria ? i.categoriaId === filtroCategoria : true))
    .filter((i) =>
      filtroDono ? (filtroDono === "compartilhado" ? !i.donoId : i.donoId === filtroDono) : true
    );

  const categorias = Array.from(
    new Map((dados?.itens ?? []).filter((i) => i.categoriaId).map((i) => [i.categoriaId!, i.categoria!])).entries()
  );
  const donos = Array.from(
    new Map((dados?.itens ?? []).filter((i) => i.donoId).map((i) => [i.donoId!, i.dono!])).entries()
  );
  const hoje = dataDeHojeSP();

  return (
    <div>
      <NavBar />
      <main className="mx-auto max-w-6xl space-y-5 px-3 py-5 sm:space-y-6 sm:px-4 sm:py-8">
        <div>
          <h1 className="font-serif text-3xl text-ink">Contas a pagar</h1>
          <p className="mt-1 text-sm text-sage">
            O que vence no mês e os cadastros que se repetem: salário, aluguel,
            assinaturas, parcelas e gastos avulsos — tudo numa tela só.
          </p>
          <nav aria-label="Seções" className="mt-3 flex flex-wrap gap-2">
            <a href="#vencimentos" className="btn-ghost text-sm">Vencimentos do mês</a>
            <a href="#recorrencias" className="btn-ghost text-sm">🔁 Recorrências cadastradas</a>
          </nav>
        </div>

        {focoRecorrencias && <Recorrencias aoMudar={() => carregar(mes)} abrirInicial />}

        {dados && <ErroBanner mensagem={erro} />}

        {/* Conta fixa cadastrada que nao consegue virar lancamento. Sem este
            aviso ela some da lista e a pessoa acha que perdeu o cadastro. */}
        {semConta.length > 0 && (
          <div className="rounded-xl border border-honey/35 bg-honey/10 px-4 py-3 text-sm">
            <p className="font-medium text-honey-deep">
              {semConta.length === 1
                ? "Uma conta fixa não entrou"
                : `${semConta.length} contas fixas não entraram`}{" "}
              na lista.
            </p>
            <p className="mt-1 text-ink/75">
              {semConta.join(", ")} — não há conta cadastrada para lançar. Crie uma em{" "}
              <a href="/contas" className="link-honey">Contas e cartões</a>.
            </p>
          </div>
        )}

        <section id="vencimentos" className="flex scroll-mt-24 flex-wrap items-center gap-2">
          <button onClick={() => setMes((m) => addMonthKey(m, -1))} className="btn-ghost" aria-label="Mês anterior">‹</button>
          <span className="min-w-[150px] text-center font-medium text-ink">{tituloMes(mes)}</span>
          <button onClick={() => setMes((m) => addMonthKey(m, 1))} className="btn-ghost" aria-label="Próximo mês">›</button>
          {mes !== mesDeHojeSP() && (
            <button onClick={() => setMes(mesDeHojeSP())} className="link-honey text-sm">
              voltar para o mês atual
            </button>
          )}
        </section>

        {dados ? (
          <section className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
            <Resumo rotulo="Total do mês" valor={dados.resumo.total} fluxo="saida" />
            <Resumo rotulo="Já pago" valor={dados.resumo.pago} fluxo="saida" semCor />
            <Resumo rotulo="Em aberto" valor={dados.resumo.emAberto} fluxo="saida" />
            <Resumo rotulo="Atrasado" valor={dados.resumo.atrasado} fluxo="saida" />
          </section>
        ) : erro && !carregando ? (
          <div className="card">
            <EstadoErro titulo="Não consegui carregar o A pagar." mensagem={erro} aoTentarDeNovo={() => carregar(mes)} />
          </div>
        ) : (
          <div className="card"><EstadoCarregando rotulo="Carregando vencimentos…" /></div>
        )}

        {/* VIS-14/15 (lista do Gabriel, 27/12/2026): os tres filtros lado a
            lado tambem no PC (o .input w-full forcava um por linha) e
            rotulos curtos na opcao vazia ("Status", "Categoria", "Pessoa")
            em vez de "Todos os/Todas as", que cortavam no celular. */}
        <section className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
          <select value={filtroStatus} onChange={(e) => setFiltroStatus(e.target.value as "" | Status)} className="input min-w-0 flex-1 text-sm sm:w-auto sm:flex-1" aria-label="Filtrar por status">
            <option value="">Status</option>
            <option value="em_aberto">Em aberto</option>
            <option value="atrasado">Atrasado</option>
            <option value="pago">Pago</option>
          </select>
          <select value={filtroCategoria} onChange={(e) => setFiltroCategoria(e.target.value)} className="input min-w-0 flex-1 text-sm sm:w-auto sm:flex-1" aria-label="Filtrar por categoria">
            <option value="">Categoria</option>
            {categorias.map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
          </select>
          <select value={filtroDono} onChange={(e) => setFiltroDono(e.target.value)} className="input min-w-0 flex-1 text-sm sm:w-auto sm:flex-1" aria-label="Filtrar por responsável">
            <option value="">Pessoa</option>
            {donos.map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
            <option value="compartilhado">Do casal</option>
          </select>
          {(filtroStatus || filtroCategoria || filtroDono) && (
            <button onClick={() => { setFiltroStatus(""); setFiltroCategoria(""); setFiltroDono(""); }} className="link-honey text-sm">
              limpar filtros
            </button>
          )}
          <span className="ml-auto text-xs text-sage">
            {itens.length} de {dados?.resumo.quantidade ?? 0}
          </span>
        </section>

        <div className="card hidden overflow-x-auto md:block">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="bg-pine/[0.04] text-left text-sage">
              <tr>
                <th className="px-4 py-2 font-medium">Vencimento</th>
                <th className="px-4 py-2 font-medium">Descrição</th>
                <th className="px-4 py-2 font-medium">Categoria</th>
                <th className="px-4 py-2 font-medium">Responsável</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 text-right font-medium">Valor</th>
                <th className="px-4 py-2 text-right font-medium">Ações</th>
              </tr>
            </thead>
            <tbody>
              {carregando &&
                Array.from({ length: 5 }, (_, i) => (
                  <tr key={i} className="border-t border-pine/8">
                    <td colSpan={7} className="px-4 py-2"><SkeletonLinha className="h-6 w-full" /></td>
                  </tr>
                ))}

              {!carregando && itens.map((i) => (
                <tr
                  key={i.id}
                  onClick={() => setDetalheItem(i)}
                  className={`cursor-pointer border-t border-pine/8 transition-colors hover:bg-pine/[0.03] ${i.status === "pago" ? "opacity-60" : ""}`}
                >
                  <td className="px-4 py-2 whitespace-nowrap">
                    {formatDateBR(i.vencimento)}
                    {i.status === "atrasado" && (
                      <span className="ml-1.5 text-xs text-clay">
                        {diasDeAtraso(i.vencimento, hoje)}d
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2">
                    {i.descricao}
                    <span className="ml-2 chip bg-pine/8 text-xs text-pine/70">
                      {i.origem === "parcela" || i.origem === "emprestimo"
                        ? `${ROTULO_ORIGEM[i.origem]} ${i.parcela}/${i.parcelaTotal}`
                        : ROTULO_ORIGEM[i.origem]}
                    </span>
                    {i.conta && <span className="block text-xs text-sage">{i.conta}</span>}
                  </td>
                  <td className="px-4 py-2 text-sage">
                    {i.categoria ? `${i.categoriaIcone ?? ""} ${i.categoria}` : "—"}
                  </td>
                  <td className="px-4 py-2 text-sage">{i.dono ?? "Do casal"}</td>
                  <td className="px-4 py-2">
                    <span className={`chip text-xs ${CHIP_STATUS[i.status]}`}>{ROTULO_STATUS[i.status]}</span>
                    {i.pagoEm && <span className="block text-xs text-sage">em {formatDateBR(i.pagoEm)}</span>}
                  </td>
                  <td className="px-4 py-2 text-right"><Money valor={i.valor} fluxo="saida" />
                    {i.fatura && i.fatura.pago > 0 && i.fatura.restante > 0 && (
                      <span className="block text-xs text-sage">
                        falta <Money valor={i.fatura.restante} fluxo="neutro" semCor />
                      </span>
                    )}
                  </td>
                  <td
                    className="px-4 py-2 text-right whitespace-nowrap"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {i.origem === "fatura" ? (
                      <a href="/contas#cartoes" className="link-honey">
                        {i.status === "pago" ? "Ver fatura" : "Pagar fatura"}
                      </a>
                    ) : (
                      <>
                        <button
                          onClick={() => alternarPago(i)}
                          disabled={ocupado === i.id}
                          className="link-honey disabled:opacity-50"
                        >
                          {i.status === "pago" ? "Desmarcar" : "Marcar pago"}
                        </button>
                        {/* NOVO-19: avulsa tambem edita aqui (antes o
                            botao so existia com billId/groupId). */}
                        <button
                          onClick={() => abrirEdicaoItem(i)}
                          disabled={ocupado === i.id}
                          className="ml-3 link-honey disabled:opacity-50"
                        >
                          editar
                        </button>
                        <button
                          onClick={() => excluir(i)}
                          disabled={ocupado === i.id}
                          className="ml-3 text-sage hover:text-clay disabled:opacity-50"
                        >
                          apagar
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}

              {!carregando && dados && itens.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sage">
                    {dados?.resumo.quantidade
                      ? "Nenhuma conta com esses filtros."
                      : "Nada a pagar neste mês."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Celular: cards empilhados em grade fixa — tabela larga cortava e
            cada celula empilhada virava uma linha alta e baguncada. */}
        <div className="space-y-2 md:hidden">
          {carregando && Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="card p-3"><SkeletonLinha className="h-16 w-full" /></div>
          ))}
          {!carregando && itens.map((i) => (
            <article
              key={i.id}
              onClick={() => setDetalheItem(i)}
              className={`card cursor-pointer p-3 ${i.status === "pago" ? "opacity-70" : ""}`}
            >
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
                <div className="min-w-0">
                  <p className="break-words font-medium leading-snug text-ink">{i.descricao}</p>
                  <p className="mt-1 text-xs text-sage">
                    {formatDateBR(i.vencimento)}
                    {i.status === "atrasado" ? ` · ${diasDeAtraso(i.vencimento, hoje)}d de atraso` : ""}
                    {" · "}
                    {i.origem === "parcela" || i.origem === "emprestimo"
                      ? `${ROTULO_ORIGEM[i.origem]} ${i.parcela}/${i.parcelaTotal}`
                      : ROTULO_ORIGEM[i.origem]}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <Money valor={i.valor} fluxo="saida" />
                  {i.fatura && i.fatura.pago > 0 && i.fatura.restante > 0 && (
                    <span className="block text-xs text-sage">falta <Money valor={i.fatura.restante} fluxo="neutro" semCor /></span>
                  )}
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-sage">
                <span className={`chip ${CHIP_STATUS[i.status]}`}>{ROTULO_STATUS[i.status]}{i.pagoEm ? ` em ${formatDateBR(i.pagoEm)}` : ""}</span>
                {i.categoria && <span className="break-words">{i.categoriaIcone ?? ""} {i.categoria}</span>}
                {i.conta && <span className="break-words">· {i.conta}</span>}
                <span>· {i.dono ?? "Do casal"}</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 border-t border-pine/8 pt-2 text-sm" onClick={(e) => e.stopPropagation()}>
                {i.origem === "fatura" ? (
                  <a href="/contas#cartoes" className="link-honey">{i.status === "pago" ? "Ver fatura" : "Pagar fatura"}</a>
                ) : (
                  <>
                    <button onClick={() => alternarPago(i)} disabled={ocupado === i.id} className="link-honey disabled:opacity-50">
                      {i.status === "pago" ? "Desmarcar" : "Marcar pago"}
                    </button>
                    {/* NOVO-19: editar tambem na conta avulsa (celular). */}
                    <button onClick={() => abrirEdicaoItem(i)} disabled={ocupado === i.id} className="link-honey disabled:opacity-50">editar</button>
                    <button onClick={() => excluir(i)} disabled={ocupado === i.id} className="text-sage disabled:opacity-50">apagar</button>
                  </>
                )}
              </div>
            </article>
          ))}
          {!carregando && dados && itens.length === 0 && (
            <div className="card px-4 py-8 text-center text-sage">
              {dados?.resumo.quantidade ? "Nenhuma conta com esses filtros." : "Nada a pagar neste mês."}
            </div>
          )}
        </div>

        {(dados?.receitas ?? []).length > 0 && (
          <section className="space-y-3">
            <div>
              <h2 className="eyebrow">A receber neste mês</h2>
              <p className="mt-1 text-sm text-sage">
                Receitas fixas nascem pendentes e só creditam a conta ao marcar recebida.
                A divisão, se houver, nasce nesse ato — acerto não nasce de dinheiro que
                ainda não entrou.
              </p>
            </div>
            <div className="card hidden overflow-x-auto md:block">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="bg-pine/[0.04] text-left text-sage">
                  <tr>
                    <th className="px-4 py-2 font-medium">Data</th>
                    <th className="px-4 py-2 font-medium">Descrição</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 text-right font-medium">Valor</th>
                    <th className="px-4 py-2 text-right font-medium">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {(dados?.receitas ?? []).map((r) => (
                    <tr
                      key={r.id}
                      onClick={() => setDetalheReceita(r)}
                      className={`cursor-pointer border-t border-pine/8 transition-colors hover:bg-pine/[0.03] ${r.status === "recebida" ? "opacity-60" : ""}`}
                    >
                      <td className="px-4 py-2 whitespace-nowrap">{formatDateBR(r.vencimento)}</td>
                      <td className="px-4 py-2">
                        {r.descricao}
                        <span className="ml-2 chip bg-pine/8 text-xs text-pine/70">Receita fixa</span>
                        {r.conta && <span className="block text-xs text-sage">{r.conta}</span>}
                      </td>
                      <td className="px-4 py-2">
                        <span className={`chip text-xs ${r.status === "recebida" ? "bg-pine/10 text-pine" : r.status === "atrasada" ? "bg-clay/15 text-clay" : "bg-honey/15 text-honey-deep"}`}>
                          {r.status === "recebida" ? "Recebida" : r.status === "atrasada" ? "Atrasada" : "A receber"}
                        </span>
                        {r.recebidoEm && <span className="block text-xs text-sage">em {formatDateBR(r.recebidoEm)}</span>}
                      </td>
                      <td className="px-4 py-2 text-right"><Money valor={r.valor} fluxo="entrada" /></td>
                      <td
                        className="px-4 py-2 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {r.status === "recebida" ? (
                          <button onClick={() => alternarRecebida(r)} disabled={ocupado === r.id} className="link-honey disabled:opacity-50">
                            Desmarcar
                          </button>
                        ) : (
                          <button onClick={() => setRecebendo(r)} disabled={ocupado === r.id} className="link-honey disabled:opacity-50">
                            Marcar recebida
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="space-y-2 md:hidden">
              {(dados?.receitas ?? []).map((r) => (
                <article
                  key={r.id}
                  onClick={() => setDetalheReceita(r)}
                  className={`card cursor-pointer p-3 ${r.status === "recebida" ? "opacity-70" : ""}`}
                >
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
                    <div className="min-w-0">
                      <p className="break-words font-medium leading-snug text-ink">{r.descricao}</p>
                      <p className="mt-1 text-xs text-sage">{formatDateBR(r.vencimento)} · Receita fixa{r.conta ? ` · ${r.conta}` : ""}</p>
                    </div>
                    <div className="shrink-0 text-right"><Money valor={r.valor} fluxo="entrada" /></div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-pine/8 pt-2">
                    <span className={`chip text-xs ${r.status === "recebida" ? "bg-pine/10 text-pine" : r.status === "atrasada" ? "bg-clay/15 text-clay" : "bg-honey/15 text-honey-deep"}`}>
                      {r.status === "recebida" ? "Recebida" : r.status === "atrasada" ? "Atrasada" : "A receber"}
                      {r.recebidoEm ? ` em ${formatDateBR(r.recebidoEm)}` : ""}
                    </span>
                    <span onClick={(e) => e.stopPropagation()}>
                      {r.status === "recebida" ? (
                        <button onClick={() => alternarRecebida(r)} disabled={ocupado === r.id} className="link-honey text-sm disabled:opacity-50">Desmarcar</button>
                      ) : (
                        <button onClick={() => setRecebendo(r)} disabled={ocupado === r.id} className="link-honey text-sm disabled:opacity-50">Marcar recebida</button>
                      )}
                    </span>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {detalheItem && (
          <FolhaItem
            eyebrow={ROTULO_ORIGEM[detalheItem.origem]}
            titulo={detalheItem.descricao}
            explicacao={
              detalheItem.origem === "fatura"
                ? "É a fatura do cartão vencendo neste mês. As compras já entraram quando foram lançadas; pagar aqui quita a fatura, sem virar gasto novo. Fixa lançada no cartão entra na fatura, não vira conta separada."
                : detalheItem.status === "pago"
                ? "Já está pago: o dinheiro já saiu e conta no mês. Marcou errado? Desmarque aqui que volta a ficar em aberto."
                : detalheItem.status === "atrasado"
                ? "Venceu e ainda não foi pago: continua contando como pendente até marcar pago."
                : "Ainda em aberto: entra no pendente do mês e só sai da conta quando marcar pago."
            }
            campos={[
              { rotulo: "Valor", valor: <Money valor={detalheItem.valor} fluxo="saida" /> },
              { rotulo: "Vencimento", valor: formatDateBR(detalheItem.vencimento) },
              { rotulo: "Status", valor: ROTULO_STATUS[detalheItem.status] },
              ...(detalheItem.pagoEm ? [{ rotulo: "Pago em", valor: formatDateBR(detalheItem.pagoEm) }] : []),
              ...(detalheItem.conta ? [{ rotulo: "Conta/cartão", valor: detalheItem.conta }] : []),
              ...(detalheItem.categoria ? [{ rotulo: "Categoria", valor: `${detalheItem.categoriaIcone ?? ""} ${detalheItem.categoria}` }] : []),
              { rotulo: "De quem", valor: detalheItem.dono ?? "Do casal" },
              ...(detalheItem.parcelaTotal && detalheItem.parcelaTotal > 1
                ? [{ rotulo: "Parcela", valor: `${detalheItem.parcela}/${detalheItem.parcelaTotal}` }]
                : []),
            ]}
            aoFechar={() => setDetalheItem(null)}
            acoes={
              detalheItem.origem === "fatura" ? (
                <a href="/contas#cartoes" className="btn-primary">
                  {detalheItem.status === "pago" ? "Ver fatura" : "Pagar fatura"}
                </a>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn-primary disabled:opacity-60"
                    disabled={ocupado === detalheItem.id}
                    onClick={async () => {
                      await alternarPago(detalheItem);
                      setDetalheItem(null);
                    }}
                  >
                    {detalheItem.status === "pago" ? "Desmarcar pago" : "Marcar pago"}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost disabled:opacity-60"
                    disabled={ocupado === detalheItem.id}
                    onClick={() => {
                      // NOVO-19: avulsa edita na mesma folha/modal das
                      // parcelas, sem mandar a pessoa para o Extrato.
                      abrirEdicaoItem(detalheItem);
                      setDetalheItem(null);
                    }}
                  >
                    Editar
                  </button>
                  <button
                    type="button"
                    className="btn-ghost text-clay disabled:opacity-60"
                    disabled={ocupado === detalheItem.id}
                    onClick={() => {
                      excluir(detalheItem);
                      setDetalheItem(null);
                    }}
                  >
                    Apagar
                  </button>
                </>
              )
            }
          />
        )}
        {detalheReceita && (
          <FolhaItem
            eyebrow="Receita fixa"
            titulo={detalheReceita.descricao}
            explicacao={
              detalheReceita.status === "recebida"
                ? "Já foi recebida: o valor já entrou na conta. Marcou errado? Desmarque aqui que volta a ficar a receber."
                : "Receita fixa nasce pendente e só credita a conta ao marcar recebida — acerto de divisão não nasce de dinheiro que ainda não entrou."
            }
            campos={[
              { rotulo: "Valor", valor: <Money valor={detalheReceita.valor} fluxo="entrada" /> },
              { rotulo: "Data", valor: formatDateBR(detalheReceita.vencimento) },
              { rotulo: "Status", valor: detalheReceita.status === "recebida" ? "Recebida" : detalheReceita.status === "atrasada" ? "Atrasada" : "A receber" },
              ...(detalheReceita.recebidoEm ? [{ rotulo: "Recebido em", valor: formatDateBR(detalheReceita.recebidoEm) }] : []),
              ...(detalheReceita.conta ? [{ rotulo: "Conta", valor: detalheReceita.conta }] : []),
              ...(detalheReceita.categoria ? [{ rotulo: "Categoria", valor: detalheReceita.categoria }] : []),
            ]}
            aoFechar={() => setDetalheReceita(null)}
            acoes={
              detalheReceita.status === "recebida" ? (
                <button
                  type="button"
                  className="btn-primary disabled:opacity-60"
                  disabled={ocupado === detalheReceita.id}
                  onClick={async () => {
                    await alternarRecebida(detalheReceita);
                    setDetalheReceita(null);
                  }}
                >
                  Desmarcar recebida
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-primary disabled:opacity-60"
                  disabled={ocupado === detalheReceita.id}
                  onClick={() => {
                    setRecebendo(detalheReceita);
                    setDetalheReceita(null);
                  }}
                >
                  Marcar recebida
                </button>
              )
            }
          />
        )}

        {!focoRecorrencias && <Recorrencias aoMudar={() => carregar(mes)} />}

        <Modal
          aberto={editandoItem !== null}
          titulo={`Editar "${editandoItem?.descricao ?? ""}"`}
          aoFechar={() => !ocupado && setEditandoItem(null)}
        >
          <div className="space-y-3">
            <input
              value={edicao.description}
              onChange={(e) => setEdicao({ ...edicao, description: e.target.value })}
              className="input w-full"
              aria-label="Descrição"
            />
            <CampoMoeda
              ajudaCentavos
              valor={edicao.amount}
              aoMudar={(v) => setEdicao({ ...edicao, amount: v })}
              className="input w-full"
              aria-label="Valor"
            />
            {/* NOVO-19: na avulsa nao ha "proximos meses" - o escopo so
                aparece para recorrente/parcelado (o servidor ja ignora
                escopo em avulsa, mas mostrar a escolha confundia). */}
            {(editandoItem?.billId || editandoItem?.groupId) && (
            <fieldset className="space-y-2 text-sm text-ink/80">
              <legend className="text-xs text-sage">Vale para</legend>
              <label className="flex items-center gap-2">
                <input type="radio" name="escopo" checked={edicao.escopo === "so_esta"} onChange={() => setEdicao({ ...edicao, escopo: "so_esta" })} />
                Só este mês
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="escopo" checked={edicao.escopo === "esta_e_futuras"} onChange={() => setEdicao({ ...edicao, escopo: "esta_e_futuras" })} />
                Este e os próximos meses
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="escopo" checked={edicao.escopo === "todas"} onChange={() => setEdicao({ ...edicao, escopo: "todas" })} />
                Todos os meses não pagos{editandoItem?.billId ? " e a conta fixa" : ""}
              </label>
              <p className="text-xs text-sage">Mês já pago é fato e não muda.</p>
            </fieldset>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <button onClick={() => setEditandoItem(null)} disabled={ocupado !== null} className="btn-ghost text-sm disabled:opacity-60">
                Cancelar
              </button>
              <button onClick={salvarEdicaoItem} disabled={ocupado !== null} className="btn-primary text-sm disabled:opacity-60">
                {ocupado ? "Salvando..." : "Salvar"}
              </button>
            </div>
          </div>
        </Modal>

        <Modal
          aberto={recebendo !== null}
          titulo={`Marcar "${recebendo?.descricao ?? ""}" como recebida?`}
          aoFechar={() => !ocupado && setRecebendo(null)}
        >
          <p className="text-sm text-ink/80">
            O valor entra na conta hoje. Se parte é de outra pessoa, informe o nome:
            a divisão nasce agora, metade para cada um, e o acerto aparece em Dividir gastos.
          </p>
          <input
            value={dividirCom}
            onChange={(e) => setDividirCom(e.target.value)}
            placeholder="Dividir com (opcional)"
            className="input mt-4 w-full"
          />
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button onClick={() => setRecebendo(null)} disabled={ocupado !== null} className="btn-ghost text-sm disabled:opacity-60">
              Ainda não
            </button>
            <button onClick={() => recebendo && alternarRecebida(recebendo, true)} disabled={ocupado !== null} className="btn-primary text-sm disabled:opacity-60">
              {ocupado ? "Salvando..." : "Marcar recebida"}
            </button>
          </div>
        </Modal>

        <Modal
          aberto={apagandoItem !== null}
          titulo={
            apagandoItem?.groupId
              ? `Apagar "${apagandoItem.descricao}"?`
              : `Apagar "${apagandoItem?.descricao ?? ""}"?`
          }
          aoFechar={() => !ocupado && setApagandoItem(null)}
        >
          {apagandoItem?.groupId ? (
            <>
              <p className="text-sm text-ink/80">
                É a parcela {apagandoItem.parcela}/{apagandoItem.parcelaTotal}. O que
                você quer apagar?
              </p>
              <div className="mt-5 flex flex-col gap-2">
                <button
                  onClick={() => confirmarExcluir("so_esta")}
                  disabled={ocupado !== null}
                  className="btn-ghost text-left text-sm disabled:opacity-60"
                >
                  Apagar só esta parcela
                </button>
                <button
                  onClick={() => confirmarExcluir("esta_e_futuras")}
                  disabled={ocupado !== null}
                  className="btn-primary text-left text-sm disabled:opacity-60"
                >
                  Apagar esta e todas as futuras
                </button>
                <button
                  onClick={() => setApagandoItem(null)}
                  disabled={ocupado !== null}
                  className="btn-ghost text-left text-sm disabled:opacity-60"
                >
                  Não apagar nada
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm text-sage">
                Se apagar sem querer, dá para desfazer logo em seguida.
              </p>
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button
                  onClick={() => setApagandoItem(null)}
                  disabled={ocupado !== null}
                  className="btn-ghost text-sm disabled:opacity-60"
                >
                  Não apagar
                </button>
                <button
                  onClick={() => confirmarExcluir("so_esta")}
                  disabled={ocupado !== null}
                  className="btn-primary text-sm disabled:opacity-60"
                >
                  {ocupado ? "Apagando..." : "Apagar"}
                </button>
              </div>
            </>
          )}
        </Modal>

        <section className="space-y-3">
          <div>
            <h2 className="eyebrow">Próximos 12 meses</h2>
            <p className="mt-1 text-sm text-sage">
              Compromissos conhecidos (contas fixas e parcelas) e a receita fixa cadastrada,
              em linha própria: a projeção soma o molde conhecido, sem chutar receita nova.
            </p>
          </div>
          <div className="card hidden overflow-x-auto md:block">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-pine/[0.04] text-left text-sage">
                <tr>
                  <th className="px-4 py-2 font-medium">Mês</th>
                  <th className="px-4 py-2 text-right font-medium">Receita fixa</th>
                  <th className="px-4 py-2 text-right font-medium">Contas fixas</th>
                  <th className="px-4 py-2 text-right font-medium">Parcelas</th>
                  <th className="px-4 py-2 text-right font-medium">Total</th>
                  <th className="px-4 py-2 text-right font-medium">Líquido</th>
                </tr>
              </thead>
              <tbody>
                {(dados?.projecao ?? []).map((p) => (
                  <tr key={p.month} className="border-t border-pine/8">
                    <td className="px-4 py-2">{rotuloMesCurto(p.month)}</td>
                    <td className="px-4 py-2 text-right"><Money valor={p.receitasFixas ?? 0} fluxo="entrada" semCor /></td>
                    <td className="px-4 py-2 text-right"><Money valor={p.fixas} fluxo="saida" semCor /></td>
                    <td className="px-4 py-2 text-right"><Money valor={p.parcelas} fluxo="saida" semCor /></td>
                    <td className="px-4 py-2 text-right font-medium"><Money valor={p.total} fluxo="saida" /></td>
                    <td className="px-4 py-2 text-right"><Money valor={p.liquido ?? 0} fluxo="auto" /></td>
                  </tr>
                ))}
                {dados && dados.projecao.length === 0 && !carregando && (
                  <tr><td colSpan={6} className="px-4 py-8 text-center text-sage">Nada previsto.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="space-y-2 md:hidden">
            {(dados?.projecao ?? []).map((p) => (
              <article key={p.month} className="card p-3">
                <div className="flex items-baseline justify-between gap-3">
                  <h3 className="font-medium text-ink">{rotuloMesCurto(p.month)}</h3>
                  <p className="text-right text-xs text-sage">Líquido<br /><span className="text-sm"><Money valor={p.liquido ?? 0} fluxo="auto" /></span></p>
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-pine/8 pt-2 text-sm">
                  <div className="min-w-0"><dt className="text-xs text-sage">Receita fixa</dt><dd className="break-words"><Money valor={p.receitasFixas ?? 0} fluxo="entrada" semCor /></dd></div>
                  <div className="min-w-0 text-right"><dt className="text-xs text-sage">Total a pagar</dt><dd className="break-words font-medium"><Money valor={p.total} fluxo="saida" /></dd></div>
                  <div className="min-w-0"><dt className="text-xs text-sage">Contas fixas</dt><dd className="break-words"><Money valor={p.fixas} fluxo="saida" semCor /></dd></div>
                  <div className="min-w-0 text-right"><dt className="text-xs text-sage">Parcelas</dt><dd className="break-words"><Money valor={p.parcelas} fluxo="saida" semCor /></dd></div>
                </dl>
              </article>
            ))}
            {dados && dados.projecao.length === 0 && !carregando && (
              <div className="card px-4 py-8 text-center text-sage">Nada previsto.</div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

// As RECORRENCIAS sao o molde: cada uma vira um lancamento por mes na lista de
// cima. Editar aqui muda os meses que ainda nao foram gerados; o que ja virou
// lancamento se edita na propria lista.
function Recorrencias({ aoMudar, abrirInicial = false }: { aoMudar: () => void; abrirInicial?: boolean }) {
  type ContaRef = { id: string; name: string; type: string };
  type Bill = {
    id: string;
    name: string;
    amount: number;
    dueDay: number;
    entityId: string;
    tipo: "despesa" | "receita";
    accountId: string | null;
    conta: ContaRef | null;
    semOrigem: boolean;
    contaFallback: ContaRef | null;
    categoryId: string | null;
    categoria: { id: string; name: string } | null;
    inicio: string | null;
    fim: string | null;
    ativa: boolean;
    estado: "ativa" | "pausada" | "encerrada";
    parcelasGeradas: number;
    parcelasPagas: number;
    parcelasPagasAntes: number;
    parcelasTotal: number | null;
    parcelasFaltam: number | null;
  };
  type Entity = { id: string; name: string; type?: string; ownerId?: string | null };
  type Conta = { id: string; name: string; type: string; entityId?: string | null };
  type Categoria = { id: string; name: string };

  const [bills, setBills] = useState<Bill[]>([]);
  const [entidades, setEntidades] = useState<Entity[]>([]);
  const [contas, setContas] = useState<Conta[]>([]);
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [aberto, setAberto] = useState(abrirInicial);
  const [erro, setErro] = useState("");
  const [carregandoLista, setCarregandoLista] = useState(true);
  const [erroLista, setErroLista] = useState("");
  const [salvando, setSalvando] = useState(false);
  const formVazio = {
    tipo: "despesa" as "despesa" | "receita",
    entityId: "",
    accountId: "",
    categoryId: "",
    name: "",
    amount: "",
    dueDay: "10",
    inicio: "",
    fim: "",
    parcelasPagasAntes: "0",
  };
  const [form, setForm] = useState(formVazio);
  const [editando, setEditando] = useState<Bill | null>(null);
  const [parandoBill, setParandoBill] = useState<Bill | null>(null);
  const [erroModal, setErroModal] = useState("");
  const [encerrando, setEncerrando] = useState<Bill | null>(null);
  const [fimMes, setFimMes] = useState("");

  const carregar = useCallback(async () => {
    setCarregandoLista(true);
    const [b, e, c, cat] = await Promise.allSettled([
      getJson<Bill[]>("/api/contas-a-pagar"),
      getJson<Entity[]>("/api/entidades"),
      getJson<Conta[]>("/api/contas"),
      getJson<Categoria[]>("/api/categorias"),
    ]);
    const falhas: string[] = [];
    if (b.status === "fulfilled") setBills(b.value); else falhas.push("as recorrências");
    if (e.status === "fulfilled") setEntidades(e.value); else falhas.push("as divisões");
    if (c.status === "fulfilled") setContas(c.value); else falhas.push("as contas");
    if (cat.status === "fulfilled") setCategorias(cat.value); else falhas.push("as categorias");
    setErroLista(
      falhas.length
        ? `Não consegui carregar ${falhas.join(", ")}. Isso não quer dizer que não haja fixa cadastrada.`
        : ""
    );
    setCarregandoLista(false);
  }, []);

  // Carrega sempre: o cabecalho mostra quantas recorrencias existem mesmo
  // com a secao recolhida, para a pessoa saber que o cadastro esta aqui.
  useEffect(() => {
    carregar();
  }, [carregar]);

  // Formulario novo ja abre na divisao Casa (Fatia 6), com a primeira
  // conta dela pre-selecionada - visivel e trocavel, nunca trava.
  useEffect(() => {
    if (!aberto || editando || form.entityId || entidades.length === 0) return;
    const padrao = divisaoPadraoFixa(
      entidades.map((e) => ({ id: e.id, name: e.name, type: e.type ?? "", ownerId: e.ownerId ?? null }))
    );
    if (padrao) trocarDivisao(padrao.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto, entidades]);

  // Origem obrigatoria no formulario novo (D-F4b): pre-seleciona a
  // primeira conta da divisao escolhida, visivel e trocavel.
  const contasDaDivisao = contas.filter(
    (c) => !form.entityId || c.entityId === form.entityId || !c.entityId
  );
  const contasElegiveis =
    form.tipo === "receita" ? contasDaDivisao.filter((c) => c.type !== "CARTAO") : contasDaDivisao;

  function trocarDivisao(entityId: string) {
    const primeira = contas.find(
      (c) => c.entityId === entityId && (form.tipo === "despesa" || c.type !== "CARTAO")
    );
    setForm({ ...form, entityId, accountId: primeira?.id ?? "" });
  }

  function corpoDoForm(f: typeof formVazio) {
    return {
      tipo: f.tipo,
      entityId: f.entityId,
      accountId: f.accountId || null,
      categoryId: f.categoryId || null,
      name: f.name,
      // Tipo define o sinal: magnitude sempre positiva (salario receita +).
      amount: Math.abs(lerValorBR(f.amount) ?? 0),
      dueDay: parseInt(f.dueDay, 10),
      inicio: f.inicio || null,
      fim: f.fim || null,
      parcelasPagasAntes: Math.max(0, parseInt(f.parcelasPagasAntes, 10) || 0),
      recurring: true,
    };
  }

  async function criar(e: React.FormEvent) {
    e.preventDefault();
    if (salvando) return;
    if (!form.accountId) {
      setErro("Escolha em qual conta ou cartão ela cai.");
      return;
    }
    setSalvando(true);
    try {
      await postJson("/api/contas-a-pagar", corpoDoForm(form));
      setForm(formVazio);
      await carregar();
      aoMudar();
      setErro("");
    } catch (err) {
      setErro(mensagemDeErro(err));
    } finally {
      setSalvando(false);
    }
  }

  async function salvarEdicao(e: React.FormEvent) {
    e.preventDefault();
    if (!editando || salvando) return;
    setErroModal("");
    setSalvando(true);
    try {
      await postJson("/api/contas-a-pagar", { id: editando.id, ...corpoDoForm(form) });
      setEditando(null);
      setForm(formVazio);
      await carregar();
      aoMudar();
      setErro("");
    } catch (err) {
      // Dentro do modal de edicao, nao atras dele (Pacote 1).
      setErroModal(mensagemDeErro(err));
    } finally {
      setSalvando(false);
    }
  }

  function abrirEdicao(b: Bill) {
    setErroModal("");
    setEditando(b);
    setForm({
      tipo: b.tipo,
      entityId: b.entityId,
      accountId: b.accountId ?? b.contaFallback?.id ?? "",
      categoryId: b.categoryId ?? "",
      name: b.name,
      amount: String(Math.abs(b.amount)).replace(".", ","),
      dueDay: String(b.dueDay),
      inicio: b.inicio ?? "",
      fim: b.fim ?? "",
      parcelasPagasAntes: String(b.parcelasPagasAntes ?? 0),
    });
  }

  async function acaoMolde(b: Bill, patch: Record<string, unknown>) {
    setErroModal("");
    try {
      await postJson("/api/contas-a-pagar", { id: b.id, ...patch });
      setEncerrando(null);
      await carregar();
      aoMudar();
      setErro("");
    } catch (err) {
      // Se nasceu num modal (encerrar), o erro fica nele; pausar/retomar
      // na lista usa o banner da secao.
      if (encerrando) setErroModal(mensagemDeErro(err));
      else setErro(mensagemDeErro(err));
    }
  }

  async function confirmarParar() {
    const b = parandoBill;
    if (!b) return;
    try {
      const r = await deleteJson<{ exclusaoId?: string | null }>(`/api/contas-a-pagar?id=${b.id}`);
      setParandoBill(null);
      avisarApagado(r.exclusaoId);
      await carregar();
      aoMudar();
    } catch (err) {
      setErroModal(mensagemDeErro(err));
    }
  }

  const campos = (
    <>
      <select
        value={form.tipo}
        onChange={(e) => setForm({ ...form, tipo: e.target.value as "despesa" | "receita", accountId: "" })}
        className="input"
        aria-label="Tipo da fixa"
      >
        <option value="despesa">Despesa fixa</option>
        <option value="receita">Receita fixa</option>
      </select>
      <input required placeholder={form.tipo === "receita" ? "Nome (ex: Salário)" : "Nome (ex: Aluguel)"} value={form.name}
        onChange={(e) => setForm({ ...form, name: e.target.value })} className="input sm:col-span-2" />
      <select required value={form.entityId} onChange={(e) => trocarDivisao(e.target.value)} className="input">
        <option value="" disabled>De quem é</option>
        {entidades.map((en) => <option key={en.id} value={en.id}>{en.name}</option>)}
      </select>
      <select required value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })} className="input" aria-label="Cai em">
        <option value="" disabled>{form.tipo === "receita" ? "Cai em (conta)" : "Cai em (conta ou cartão)"}</option>
        <OpcoesContasAgrupadas contas={contasElegiveis} />
      </select>
      <select value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })} className="input" aria-label="Categoria">
        <option value="">Sem categoria</option>
        {categorias.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <label className="text-xs text-sage">
        Valor
        <CampoMoeda ajudaCentavos required valor={form.amount}
          aoMudar={(v) => setForm({ ...form, amount: v })} className="input mt-1 w-full" />
      </label>
      <label className="text-xs text-sage">
        Dia do vencimento
        <input required type="number" min="1" max="31" placeholder="Ex: 10" value={form.dueDay}
          onChange={(e) => setForm({ ...form, dueDay: e.target.value })} className="input mt-1 w-full" />
      </label>
      <label className="text-xs text-sage">
        Começa em
        <input type="month" value={form.inicio} onChange={(e) => setForm({ ...form, inicio: e.target.value })} className="input mt-1 w-full" />
      </label>
      <label className="text-xs text-sage">
        Termina em (opcional)
        <input type="month" value={form.fim} onChange={(e) => setForm({ ...form, fim: e.target.value })} className="input mt-1 w-full" />
      </label>
      <label className="text-xs text-sage">
        {form.tipo === "receita" ? "Já recebidas antes do início" : "Já pagas antes do início"}
        <input type="number" min="0" max="600" inputMode="numeric" value={form.parcelasPagasAntes}
          onChange={(e) => setForm({ ...form, parcelasPagasAntes: e.target.value })} className="input mt-1 w-full"
          aria-label="Parcelas já pagas antes do mês de início" />
        <span className="mt-1 block">Financiamento já em andamento? Informe quantas já foram {form.tipo === "receita" ? "recebidas" : "pagas"} antes do mês de início — o contador fica certo sem lançar o passado.</span>
      </label>
    </>
  );

  return (
    <section id="recorrencias" className="scroll-mt-24 space-y-3">
      <button
        onClick={() => setAberto((v) => !v)}
        aria-expanded={aberto}
        className="card flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-pine/[0.03]"
      >
        <span>
          <span className="block font-serif text-xl text-ink">
            🔁 Recorrências / fixas cadastradas{bills.length > 0 ? ` (${bills.length})` : ""}
          </span>
          <span className="mt-0.5 block text-sm text-sage">
            Despesas e receitas que se repetem todo mês — salário, aluguel, assinaturas. Toque para {aberto ? "ocultar" : "ver, editar ou cadastrar"}.
          </span>
        </span>
        <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-pine/8 text-lg font-semibold text-pine">
          {aberto ? "−" : "+"}
        </span>
      </button>

      {aberto && (
        <div className="card space-y-4 p-5">
          <p className="text-sm text-sage">
            Cada uma vira um lançamento por mês na lista acima. A despesa em cartão entra
            na fatura pelo fechamento; a receita nasce pendente e credita ao marcar recebida.
            Trocar a origem vale dos próximos meses em diante — o passado não muda.
          </p>

          <ErroBanner mensagem={erro} />

          <form onSubmit={criar} className="grid gap-3 sm:grid-cols-5">
            {campos}
            <button type="submit" disabled={salvando} className="btn-primary sm:col-span-5 disabled:opacity-60">
              {salvando ? "Salvando..." : form.tipo === "receita" ? "Adicionar receita fixa" : "Adicionar conta fixa"}
            </button>
          </form>

          <ul className="divide-y divide-pine/8">
            {bills.map((b) => (
              <li key={b.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 py-3 text-sm sm:flex sm:flex-wrap sm:items-center sm:justify-between sm:py-2">
                <span className="min-w-0 flex-1">
                  {b.name}
                  <span className={`ml-2 chip text-xs ${b.tipo === "receita" ? "bg-pine/10 text-pine" : "bg-pine/8 text-pine/70"}`}>
                    {b.tipo === "receita" ? "Receita fixa" : "Despesa fixa"}
                  </span>
                  {b.estado !== "ativa" && (
                    <span className="ml-2 chip bg-honey/15 text-xs text-honey-deep">
                      {b.estado === "pausada" ? "Pausada" : "Encerrada"}
                    </span>
                  )}
                  <span className="block text-xs text-sage">
                    todo dia {b.dueDay}
                    {b.conta
                      ? ` · cai em ${b.conta.type === "CARTAO" ? `cartão ${b.conta.name}` : b.conta.name}`
                      : b.contaFallback
                      ? ` · sem origem escolhida: cai em ${b.contaFallback.name} (mesma divisão)`
                      : " · sem conta para cair"}
                    {b.categoria ? ` · ${b.categoria.name}` : ""}
                    {b.parcelasTotal !== null
                      ? ` · ${b.parcelasPagas} de ${b.parcelasTotal} parcelas ${b.tipo === "receita" ? "recebidas" : "pagas"} (faltam ${b.parcelasFaltam})`
                      : b.parcelasPagas > 0
                      ? ` · ${b.parcelasPagas} ${b.parcelasPagas === 1 ? "parcela" : "parcelas"} ${b.tipo === "receita" ? "recebidas" : "pagas"}`
                      : ""}
                    {b.fim ? ` · até ${b.fim.split("-").reverse().join("/")}` : ""}
                  </span>
                </span>
                <Money valor={b.amount} fluxo={b.tipo === "receita" ? "entrada" : "saida"} />
                <span className="col-span-2 flex flex-wrap gap-x-4 gap-y-1 text-xs sm:col-auto sm:gap-2">
                  <button onClick={() => abrirEdicao(b)} className="link-honey">editar</button>
                  {b.estado === "ativa" && (
                    <button onClick={() => acaoMolde(b, { ativa: false })} className="link-honey">pausar</button>
                  )}
                  {b.estado === "pausada" && (
                    <button onClick={() => acaoMolde(b, { ativa: true })} className="link-honey">retomar</button>
                  )}
                  {b.estado !== "encerrada" && (
                    <button onClick={() => { setErroModal(""); setEncerrando(b); setFimMes(b.fim ?? ""); }} className="link-honey">encerrar</button>
                  )}
                  <button onClick={() => { setErroModal(""); setParandoBill(b); }} className="text-sage hover:text-clay">apagar</button>
                </span>
              </li>
            ))}
            {carregandoLista && bills.length === 0 && (
              <li><EstadoCarregando rotulo="Carregando recorrências…" /></li>
            )}
            {!carregandoLista && erroLista && bills.length === 0 && (
              <li>
                <EstadoErro titulo="Não consegui carregar as recorrências." mensagem={erroLista} aoTentarDeNovo={carregar} />
              </li>
            )}
            {!carregandoLista && !erroLista && bills.length === 0 && <li className="py-3 text-sm text-sage">Nenhuma fixa cadastrada.</li>}
          </ul>
        </div>
      )}

      <Modal
        aberto={editando !== null}
        titulo={`Editar "${editando?.name ?? ""}"`}
        aoFechar={() => !salvando && setEditando(null)}
      >
        {erroModal && (
          <div className="mb-3">
            <ErroBanner
              mensagem={erroModal}
              aoTentarDeNovo={() =>
                salvarEdicao({ preventDefault: () => {} } as React.FormEvent)
              }
            />
          </div>
        )}
        <p className="text-sm text-ink/80">
          Mudar valor, origem ou categoria vale para os meses ainda não gerados.
          Lançamento já gerado se edita na lista, com escopo (só esta / esta e
          futuras / todas).
        </p>
        <form onSubmit={salvarEdicao} className="mt-4 grid gap-3 sm:grid-cols-2">
          {campos}
          <div className="flex flex-wrap justify-end gap-2 sm:col-span-2">
            <button type="button" onClick={() => setEditando(null)} disabled={salvando} className="btn-ghost text-sm disabled:opacity-60">
              Cancelar
            </button>
            <button type="submit" disabled={salvando} className="btn-primary text-sm disabled:opacity-60">
              {salvando ? "Salvando..." : "Salvar"}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        aberto={encerrando !== null}
        titulo={`Encerrar "${encerrando?.name ?? ""}"?`}
        aoFechar={() => setEncerrando(null)}
      >
        {erroModal && (
          <div className="mb-3">
            <ErroBanner
              mensagem={erroModal}
              aoTentarDeNovo={() =>
                encerrando && fimMes && acaoMolde(encerrando, { fim: fimMes })
              }
            />
          </div>
        )}
        <p className="text-sm text-ink/80">
          Ela gera até o mês escolhido e para depois. Os lançamentos já criados
          continuam, e dá para retomar editando o fim.
        </p>
        <label className="mt-4 block text-xs text-sage">
          Último mês
          <input type="month" value={fimMes} onChange={(e) => setFimMes(e.target.value)} className="input mt-1 w-full" />
        </label>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button onClick={() => setEncerrando(null)} className="btn-ghost text-sm">Cancelar</button>
          <button
            onClick={() => encerrando && fimMes && acaoMolde(encerrando, { fim: fimMes })}
            disabled={!fimMes}
            className="btn-primary text-sm disabled:opacity-60"
          >
            Encerrar
          </button>
        </div>
      </Modal>

      <Modal
        aberto={parandoBill !== null}
        titulo={`Apagar "${parandoBill?.name ?? ""}"?`}
        aoFechar={() => setParandoBill(null)}
      >
        {erroModal && (
          <div className="mb-3">
            <ErroBanner mensagem={erroModal} aoTentarDeNovo={confirmarParar} />
          </div>
        )}
        <p className="text-sm text-ink/80">
          Os lançamentos já criados continuam. Se apagar sem querer, dá para
          desfazer logo em seguida. Para só parar por um tempo, use Pausar.
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button onClick={() => setParandoBill(null)} className="btn-ghost text-sm">
            Não apagar
          </button>
          <button onClick={confirmarParar} className="btn-primary text-sm">
            Apagar
          </button>
        </div>
      </Modal>
    </section>
  );
}

function diasDeAtraso(vencimento: string, hoje: string): number {
  const a = new Date(`${vencimento}T12:00:00`);
  const b = new Date(`${hoje}T12:00:00`);
  return Math.max(0, Math.round((b.getTime() - a.getTime()) / 86400000));
}

function Resumo({
  rotulo,
  valor,
  fluxo,
  semCor,
}: {
  rotulo: string;
  valor: number;
  fluxo: "saida";
  semCor?: boolean;
}) {
  return (
    <div className="card min-w-0 p-3 sm:p-4">
      <p className="eyebrow">{rotulo}</p>
      <p className="mt-1 break-words font-serif text-xl leading-tight sm:mt-1.5 sm:text-2xl">
        <Money valor={valor} fluxo={fluxo} semCor={semCor} />
      </p>
    </div>
  );
}

export default function ContasAPagarPage() {
  return (
    <Suspense>
      <ContasAPagar />
    </Suspense>
  );
}
