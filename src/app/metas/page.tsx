"use client";

import { useEffect, useState } from "react";
import CampoMoeda from "@/components/CampoMoeda";
import NavBar from "@/components/NavBar";
import ErroBanner from "@/components/ErroBanner";
import { getJson, postJson, deleteJson, mensagemDeErro } from "@/lib/http";
import { formatDateBR } from "@/lib/formato";
import { SkeletonLinha } from "@/components/Skeleton";
import AcoesDaLinha from "@/components/AcoesDaLinha";
import FolhaDetalhe from "@/components/FolhaDetalhe";
import { dataDeHojeSP, lerValorBR } from "@/lib/rules";
import { metaComPrazoVencido, prazoDeMetaValido } from "@/lib/metas";
import { frasePrevisaoMeta, previsaoMeta, ritmoMensalMeta } from "@/lib/metaPrevisao";
import Money from "@/components/Money";
import Modal from "@/components/Modal";

type Entity = { id: string; name: string };
type Goal = {
  id: string;
  name: string;
  targetAmount: number;
  currentAmount: number;
  monthlyAmount: number;
  targetDate: string | null;
  percent: number;
  restante: number;
  concluida: boolean;
  entity: Entity | null;
};
// v_goal_progress: total e aporte do mes derivados dos lancamentos de aporte.
type Progresso = {
  goalId: string;
  contributedTotal: number;
  contributedThisMonth: number;
  restante: number;
  percent: number;
  concluida: boolean;
};

function SkeletonMeta() {
  return (
    <div className="card p-5">
      <SkeletonLinha className="h-4 w-32" />
      <SkeletonLinha className="mt-2 h-3 w-20" />
      <SkeletonLinha className="mt-4 h-7 w-28" />
      <SkeletonLinha className="mt-3 h-2 w-full" />
      <SkeletonLinha className="mt-4 h-8 w-24" />
    </div>
  );
}

export default function MetasPage() {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [progresso, setProgresso] = useState<Record<string, Progresso>>({});
  const [entities, setEntities] = useState<Entity[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [form, setForm] = useState({
    entityId: "",
    name: "",
    targetAmount: "",
    currentAmount: "",
    monthlyAmount: "",
    targetDate: "",
  });
  // Modal do Guardar (2.2.0 Fatia 3a): meta alvo + valor digitado.
  const [guardandoEm, setGuardandoEm] = useState<Goal | null>(null);
  const [valorGuardar, setValorGuardar] = useState("");
  const [salvandoAporte, setSalvandoAporte] = useState(false);
  // Guardar | Tirar (Pacote 1): valor sempre positivo digitado; nada de
  // "use negativo para tirar" (o negativo virava positivo na leitura).
  const [modoAporte, setModoAporte] = useState<"guardar" | "tirar">("guardar");
  const [erroAporte, setErroAporte] = useState("");
  const [erroForm, setErroForm] = useState("");
  const [ultimoAporte, setUltimoAporte] = useState<{ id: string; texto: string } | null>(null);
  const [desfazendo, setDesfazendo] = useState(false);

  async function load() {
    try {
      const [goalRes, entRes, progRes] = await Promise.all([
        getJson<Goal[]>("/api/metas"),
        getJson<Entity[]>("/api/entidades"),
        getJson<Progresso[]>("/api/metas/aportes"),
      ]);
      setGoals(goalRes);
      setEntities(entRes);
      setProgresso(Object.fromEntries(progRes.map((p) => [p.goalId, p])));
      setErro("");
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  function editar(g: Goal) {
    setErroForm("");
    setEditandoId(g.id);
    setForm({
      entityId: g.entity?.id ?? "",
      name: g.name,
      targetAmount: String(g.targetAmount),
      currentAmount: String(progresso[g.id]?.contributedTotal ?? g.currentAmount),
      monthlyAmount: String(g.monthlyAmount || 0),
      targetDate: g.targetDate?.slice(0, 10) ?? "",
    });
    setShowForm(true);
  }

  function cancelarEdicao() {
    setErroForm("");
    setEditandoId(null);
    setForm({ entityId: "", name: "", targetAmount: "", currentAmount: "", monthlyAmount: "", targetDate: "" });
    setShowForm(false);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setErroForm("");
    // BUG-07: ao CRIAR, prazo precisa ser futuro (o servidor tambem recusa).
    if (!editandoId && form.targetDate && !prazoDeMetaValido(form.targetDate, dataDeHojeSP())) {
      setErroForm("O prazo da meta precisa ser uma data futura.");
      return;
    }
    try {
      await postJson("/api/metas", {
        ...(editandoId ? { id: editandoId } : {}),
        entityId: form.entityId,
        name: form.name,
        targetAmount: lerValorBR(form.targetAmount || "0") ?? 0,
        // "Ja guardado" vai tambem na edicao: o servidor grava a diferenca
        // como ajuste datado nos aportes (historico preservado). Antes ele
        // era descartado e a tela parecia salvar sem salvar.
        currentAmount: lerValorBR(form.currentAmount || "0") ?? 0,
        monthlyAmount: lerValorBR(form.monthlyAmount || "0") ?? 0,
        targetDate: form.targetDate || null,
      });
      cancelarEdicao();
      await load();
    } catch (err) {
      // Erro dentro da folha/formulario onde a acao nasceu (Pacote 1).
      setErroForm(mensagemDeErro(err));
    }
  }

  // Grava um APORTE (linha datada em goal_contributions), nao um numero solto.
  // E' o que permite responder "quanto entrou neste mês" no dashboard.
  // O valor entra no modal proprio, com o ja guardado visivel (o
  // prompt() antigo nao mostrava nada - 2.2.0 Fatia 3a).
  function depositar(g: Goal) {
    setGuardandoEm(g);
    setValorGuardar("");
    setModoAporte("guardar");
    setErroAporte("");
  }

  async function desfazerAporte() {
    if (!ultimoAporte || desfazendo) return;
    setDesfazendo(true);
    try {
      await deleteJson(`/api/metas/aportes?id=${ultimoAporte.id}`);
      setUltimoAporte(null);
      await load();
    } catch (err) {
      setErro(mensagemDeErro(err));
    } finally {
      setDesfazendo(false);
    }
  }

  async function confirmarGuardar() {
    const g = guardandoEm;
    if (!g || salvandoAporte) return;
    const digitado = lerValorBR(valorGuardar);
    if (digitado === null || digitado <= 0) {
      setErroAporte(
        `Informe um valor maior que zero, por exemplo 1.500,50. Para tirar, use a aba Tirar — não precisa de sinal de menos.`
      );
      return;
    }
    const guardado = progresso[g.id]?.contributedTotal ?? g.currentAmount;
    if (modoAporte === "tirar" && digitado > guardado) {
      setErroAporte(
        `Você só tem ${guardado.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} guardado nesta meta — não dá para tirar mais que isso.`
      );
      return;
    }
    setErroAporte("");
    setSalvandoAporte(true);
    try {
      const aporte = await postJson<{ id: string }>("/api/metas/aportes", {
        goalId: g.id,
        amount: modoAporte === "tirar" ? -digitado : digitado,
        date: dataDeHojeSP(),
        note: modoAporte === "tirar" ? "Retirada da meta" : null,
      });
      setGuardandoEm(null);
      setUltimoAporte({
        id: aporte.id,
        texto:
          modoAporte === "tirar"
            ? `Tirado de "${g.name}".`
            : `Guardado em "${g.name}".`,
      });
      setTimeout(() => setUltimoAporte(null), 12_000);
      await load();
    } catch (err) {
      // Erro dentro do modal, sem fechar nem perder o valor digitado.
      setErroAporte(mensagemDeErro(err));
    } finally {
      setSalvandoAporte(false);
    }
  }

  // A confirmacao vive no AcoesDaLinha, para todas as telas perguntarem igual.
  // fetch cru nao levanta em 4xx/5xx: a tela recarregava como se tivesse
  // apagado, e a meta continuava la. deleteJson passa pelo mesmo unwrap.
  async function remover(id: string) {
    try {
      const r = await deleteJson<{ exclusaoId?: string }>(`/api/metas?id=${id}`);
      await load();
      return r.exclusaoId;
    } catch (err) {
      setErro(mensagemDeErro(err));
    }
  }

  const formularioMeta = (
    <>
    {erroForm && (
      <div className="mb-3">
        <ErroBanner
          mensagem={erroForm}
          aoTentarDeNovo={() =>
            handleCreate({ preventDefault: () => {} } as React.FormEvent)
          }
        />
      </div>
    )}
    <form
            onSubmit={handleCreate}
            className={editandoId ? "grid gap-3 sm:grid-cols-2" : "grid gap-3 card p-5 sm:grid-cols-6"}
          >
            {/* UX-07: rotulo fixo acima de cada campo. */}
            <label className="text-sm sm:col-span-2">
              <span className="mb-1 block text-sage">Nome da meta</span>
              <input
                required
                placeholder="Ex: Viagem"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="input w-full"
              />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-sage">Divisão</span>
              <select
                required
                value={form.entityId}
                onChange={(e) => setForm({ ...form, entityId: e.target.value })}
                className="input w-full"
              >
                <option value="" disabled>
                  Divisão
                </option>
                {entities.map((en) => (
                  <option key={en.id} value={en.id}>
                    {en.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-sage">Objetivo (valor total)</span>
              <CampoMoeda
                ajudaCentavos
                required
                valor={form.targetAmount}
                aoMudar={(v) => setForm({ ...form, targetAmount: v })}
                className="input w-full"
              />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-sage">Já guardado</span>
              <CampoMoeda
                ajudaCentavos
                valor={form.currentAmount}
                aoMudar={(v) => setForm({ ...form, currentAmount: v })}
                className="input w-full"
              />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-sage">Guardar por mês</span>
              <CampoMoeda
                ajudaCentavos
                valor={form.monthlyAmount}
                aoMudar={(v) => setForm({ ...form, monthlyAmount: v })}
                className="input w-full"
              />
            </label>
            <label className="text-sm text-sage sm:col-span-2">
              <span className="mb-1 block">Prazo (opcional)</span>
              <input
                type="date"
                value={form.targetDate}
                onChange={(e) => setForm({ ...form, targetDate: e.target.value })}
                className="input w-full"
              />
            </label>
            <button
              type="submit"
              className={`btn-primary ${editandoId ? "sm:col-span-2" : "sm:col-span-4"}}`}
            >
              {editandoId ? "Salvar alterações" : "Criar meta"}
            </button>
          </form>
    </>
  );

  return (
    <div>
      <NavBar />
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
        <div className="flex items-center justify-between">
          <h1 className="font-serif text-3xl text-ink">Metas</h1>
          <button
            onClick={() => (showForm ? cancelarEdicao() : (setErroForm(""), setShowForm(true)))}
            className="btn-primary"
          >
            {showForm ? "Cancelar" : "Nova meta"}
          </button>
        </div>

        <p className="text-sm text-sage">
          Junte dinheiro com um objetivo (viagem, reserva de emergência, um bem). Use
          "Guardar" para registrar quanto já separou.
        </p>

        <ErroBanner mensagem={erro} />

        {showForm && (
          (editandoId) ? (
          <FolhaDetalhe tamanho="media" eyebrow="Meta" titulo="Editar meta" aoFechar={cancelarEdicao}>
            {formularioMeta}
          </FolhaDetalhe>
        ) : (
          formularioMeta
        ))}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {carregando && Array.from({ length: 3 }, (_, i) => <SkeletonMeta key={i} />)}
          {!carregando && goals.map((g) => {
            // A view manda no numero; o /api/metas so completa entidade e prazo.
            const p = progresso[g.id];
            const guardado = p?.contributedTotal ?? g.currentAmount;
            const restante = p?.restante ?? g.restante;
            const percent = p?.percent ?? g.percent;
            const concluida = p?.concluida ?? g.concluida;
            return (
            <div key={g.id} className="card p-5">
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="font-medium text-ink">{g.name}</h3>
                  <p className="text-xs text-sage">{g.entity?.name}</p>
                </div>
                {concluida && (
                  <span className="rounded-full bg-pine/10 px-2.5 py-0.5 text-xs font-semibold text-pine">
                    Concluída
                  </span>
                )}
                {/* BUG-07: meta antiga que venceu sem concluir ganha o selo. */}
                {!concluida && metaComPrazoVencido({ targetDate: g.targetDate, concluida }, dataDeHojeSP()) && (
                  <span className="rounded-full bg-clay/10 px-2.5 py-0.5 text-xs font-semibold text-clay">
                    prazo vencido
                  </span>
                )}
              </div>

              <p className="mt-3 font-serif text-2xl text-ink tnum">
                <Money valor={guardado} fluxo="neutro" semCor />
              </p>
              <p className="text-xs text-sage">de <Money valor={g.targetAmount} fluxo="neutro" semCor /></p>
              <div className="mt-3 grid grid-cols-3 gap-2 text-sm">
                <div>
                  <p className="text-xs text-sage">Falta</p>
                  <p className="font-semibold text-ink tnum"><Money valor={restante} fluxo="neutro" semCor /></p>
                </div>
                <div>
                  <p className="text-xs text-sage">Aporte no mês</p>
                  <p className="font-semibold text-ink tnum">
                    <Money valor={p?.contributedThisMonth ?? 0} fluxo="neutro" semCor />
                  </p>
                </div>
                <div>
                  <p className="text-xs text-sage">Planejado/mês</p>
                  <p className="font-semibold text-ink tnum"><Money valor={g.monthlyAmount || 0} fluxo="neutro" semCor /></p>
                </div>
              </div>

              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-pine/10">
                <div
                  className={`h-full ${concluida ? "bg-pine-600" : "bg-honey"}`}
                  style={{ width: `${percent}%` }}
                />
              </div>
              <div className="mt-1 flex items-center justify-between text-xs text-sage">
                <span>{percent}%</span>
                {g.targetDate && <span>até {formatDateBR(g.targetDate)}</span>}
              </div>

              {/* UX-13: previsao pelo ritmo (planejado/mes ou aporte
                  deste mes) e aviso quando o prazo nao fecha. */}
              {(() => {
                const ritmo = ritmoMensalMeta(g.monthlyAmount || 0, p?.contributedThisMonth ?? 0);
                const prev = previsaoMeta({
                  restante,
                  ritmoMensal: ritmo,
                  prazo: g.targetDate?.slice(0, 10) ?? null,
                  hoje: dataDeHojeSP(),
                });
                if (!prev) return null;
                return (
                  <div className="mt-2 text-xs leading-relaxed">
                    <p className="text-sage">{frasePrevisaoMeta(prev, ritmo)}</p>
                    {prev.alcancaNoPrazo === false && (
                      <p className="mt-1 rounded-lg bg-clay/10 px-2 py-1.5 font-medium text-clay">
                        Nesse ritmo o prazo não fecha: faltariam{" "}
                        <Money valor={prev.faltaNoPrazo} fluxo="neutro" semCor /> na data.
                        Aumente o valor por mês ou ajuste o prazo.
                      </p>
                    )}
                  </div>
                );
              })()}

              <div className="mt-4 flex items-center justify-between gap-3 text-sm">
                <button
                  onClick={() => depositar(g)}
                  className="rounded-lg bg-honey/15 px-3 py-1.5 font-semibold text-honey-deep hover:bg-honey/25"
                >
                  Guardar
                </button>
                <AcoesDaLinha
                  tipo="a meta"
                  nome={g.name}
                  consequencia="Os aportes registrados vão junto."
                  aoEditar={() => editar(g)}
                  aoApagar={() => remover(g.id)}
                />
              </div>
            </div>
            );
          })}
          {!carregando && goals.length === 0 && (
            <p className="text-sm text-sage">Nenhuma meta ainda. Crie uma em "Nova meta".</p>
          )}
        </div>

        <Modal
          aberto={guardandoEm !== null}
          titulo={
            guardandoEm
              ? `${modoAporte === "tirar" ? "Tirar de" : "Guardar em"} "${guardandoEm.name}"`
              : "Guardar"
          }
          aoFechar={() => !salvandoAporte && setGuardandoEm(null)}
        >
          {guardandoEm && (() => {
            const guardado =
              progresso[guardandoEm.id]?.contributedTotal ?? guardandoEm.currentAmount;
            const digitado = lerValorBR(valorGuardar);
            const novoGuardado =
              digitado !== null && digitado > 0
                ? modoAporte === "tirar"
                  ? guardado - digitado
                  : guardado + digitado
                : null;
            return (
            <>
              <div
                className="grid grid-cols-2 gap-2 rounded-xl bg-pine/5 p-1"
                role="tablist"
                aria-label="Guardar ou tirar"
              >
                {(
                  [
                    ["guardar", "Guardar"],
                    ["tirar", "Tirar"],
                  ] as const
                ).map(([valor, rotulo]) => (
                  <button
                    key={valor}
                    type="button"
                    role="tab"
                    aria-selected={modoAporte === valor}
                    onClick={() => {
                      setModoAporte(valor);
                      setErroAporte("");
                    }}
                    className={`rounded-lg px-3 py-2 text-sm font-semibold transition-all ${
                      modoAporte === valor
                        ? "bg-pine text-cream shadow-sm"
                        : "text-pine/60 hover:text-pine"
                    }`}
                  >
                    {rotulo}
                  </button>
                ))}
              </div>
              <p className="mt-4 text-sm text-ink/80">
                Já guardado:{" "}
                <strong>
                  <Money valor={guardado} fluxo="neutro" semCor />
                </strong>{" "}
                de <Money valor={guardandoEm.targetAmount} fluxo="neutro" semCor />
                {" · "}falta{" "}
                <Money
                  valor={progresso[guardandoEm.id]?.restante ?? guardandoEm.restante}
                  fluxo="neutro"
                  semCor
                />
                .
              </p>
              <label className="mt-4 block text-sm text-ink">
                {modoAporte === "tirar" ? "Quanto tirar?" : "Quanto guardar?"}
                <CampoMoeda
                  ajudaCentavos
                  valor={valorGuardar}
                  aoMudar={(v) => {
                    setValorGuardar(v);
                    setErroAporte("");
                  }}
                  onKeyDown={(e) => e.key === "Enter" && confirmarGuardar()}
                  className="input mt-1 w-full"
                  aria-label={modoAporte === "tirar" ? "Valor a tirar" : "Valor a guardar"}
                />
              </label>
              {novoGuardado !== null && (
                <p
                  className={`mt-3 rounded-xl px-3 py-2 text-sm ${
                    novoGuardado < 0
                      ? "bg-clay/10 text-clay"
                      : "bg-pine/[0.05] text-ink/85"
                  }`}
                  aria-live="polite"
                >
                  {novoGuardado < 0 ? (
                    <>
                      Isso passa do guardado: só há{" "}
                      <Money valor={guardado} fluxo="neutro" semCor /> nesta meta.
                    </>
                  ) : (
                    <>
                      Novo guardado:{" "}
                      <strong>
                        <Money valor={novoGuardado} fluxo="neutro" semCor />
                      </strong>{" "}
                      de <Money valor={guardandoEm.targetAmount} fluxo="neutro" semCor />
                    </>
                  )}
                </p>
              )}
              {erroAporte && (
                <div className="mt-3">
                  <ErroBanner mensagem={erroAporte} aoTentarDeNovo={confirmarGuardar} />
                </div>
              )}
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button
                  onClick={() => setGuardandoEm(null)}
                  disabled={salvandoAporte}
                  className="btn-ghost text-sm disabled:opacity-60"
                >
                  Cancelar
                </button>
                <button
                  onClick={confirmarGuardar}
                  disabled={
                    salvandoAporte || (novoGuardado !== null && novoGuardado < 0)
                  }
                  className="btn-primary text-sm disabled:opacity-60"
                >
                  {salvandoAporte
                    ? "Salvando..."
                    : modoAporte === "tirar"
                    ? "Tirar"
                    : "Guardar"}
                </button>
              </div>
            </>
            );
          })()}
        </Modal>
        {ultimoAporte && (
          <div
            role="status"
            className="fixed bottom-4 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-xl bg-ink px-4 py-3 text-sm text-white shadow-xl"
          >
            <span>{ultimoAporte.texto}</span>
            <button
              onClick={desfazerAporte}
              disabled={desfazendo}
              className="font-medium text-honey underline underline-offset-2 disabled:opacity-60"
            >
              {desfazendo ? "Desfazendo..." : "Desfazer"}
            </button>
            <button
              onClick={() => setUltimoAporte(null)}
              aria-label="Fechar aviso"
              className="text-white/70 hover:text-white"
            >
              ×
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
