"use client";

// Editar lançamento/transferência em folha sobreposta, no local onde
// a pessoa está (Extrato, Início, conta, fatura) — nunca formulário
// no topo da página nem pulo para outra tela. Lançamento comum edita
// descrição/valor/data/conta/categoria; transferência (pagamento de
// fatura incluso) reaproveita o TransferirForm em modo edição, que
// mexe nos dois lados juntos.

import { useEffect, useState } from "react";
import FolhaDetalhe from "@/components/FolhaDetalhe";
import CampoMoeda from "@/components/CampoMoeda";
import ErroBanner from "@/components/ErroBanner";
import { EstadoErro } from "@/components/EstadoLista";
import TransferirForm, { type TransferenciaEditavel } from "@/components/TransferirForm";
import OpcoesContasAgrupadas from "@/components/OpcoesContas";
import NovaCategoriaRapida from "@/components/NovaCategoriaRapida";
import { getJson, postJson, mensagemDeErro } from "@/lib/http";
import { lerValorBR } from "@/lib/rules";
import { ehPagamentoDeFatura, type LancamentoDetalheDados } from "@/lib/detalheLancamento";

type Conta = { id: string; name: string; type?: string; balance?: number; entity?: { id: string; name: string } | null };
type Categoria = { id: string; name: string; icon: string; isIncome?: boolean };

export type LancamentoEditavel = LancamentoDetalheDados & {
  accountId?: string | null;
  categoryId?: string | null;
};

export default function EditarLancamentoFolha({
  lancamento: l,
  aoFechar,
  aoSalvar,
}: {
  lancamento: LancamentoEditavel;
  aoFechar: () => void;
  aoSalvar: () => void | Promise<void>;
}) {
  const ehTransferencia = l.type === "transfer";
  const [contas, setContas] = useState<Conta[]>([]);
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [transferencia, setTransferencia] = useState<TransferenciaEditavel | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [receita, setReceita] = useState(
    l.type === "income" || (l.type == null && l.amount > 0)
  );
  const [tentativa, setTentativa] = useState(0);
  const [form, setForm] = useState({
    accountId: l.accountId ?? "",
    categoryId: l.categoryId ?? "",
    description: l.description,
    amount: String(Math.abs(l.amount)),
    date: l.date.slice(0, 10),
  });

  useEffect(() => {
    let vivo = true;
    setCarregando(true);
    setErro("");
    (async () => {
      try {
        const [acc, cat] = await Promise.all([
          getJson<Conta[]>("/api/contas"),
          ehTransferencia ? Promise.resolve([] as Categoria[]) : getJson<Categoria[]>("/api/categorias"),
        ]);
        if (!vivo) return;
        setContas(acc);
        setCategorias(cat);
        // Sem accountId/categoryId na linha (Início/fatura): casa pelo nome.
        setForm((f) => ({
          ...f,
          accountId: f.accountId || acc.find((a) => a.name === l.accountName)?.id || "",
          categoryId: f.categoryId || cat.find((c) => c.name === l.categoryName)?.id || "",
        }));
        if (ehTransferencia) {
          const r = await getJson<{ transferencias: (TransferenciaEditavel & { descricao: string; valor: number; data: string })[] }>(
            "/api/transferencias"
          );
          if (!vivo) return;
          const achada = (r.transferencias ?? []).find((t) => t.groupId === l.transferGroupId);
          if (achada) {
            setTransferencia({
              groupId: achada.groupId,
              deContaId: achada.deContaId,
              paraContaId: achada.paraContaId,
              valor: achada.valor,
              data: achada.data,
              descricao: achada.descricao,
            });
          } else {
            setErro(
              "Não achei os dois lados desta transferência para editar juntos. Ela pode ser de importação antiga — nesse caso, apague e lance de novo."
            );
          }
        }
      } catch (e) {
        if (vivo) setErro(mensagemDeErro(e));
      } finally {
        if (vivo) setCarregando(false);
      }
    })();
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [l.id, tentativa]);

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (salvando) return;
    const valor = lerValorBR(form.amount);
    if (valor == null || valor <= 0) {
      setErro("Informe um valor maior que zero.");
      return;
    }
    if (!form.accountId) {
      setErro("Escolha a conta ou o cartão.");
      return;
    }
    setSalvando(true);
    try {
      await postJson("/api/transacoes", {
        id: l.id,
        accountId: form.accountId,
        categoryId: form.categoryId || null,
        description: form.description,
        amount: receita ? Math.abs(valor) : -Math.abs(valor),
        date: form.date,
      });
      await aoSalvar();
      aoFechar();
    } catch (err) {
      setErro(mensagemDeErro(err));
    } finally {
      setSalvando(false);
    }
  }

  const cats = categorias.filter((c) => (receita ? c.isIncome : !c.isIncome));

  return (
    <FolhaDetalhe
      eyebrow={ehTransferencia ? (ehPagamentoDeFatura(l) ? "Pagamento de fatura" : "Transferência") : receita ? "Receita" : "Despesa"}
      titulo={ehTransferencia ? "Editar transferência" : "Editar lançamento"}
      subtitulo={l.description}
      aoFechar={aoFechar}
    >
      <ErroBanner mensagem={erro} />
      {carregando ? (
        <p className="py-8 text-center text-sm text-sage" aria-busy="true">
          Carregando…
        </p>
      ) : erro && contas.length === 0 ? (
        <EstadoErro
          titulo="Não consegui carregar para editar."
          mensagem={erro}
          aoTentarDeNovo={() => setTentativa((n) => n + 1)}
        />
      ) : ehTransferencia ? (
        transferencia ? (
          <TransferirForm
            contas={contas}
            editando={transferencia}
            aoSalvar={async () => {
              await aoSalvar();
              aoFechar();
            }}
            aoCancelar={aoFechar}
          />
        ) : (
          <button type="button" className="btn-ghost mt-2" onClick={aoFechar}>
            Fechar
          </button>
        )
      ) : (
        <form onSubmit={salvar} className="grid gap-3 lg:grid-cols-2 lg:gap-x-6">
          <div className="grid grid-cols-2 gap-1.5 lg:col-span-2" role="tablist" aria-label="Tipo de lançamento">
            {([
              [false, "Despesa"],
              [true, "Receita"],
            ] as [boolean, string][]).map(([valor, rotulo]) => (
              <button
                key={rotulo}
                type="button"
                role="tab"
                aria-selected={receita === valor}
                onClick={() => {
                  setReceita(valor);
                  // Categoria do outro tipo nao acompanha a troca.
                  setForm((f) => ({
                    ...f,
                    categoryId: categorias.some(
                      (c) => c.id === f.categoryId && Boolean(c.isIncome) === valor
                    )
                      ? f.categoryId
                      : "",
                  }));
                }}
                className={`rounded-xl px-1 py-2.5 text-[13px] font-semibold ${receita === valor ? "bg-pine text-cream" : "bg-pine/[0.06] text-ink/70"}`}
              >
                {rotulo}
              </button>
            ))}
          </div>
          <label className="text-sm lg:col-span-2">
            <span className="mb-1 block text-sage">Descrição</span>
            <input
              required
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="input w-full"
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-sage">Valor</span>
            <CampoMoeda
              ajudaCentavos
              required
              valor={form.amount}
              aoMudar={(v) => setForm({ ...form, amount: v })}
              className="input w-full"
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-sage">Data</span>
            <input
              type="date"
              required
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
              className="input w-full"
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-sage">Conta ou cartão</span>
            <select
              required
              value={form.accountId}
              onChange={(e) => setForm({ ...form, accountId: e.target.value })}
              className="input w-full"
            >
              <option value="" disabled>
                Escolher
              </option>
              <OpcoesContasAgrupadas contas={contas} />
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-sage">Categoria</span>
            <select
              value={form.categoryId}
              onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
              className="input w-full"
            >
              <option value="">Sem categoria</option>
              {cats.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.icon} {c.name}
                </option>
              ))}
            </select>
            <span className="mt-1.5 flex">
              <NovaCategoriaRapida
                isIncome={receita}
                aoCriar={(c) => {
                  setCategorias((cs) => (cs.some((x) => x.id === c.id) ? cs : [...cs, c]));
                  setForm((f) => ({ ...f, categoryId: c.id }));
                }}
              />
            </span>
          </label>
          {l.installmentTotal != null && l.installmentTotal > 1 && (
            <p className="text-xs text-sage lg:col-span-2">
              É a parcela {l.installmentNumber}/{l.installmentTotal}: a edição vale só para
              esta parcela.
            </p>
          )}
          <div className="mt-1 flex flex-wrap gap-2 lg:col-span-2">
            <button type="submit" disabled={salvando} className="btn-primary disabled:opacity-60">
              {salvando ? "Salvando…" : "Salvar alteração"}
            </button>
            <button type="button" className="btn-ghost" onClick={aoFechar}>
              Cancelar
            </button>
          </div>
        </form>
      )}
    </FolhaDetalhe>
  );
}
