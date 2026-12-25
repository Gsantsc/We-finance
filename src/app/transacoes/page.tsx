"use client";

import { Suspense, useEffect, useState } from "react";
import CampoMoeda from "@/components/CampoMoeda";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import NavBar from "@/components/NavBar";
import ErroBanner from "@/components/ErroBanner";
import { getJson, postJson, mensagemDeErro } from "@/lib/http";
import { formatDateBR } from "@/lib/formato";
import { t as tr, tituloDoMes, rotuloMesCurtoI18n } from "@/lib/i18n";
import {
  addMonthKey,
  dataDeHojeSP,
  installmentPlanCents,
  lerValorBR,
  mesDeHojeSP,
  modoPadraoDaCategoria,
  resumirParcelamento,
  type InstallmentMode,
} from "@/lib/rules";
import { SkeletonLinha } from "@/components/Skeleton";
import { faturaDoLancamento, previaParcelasCartao } from "@/lib/cartao";
import AcoesDaLinha from "@/components/AcoesDaLinha";
import { avisarSemAcao } from "@/components/AvisoSemAcao";
import Money from "@/components/Money";
import OpcoesContasAgrupadas from "@/components/OpcoesContas";
import DivisaoForm, { payloadDivisao, type ParticipanteForm } from "@/components/DivisaoForm";
import { agruparLancamentosPorDia } from "@/lib/inicio";
import { idiomaAtual } from "@/lib/dinheiro";
import { FolhaLancamento, type LancamentoDetalheDados } from "@/components/DetalheLancamento";
import { apagarLancamento } from "@/lib/apagarLancamento";
import { motivoNaoEditar } from "@/lib/detalheLancamento";
import FolhaDetalhe from "@/components/FolhaDetalhe";
import EditarLancamentoFolha from "@/components/EditarLancamento";

type Category = { id: string; name: string; icon: string };
type Account = { id: string; name: string; type?: string; closingDay?: number | null; dueDay?: number | null; entity?: { id: string; name: string } | null };
type Divisao = { id: string; pessoa: string; parte: number; status: string };
type Transaction = {
  id: string;
  description: string;
  amount: number;
  date: string;
  type?: string;
  transferGroupId?: string | null;
  transferDirection?: string | null;
  estornoOfId?: string | null;
  account: Account;
  category?: Category | null;
  installmentNumber?: number | null;
  installmentTotal?: number | null;
  divisoes?: Divisao[];
};

const formInicial = () => ({
  accountId: "",
  categoryId: "",
  description: "",
  amount: "",
  date: dataDeHojeSP(),
  installments: "1",
  // "fixed" = o valor digitado e' o de cada parcela (emprestimo). Default por
  // ser o caso em que dividir daria errado sem o usuario perceber.
  installmentMode: "fixed" as InstallmentMode,
});

function tituloMes(chave: string) {
  return tituloDoMes(chave);
}

const PAGINA = 50;

function TransacoesLista() {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [carregandoMais, setCarregandoMais] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [fim, setFim] = useState(false);
  // Se a pessoa escolher o modo na mao, a categoria para de sobrescrever.
  const [toqueiNoModo, setToqueiNoModo] = useState(false);
  const [apagandoId, setApagandoId] = useState<string | null>(null);
  const [form, setForm] = useState(formInicial);
  const [dividir, setDividir] = useState(false);
  const [participantes, setParticipantes] = useState<ParticipanteForm[]>([]);
  // Estorno em andamento (1.2.0): compra de cartao sendo estornada.
  const [estornando, setEstornando] = useState<Transaction | null>(null);
  const [estornoForm, setEstornoForm] = useState({ valor: "", data: dataDeHojeSP() });
  const [salvandoEstorno, setSalvandoEstorno] = useState(false);
  const [erroEstorno, setErroEstorno] = useState("");
  // Linha tocada: folha de detalhe sobreposta (o que e, acoes, motivos).
  const [detalhe, setDetalhe] = useState<Transaction | null>(null);
  const [editandoTransferencia, setEditandoTransferencia] = useState<Transaction | null>(null);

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
      await load();
      setErro("");
    } catch (err) {
      // Dentro da folha do estorno, nao atras dela (Pacote 1).
      setErroEstorno(mensagemDeErro(err));
    } finally {
      setSalvandoEstorno(false);
    }
  }

  // A tela abre no MES ATUAL, nao no historico inteiro. Uma lista corrida de
  // todos os lancamentos nao responde "o que aconteceu neste mes" - que e' a
  // pergunta que se faz aqui, e a mesma do painel. O seletor e' o do painel.
  //
  // A URL manda quando vem de fora (clique numa categoria do grafico); dentro da
  // tela, as setas mudam o mes.
  const params = useSearchParams();
  const filtroCategoria = params.get("categoria") ?? "";
  const editarId = params.get("editar") ?? "";
  const [editarAberto, setEditarAberto] = useState(false);
  const [mes, setMes] = useState(() => params.get("mes") || mesDeHojeSP());
  const [verTudo, setVerTudo] = useState(false);

  const qs =
    (verTudo ? "" : `&mes=${mes}`) +
    (filtroCategoria ? `&categoryId=${filtroCategoria}` : "");
  const nomeCategoriaFiltrada = categories.find((c) => c.id === filtroCategoria)?.name;

  // Pagina o historico: carrega uma janela e vai buscando o resto sob demanda,
  // em vez de trazer tudo de uma vez.
  async function load() {
    try {
      const [txRes, accRes, catRes] = await Promise.all([
        getJson<Transaction[]>(`/api/transacoes?limit=${PAGINA}${qs}`),
        getJson<Account[]>("/api/contas"),
        getJson<Category[]>("/api/categorias"),
      ]);
      setTransactions(txRes);
      setAccounts(accRes);
      setCategories(catRes);
      setFim(txRes.length < PAGINA);
      setErro("");
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setCarregando(false);
    }
  }

  async function carregarMais() {
    setCarregandoMais(true);
    try {
      const mais = await getJson<Transaction[]>(
        `/api/transacoes?limit=${PAGINA}&offset=${transactions.length}${qs}`
      );
      setTransactions((atual) => [...atual, ...mais]);
      if (mais.length < PAGINA) setFim(true);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setCarregandoMais(false);
    }
  }

  // Recarrega ao trocar de mes, ao ligar "ver tudo" e ao mudar a categoria.
  useEffect(() => {
    setCarregando(true);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mes, verTudo, filtroCategoria]);

  // Apagar pelo caminho de cada tipo (transferencia os dois lados,
  // estorno o acerto, parcelado pergunta o escopo) - helper unico,
  // o mesmo da folha de detalhe nas outras telas.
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

  function paraDetalhe(t: Transaction): LancamentoDetalheDados {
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
      accountName: t.account?.name,
      accountType: t.account?.type,
      entityName: t.account?.entity?.name,
      categoryName: t.category?.name,
      categoryIcon: t.category?.icon,
      divisoes: t.divisoes,
    };
  }

  function resetForm() {
    setToqueiNoModo(false);
    setForm(formInicial());
    setEditingId(null);
    setShowForm(false);
    setDividir(false);
    setParticipantes([]);
  }

  function startEdit(t: Transaction) {
    setEditingId(t.id);
    setForm({
      accountId: t.account?.id || "",
      categoryId: t.category?.id || "",
      description: t.description,
      amount: String(t.amount),
      date: t.date.slice(0, 10),
      installments: "1",
      installmentMode: "fixed",
    });
    setShowForm(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // Sem trava, dois cliques (ou Enter duas vezes) gravavam DUAS transacoes e
    // aplicavam o delta no saldo da conta duas vezes.
    if (enviando) return;
    setEnviando(true);
    const parcelas = Math.max(1, parseInt(form.installments || "1", 10));
    const valor = lerValorBR(form.amount);
    if (valor == null || valor === 0) {
      setErro(tr("extrato.erroValorValido"));
      setEnviando(false);
      return;
    }
    const payload = {
      accountId: form.accountId,
      categoryId: form.categoryId || null,
      description: form.description,
      amount: valor,
      date: form.date,
    };

    try {
      await postJson(
        "/api/transacoes",
        editingId
          ? { id: editingId, ...payload }
          : {
              ...payload,
              ...(parcelas > 1
                ? { installments: parcelas, installmentMode: form.installmentMode }
                : {}),
              divisao: payloadDivisao(dividir, participantes),
            }
      );
      resetForm();
      await load();
    } catch (err) {
      setErro(mensagemDeErro(err));
    } finally {
      setEnviando(false);
    }
  }

  const parcelas = Math.max(1, parseInt(form.installments || "1", 10));
  // Previa do que sera gravado - a mesma funcao que o servidor usa, para o
  // usuario ver a diferenca entre dividir o total e repetir a parcela.
  const centavosDigitados = Math.round(Math.abs(lerValorBR(form.amount) ?? 0) * 100);
  const previa =
    !editingId && parcelas > 1 && centavosDigitados > 0
      ? resumirParcelamento(centavosDigitados, parcelas, form.installmentMode, form.date)
      : null;
  const parcelasCents =
    !editingId && parcelas > 1 && centavosDigitados > 0
      ? installmentPlanCents(centavosDigitados, parcelas, form.installmentMode)
      : null;
  const totalDivisaoCents = parcelasCents
    ? parcelasCents.reduce((s, x) => s + x, 0)
    : centavosDigitados;
  // Compra no cartao configurado: em qual fatura cai (e as parcelas, se
  // houver) - mesma regra pura do servidor (cartao.ts).
  const contaDoForm = accounts.find((a) => a.id === form.accountId);
  const cfgCartaoForm =
    contaDoForm?.type === "CARTAO" && contaDoForm.closingDay != null && contaDoForm.dueDay != null
      ? { limiteCents: null, diaFechamento: contaDoForm.closingDay, diaVencimento: contaDoForm.dueDay }
      : null;
  const faturaDoForm = cfgCartaoForm && form.date ? faturaDoLancamento(form.date, cfgCartaoForm) : null;
  const previaFaturas =
    cfgCartaoForm && form.date && parcelasCents
      ? previaParcelasCartao(form.date, parcelasCents, cfgCartaoForm)
      : null;

  // Trocar para Empréstimo/Financiamento muda o modo sozinho: ali, dividir o
  // valor e' o erro que originou este bloco. Se a pessoa mexeu no modo na mao,
  // a escolha dela manda - por isso o toqueiNoModo.
  function trocarCategoria(categoryId: string) {
    const nome = categories.find((c) => c.id === categoryId)?.name;
    setForm((f) => ({
      ...f,
      categoryId,
      installmentMode: toqueiNoModo ? f.installmentMode : modoPadraoDaCategoria(nome),
    }));
  }

  // Chegou com ?editar=id: abre a folha de edicao ja preenchida
  // assim que a linha carrega.
  useEffect(() => {
    if (!editarId || editarAberto || carregando) return;
    const alvo = transactions.find((t) => t.id === editarId);
    if (alvo && !motivoNaoEditar(paraDetalhe(alvo))) {
      setEditarAberto(true);
      startEdit(alvo);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editarId, editarAberto, carregando, transactions]);

  const formularioLancamento = (
          <form onSubmit={handleSubmit} className={editingId ? "grid gap-3 sm:grid-cols-2" : "grid gap-3 card p-5 sm:grid-cols-3"}>
            <select
              required
              value={form.accountId}
              onChange={(e) => setForm({ ...form, accountId: e.target.value })}
              className="input"
            >
              <option value="" disabled>
                {tr("comum.conta")}
              </option>
              <OpcoesContasAgrupadas contas={accounts} />
            </select>
            <select
              value={form.categoryId}
              onChange={(e) => trocarCategoria(e.target.value)}
              className="input"
            >
              <option value="">{tr("extrato.semCategoria")}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.icon} {c.name}
                </option>
              ))}
            </select>
            <input
              type="date"
              required
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
              className="input"
            />
            <input
              required
              placeholder={tr("comum.descricao")}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="input sm:col-span-2"
            />
            <CampoMoeda
              required
              permitirNegativo
              placeholder={
                editingId || parcelas <= 1
                  ? tr("extrato.valorNegativoGasto")
                  : form.installmentMode === "split"
                  ? tr("extrato.valorTotalCompra")
                  : tr("lancar.valorCadaParcela")
              }
              valor={form.amount}
              aoMudar={(v) => setForm({ ...form, amount: v })}
              className="input"
            />
            {!editingId && (
              <label className="flex items-center gap-2 text-sm text-ink/75">
                <span className="whitespace-nowrap">{tr("inicio.parcelas")}</span>
                <input
                  type="number"
                  min="1"
                  max="420"
                  value={form.installments}
                  onChange={(e) => setForm({ ...form, installments: e.target.value })}
                  className="input"
                />
              </label>
            )}
            {!editingId && parcelas > 1 && (
              <fieldset className={`${editingId ? "sm:col-span-2" : "sm:col-span-3"}`}>
                <legend className="mb-1 text-sm text-ink/75">{tr("extrato.comoLerValor")}</legend>
                <div className="flex flex-wrap gap-4 text-sm text-ink/75">
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="installmentMode"
                      value="fixed"
                      checked={form.installmentMode === "fixed"}
                      onChange={() => { setToqueiNoModo(true); setForm({ ...form, installmentMode: "fixed" }); }}
                    />
                    {tr("extrato.parcelaFixaRotulo", { n: parcelas })}
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="installmentMode"
                      value="split"
                      checked={form.installmentMode === "split"}
                      onChange={() => { setToqueiNoModo(true); setForm({ ...form, installmentMode: "split" }); }}
                    />
                    {tr("extrato.compraEmNxRotulo", { n: parcelas })}
                  </label>
                </div>
              </fieldset>
            )}
            {previa && (
              <div className={`rounded-xl border border-pine/15 bg-pine/[0.03] px-4 py-3 text-sm ${editingId ? "sm:col-span-2" : "sm:col-span-3"}`}>
                <p className="text-ink">
                  <strong>
                    {previa.parcelas} parcelas de{" "}
                    <Money valor={previa.primeiraCents / 100} fluxo="neutro" semCor />
                  </strong>
                  {previa.ultimaDiferente && (
                    <>
                      {" "}(a última de{" "}
                      <Money valor={previa.ultimaCents / 100} fluxo="neutro" semCor />)
                    </>
                  )}
                  {" — total "}
                  <strong>
                    <Money valor={previa.totalCents / 100} fluxo="neutro" semCor />
                  </strong>
                  {" — termina em "}
                  <strong>{rotuloMesCurtoI18n(previa.ultimoMes)}</strong>
                </p>
                <p className="mt-1 text-xs text-sage">
                  {form.installmentMode === "fixed"
                    ? "O valor digitado é o de CADA parcela."
                    : "O valor digitado é o TOTAL, dividido nas parcelas."}
                </p>
                {previaFaturas && (
                  <p className="mt-1 text-xs text-sage">
                    No cartão: a 1ª parcela cai na fatura de{" "}
                    <strong>{rotuloMesCurtoI18n(previaFaturas.mesPrimeiraFatura)}</strong> (vence{" "}
                    {formatDateBR(previaFaturas.vencimentoPrimeira)}) e a última na de{" "}
                    <strong>
                      {rotuloMesCurtoI18n(previaFaturas.mesesFaturas[previaFaturas.mesesFaturas.length - 1])}
                    </strong>.
                  </p>
                )}
              </div>
            )}
            {!previa && faturaDoForm && (
              <div className={`rounded-xl border border-pine/15 bg-pine/[0.03] px-4 py-3 text-sm ${editingId ? "sm:col-span-2" : "sm:col-span-3"}`}>
                <p className="text-ink">
                  Esta compra cai na fatura de{" "}
                  <strong>{rotuloMesCurtoI18n(faturaDoForm.mesFatura)}</strong>, que vence em{" "}
                  {formatDateBR(faturaDoForm.vencimento)}.
                </p>
              </div>
            )}
            {!editingId && (
              <div className={`${editingId ? "sm:col-span-2" : "sm:col-span-3"}`}>
                <DivisaoForm
                  totalCents={totalDivisaoCents}
                  parcelasCents={parcelasCents}
                  ativo={dividir}
                  setAtivo={setDividir}
                  participantes={participantes}
                  setParticipantes={setParticipantes}
                />
              </div>
            )}
            <button type="submit" disabled={enviando} className={`btn-primary ${editingId ? "sm:col-span-2" : "sm:col-span-3"} disabled:opacity-60`}>
              {enviando
                ? tr("comum.salvando")
                : editingId
                ? tr("extrato.salvarAlteracao")
                : parcelas > 1
                ? tr("extrato.salvarEmNx", { n: parcelas })
                : tr("extrato.salvarTransacao")}
            </button>
          </form>
  );

  const transacoesPorDia = agruparLancamentosPorDia(transactions, dataDeHojeSP(), idiomaAtual());

  return (
    <div>
      <NavBar />
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-serif text-3xl text-ink">{tr("nav.extrato")}</h1>
          <div className="flex items-center gap-2">
            <Link href="/categorias" className="btn-ghost">{tr("nav.categorias")}</Link>
            <Link href="/gerar-extrato" className="btn-ghost">{tr("extrato.gerarPdf")}</Link>
            <Link href="/importar-extrato" className="btn-ghost">{tr("nav.importarExtrato")}</Link>
            <Link href="/novo?modo=transferir" className="btn-ghost">{tr("comum.transferir")}</Link>
            <button onClick={() => (showForm ? resetForm() : setShowForm(true))} className="btn-primary">
              {showForm ? tr("comum.cancelar") : tr("extrato.novoLancamento")}
            </button>
          </div>
        </div>

        <ErroBanner mensagem={erro} />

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

        {/* Mesma navegacao do painel e de contas a pagar: quem aprendeu num
            lugar nao precisa reaprender aqui. */}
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
            {verTudo ? tr("extrato.todosMeses") : tituloMes(mes)}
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
          <button
            onClick={() => setVerTudo((v) => !v)}
            className="btn-ghost text-sm"
          >
            {verTudo ? tr("extrato.verPorMes") : tr("extrato.verHistoricoTodo")}
          </button>
        </section>

        {/* Recorte de categoria veio do painel: precisa ficar visivel, senao a
            lista parece incompleta e a pessoa acha que perdeu lancamento. */}
        {filtroCategoria && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-honey/30 bg-honey/10 px-4 py-2.5 text-sm">
            <span className="text-honey-deep">
              Mostrando só {nomeCategoriaFiltrada ?? "a categoria escolhida"}.
            </span>
            <Link href="/extrato" className="link-honey">{tr("extrato.verTodasCategorias")}</Link>
          </div>
        )}

        {showForm &&
          (editingId ? (
            <FolhaDetalhe
              eyebrow="Lançamento"
              titulo="Editar lançamento"
              subtitulo={form.description}
              aoFechar={resetForm}
            >
              {formularioLancamento}
            </FolhaDetalhe>
          ) : (
            formularioLancamento
          ))}

        {/* Grade fixa espelho Meu Controle: descricao/meta no centro
            (minmax 0, quebra so entre palavras), valor e acoes sempre
            a direita. Nada de tabela larga sobrepondo campo no celular. */}
        <div className="card overflow-hidden text-sm">
          {transacoesPorDia.map((grupo) => (
            <section key={grupo.chave}>
              <h2 className="border-t border-pine/8 bg-pine/[0.03] px-4 pb-1 pt-3">
                <span className="eyebrow">{grupo.rotulo}</span>
              </h2>
              <div className="divide-y divide-pine/8">
                {grupo.itens.map((t) => (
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
                      {(t.type === "transfer" || t.type === "estorno" || (t.divisoes && t.divisoes.length > 0)) && (
                        <p className="mt-1.5 flex flex-wrap gap-1.5">
                          {t.type === "transfer" && (
                            <span className="chip bg-honey/15 text-honey-deep">
                              {t.transferDirection === "saida" ? tr("extrato.transferenciaSaiu") : tr("extrato.transferenciaEntrou")}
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
                              setErroEstorno(""); setEstornando(t);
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
                          aoEditar={() =>
                            t.type === "transfer"
                              ? setEditandoTransferencia(t)
                              : t.type === "estorno"
                              ? avisarSemAcao(
                                  "Estorno não se edita: apague e registre de novo se o valor estiver errado."
                                )
                              : startEdit(t)
                          }
                          aoApagar={() => apagar(t)}
                        />
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          ))}
          {carregando &&
            Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="border-t border-pine/8 px-4 py-3">
                <SkeletonLinha className="h-6 w-full" />
              </div>
            ))}
          {!carregando && transactions.length === 0 && (
            <p className="px-4 py-6 text-center text-sage">{tr("extrato.nenhumaTransacao")}</p>
          )}
        </div>

        {!carregando && transactions.length > 0 && (
          <div className="flex items-center justify-center gap-3 text-sm text-sage">
            <span>{tr("extrato.lancamentosCarregados", { n: transactions.length })}</span>
            {!fim && (
              <button onClick={carregarMais} disabled={carregandoMais} className="btn-ghost">
                {carregandoMais ? tr("comum.carregando") : tr("extrato.carregarMais")}
              </button>
            )}
          </div>
        )}
      </main>
      {detalhe && (
        <FolhaLancamento
          lancamento={paraDetalhe(detalhe)}
          aoFechar={() => setDetalhe(null)}
          ocupado={apagandoId === detalhe.id}
          aoEditar={() =>
            detalhe.type === "transfer" ? setEditandoTransferencia(detalhe) : startEdit(detalhe)
          }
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
      {editandoTransferencia && (
        <EditarLancamentoFolha
          lancamento={paraDetalhe(editandoTransferencia)}
          aoFechar={() => setEditandoTransferencia(null)}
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
