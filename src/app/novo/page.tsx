"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import NavBar from "@/components/NavBar";
import ErroBanner from "@/components/ErroBanner";
import DivisaoForm, { payloadDivisao, type ParticipanteForm } from "@/components/DivisaoForm";
import TransferirForm from "@/components/TransferirForm";
import CapturaRapida from "@/components/CapturaRapida";
import LeitorCamera from "@/components/LeitorCamera";
import { getJson, postJson, mensagemDeErro } from "@/lib/http";
import { dataDeHojeSP, lerValorBR } from "@/lib/rules";
import { faturaDoLancamento } from "@/lib/cartao";
import { formatDateBR, nomesMeses } from "@/lib/formato";
import { SkeletonFormulario } from "@/components/Skeleton";

type Category = { id: string; name: string; icon: string; isIncome?: boolean };
type Account = {
  id: string;
  name: string;
  type?: string;
  closingDay?: number | null;
  dueDay?: number | null;
  entity?: { id: string; name: string } | null;
};

type Modo = "gasto" | "receita" | "transferir";

// "+ Lançar": a acao principal do app. Gasto, receita ou transferencia
// em segundos, com divisao opcional. Parcelamento e edicao completa
// moram no Extrato.
function Lancar() {
  const params = useSearchParams();
  const [modo, setModo] = useState<Modo>(
    params.get("modo") === "transferir" ? "transferir" : "gasto"
  );
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [divisoes, setDivisoes] = useState<{ id: string; name: string; type: string; ownerId: string | null }[]>([]);
  const [erro, setErro] = useState("");
  const [salvo, setSalvo] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [form, setForm] = useState({ accountId: "", categoryId: "", description: "", amount: "" });
  const [dividir, setDividir] = useState(false);
  const [participantes, setParticipantes] = useState<ParticipanteForm[]>([]);
  // F5a: formulario em esqueleto ate contas/categorias/divisoes chegarem
  // (nada de selects vazios utilizaveis no primeiro instante).
  const [carregandoBase, setCarregandoBase] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const [accRes, catRes, divRes] = await Promise.all([
          getJson<Account[]>("/api/contas"),
          getJson<Category[]>("/api/categorias"),
          getJson<{ id: string; name: string; type: string; ownerId: string | null }[]>("/api/entidades"),
        ]);
        setAccounts(accRes);
        setCategories(catRes);
        setDivisoes(divRes);
      } catch (e) {
        setErro(mensagemDeErro(e));
      } finally {
        setCarregandoBase(false);
      }
    })();
  }, []);

  const categoriasDoModo = categories.filter((c) =>
    modo === "receita" ? c.isIncome : !c.isIncome
  );
  const valorDigitado = lerValorBR(form.amount);
  const totalCents = Math.round(Math.abs(valorDigitado ?? 0) * 100);
  // Compra no cartao: avisa em qual fatura ela cai antes de salvar.
  const contaEscolhida = accounts.find((a) => a.id === form.accountId);
  const faturaPrevista =
    modo === "gasto" && contaEscolhida?.type === "CARTAO" && contaEscolhida.closingDay != null && contaEscolhida.dueDay != null
      ? faturaDoLancamento(dataDeHojeSP(), {
          limiteCents: null,
          diaFechamento: contaEscolhida.closingDay,
          diaVencimento: contaEscolhida.dueDay,
        })
      : null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (salvando) return;
    setErro("");
    const valor = lerValorBR(form.amount);
    if (valor == null || valor <= 0) {
      setErro("Informe um valor maior que zero.");
      return;
    }
    setSalvando(true);
    try {
      await postJson("/api/transacoes", {
        accountId: form.accountId,
        categoryId: form.categoryId || null,
        description: form.description,
        amount: modo === "gasto" ? -Math.abs(valor) : Math.abs(valor),
        date: dataDeHojeSP(),
        divisao: payloadDivisao(dividir, participantes),
      });
      setForm({ accountId: form.accountId, categoryId: "", description: "", amount: "" });
      setDividir(false);
      setParticipantes([]);
      setSalvo(modo === "gasto" ? "Gasto lançado. ✓" : "Receita lançada. ✓");
      setTimeout(() => setSalvo(""), 2500);
    } catch (err) {
      setErro(mensagemDeErro(err));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div>
      <NavBar />
      <main className="mx-auto max-w-md space-y-6 px-4 py-8">
        <div>
          <p className="eyebrow text-honey-deep">Rápido</p>
          <h1 className="mt-1 font-serif text-3xl text-ink">+ Lançar</h1>
          <p className="mt-1 text-sm text-sage">
            Fale, escreva, aponte a câmera — ou preencha do jeito clássico, logo
            abaixo. Para editar lançamentos antigos, use o{" "}
            <Link href="/extrato" className="link-honey">Extrato</Link>.
          </p>
        </div>

        {carregandoBase ? (
          <SkeletonFormulario nome="lancar" campos={5} />
        ) : (
        <>
        <CapturaRapida
          contas={accounts}
          categorias={categories}
          divisoes={divisoes}
          aoSalvar={(mensagem) => {
            setSalvo(mensagem);
            setTimeout(() => setSalvo(""), 2500);
          }}
        />

        <LeitorCamera
          contas={accounts}
          categorias={categories}
          aoSalvar={(mensagem) => {
            setSalvo(mensagem);
            setTimeout(() => setSalvo(""), 2500);
          }}
        />

        <div>
          <h2 className="font-serif text-xl text-ink">Prefere preencher?</h2>
          <p className="mt-1 text-sm text-sage">O formulário clássico continua aqui, igual a antes.</p>
        </div>

        <div className="grid grid-cols-3 gap-2" role="tablist" aria-label="Tipo de lançamento">
          {(
            [
              ["gasto", "Gasto"],
              ["receita", "Receita"],
              ["transferir", "Transferir"],
            ] as [Modo, string][]
          ).map(([valor, rotulo]) => (
            <button
              key={valor}
              type="button"
              role="tab"
              aria-selected={modo === valor}
              onClick={() => setModo(valor)}
              className={`rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors ${
                modo === valor
                  ? "bg-pine text-cream"
                  : "bg-pine/[0.06] text-ink/70 hover:bg-pine/10"
              }`}
            >
              {rotulo}
            </button>
          ))}
        </div>

        <ErroBanner mensagem={erro} />
        {salvo && (
          <p className="rounded-xl bg-pine/8 px-4 py-3 text-sm font-medium text-pine">{salvo}</p>
        )}

        {modo === "transferir" ? (
          <TransferirForm
            contas={accounts}
            aoSalvar={() => {
              setSalvo("Transferência registrada. ✓");
              setTimeout(() => setSalvo(""), 2500);
            }}
          />
        ) : (
          <form onSubmit={handleSubmit} className="card space-y-4 p-6">
            <div className="space-y-1.5">
              <label htmlFor="amount" className="eyebrow">Quanto foi?</label>
              <div className="flex items-baseline gap-2 rounded-xl border border-pine/15 bg-white/70 px-4 py-3 focus-within:border-honey focus-within:ring-2 focus-within:ring-honey/25">
                <span className="font-serif text-2xl text-sage">R$</span>
                <input
                  id="amount"
                  required
                  autoFocus
                  inputMode="decimal"
                  placeholder="0,00"
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  className="w-full bg-transparent font-serif text-4xl text-ink tnum placeholder:text-sage/50 focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="description" className="eyebrow">
                {modo === "gasto" ? "Com o quê?" : "De onde veio?"}
              </label>
              <input
                id="description"
                required
                placeholder={modo === "gasto" ? "Ex: Mercado" : "Ex: Salário"}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="input"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="accountId" className="eyebrow">Conta</label>
              <select
                id="accountId"
                required
                value={form.accountId}
                onChange={(e) => setForm({ ...form, accountId: e.target.value })}
                className="input"
              >
                <option value="" disabled>Escolher conta</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}{a.entity ? ` (${a.entity.name})` : ""}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="categoryId" className="eyebrow">Categoria</label>
              <select
                id="categoryId"
                value={form.categoryId}
                onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                className="input"
              >
                <option value="">Sem categoria</option>
                {categoriasDoModo.map((c) => (
                  <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
                ))}
              </select>
            </div>

            {faturaPrevista && (
              <p className="rounded-xl bg-pine/[0.05] px-4 py-3 text-sm text-ink/80">
                Esta compra cai na fatura de{" "}
                <strong>
                  {nomesMeses[Number(faturaPrevista.mesFatura.slice(5, 7)) - 1]} de{" "}
                  {faturaPrevista.mesFatura.slice(0, 4)}
                </strong>
                , que vence em {formatDateBR(faturaPrevista.vencimento)}.
              </p>
            )}

            <DivisaoForm
              totalCents={totalCents}
              ativo={dividir}
              setAtivo={setDividir}
              participantes={participantes}
              setParticipantes={setParticipantes}
            />

            <button type="submit" disabled={salvando} className="btn-accent w-full py-3 disabled:opacity-60">
              {salvando ? "Salvando..." : modo === "gasto" ? "Lançar gasto" : "Lançar receita"}
            </button>
          </form>
        )}
        </>
        )}
      </main>
    </div>
  );
}

export default function LancarPage() {
  // useSearchParams exige Suspense no App Router.
  return (
    <Suspense>
      <Lancar />
    </Suspense>
  );
}
