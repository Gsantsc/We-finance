"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import NavBar from "@/components/NavBar";
import ErroBanner from "@/components/ErroBanner";
import { getJson, postJson, deleteJson, mensagemDeErro } from "@/lib/http";
import { formatDateBR, nomesMeses, rotuloMesCurto } from "@/lib/formato";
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
import { editarOtimista, inserirOtimista, removerOtimista, reverterEdicao } from "@/lib/salvo";
import { faturaDoLancamento, previaParcelasCartao } from "@/lib/cartao";
import AcoesDaLinha from "@/components/AcoesDaLinha";
import Money from "@/components/Money";
import DivisaoForm, { payloadDivisao, type ParticipanteForm } from "@/components/DivisaoForm";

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
  // F5c: linha otimista aguardando confirmacao do servidor.
  pendente?: boolean;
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
  const [ano, mes] = chave.split("-");
  return `${nomesMeses[Number(mes) - 1]} de ${ano}`;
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

  async function confirmarEstorno(e: React.FormEvent) {
    e.preventDefault();
    if (!estornando || salvandoEstorno) return;
    const valor = lerValorBR(estornoForm.valor);
    if (valor == null || valor <= 0) {
      setErro("Informe o valor que o banco devolveu.");
      return;
    }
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
      setErro(mensagemDeErro(err));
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

  // Reaproveita a rota do Bloco 3: escopo "so_esta" apaga apenas esta linha.
  // Apagar a parcela E as futuras se faz em Contas a pagar, onde a pergunta
  // sobre escopo cabe no fluxo.
  async function apagar(t: Transaction) {
    setApagandoId(t.id);
    try {
      // Transferencia apaga os dois lados juntos (a API cuida dos saldos).
      // Estorno apaga pelo caminho proprio (devolve o acerto ao original).
      let exclusaoId: string | undefined;
      if (t.type === "transfer" && t.transferGroupId) {
        exclusaoId = (await deleteJson<{ exclusaoId?: string }>(`/api/transferencias?groupId=${t.transferGroupId}`)).exclusaoId;
      } else if (t.type === "estorno") {
        await deleteJson(`/api/estornos?id=${t.id}`);
      } else {
        exclusaoId = (await deleteJson<{ exclusaoId?: string | null }>(`/api/contas-a-pagar/lancamento?id=${t.id}&escopo=so_esta`)).exclusaoId ?? undefined;
      }
      await load();
      setErro("");
      return exclusaoId;
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setApagandoId(null);
    }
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
      setErro("Informe um valor válido (negativo = gasto).");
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

    // Otimista (F5c): criar/editar reflete na lista na hora e confirma em
    // segundo plano; em erro, reverte, reabre o formulario com o que foi
    // digitado e mostra o aviso. Parcelado nao entra no otimista (sao
    // varias linhas com datas/valores do servidor) - selo apenas.
    const otimista = Boolean(editingId) || parcelas <= 1;
    const idTemporario = `otimista-${Date.now()}`;
    const conta = accounts.find((a) => a.id === payload.accountId);
    const categoria = categories.find((c) => c.id === payload.categoryId);
    let anterior: Transaction | null = null;
    const formDigitado = form;
    const editandoDigitado = editingId;
    const dividirDigitado = dividir;
    const participantesDigitados = participantes;
    if (otimista && editingId) {
      const r = editarOtimista(transactions, editingId, {
        description: payload.description,
        amount: payload.amount,
        date: payload.date,
        account: conta ?? transactions.find((t) => t.id === editingId)?.account ?? { id: payload.accountId, name: "" },
        category: categoria ?? null,
        pendente: true,
      });
      anterior = r.anterior;
      setTransactions(r.lista);
      resetForm();
    } else if (otimista) {
      setTransactions((atual) =>
        inserirOtimista(atual, {
          id: idTemporario,
          description: payload.description,
          amount: payload.amount,
          date: payload.date,
          account: conta ?? { id: payload.accountId, name: "" },
          category: categoria ?? null,
          pendente: true,
        })
      );
      resetForm();
    }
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
      if (!otimista) resetForm();
      await load();
    } catch (err) {
      if (anterior) setTransactions((atual) => reverterEdicao(atual, anterior!));
      else if (otimista) setTransactions((atual) => removerOtimista(atual, idTemporario));
      if (otimista) {
        setForm(formDigitado);
        setEditingId(editandoDigitado);
        setDividir(dividirDigitado);
        setParticipantes(participantesDigitados);
        setShowForm(true);
      }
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

  return (
    <div>
      <NavBar />
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-serif text-3xl text-ink">Extrato</h1>
          <div className="flex items-center gap-2">
            <Link href="/categorias" className="btn-ghost">Categorias</Link>
            <Link href="/gerar-extrato" className="btn-ghost">Gerar PDF</Link>
            <Link href="/importar-extrato" className="btn-ghost">Importar extrato</Link>
            <Link href="/novo?modo=transferir" className="btn-ghost">Transferir</Link>
            <button onClick={() => (showForm ? resetForm() : setShowForm(true))} className="btn-primary">
              {showForm ? "Cancelar" : "Novo lançamento"}
            </button>
          </div>
        </div>

        <ErroBanner mensagem={erro} />

        {estornando && (
          <form onSubmit={confirmarEstorno} className="card grid gap-3 p-5 sm:grid-cols-3">
            <p className="text-sm text-ink sm:col-span-3">
              Estornar <strong>{estornando.description}</strong> — o banco devolveu o dinheiro
              (compra cancelada, por exemplo). O valor sai da fatura do cartão, o acerto de quem
              dividiu é recalculado e o estorno não conta como receita.
            </p>
            <label className="text-sm">
              <span className="mb-1 block text-sage">Valor devolvido</span>
              <input
                value={estornoForm.valor}
                onChange={(e) => setEstornoForm({ ...estornoForm, valor: e.target.value })}
                inputMode="decimal"
                className="input w-full"
              />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-sage">Data do estorno</span>
              <input
                type="date"
                value={estornoForm.data}
                onChange={(e) => setEstornoForm({ ...estornoForm, data: e.target.value })}
                className="input w-full"
              />
            </label>
            <div className="flex items-end gap-2">
              <button type="submit" disabled={salvandoEstorno} className="btn-primary disabled:opacity-60">
                {salvandoEstorno ? "Registrando…" : "Confirmar estorno"}
              </button>
              <button type="button" onClick={() => setEstornando(null)} className="btn-ghost">
                Cancelar
              </button>
            </div>
          </form>
        )}

        {/* Mesma navegacao do painel e de contas a pagar: quem aprendeu num
            lugar nao precisa reaprender aqui. */}
        <section className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => { setVerTudo(false); setMes((m) => addMonthKey(m, -1)); }}
            className="btn-ghost"
            aria-label="Mês anterior"
            disabled={verTudo}
          >
            ‹
          </button>
          <span className="min-w-[150px] text-center font-medium text-ink">
            {verTudo ? "Todos os meses" : tituloMes(mes)}
          </span>
          <button
            onClick={() => { setVerTudo(false); setMes((m) => addMonthKey(m, 1)); }}
            className="btn-ghost"
            aria-label="Próximo mês"
            disabled={verTudo}
          >
            ›
          </button>

          {!verTudo && mes !== mesDeHojeSP() && (
            <button onClick={() => setMes(mesDeHojeSP())} className="link-honey text-sm">
              voltar para o mês atual
            </button>
          )}
          <button
            onClick={() => setVerTudo((v) => !v)}
            className="btn-ghost text-sm"
          >
            {verTudo ? "Ver por mês" : "Ver o histórico todo"}
          </button>
        </section>

        {/* Recorte de categoria veio do painel: precisa ficar visivel, senao a
            lista parece incompleta e a pessoa acha que perdeu lancamento. */}
        {filtroCategoria && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-honey/30 bg-honey/10 px-4 py-2.5 text-sm">
            <span className="text-honey-deep">
              Mostrando só {nomeCategoriaFiltrada ?? "a categoria escolhida"}.
            </span>
            <Link href="/extrato" className="link-honey">Ver todas as categorias</Link>
          </div>
        )}

        {showForm && (
          <form onSubmit={handleSubmit} className="grid gap-3 card p-5 sm:grid-cols-3">
            <select
              required
              value={form.accountId}
              onChange={(e) => setForm({ ...form, accountId: e.target.value })}
              className="input"
            >
              <option value="" disabled>
                Conta
              </option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.entity ? ` (${a.entity.name})` : ""}
                </option>
              ))}
            </select>
            <select
              value={form.categoryId}
              onChange={(e) => trocarCategoria(e.target.value)}
              className="input"
            >
              <option value="">Sem categoria</option>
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
              placeholder="Descrição"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="input sm:col-span-2"
            />
            <input
              required
              inputMode="decimal"
              placeholder={
                editingId || parcelas <= 1
                  ? "Valor (negativo = gasto)"
                  : form.installmentMode === "split"
                  ? "Valor total da compra"
                  : "Valor de cada parcela"
              }
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
              className="input"
            />
            {!editingId && (
              <label className="flex items-center gap-2 text-sm text-ink/75">
                <span className="whitespace-nowrap">Parcelas</span>
                <input
                  type="number"
                  min="1"
                  max="360"
                  value={form.installments}
                  onChange={(e) => setForm({ ...form, installments: e.target.value })}
                  className="input"
                />
              </label>
            )}
            {!editingId && parcelas > 1 && (
              <fieldset className="sm:col-span-3">
                <legend className="mb-1 text-sm text-ink/75">Como ler o valor</legend>
                <div className="flex flex-wrap gap-4 text-sm text-ink/75">
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="installmentMode"
                      value="fixed"
                      checked={form.installmentMode === "fixed"}
                      onChange={() => { setToqueiNoModo(true); setForm({ ...form, installmentMode: "fixed" }); }}
                    />
                    Parcela fixa / empréstimo (valor × {parcelas})
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="installmentMode"
                      value="split"
                      checked={form.installmentMode === "split"}
                      onChange={() => { setToqueiNoModo(true); setForm({ ...form, installmentMode: "split" }); }}
                    />
                    Compra em {parcelas}x (dividir o total)
                  </label>
                </div>
              </fieldset>
            )}
            {previa && (
              <div className="rounded-xl border border-pine/15 bg-pine/[0.03] px-4 py-3 text-sm sm:col-span-3">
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
                  <strong>{rotuloMesCurto(previa.ultimoMes)}</strong>
                </p>
                <p className="mt-1 text-xs text-sage">
                  {form.installmentMode === "fixed"
                    ? "O valor digitado é o de CADA parcela."
                    : "O valor digitado é o TOTAL, dividido nas parcelas."}
                </p>
                {previaFaturas && (
                  <p className="mt-1 text-xs text-sage">
                    No cartão: a 1ª parcela cai na fatura de{" "}
                    <strong>{rotuloMesCurto(previaFaturas.mesPrimeiraFatura)}</strong> (vence{" "}
                    {formatDateBR(previaFaturas.vencimentoPrimeira)}) e a última na de{" "}
                    <strong>
                      {rotuloMesCurto(previaFaturas.mesesFaturas[previaFaturas.mesesFaturas.length - 1])}
                    </strong>.
                  </p>
                )}
              </div>
            )}
            {!previa && faturaDoForm && (
              <div className="rounded-xl border border-pine/15 bg-pine/[0.03] px-4 py-3 text-sm sm:col-span-3">
                <p className="text-ink">
                  Esta compra cai na fatura de{" "}
                  <strong>{rotuloMesCurto(faturaDoForm.mesFatura)}</strong>, que vence em{" "}
                  {formatDateBR(faturaDoForm.vencimento)}.
                </p>
              </div>
            )}
            {!editingId && (
              <div className="sm:col-span-3">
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
            <button type="submit" disabled={enviando} className="btn-primary sm:col-span-3 disabled:opacity-60">
              {enviando
                ? "Salvando..."
                : editingId
                ? "Salvar alteração"
                : parcelas > 1
                ? `Salvar em ${parcelas}x`
                : "Salvar transação"}
            </button>
          </form>
        )}

        <div className="card overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-pine/[0.04] text-left text-sage">
              <tr>
                <th className="px-4 py-2">Data</th>
                <th className="px-4 py-2">Descrição</th>
                <th className="px-4 py-2">Conta</th>
                <th className="px-4 py-2">Entidade</th>
                <th className="px-4 py-2">Categoria</th>
                <th className="px-4 py-2 text-right">Valor</th>
                <th className="px-4 py-2 text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              {transactions.map((t) => (
                <tr key={t.id} className={`border-t border-pine/8 ${t.pendente ? "opacity-60" : ""}`}>
                  <td className="px-4 py-2 text-sage">{formatDateBR(t.date)}</td>
                  <td className="px-4 py-2">
                    {t.description}
                    {t.pendente && (
                      <span className="ml-2 chip bg-honey/15 text-honey-deep">salvando…</span>
                    )}
                    {t.installmentTotal && t.installmentTotal > 1 && (
                      <span className="ml-2 chip bg-pine/8 text-pine/70">
                        {t.installmentNumber}/{t.installmentTotal}
                      </span>
                    )}
                    {t.type === "transfer" && (
                      <span className="ml-2 chip bg-honey/15 text-honey-deep">
                        Transferência {t.transferDirection === "saida" ? "↑ saiu" : "↓ entrou"}
                      </span>
                    )}
                    {t.type === "estorno" && (
                      <span className="ml-2 chip bg-pine/8 text-pine/80">
                        Estorno — dinheiro de volta no cartão
                      </span>
                    )}
                    {t.divisoes && t.divisoes.length > 0 && (
                      <Link href="/dividir" className="ml-2 chip bg-pine/8 text-pine/70">
                        Dividido com {t.divisoes.map((d) => d.pessoa).join(", ")}
                      </Link>
                    )}
                  </td>
                  <td className="px-4 py-2 text-sage">{t.account?.name}</td>
                  <td className="px-4 py-2 text-sage">{t.account?.entity?.name || "-"}</td>
                  <td className="px-4 py-2 text-sage">
                    {t.type === "transfer"
                      ? "Transferência"
                      : t.category
                      ? `${t.category.icon} ${t.category.name}`
                      : "-"}
                  </td>
                  <td
                    className={`px-4 py-2 text-right font-medium ${
                      t.type === "transfer"
                        ? "text-honey-deep"
                        : t.amount < 0
                        ? "text-clay"
                        : "text-pine-600"
                    }`}
                  >
                    <Money valor={t.amount} fluxo="auto" />
                  </td>
                  <td className="px-4 py-2 text-right">
                    <div className="flex items-center justify-end gap-2">
                      {t.type === "expense" && t.account?.type === "CARTAO" && (
                        <button
                          onClick={() => {
                            setEstornando(t);
                            setEstornoForm({ valor: String(Math.abs(t.amount)), data: dataDeHojeSP() });
                            setErro("");
                          }}
                          className="btn-ghost text-xs"
                        >
                          Estornar
                        </button>
                      )}
                      <AcoesDaLinha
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
                      ocupado={apagandoId === t.id || Boolean(t.pendente)}
                      aoEditar={() =>
                        t.type === "transfer"
                          ? window.location.assign("/contas#transferencias")
                          : t.type === "estorno"
                          ? setErro("Estorno não se edita: apague e registre de novo se o valor estiver errado.")
                          : startEdit(t)
                      }
                      aoApagar={() => apagar(t)}
                      />
                    </div>
                  </td>
                </tr>
              ))}
              {carregando &&
                Array.from({ length: 6 }, (_, i) => (
                  <tr key={i} className="border-t border-pine/8">
                    <td colSpan={7} className="px-4 py-2">
                      <SkeletonLinha className="h-6 w-full" />
                    </td>
                  </tr>
                ))}
              {!carregando && transactions.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-sage">
                    Nenhuma transação ainda.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {!carregando && transactions.length > 0 && (
          <div className="flex items-center justify-center gap-3 text-sm text-sage">
            <span>{transactions.length} lancamento(s) carregado(s)</span>
            {!fim && (
              <button onClick={carregarMais} disabled={carregandoMais} className="btn-ghost">
                {carregandoMais ? "Carregando..." : "Carregar mais"}
              </button>
            )}
          </div>
        )}
      </main>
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
