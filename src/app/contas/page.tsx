"use client";

import { useEffect, useState } from "react";
import NavBar from "@/components/NavBar";
import ErroBanner from "@/components/ErroBanner";
import { getJson, postJson, deleteJson, mensagemDeErro } from "@/lib/http";
import Modal from "@/components/Modal";
import AcoesDaLinha from "@/components/AcoesDaLinha";
import TransferirForm, { type TransferenciaEditavel } from "@/components/TransferirForm";
import CartaoVisual, { type CartaoResumo } from "@/components/CartaoVisual";
import { lerValorBR } from "@/lib/rules";
import { formatDateBR } from "@/lib/formato";
import Money from "@/components/Money";
import { SkeletonContas } from "@/components/Skeleton";
import { estadoLista } from "@/lib/carregamento";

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
};

const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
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
const accountTypeLabel: Record<string, string> = {
  CORRENTE: "Conta corrente",
  POUPANCA: "Poupança",
  CARTAO: "Cartão de crédito",
  INVESTIMENTO: "Investimento",
  DINHEIRO: "Dinheiro",
  VALE_ALIMENTACAO: "Vale alimentação (VA)",
  VALE_REFEICAO: "Vale refeição (VR)",
  OUTRO: "Outro",
};

export default function ContasPage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [erro, setErro] = useState("");
  const [form, setForm] = useState({ name: "", type: "CORRENTE", entityId: "", balance: "", cardLimit: "", closingDay: "", dueDay: "" });
  const [cartoes, setCartoes] = useState<CartaoResumo[]>([]);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [transferindoDe, setTransferindoDe] = useState<string | null>(null);
  const [transferencias, setTransferencias] = useState<Transferencia[]>([]);
  const [programadas, setProgramadas] = useState<Programada[]>([]);
  const [editandoTransf, setEditandoTransf] = useState<TransferenciaEditavel | null>(null);
  const [ajustando, setAjustando] = useState<Account | null>(null);
  const [novoSaldoTexto, setNovoSaldoTexto] = useState("");
  // F5a: esqueleto na primeira carga; vazios so depois da resposta.
  const [carregandoInicial, setCarregandoInicial] = useState(true);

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
    });
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function cancelarEdicao() {
    setEditandoId(null);
    setForm({ name: "", type: "CORRENTE", entityId: "", balance: "", cardLimit: "", closingDay: "", dueDay: "" });
    setShowForm(false);
  }

  function ajustarSaldoConta(a: Account) {
    setAjustando(a);
    setNovoSaldoTexto(String(a.balance));
  }

  async function confirmarAjuste() {
    if (!ajustando) return;
    const valor = lerValorBR(novoSaldoTexto);
    if (valor == null) { setErro("Valor inválido"); return; }
    setOcupado(ajustando.id);
    try {
      const res = await fetch("/api/contas/ajustar-saldo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accountId: ajustando.id, novoSaldo: valor }) });
      if (!res.ok) throw new Error((await res.json()).message ?? "Falha ao ajustar");
      setAjustando(null);
      await load();
    } catch (e) { setErro(e instanceof Error ? e.message : "Falha ao ajustar"); } finally { setOcupado(null); }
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
    try {
      const [accRes, entRes, transfRes, cartoesRes] = await Promise.all([
        getJson<Account[]>("/api/contas"),
        getJson<Entity[]>("/api/entidades"),
        getJson<{ transferencias: Transferencia[]; programadas: Programada[] }>(
          "/api/transferencias"
        ).catch(() => ({ transferencias: [], programadas: [] })),
        getJson<{ cartoes: CartaoResumo[] }>("/api/cartoes").catch(() => ({ cartoes: [] })),
      ]);
      setAccounts(accRes);
      setEntities(entRes);
      setTransferencias(transfRes.transferencias ?? []);
      setProgramadas(transfRes.programadas ?? []);
      setCartoes(cartoesRes.cartoes ?? []);
      setErro("");
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setCarregandoInicial(false);
    }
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
      const dia = (v: string) => {
        const n = Number(v);
        return Number.isInteger(n) && n >= 1 && n <= 31 ? n : null;
      };
      await postJson("/api/contas", {
        ...(editandoId ? { id: editandoId } : {}),
        name: form.name,
        type: form.type,
        entityId: form.entityId || null,
        balance: lerValorBR(form.balance || "0") ?? 0,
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

  const unassigned = accounts.filter((a) => !a.entityId);

  return (
    <div>
      <NavBar />
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
        <div className="flex items-center justify-between">
          <h1 className="font-serif text-3xl text-ink">Contas e cartões</h1>
          <button
            onClick={() => (showForm ? cancelarEdicao() : setShowForm(true))}
            className="btn-primary"
          >
            {showForm ? "Cancelar" : "Nova conta manual"}
          </button>
        </div>

        <ErroBanner mensagem={erro} />

        {showForm && (
          <form
            onSubmit={handleSalvar}
            className="grid gap-3 card p-5 sm:grid-cols-4"
          >
            <input
              required
              placeholder="Nome (ex: Carteira)"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="input sm:col-span-2"
            />
            <select
              value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value })}
              className="input"
            >
              {accountTypes.map((t) => (
                <option key={t} value={t}>
                  {accountTypeLabel[t] ?? t}
                </option>
              ))}
            </select>
            <select
              value={form.entityId}
              onChange={(e) => setForm({ ...form, entityId: e.target.value })}
              className="input"
            >
              <option value="">Sem divisão</option>
              {entities.map((en) => (
                <option key={en.id} value={en.id}>
                  {en.name}
                </option>
              ))}
            </select>
            <input
              placeholder="Saldo inicial"
              type="number"
              step="0.01"
              value={form.balance}
              onChange={(e) => setForm({ ...form, balance: e.target.value })}
              className="input"
            />
            {form.type === "CARTAO" && (
              <>
                <p className="text-sm text-sage sm:col-span-4">
                  Para o cartão mostrar a fatura e o limite disponível, informe o limite e os
                  dias de fechamento e vencimento (estão no app do banco).
                </p>
                <label className="text-sm">
                  <span className="mb-1 block text-sage">Limite do cartão</span>
                  <input
                    placeholder="Ex.: 5.000"
                    inputMode="decimal"
                    value={form.cardLimit}
                    onChange={(e) => setForm({ ...form, cardLimit: e.target.value })}
                    className="input w-full"
                  />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-sage">Dia de fechamento</span>
                  <input
                    placeholder="Ex.: 28"
                    inputMode="numeric"
                    value={form.closingDay}
                    onChange={(e) => setForm({ ...form, closingDay: e.target.value })}
                    className="input w-full"
                  />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-sage">Dia de vencimento</span>
                  <input
                    placeholder="Ex.: 5"
                    inputMode="numeric"
                    value={form.dueDay}
                    onChange={(e) => setForm({ ...form, dueDay: e.target.value })}
                    className="input w-full"
                  />
                </label>
              </>
            )}
            <button type="submit" className="btn-primary sm:col-span-4">
              Salvar conta
            </button>
          </form>
        )}

        {unassigned.length > 0 && (
          <section className="rounded-2xl border border-honey/25 bg-honey/8 p-5">
            <h2 className="font-semibold text-pine">Contas sincronizadas sem divisão definida</h2>
            <p className="mt-1 text-sm text-ink/70">
              Classifique cada conta puxada da Pluggy como Casa, Pessoal ou PJ.
            </p>
            <div className="mt-3 space-y-2">
              {unassigned.map((a) => (
                <div key={a.id} className="flex items-center justify-between gap-3 rounded-xl bg-cream px-3 py-2">
                  <span className="text-sm font-medium">
                    {a.name} <span className="text-sage">({a.institution})</span>
                  </span>
                  <select
                    onChange={(e) => assignEntity(a.id, e.target.value)}
                    defaultValue=""
                    className="rounded-md border border-pine/15 px-2 py-1 text-sm"
                  >
                    <option value="" disabled>
                      Escolher divisão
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

        {/* Cartoes visuais (1.2.0): toque para virar e ver fechamento,
            vencimento e faturas; pagar e estornar acontecem aqui. */}
        {cartoes.length > 0 && (
          <section id="cartoes" className="space-y-4">
            <div>
              <h2 className="font-serif text-2xl text-ink">Meus cartões</h2>
              <p className="text-sm text-sage">
                Toque no cartão para virar e ver o fechamento, o vencimento e as faturas.
              </p>
            </div>
            <div className="grid gap-6 lg:grid-cols-2">
              {cartoes.map((c) => (
                <CartaoVisual
                  key={c.id}
                  cartao={c}
                  contas={accounts}
                  aoAtualizar={load}
                  aoConfigurar={() => {
                    const conta = accounts.find((a) => a.id === c.id);
                    if (conta) editar(conta);
                  }}
                />
              ))}
            </div>
          </section>
        )}

        {/* No celular a tabela rola na horizontal em vez de espremer as colunas. */}
        {estadoLista(carregandoInicial, accounts.length) === "esqueleto" ? (
          <SkeletonContas />
        ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[600px] text-sm">
            <thead className="bg-pine/[0.04] text-left text-sage">
              <tr>
                <th className="px-4 py-2">Conta</th>
                <th className="px-4 py-2">Tipo</th>
                <th className="px-4 py-2">Divisão</th>
                <th className="px-4 py-2">Origem</th>
                <th className="px-4 py-2 text-right">Saldo</th>
                <th className="px-4 py-2 text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id} className="border-t border-pine/8">
                  <td className="px-4 py-2 font-medium">{a.name}</td>
                  <td className="px-4 py-2 text-sage">{accountTypeLabel[a.type] ?? a.type}</td>
                  <td className="px-4 py-2 text-sage">{a.entity?.name || "-"}</td>
                  <td className="px-4 py-2 text-sage">{a.isManual ? "Manual" : "Pluggy"}</td>
                  <td className="px-4 py-2 text-right font-medium">
                    <Money valor={a.balance} fluxo="auto" />
                    {a.composicao && (
                      <span className="block text-xs font-normal text-sage">
                        inicial {a.composicao.inicial.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} · entrou {a.composicao.entrou.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} · saiu {a.composicao.saiu.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
                        {a.composicao.ajustes !== 0 && <> · ajustes {a.composicao.ajustes.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</>}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <div className="flex items-center justify-end gap-2">
                      {a.isManual && (
                        <button onClick={() => ajustarSaldoConta(a)} className="btn-ghost text-xs">
                          Ajustar saldo
                        </button>
                      )}
                      <button
                        onClick={() => {
                          setTransferindoDe(a.id);
                          setEditandoTransf(null);
                        }}
                        className="btn-ghost text-xs"
                      >
                        Transferir
                      </button>
                      <AcoesDaLinha tipo="a conta" nome={a.name} ocupado={ocupado === a.id} aoEditar={() => editar(a)} aoApagar={() => apagar(a)} />
                    </div>
                  </td>
                </tr>
              ))}
              {estadoLista(carregandoInicial, accounts.length) === "vazio" && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-sage">
                    Nenhuma conta ainda. Crie uma em &ldquo;Nova conta manual&rdquo;.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        )}

        {/* Transferencias: mover dinheiro entre contas (inclusive
            investimento/reserva e entre Casa/Pessoal/PJ) sem virar
            gasto nem receita. */}
        <section id="transferencias" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-2xl text-ink">Transferências</h2>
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
              {transferindoDe !== null ? "Cancelar" : "Nova transferência"}
            </button>
          </div>

          {(transferindoDe !== null || editandoTransf) && (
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
          )}

          {programadas.filter((p) => p.status === "pendente").length > 0 && (
            <div className="card overflow-x-auto">
              <h3 className="px-4 pt-4 font-medium text-ink">Programadas</h3>
              <table className="w-full min-w-[600px] text-sm">
                <tbody>
                  {programadas
                    .filter((p) => p.status === "pendente")
                    .map((p) => (
                      <tr key={p.id} className="border-t border-pine/8">
                        <td className="px-4 py-2 text-sage">{formatDateBR(p.dataProgramada)}</td>
                        <td className="px-4 py-2">
                          {p.deConta} → {p.paraConta}
                          <span className="ml-2 chip bg-honey/15 text-honey-deep">programada</span>
                        </td>
                        <td className="px-4 py-2 text-right font-medium">
                          <Money valor={p.valor} fluxo="neutro" semCor />
                        </td>
                        <td className="px-4 py-2 text-right">
                          <button
                            onClick={() => cancelarProgramada(p)}
                            disabled={ocupado === p.id}
                            className="btn-ghost text-xs text-clay disabled:opacity-60"
                          >
                            Cancelar
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="card overflow-x-auto">
            <table className="w-full min-w-[600px] text-sm">
              <thead className="bg-pine/[0.04] text-left text-sage">
                <tr>
                  <th className="px-4 py-2">Data</th>
                  <th className="px-4 py-2">De → Para</th>
                  <th className="px-4 py-2 text-right">Valor</th>
                  <th className="px-4 py-2 text-right">Ações</th>
                </tr>
              </thead>
              <tbody>
                {transferencias.map((t) => (
                  <tr key={t.groupId} className="border-t border-pine/8">
                    <td className="px-4 py-2 text-sage">{formatDateBR(t.data)}</td>
                    <td className="px-4 py-2">
                      {t.deConta} → {t.paraConta}
                      {t.descricao !== "Transferência" && (
                        <span className="ml-2 text-xs text-sage">{t.descricao}</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right font-medium">
                      <Money valor={t.valor} fluxo="neutro" semCor />
                    </td>
                    <td className="px-4 py-2 text-right">
                      <AcoesDaLinha
                        tipo="a transferência"
                        nome={`${t.deConta} → ${t.paraConta}`}
                        consequencia="Os dois lados serão apagados e os saldos voltam ao que eram."
                        ocupado={ocupado === t.groupId}
                        aoEditar={() => {
                          setTransferindoDe(null);
                          setEditandoTransf({
                            groupId: t.groupId,
                            deContaId: t.deContaId,
                            paraContaId: t.paraContaId,
                            valor: t.valor,
                            data: t.data,
                            descricao: t.descricao,
                          });
                        }}
                        aoApagar={() => apagarTransferencia(t)}
                      />
                    </td>
                  </tr>
                ))}
                {estadoLista(carregandoInicial, transferencias.length) === "vazio" && (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-sage">
                      Nenhuma transferência ainda.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
