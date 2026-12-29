"use client";

import { useEffect, useState } from "react";
import CampoMoeda from "@/components/CampoMoeda";
import NavBar from "@/components/NavBar";
import ErroBanner from "@/components/ErroBanner";
import { getJson, postJson, deleteJson, mensagemDeErro } from "@/lib/http";
import Modal from "@/components/Modal";
import AcoesDaLinha from "@/components/AcoesDaLinha";
import TransferirForm, { type TransferenciaEditavel } from "@/components/TransferirForm";
import { type CartaoResumo } from "@/components/CartaoVisual";
import { BotaoLancamentoRapido, CartaoCompacto, FolhaFatura } from "@/components/ContasCartoes";
import { agruparContas } from "@/lib/contasCartoes";
import { lerValorBR } from "@/lib/rules";
import { formatDateBR } from "@/lib/formato";
import Money from "@/components/Money";
import LancamentoForm from "@/components/LancamentoForm";
import { t, type ChaveI18n } from "@/lib/i18n";
import CofrinhoCard from "@/components/CofrinhoCard";
import FolhaDetalhe from "@/components/FolhaDetalhe";
import { FolhaConta } from "@/components/DetalheConta";
import { FolhaItem } from "@/components/DetalheLancamento";
import { EstadoCarregando, EstadoErro } from "@/components/EstadoLista";

type Transferencia = {
  groupId: string;
  descricao: string;
  valor: number;
  data: string;
  deContaId: string;
  deConta: string | null;
  paraContaId: string;
  paraConta: string | null;
};

type Programada = {
  id: string;
  deConta: string | null;
  paraConta: string | null;
  valor: number;
  descricao: string;
  dataProgramada: string;
  status: string;
};

type Entity = { id: string; name: string; type: string };
type Account = {
  id: string;
  name: string;
  type: string;
  balance: number;
  composicao?: { inicial: number; entrou: number; saiu: number; ajustes: number; atual: number };
  institution?: string | null;
  isManual: boolean;
  entityId?: string | null;
  entity?: Entity | null;
  cardLimit?: number | null;
  closingDay?: number | null;
  dueDay?: number | null;
  entraNoDisponivel?: boolean;
};

const accountTypes = [
  "CORRENTE",
  "POUPANCA",
  "CARTAO",
  "INVESTIMENTO",
  "DINHEIRO",
  "VALE_ALIMENTACAO",
  "VALE_REFEICAO",
  "OUTRO",
];

// VALE_ALIMENTACAO -> "Vale alimentação (VA)"
const accountTypeLabel: Record<string, ChaveI18n> = {
  CORRENTE: "contas.tipoCorrente",
  POUPANCA: "contas.tipoPoupanca",
  CARTAO: "contas.tipoCartao",
  INVESTIMENTO: "contas.tipoInvestimento",
  DINHEIRO: "contas.tipoDinheiro",
  VALE_ALIMENTACAO: "contas.tipoValeAlimentacao",
  VALE_REFEICAO: "contas.tipoValeRefeicao",
  OUTRO: "contas.tipoOutro",
};

function ContaCompacta({
  conta: a,
  aoAbrir,
  aoLancar,
  acoes,
}: {
  conta: Account;
  aoAbrir: () => void;
  aoLancar: () => void;
  acoes: React.ReactNode;
}) {
  return (
    <div className="card relative p-4">
      <BotaoLancamentoRapido
        rotulo={t("contas.lancarRapidoContaAria", { nome: a.name })}
        aoClicar={aoLancar}
      />
      <button
        type="button"
        onClick={aoAbrir}
        aria-label={`${a.name}: tocar para ver os movimentos`}
        className="block w-full text-left"
      >
      <p className="pr-10 font-medium text-ink">{a.name}</p>
      <p className="text-xs text-sage">
        {accountTypeLabel[a.type] ? t(accountTypeLabel[a.type]) : a.type}
        {a.entity ? ` · ${a.entity.name}` : ""}
        {a.institution ? ` · ${a.institution}` : ""}
        {a.isManual ? "" : " · Pluggy"}
      </p>
      <p className="mt-2 font-serif text-2xl text-ink">
        <Money valor={a.balance} fluxo="auto" />
      </p>
      <p className="text-xs text-sage">{t("contas.saldoAtual")}</p>
      {a.composicao && (
        <p className="mt-1 text-xs text-sage">
          inicial <Money valor={a.composicao.inicial} fluxo="neutro" semCor /> · entrou{" "}
          <Money valor={a.composicao.entrou} fluxo="neutro" semCor /> · saiu{" "}
          <Money valor={a.composicao.saiu} fluxo="neutro" semCor />
          {a.composicao.ajustes !== 0 && (
            <>
              {" "}· ajustes <Money valor={a.composicao.ajustes} fluxo="neutro" semCor />
            </>
          )}
        </p>
      )}
      <p className="mt-2 text-xs text-sage">
        {a.type === "INVESTIMENTO"
          ? "Toque para ver o rendimento e os movimentos"
          : "Toque para ver os movimentos"}
      </p>
      {a.type !== "CARTAO" && a.entraNoDisponivel === false && (
        <p className="mt-1 text-xs font-medium text-sage">Fora do saldo disponível</p>
      )}
      </button>
      {acoes}
    </div>
  );
}


export default function ContasPage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [erro, setErro] = useState("");
  const [form, setForm] = useState({ name: "", type: "CORRENTE", entityId: "", balance: "", cardLimit: "", closingDay: "", dueDay: "", entraNoDisponivel: true });
  // BUG-05: erro por campo do dia do cartao (fechamento/vencimento).
  const [erroDia, setErroDia] = useState<{ closingDay?: string; dueDay?: string }>({});
  const [cartoes, setCartoes] = useState<CartaoResumo[]>([]);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [transferindoDe, setTransferindoDe] = useState<string | null>(null);
  const [transferencias, setTransferencias] = useState<Transferencia[]>([]);
  const [programadas, setProgramadas] = useState<Programada[]>([]);
  const [editandoTransf, setEditandoTransf] = useState<TransferenciaEditavel | null>(null);
  const [ajustando, setAjustando] = useState<Account | null>(null);
  const [novoSaldoTexto, setNovoSaldoTexto] = useState("");
  const [lancandoEm, setLancandoEm] = useState<Account | null>(null);
  const [faturaCartaoId, setFaturaCartaoId] = useState<string | null>(null);
  const [detalheContaId, setDetalheContaId] = useState<string | null>(null);
  const [aviso, setAviso] = useState("");
  const [detalheTransf, setDetalheTransf] = useState<Transferencia | null>(null);
  // Estado de carga por lista (Pacote 2): falha de cartoes/transferencias
  // nao vira "nenhuma conta"/"nenhuma transferencia".
  const [carregando, setCarregando] = useState(true);
  const [jaCarregou, setJaCarregou] = useState(false);
  const [erroContas, setErroContas] = useState("");
  const [erroCartoes, setErroCartoes] = useState("");
  const [erroTransferencias, setErroTransferencias] = useState("");
  const [detalheProgramada, setDetalheProgramada] = useState<Programada | null>(null);

  function editar(a: Account) {
    setEditandoId(a.id);
    setForm({
      name: a.name,
      type: a.type,
      entityId: a.entityId ?? "",
      balance: String(a.balance),
      cardLimit: a.cardLimit != null ? String(a.cardLimit) : "",
      closingDay: a.closingDay != null ? String(a.closingDay) : "",
      dueDay: a.dueDay != null ? String(a.dueDay) : "",
      entraNoDisponivel: a.entraNoDisponivel !== false,
    });
    setShowForm(true);
  }

  function cancelarEdicao() {
    setEditandoId(null);
    setForm({ name: "", type: "CORRENTE", entityId: "", balance: "", cardLimit: "", closingDay: "", dueDay: "", entraNoDisponivel: true });
    setShowForm(false);
  }

  function ajustarSaldoConta(a: Account) {
    setAjustando(a);
    setNovoSaldoTexto(String(a.balance));
  }

  async function confirmarAjuste() {
    if (!ajustando) return;
    const valor = lerValorBR(novoSaldoTexto);
    if (valor == null) { setErro(t("contas.valorInvalido")); return; }
    setOcupado(ajustando.id);
    try {
      const res = await fetch("/api/contas/ajustar-saldo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accountId: ajustando.id, novoSaldo: valor }) });
      if (!res.ok) throw new Error((await res.json()).message ?? t("contas.falhaAjustar"));
      setAjustando(null);
      await load();
    } catch (e) { setErro(e instanceof Error ? e.message : t("contas.falhaAjustar")); } finally { setOcupado(null); }
  }

  async function apagar(a: Account) {
    setOcupado(a.id);
    try {
      const r = await deleteJson<{ exclusaoId?: string }>(`/api/contas?id=${a.id}`);
      await load();
      setErro("");
      return r.exclusaoId;
    } catch (err) {
      // Se houver lançamento, o servidor recusa e já explica a saída (arquivar).
      setErro(mensagemDeErro(err));
    } finally {
      setOcupado(null);
    }
  }

  async function load() {
    setCarregando(true);
    const [accRes, entRes, transfRes, cartoesRes] = await Promise.allSettled([
      getJson<Account[]>("/api/contas"),
      getJson<Entity[]>("/api/entidades"),
      getJson<{ transferencias: Transferencia[]; programadas: Programada[] }>(
        "/api/transferencias"
      ),
      getJson<{ cartoes: CartaoResumo[] }>("/api/cartoes"),
    ]);
    // Cada lista guarda o proprio erro: uma falha nao apaga as outras
    // nem finge que a lista esta vazia.
    if (accRes.status === "fulfilled" && entRes.status === "fulfilled") {
      setAccounts(accRes.value);
      setEntities(entRes.value);
      setErroContas("");
    } else {
      const falha = accRes.status === "rejected" ? accRes.reason : (entRes as PromiseRejectedResult).reason;
      setErroContas(mensagemDeErro(falha));
    }
    if (transfRes.status === "fulfilled") {
      setTransferencias(transfRes.value.transferencias ?? []);
      setProgramadas(transfRes.value.programadas ?? []);
      setErroTransferencias("");
    } else {
      setErroTransferencias(mensagemDeErro(transfRes.reason));
    }
    if (cartoesRes.status === "fulfilled") {
      setCartoes(cartoesRes.value.cartoes ?? []);
      setErroCartoes("");
    } else {
      setErroCartoes(mensagemDeErro(cartoesRes.reason));
    }
    setCarregando(false);
    setJaCarregou(true);
  }

  async function apagarTransferencia(t: Transferencia) {
    setOcupado(t.groupId);
    try {
      const r = await deleteJson<{ exclusaoId?: string }>(`/api/transferencias?groupId=${t.groupId}`);
      await load();
      setErro("");
      return r.exclusaoId;
    } catch (err) {
      setErro(mensagemDeErro(err));
    } finally {
      setOcupado(null);
    }
  }

  async function cancelarProgramada(p: Programada) {
    setOcupado(p.id);
    try {
      await deleteJson(`/api/transferencias?programadaId=${p.id}`);
      await load();
      setErro("");
    } catch (err) {
      setErro(mensagemDeErro(err));
    } finally {
      setOcupado(null);
    }
  }

  useEffect(() => {
    load();
  }, []);

  // O mesmo formulario cria e edita, para nao existir uma segunda tela a
  // aprender so porque a pessoa quer corrigir um nome.
  async function handleSalvar(e: React.FormEvent) {
    e.preventDefault();
    try {
      const ehCartao = form.type === "CARTAO";
      // BUG-05: dia fora de 1-31 NAO pode virar null em silencio (45 era
      // salvo, descartado e o cartao nascia "nao configurado" sem aviso).
      // Invalido preenchido = erro ao lado do campo e nada e' enviado;
      // a API tambem recusa (zod diaDoMes 1-31 em schemas.ts).
      const dia = (v: string) => {
        const n = Number(v);
        return Number.isInteger(n) && n >= 1 && n <= 31 ? n : null;
      };
      if (ehCartao) {
        const erros: { closingDay?: string; dueDay?: string } = {};
        if (form.closingDay.trim() !== "" && dia(form.closingDay) === null)
          erros.closingDay = "Dia de fechamento precisa ser de 1 a 31.";
        if (form.dueDay.trim() !== "" && dia(form.dueDay) === null)
          erros.dueDay = "Dia de vencimento precisa ser de 1 a 31.";
        setErroDia(erros);
        if (erros.closingDay || erros.dueDay) return;
      } else {
        setErroDia({});
      }
      await postJson("/api/contas", {
        ...(editandoId ? { id: editandoId } : {}),
        name: form.name,
        type: form.type,
        entityId: form.entityId || null,
        balance: lerValorBR(form.balance || "0") ?? 0,
        // NOVO-12: escolha por conta de entrar no saldo disponivel.
        entraNoDisponivel: form.entraNoDisponivel,
        ...(ehCartao
          ? {
              cardLimit: form.cardLimit ? lerValorBR(form.cardLimit) : null,
              closingDay: dia(form.closingDay),
              dueDay: dia(form.dueDay),
            }
          : {}),
      });
      cancelarEdicao();
      await load();
      setErro("");
    } catch (err) {
      setErro(mensagemDeErro(err));
    }
  }

  async function assignEntity(accountId: string, entityId: string) {
    try {
      await postJson("/api/contas", { id: accountId, entityId: entityId || null });
      await load();
    } catch (err) {
      setErro(mensagemDeErro(err));
    }
  }

  // BUG-08: o aviso "sincronizadas sem divisao" e' so para conta puxada
  // (Pluggy). Conta MANUAL sem divisao nao entra: ela ja sugere a
  // divisao no proprio cadastro, e aparecia aqui como "puxada da
  // Pluggy" com "()" vazio (instituicao nula).
  const unassigned = accounts.filter((a) => !a.entityId && !a.isManual);
  const grupos = agruparContas(accounts);
  // Cartão que a API de faturas não devolveu (ex.: falhou) não some da
  // tela: entra como não configurado a partir da conta.
  const cartoesParaMostrar: CartaoResumo[] = [
    ...cartoes,
    ...grupos.cartoes
      .filter((a) => !cartoes.some((c) => c.id === a.id))
      .map((a) => ({
        id: a.id,
        name: a.name,
        institution: a.institution ?? null,
        cardLimit: a.cardLimit ?? null,
        closingDay: a.closingDay ?? null,
        dueDay: a.dueDay ?? null,
        configurado: false,
        resumo: null,
        faturas: [],
      })),
  ];
  const formularioConta = (
          <form
            onSubmit={handleSalvar}
            className={editandoId ? "grid gap-3 sm:grid-cols-2" : "grid gap-3 card p-5 sm:grid-cols-4"}
          >
            {/* UX-07: rotulo fixo acima de cada campo (o placeholder
                some ao digitar e o campo ficava sem nome). */}
            <label className="text-sm sm:col-span-2">
              <span className="mb-1 block text-sage">Nome da conta ou cartão</span>
              <input
                required
                placeholder={t("contas.nomePlaceholder")}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="input w-full"
              />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-sage">Tipo</span>
              <select
                value={form.type}
                onChange={(e) => setForm({ ...form, type: e.target.value })}
                className="input w-full"
              >
                {accountTypes.map((tipo) => (
                  <option key={tipo} value={tipo}>
                    {accountTypeLabel[tipo] ? t(accountTypeLabel[tipo]) : tipo}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-sage">Divisão</span>
              <select
                value={form.entityId}
                onChange={(e) => setForm({ ...form, entityId: e.target.value })}
                className="input w-full"
              >
                <option value="">{t("contas.semDivisao")}</option>
                {entities.map((en) => (
                  <option key={en.id} value={en.id}>
                    {en.name}
                  </option>
                ))}
              </select>
            </label>
            {/* UX-12: cartao de credito nao tem "saldo inicial" - quem
                usa le aquilo como divida. No cartao o campo some e a
                fatura nasce dos lancamentos; nas contas segue o saldo. */}
            {form.type !== "CARTAO" && (
              <label className="text-sm">
                <span className="mb-1 block text-sage">{t("contas.saldoInicial")}</span>
                <CampoMoeda
                  ajudaCentavos
                  permitirNegativo
                  valor={form.balance}
                  aoMudar={(v) => setForm({ ...form, balance: v })}
                  className="input w-full"
                />
                <span className="mt-1 block text-xs text-sage">
                  Quanto a conta tem hoje. Pode ser negativo se ela já começa devendo.
                </span>
              </label>
            )}
            {/* NOVO-12: escolha por conta de entrar no saldo disponivel.
                Cartao nao guarda dinheiro, entao a opcao nao aparece. */}
            {form.type !== "CARTAO" && (
              <label className="flex items-start gap-2 text-sm sm:col-span-2">
                <input
                  type="checkbox"
                  checked={form.entraNoDisponivel}
                  onChange={(e) => setForm({ ...form, entraNoDisponivel: e.target.checked })}
                  className="mt-0.5"
                />
                <span>
                  Conta no saldo disponível
                  <span className="block text-xs text-sage">
                    Ligado, o saldo desta conta entra no saldo disponível do Início. Desligue
                    para vale, poupança guardada e outras contas que você não quer contar como
                    dinheiro livre para gastar.
                  </span>
                </span>
              </label>
            )}
            {form.type === "CARTAO" && (
              <>
                <p className={`text-sm text-sage ${editandoId ? "sm:col-span-2" : "sm:col-span-4"}`}>
                  Para o cartão mostrar a fatura e o limite disponível, informe o limite e os
                  dias de fechamento e vencimento (estão no app do banco).
                </p>
                <label className="text-sm">
                  <span className="mb-1 block text-sage">{t("contas.limiteCartao")}</span>
                  <CampoMoeda
                    ajudaCentavos
                    valor={form.cardLimit}
                    aoMudar={(v) => setForm({ ...form, cardLimit: v })}
                    className="input w-full"
                  />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-sage">{t("contas.diaFechamento")}</span>
                  <input
                    placeholder={t("contas.ex28")}
                    inputMode="numeric"
                    min={1}
                    max={31}
                    value={form.closingDay}
                    onChange={(e) => setForm({ ...form, closingDay: e.target.value })}
                    className="input w-full"
                    aria-invalid={erroDia.closingDay ? true : undefined}
                  />
                  {erroDia.closingDay && <span className="mt-1 block text-xs font-medium text-clay">{erroDia.closingDay}</span>}
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-sage">{t("contas.diaVencimento")}</span>
                  <input
                    placeholder={t("contas.ex5")}
                    inputMode="numeric"
                    min={1}
                    max={31}
                    value={form.dueDay}
                    onChange={(e) => setForm({ ...form, dueDay: e.target.value })}
                    className="input w-full"
                    aria-invalid={erroDia.dueDay ? true : undefined}
                  />
                  {erroDia.dueDay && <span className="mt-1 block text-xs font-medium text-clay">{erroDia.dueDay}</span>}
                </label>
              </>
            )}
            <button type="submit" className={`btn-primary ${editandoId ? "sm:col-span-2" : "sm:col-span-4"}`}>
              {t("contas.salvarConta")}
            </button>
          </form>
  );

  const cartaoDaFatura = cartoesParaMostrar.find((c) => c.id === faturaCartaoId) ?? null;
  const contaDoDetalhe = accounts.find((a) => a.id === detalheContaId) ?? null;

  // Ações que antes moravam na tabela, agora embaixo de cada card.
  function acoesConta(a: Account) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-pine/8 pt-2 text-sm">
        {a.isManual && a.type !== "CARTAO" && (
          <button type="button" onClick={() => ajustarSaldoConta(a)} className="text-sage hover:text-pine">
            {t("contas.ajustarSaldo")}
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setTransferindoDe(a.id);
            setEditandoTransf(null);
          }}
          className="text-sage hover:text-pine"
        >
          {t("comum.transferir")}
        </button>
        <span className="ml-auto">
          <AcoesDaLinha
            tipo="a conta"
            nome={a.name}
            ocupado={ocupado === a.id}
            aoEditar={() => editar(a)}
            aoApagar={() => apagar(a)}
          />
        </span>
      </div>
    );
  }

  return (
    <div>
      <NavBar />
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
        <div className="flex items-center justify-between">
          <h1 className="font-serif text-3xl text-ink">{t("nav.contasECartoes")}</h1>
          <button
            onClick={() => (showForm ? cancelarEdicao() : setShowForm(true))}
            className="btn-primary"
          >
            {showForm ? t("comum.cancelar") : t("contas.novaContaManual")}
          </button>
        </div>

        <ErroBanner mensagem={erro} />

        {showForm &&
          (editandoId ? (
            <FolhaDetalhe eyebrow="Conta" titulo="Editar conta" subtitulo={form.name} aoFechar={cancelarEdicao}>
              {formularioConta}
            </FolhaDetalhe>
          ) : (
            formularioConta
          ))}

        {unassigned.length > 0 && (
          <section className="rounded-2xl border border-honey/25 bg-honey/8 p-5">
            <h2 className="font-semibold text-pine">{t("contas.sincronizadasSemDivisao")}</h2>
            <p className="mt-1 text-sm text-ink/70">
              Classifique cada conta puxada da Pluggy como Casa, Pessoal ou PJ.
            </p>
            <div className="mt-3 space-y-2">
              {unassigned.map((a) => (
                <div key={a.id} className="flex items-center justify-between gap-3 rounded-xl bg-cream px-3 py-2">
                  <span className="text-sm font-medium">
                    {a.name}{a.institution ? <span className="text-sage"> ({a.institution})</span> : null}
                  </span>
                  <select
                    onChange={(e) => assignEntity(a.id, e.target.value)}
                    defaultValue=""
                    className="rounded-md border border-pine/15 px-2 py-1 text-sm"
                  >
                    <option value="" disabled>
                      {t("contas.escolherDivisao")}
                    </option>
                    {entities.map((en) => (
                      <option key={en.id} value={en.id}>
                        {en.name}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </section>
        )}

        {aviso && <p className="rounded-xl bg-pine/10 px-4 py-3 text-sm font-medium text-pine">{aviso}</p>}

        {/* Agrupado e compacto (sem tabela): Contas, Cartões de crédito
            e Investimento/CDI. O + discreto abre a folha de lançamento
            já com a conta/cartão escolhido; tocar no cartão abre a fatura. */}
        <section className="space-y-3" aria-label={t("contas.contas")}>
          <div>
            <h2 className="font-serif text-2xl text-ink">{t("contas.contas")}</h2>
            <p className="text-sm text-sage">Saldo de cada conta. Toque na conta para ver os movimentos; no + para lançar nela.</p>
          </div>
          {carregando && !jaCarregou ? (
            <div className="card"><EstadoCarregando rotulo="Carregando contas…" /></div>
          ) : erroContas && accounts.length === 0 ? (
            <div className="card">
              <EstadoErro titulo="Não consegui carregar as contas." mensagem={erroContas} aoTentarDeNovo={load} />
            </div>
          ) : grupos.contas.length === 0 ? (
            <p className="card px-5 py-6 text-center text-sm text-sage">{t("contas.nenhumaConta")}</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {grupos.contas.map((a) => (
                <ContaCompacta
                  key={a.id}
                  conta={a}
                  aoAbrir={() => setDetalheContaId(a.id)}
                  aoLancar={() => setLancandoEm(a)}
                  acoes={acoesConta(a)}
                />
              ))}
            </div>
          )}
        </section>

        {(cartoesParaMostrar.length > 0 || erroCartoes) && (
          <section id="cartoes" className="space-y-3" aria-label="Cartões de crédito">
            <div>
              <h2 className="font-serif text-2xl text-ink">Cartões de crédito</h2>
              <p className="text-sm text-sage">
                Fatura, limite disponível e vencimento. Toque no cartão para ver a fatura por mês.
              </p>
            </div>
            {erroCartoes ? (
              <div className="card">
                <EstadoErro
                  titulo="Não consegui carregar os cartões e as faturas."
                  mensagem={erroCartoes}
                  aoTentarDeNovo={load}
                />
              </div>
            ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {cartoesParaMostrar.map((c) => {
                const conta = accounts.find((a) => a.id === c.id);
                return (
                  <CartaoCompacto
                    key={c.id}
                    cartao={c}
                    aoAbrir={() => (c.configurado ? setFaturaCartaoId(c.id) : conta && editar(conta))}
                    aoLancar={() => conta && setLancandoEm(conta)}
                    aoConfigurar={() => conta && editar(conta)}
                    acoes={conta ? acoesConta(conta) : undefined}
                  />
                );
              })}
            </div>
            )}
          </section>
        )}

        {grupos.investimentos.length > 0 && (
          <section className="space-y-3" aria-label="Investimento e CDI">
            <div>
              <h2 className="font-serif text-2xl text-ink">Investimento / CDI</h2>
              <p className="text-sm text-sage">
                Dinheiro guardado rendendo. Não entra no saldo disponível do dia a dia. Toque
                para ver o rendimento e os movimentos.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {grupos.investimentos.map((a) => (
                <ContaCompacta
                  key={a.id}
                  conta={a}
                  aoAbrir={() => setDetalheContaId(a.id)}
                  aoLancar={() => setLancandoEm(a)}
                  acoes={acoesConta(a)}
                />
              ))}
            </div>
            {/* Cofrinho CDI: rendimento, projeção e IOF estimado;
                abrir a tela credita os dias úteis decorridos. */}
            <CofrinhoCard semTitulo />
          </section>
        )}

        {/* Transferencias: mover dinheiro entre contas (inclusive
            investimento/reserva e entre Casa/Pessoal/PJ) sem virar
            gasto nem receita. */}
        <section id="transferencias" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-2xl text-ink">{t("contas.transferencias")}</h2>
              <p className="text-sm text-sage">
                Dinheiro que só mudou de lugar — não entra no resumo do mês.
              </p>
            </div>
            <button
              onClick={() => {
                setTransferindoDe(transferindoDe === "" ? null : "");
                setEditandoTransf(null);
              }}
              className="btn-primary"
            >
              {transferindoDe !== null ? t("comum.cancelar") : t("contas.novaTransferencia")}
            </button>
          </div>

          {(transferindoDe !== null || editandoTransf) && (
            <FolhaDetalhe
              eyebrow="Transferência"
              titulo={editandoTransf ? "Editar transferência" : "Nova transferência"}
              aoFechar={() => {
                setTransferindoDe(null);
                setEditandoTransf(null);
              }}
            >
            <TransferirForm
              key={editandoTransf ? `editar-${editandoTransf.groupId}` : `nova-${transferindoDe}`}
              contas={accounts}
              deContaIdInicial={transferindoDe ?? ""}
              editando={editandoTransf}
              aoSalvar={async () => {
                setTransferindoDe(null);
                setEditandoTransf(null);
                await load();
              }}
              aoCancelar={() => {
                setTransferindoDe(null);
                setEditandoTransf(null);
              }}
            />
            </FolhaDetalhe>
          )}

          {/* Mesma grade fixa do Extrato: rota/meta no centro (minmax 0,
              quebra so entre palavras), valor e icones sempre a direita.
              Nada de flex-wrap empurrando campo sobre campo no celular. */}
          {programadas.filter((p) => p.status === "pendente").length > 0 && (
            <div className="card overflow-hidden">
              <h3 className="px-4 pb-1 pt-4 font-medium text-ink">{t("contas.programadas")}</h3>
              <div className="divide-y divide-pine/8 text-sm">
                {programadas
                  .filter((p) => p.status === "pendente")
                  .map((p) => (
                    <article
                      key={p.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`Ver detalhe da transferência programada de ${p.deConta ?? ""} para ${p.paraConta ?? ""}`}
                      onClick={() => setDetalheProgramada(p)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setDetalheProgramada(p);
                        }
                      }}
                      className="grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 px-4 py-3 transition-colors hover:bg-pine/[0.03] active:bg-pine/[0.05]"
                    >
                      <div className="min-w-0">
                        <p className="break-normal font-medium leading-snug text-ink [hyphens:none]">
                          {p.deConta} → {p.paraConta}
                        </p>
                        <p className="mt-0.5 break-normal text-xs leading-relaxed text-sage [hyphens:none]">
                          {formatDateBR(p.dataProgramada)}
                          {p.descricao ? ` · ${p.descricao}` : ""}
                        </p>
                        <p className="mt-1.5">
                          <span className="chip bg-honey/15 text-honey-deep">{t("contas.programada")}</span>
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-0.5">
                        <span className="whitespace-nowrap text-right font-semibold tabular-nums text-ink">
                          <Money valor={p.valor} fluxo="neutro" semCor />
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            cancelarProgramada(p);
                          }}
                          onKeyDown={(e) => e.stopPropagation()}
                          disabled={ocupado === p.id}
                          data-motivo-sem-acao="Aguarde um instante: esta transferência já está sendo atualizada."
                          aria-label={`${t("comum.cancelar")} transferência programada de ${p.deConta ?? ""} para ${p.paraConta ?? ""}`}
                          title={t("comum.cancelar")}
                          className="flex h-9 w-9 items-center justify-center rounded-full text-sage transition-colors hover:bg-clay/10 hover:text-clay disabled:opacity-50"
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18" /><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /></svg>
                        </button>
                      </div>
                    </article>
                  ))}
              </div>
            </div>
          )}

          <div className="card overflow-hidden">
            {carregando && !jaCarregou ? (
              <EstadoCarregando rotulo="Carregando transferências…" />
            ) : erroTransferencias && transferencias.length === 0 ? (
              <EstadoErro
                titulo="Não consegui carregar as transferências."
                mensagem={erroTransferencias}
                aoTentarDeNovo={load}
              />
            ) : transferencias.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-sage">{t("contas.nenhumaTransferencia")}</p>
            ) : (
              <div className="divide-y divide-pine/8 text-sm">
                {transferencias.map((tr) => (
                  <article
                    key={tr.groupId}
                    role="button"
                    tabIndex={0}
                    aria-label={`Ver detalhe da transferência de ${tr.deConta ?? ""} para ${tr.paraConta ?? ""}`}
                    onClick={() => setDetalheTransf(tr)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setDetalheTransf(tr);
                      }
                    }}
                    className="grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 px-4 py-3 transition-colors hover:bg-pine/[0.03] active:bg-pine/[0.05]"
                  >
                    <div className="min-w-0">
                      <p className="break-normal font-medium leading-snug text-ink [hyphens:none]">
                        {tr.deConta} → {tr.paraConta}
                      </p>
                      <p className="mt-0.5 break-normal text-xs leading-relaxed text-sage [hyphens:none]">
                        {formatDateBR(tr.data)}
                        {tr.descricao !== "Transferência" ? ` · ${tr.descricao}` : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-0.5">
                      <span className="whitespace-nowrap text-right font-semibold tabular-nums text-ink">
                        <Money valor={tr.valor} fluxo="neutro" semCor />
                      </span>
                      <div
                        className="flex items-center justify-end"
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        <AcoesDaLinha
                          icones
                          tipo="a transferência"
                          nome={`${tr.deConta} → ${tr.paraConta}`}
                          consequencia="Os dois lados serão apagados e os saldos voltam ao que eram."
                          ocupado={ocupado === tr.groupId}
                          aoEditar={() => {
                            setTransferindoDe(null);
                            setEditandoTransf({
                              groupId: tr.groupId,
                              deContaId: tr.deContaId,
                              paraContaId: tr.paraContaId,
                              valor: tr.valor,
                              data: tr.data,
                              descricao: tr.descricao,
                            });
                          }}
                          aoApagar={() => apagarTransferencia(tr)}
                        />
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>
      </main>
      {lancandoEm && (
        <FolhaDetalhe
          eyebrow={t("contas.lancamentoRapido")}
          titulo={lancandoEm.name}
          aoFechar={() => setLancandoEm(null)}
        >
          <LancamentoForm duasColunas contaInicialId={lancandoEm.id} aoSalvar={async(m)=>{setLancandoEm(null);setAviso(m);await load();setTimeout(()=>setAviso(""),3000);}}/>
        </FolhaDetalhe>
      )}
      {contaDoDetalhe && (
        <FolhaConta
          key={contaDoDetalhe.id}
          conta={contaDoDetalhe}
          rotuloTipo={
            accountTypeLabel[contaDoDetalhe.type]
              ? t(accountTypeLabel[contaDoDetalhe.type])
              : contaDoDetalhe.type
          }
          aoFechar={() => setDetalheContaId(null)}
          aoLancar={() => {
            setDetalheContaId(null);
            setLancandoEm(contaDoDetalhe);
          }}
          aoTransferir={() => {
            setDetalheContaId(null);
            setTransferindoDe(contaDoDetalhe.id);
            setEditandoTransf(null);
          }}
          aoAjustarSaldo={
            contaDoDetalhe.isManual && contaDoDetalhe.type !== "CARTAO"
              ? () => {
                  setDetalheContaId(null);
                  ajustarSaldoConta(contaDoDetalhe);
                }
              : undefined
          }
          aoMudar={load}
          aoEditar={() => {
            setDetalheContaId(null);
            editar(contaDoDetalhe);
          }}
        />
      )}
      {cartaoDaFatura && (
        <FolhaFatura
          key={cartaoDaFatura.id}
          cartao={cartaoDaFatura}
          contas={accounts}
          aoFechar={() => setFaturaCartaoId(null)}
          aoAtualizar={load}
          aoLancar={() => {
            const conta = accounts.find((a) => a.id === cartaoDaFatura.id);
            setFaturaCartaoId(null);
            if (conta) setLancandoEm(conta);
          }}
        />
      )}
      {detalheTransf && (
        <FolhaItem
          eyebrow="Transferência"
          titulo={`${detalheTransf.deConta ?? "Conta"} → ${detalheTransf.paraConta ?? "Conta"}`}
          explicacao="Dinheiro que só mudou de lugar entre as suas contas: não é gasto nem receita e não entra no resultado do mês. Editar ou apagar mexe nos dois lados juntos, e apagar tem Desfazer logo em seguida."
          campos={[
            { rotulo: "Valor", valor: <Money valor={detalheTransf.valor} fluxo="neutro" semCor /> },
            { rotulo: "Data", valor: formatDateBR(detalheTransf.data) },
            { rotulo: "Saiu de", valor: detalheTransf.deConta ?? "—" },
            { rotulo: "Entrou em", valor: detalheTransf.paraConta ?? "—" },
            ...(detalheTransf.descricao !== "Transferência"
              ? [{ rotulo: "Descrição", valor: detalheTransf.descricao }]
              : []),
          ]}
          aoFechar={() => setDetalheTransf(null)}
          acoes={
            <AcoesDaLinha
              tipo="a transferência"
              nome={`${detalheTransf.deConta} → ${detalheTransf.paraConta}`}
              consequencia="Os dois lados serão apagados e os saldos voltam ao que eram."
              ocupado={ocupado === detalheTransf.groupId}
              aoEditar={() => {
                setTransferindoDe(null);
                setEditandoTransf({
                  groupId: detalheTransf.groupId,
                  deContaId: detalheTransf.deContaId,
                  paraContaId: detalheTransf.paraContaId,
                  valor: detalheTransf.valor,
                  data: detalheTransf.data,
                  descricao: detalheTransf.descricao,
                });
                setDetalheTransf(null);
              }}
              aoApagar={() => apagarTransferencia(detalheTransf)}
              aoApagou={() => setDetalheTransf(null)}
            />
          }
        />
      )}
      {detalheProgramada && (
        <FolhaItem
          eyebrow="Transferência programada"
          titulo={`${detalheProgramada.deConta ?? "Conta"} → ${detalheProgramada.paraConta ?? "Conta"}`}
          explicacao="Ainda não aconteceu: nenhum saldo mudou. Na data programada ela executa sozinha; até lá, dá para cancelar aqui. Programada não se edita — cancele e programe de novo se algo estiver errado."
          campos={[
            { rotulo: "Valor", valor: <Money valor={detalheProgramada.valor} fluxo="neutro" semCor /> },
            { rotulo: "Data programada", valor: formatDateBR(detalheProgramada.dataProgramada) },
            { rotulo: "Sai de", valor: detalheProgramada.deConta ?? "—" },
            { rotulo: "Entra em", valor: detalheProgramada.paraConta ?? "—" },
            ...(detalheProgramada.descricao
              ? [{ rotulo: "Descrição", valor: detalheProgramada.descricao }]
              : []),
          ]}
          aoFechar={() => setDetalheProgramada(null)}
          acoes={
            <button
              type="button"
              className="btn-ghost text-clay disabled:opacity-60"
              disabled={ocupado === detalheProgramada.id}
              onClick={async () => {
                await cancelarProgramada(detalheProgramada);
                setDetalheProgramada(null);
              }}
            >
              Cancelar programada
            </button>
          }
        />
      )}
      <Modal
        aberto={ajustando !== null}
        titulo={ajustando ? `Ajustar saldo de ${ajustando.name}` : "Ajustar saldo"}
        aoFechar={() => setAjustando(null)}
      >
        <p className="text-sm text-ink/80">
          Informe o saldo certo de hoje. A diferença entra como ajuste, sem virar gasto nem receita.
        </p>
        <label className="mt-4 block text-sm">
          <span className="mb-1 block text-sage">Saldo certo</span>
          <CampoMoeda
            valor={novoSaldoTexto}
            aoMudar={setNovoSaldoTexto}
            permitirNegativo
            className="input w-full"
          />
        </label>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={() => setAjustando(null)} className="btn-ghost text-sm">
            {t("comum.cancelar")}
          </button>
          <button
            type="button"
            onClick={confirmarAjuste}
            disabled={ajustando !== null && ocupado === ajustando.id}
            className="btn-primary text-sm disabled:opacity-60"
          >
            {t("contas.ajustarSaldo")}
          </button>
        </div>
      </Modal>
    </div>
  );
}
