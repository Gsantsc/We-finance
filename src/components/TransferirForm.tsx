"use client";

import { useEffect, useState } from "react";
import CampoMoeda from "./CampoMoeda";
import { getJson, postJson, patchJson, mensagemDeErro } from "@/lib/http";
import { dataDeHojeSP, lerValorBR } from "@/lib/rules";
import { dataTransferenciaAntesDoVencimento } from "@/lib/divisao";
import ErroBanner from "./ErroBanner";
import OpcoesContasAgrupadas from "./OpcoesContas";
import { formatarDinheiro } from "@/lib/dinheiro";
import { previaSaldosTransferencia } from "@/lib/previaTransferencia";

type Account = { id: string; name: string; balance?: number; type?: string; entity?: { id: string; name: string } | null };

export type ContaComSaldo = Account;

// Saldo atual -> como ficará, origem e destino, na moeda escolhida.
// Edição: saldos já incluem o valor antigo; só a diferença mexe.
export function PreviaSaldosTransferencia({ origem, destino, valor, valorAnterior = null, programada = false }: { origem?: Account | null; destino?: Account | null; valor: number; valorAnterior?: number | null; programada?: boolean }) {
  if (!origem || !destino || origem.balance == null || destino.balance == null) return null;
  const p = previaSaldosTransferencia({ saldoOrigem: origem.balance, saldoDestino: destino.balance, valor, valorAnterior });
  const linha = (rotulo: string, conta: Account, atual: number, ficara: number) => (
    <div className="flex items-baseline justify-between gap-3">
      <span className="min-w-0 truncate text-ink/75">{rotulo} · {conta.name}</span>
      <span className="shrink-0 text-right tabular-nums"><span className="text-sage">{formatarDinheiro(atual / 100)}</span> <span aria-hidden="true">→</span> <strong className={ficara < 0 ? "text-clay" : "text-ink"}>{formatarDinheiro(ficara / 100)}</strong></span>
    </div>
  );
  return (
    <div className="space-y-1.5 rounded-xl border border-pine/15 bg-pine/[0.03] px-4 py-3 text-sm" aria-live="polite">
      <p className="eyebrow">Saldos{programada ? " na data programada (pelo saldo de hoje)" : ""}: atual → como ficará</p>
      {linha("Sai de", origem, p.origemAtualCents, p.origemFicaraCents)}
      {linha("Vai para", destino, p.destinoAtualCents, p.destinoFicaraCents)}
      {p.insuficiente && (
        <p role="alert" className="rounded-lg bg-clay/10 px-3 py-2 font-medium text-clay">⚠️ Saldo insuficiente em {origem.name}: faltam {formatarDinheiro(p.faltaCents / 100)} e ela ficaria negativa.</p>
      )}
    </div>
  );
}
type Bill = { id: string; name: string; dueDay: number };

export type TransferenciaEditavel = {
  groupId: string;
  deContaId: string;
  paraContaId: string;
  valor: number;
  data: string;
  descricao: string;
};

// Formulario de transferencia entre contas. Usado no + Lancar, no botao
// "Transferir" da conta e na edicao. Transferencia NAO e' gasto nem
// receita: o dinheiro so muda de lugar (inclusive para investimento e
// entre Casa/Pessoal/PJ).
export default function TransferirForm({
  contas,
  deContaIdInicial = "",
  editando = null,
  aoSalvar,
  aoCancelar,
}: {
  contas: Account[];
  deContaIdInicial?: string;
  editando?: TransferenciaEditavel | null;
  aoSalvar: () => void;
  aoCancelar?: () => void;
}) {
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [bills, setBills] = useState<Bill[]>([]);
  const [erroBills, setErroBills] = useState("");
  const [tentativaBills, setTentativaBills] = useState(0);
  const [form, setForm] = useState({
    deContaId: editando?.deContaId ?? deContaIdInicial,
    paraContaId: editando?.paraContaId ?? "",
    valor: editando ? String(editando.valor) : "",
    data: editando?.data?.slice(0, 10) ?? dataDeHojeSP(),
    descricao: editando?.descricao ?? "",
    agendar: false,
    billId: "",
    diasAntes: "1",
  });

  useEffect(() => {
    if (editando) return;
    getJson<Bill[]>("/api/contas-a-pagar")
      .then((r) => {
        setBills(Array.isArray(r) ? r : []);
        setErroBills("");
      })
      .catch((e) =>
        setErroBills(
          `Não consegui carregar as contas fixas para programar (${mensagemDeErro(e)}). Isso não quer dizer que não haja nenhuma.`
        )
      );
  }, [editando, tentativaBills]);

  const billEscolhida = bills.find((b) => b.id === form.billId);
  const dataProgramada =
    form.agendar && billEscolhida
      ? dataTransferenciaAntesDoVencimento(
          billEscolhida.dueDay,
          Number(form.diasAntes) || 0,
          dataDeHojeSP()
        )
      : form.data;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (salvando) return;
    setErro("");
    const valor = lerValorBR(form.valor);
    // Em centavos exatos: 0,001 nao pode virar transferencia de R$ 0,00.
    const cents = valor == null ? 0 : Math.round(valor * 100);
    if (valor == null || cents < 1) {
      setErro("Informe um valor maior que zero.");
      return;
    }
    if (form.deContaId === form.paraContaId) {
      setErro("Escolha duas contas diferentes.");
      return;
    }
    if (form.agendar && !editando) {
      const dias = Number(form.diasAntes);
      if (!Number.isInteger(dias) || dias < 0 || dias > 30) {
        setErro("Dias antes: informe um número inteiro de 0 a 30.");
        return;
      }
      // Programada para hoje/passado executa na hora no servidor; a
      // tela nao pode prometer "ate la, nenhum saldo muda".
      if (dataProgramada <= dataDeHojeSP()) {
        setErro("A data programada precisa ser futura. Para transferir agora, desmarque a programação.");
        return;
      }
    }
    setSalvando(true);
    try {
      if (editando) {
        await patchJson("/api/transferencias", {
          groupId: editando.groupId,
          amount: cents / 100,
          date: form.data,
          description: form.descricao.trim() || "Transferência",
        });
      } else if (form.agendar) {
        await postJson("/api/transferencias", {
          fromAccountId: form.deContaId,
          toAccountId: form.paraContaId,
          amount: cents / 100,
          description: form.descricao.trim() || null,
          date: dataProgramada,
          scheduledDate: dataProgramada,
          billId: form.billId || null,
        });
      } else {
        await postJson("/api/transferencias", {
          fromAccountId: form.deContaId,
          toAccountId: form.paraContaId,
          amount: cents / 100,
          description: form.descricao.trim() || null,
          date: form.data,
        });
      }
      aoSalvar();
    } catch (err) {
      setErro(mensagemDeErro(err));
    } finally {
      setSalvando(false);
    }
  }

  const rotuloConta = (a: Account) => `${a.name}${a.entity ? ` (${a.entity.name})` : ""}`;

  return (
    <form onSubmit={handleSubmit} className="card space-y-4 p-5">
      <ErroBanner mensagem={erro} />
      {erroBills && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-clay/25 bg-clay/8 px-4 py-3 text-sm text-clay">
          <span>⚠ {erroBills}</span>
          <button type="button" onClick={() => setTentativaBills((n) => n + 1)} className="font-semibold underline underline-offset-2">
            Tentar de novo
          </button>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="deConta" className="eyebrow">Sai de</label>
          <select
            id="deConta"
            required
            value={form.deContaId}
            disabled={Boolean(editando)}
            onChange={(e) => setForm({ ...form, deContaId: e.target.value })}
            className="input"
          >
            <option value="" disabled>Conta de origem</option>
            <OpcoesContasAgrupadas contas={contas} rotulo={rotuloConta} />
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="paraConta" className="eyebrow">Vai para</label>
          <select
            id="paraConta"
            required
            value={form.paraContaId}
            disabled={Boolean(editando)}
            onChange={(e) => setForm({ ...form, paraContaId: e.target.value })}
            className="input"
          >
            <option value="" disabled>Conta de destino</option>
            <OpcoesContasAgrupadas contas={contas.filter((a) => a.id !== form.deContaId)} rotulo={rotuloConta} />
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="valorTransf" className="eyebrow">Valor</label>
          <CampoMoeda
            ajudaCentavos
            id="valorTransf"
            required
            valor={form.valor}
            aoMudar={(v) => setForm({ ...form, valor: v })}
            className="input"
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="dataTransf" className="eyebrow">Data</label>
          <input
            id="dataTransf"
            type="date"
            required
            value={form.data}
            disabled={form.agendar && Boolean(billEscolhida)}
            onChange={(e) => setForm({ ...form, data: e.target.value })}
            className="input"
          />
        </div>
      </div>
      <PreviaSaldosTransferencia
        origem={contas.find((a) => a.id === form.deContaId)}
        destino={contas.find((a) => a.id === form.paraContaId)}
        valor={lerValorBR(form.valor) ?? 0}
        valorAnterior={editando?.valor ?? null}
        programada={form.agendar && !editando}
      />
      <div className="space-y-1.5">
        <label htmlFor="descTransf" className="eyebrow">Descrição (opcional)</label>
        <input
          id="descTransf"
          placeholder="Ex: reserva do mês"
          value={form.descricao}
          onChange={(e) => setForm({ ...form, descricao: e.target.value })}
          className="input"
        />
      </div>

      {!editando && (
        <div className="rounded-xl border border-pine/15 bg-pine/[0.03] px-4 py-3">
          <label className="flex items-center gap-2 text-sm text-ink/80">
            <input
              type="checkbox"
              checked={form.agendar}
              onChange={(e) => setForm({ ...form, agendar: e.target.checked })}
            />
            Programar para antes do vencimento de uma conta a pagar
          </label>
          {form.agendar && (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <select
                value={form.billId}
                onChange={(e) => setForm({ ...form, billId: e.target.value })}
                className="input"
                aria-label="Conta a pagar de referência"
              >
                <option value="">Sem conta de referência (uso a data acima)</option>
                {bills.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} (vence dia {b.dueDay})
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-2 text-sm text-ink/75">
                <span className="whitespace-nowrap">Dias antes</span>
                <input
                  type="number"
                  min="0"
                  max="30"
                  value={form.diasAntes}
                  onChange={(e) => setForm({ ...form, diasAntes: e.target.value })}
                  className="input"
                />
              </label>
              <p className="text-sm text-ink sm:col-span-2">
                A transferência acontece em{" "}
                <strong>{dataProgramada.split("-").reverse().join("/")}</strong>
                {billEscolhida ? `, antes do vencimento de ${billEscolhida.name}.` : "."}{" "}
                Até lá, nenhum saldo muda.
              </p>
            </div>
          )}
        </div>
      )}

      <p className="text-xs text-sage">
        Transferência não entra como gasto nem receita: o dinheiro só muda de lugar, e aparece
        no extrato das duas contas.
      </p>
      <div className="flex gap-2">
        <button type="submit" disabled={salvando} className="btn-primary flex-1 py-3 disabled:opacity-60">
          {salvando
            ? "Salvando..."
            : editando
            ? "Salvar transferência"
            : form.agendar
            ? "Programar transferência"
            : "Transferir agora"}
        </button>
        {aoCancelar && (
          <button type="button" onClick={aoCancelar} className="btn-ghost">
            Cancelar
          </button>
        )}
      </div>
    </form>
  );
}
