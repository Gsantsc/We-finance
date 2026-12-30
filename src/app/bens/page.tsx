"use client";

import { useEffect, useState } from "react";
import CampoMoeda from "@/components/CampoMoeda";
import NavBar from "@/components/NavBar";
import ErroBanner from "@/components/ErroBanner";
import { getJson, postJson, deleteJson, mensagemDeErro } from "@/lib/http";
import { SkeletonLinha } from "@/components/Skeleton";
import AcoesDaLinha from "@/components/AcoesDaLinha";
import FolhaDetalhe from "@/components/FolhaDetalhe";
import { lerValorBR } from "@/lib/rules";
import Money from "@/components/Money";

type Entity = { id: string; name: string };
type Bem = {
  id: string;
  name: string;
  kind: "IMOVEL" | "VEICULO" | "OUTRO";
  value: number;
  debt: number | null;
  equity: number;
  entity: Entity | null;
};

const ROTULO_TIPO: Record<Bem["kind"], string> = {
  IMOVEL: "Imóvel",
  VEICULO: "Veículo",
  OUTRO: "Outro bem",
};

function SkeletonBem() {
  return (
    <div className="card p-5">
      <SkeletonLinha className="h-4 w-32" />
      <SkeletonLinha className="mt-2 h-3 w-20" />
      <SkeletonLinha className="mt-4 h-7 w-28" />
    </div>
  );
}

export default function BensPage() {
  const [bens, setBens] = useState<Bem[]>([]);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [erroForm, setErroForm] = useState("");
  const [form, setForm] = useState({
    entityId: "",
    name: "",
    kind: "IMOVEL" as Bem["kind"],
    value: "",
    debt: "",
  });

  async function load() {
    try {
      const [bemRes, entRes] = await Promise.all([
        getJson<Bem[]>("/api/bens"),
        getJson<Entity[]>("/api/entidades"),
      ]);
      setBens(bemRes);
      setEntities(entRes);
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

  function editar(b: Bem) {
    setErroForm("");
    setEditandoId(b.id);
    setForm({
      entityId: b.entity?.id ?? "",
      name: b.name,
      kind: b.kind,
      value: String(b.value),
      debt: b.debt == null ? "" : String(b.debt),
    });
    setShowForm(true);
  }

  function cancelarEdicao() {
    setErroForm("");
    setEditandoId(null);
    setForm({ entityId: "", name: "", kind: "IMOVEL", value: "", debt: "" });
    setShowForm(false);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const valor = lerValorBR(form.value);
    if (valor === null || valor < 0) {
      setErroForm("Informe quanto o bem vale hoje, por exemplo 350.000,00.");
      return;
    }
    // Saldo devedor vazio = bem quitado (sem dívida no patrimônio).
    const divida = form.debt.trim() === "" ? null : lerValorBR(form.debt);
    if (divida !== null && (divida === null || divida < 0)) {
      setErroForm("Saldo devedor inválido. Deixe vazio se o bem já está quitado.");
      return;
    }
    setErroForm("");
    try {
      await postJson("/api/bens", {
        ...(editandoId ? { id: editandoId } : {}),
        entityId: form.entityId,
        name: form.name,
        kind: form.kind,
        value: valor,
        debt: divida,
      });
      cancelarEdicao();
      await load();
    } catch (err) {
      setErroForm(mensagemDeErro(err));
    }
  }

  async function remover(id: string) {
    try {
      const r = await deleteJson<{ exclusaoId?: string }>(`/api/bens?id=${id}`);
      await load();
      return r.exclusaoId;
    } catch (err) {
      setErro(mensagemDeErro(err));
    }
  }

  const formulario = (
    <>
      {erroForm && (
        <div className="mb-3">
          <ErroBanner
            mensagem={erroForm}
            aoTentarDeNovo={() => handleCreate({ preventDefault: () => {} } as React.FormEvent)}
          />
        </div>
      )}
      <form
        onSubmit={handleCreate}
        className={editandoId ? "grid gap-3 sm:grid-cols-2" : "grid gap-3 card p-5 sm:grid-cols-6"}
      >
        <label className="text-sm sm:col-span-2">
          <span className="mb-1 block text-sage">Nome do bem</span>
          <input
            required
            placeholder="Ex: Apartamento"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="input w-full"
          />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-sage">Tipo</span>
          <select
            required
            value={form.kind}
            onChange={(e) => setForm({ ...form, kind: e.target.value as Bem["kind"] })}
            className="input w-full"
          >
            <option value="IMOVEL">Imóvel</option>
            <option value="VEICULO">Veículo</option>
            <option value="OUTRO">Outro bem</option>
          </select>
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
          <span className="mb-1 block text-sage">Quanto vale hoje</span>
          <CampoMoeda
            ajudaCentavos
            required
            valor={form.value}
            aoMudar={(v) => setForm({ ...form, value: v })}
            className="input w-full"
          />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-sage">Saldo devedor (se financiado)</span>
          <CampoMoeda
            ajudaCentavos
            valor={form.debt}
            aoMudar={(v) => setForm({ ...form, debt: v })}
            className="input w-full"
          />
          <span className="mt-1 block text-xs text-sage">
            O que ainda falta pagar, do extrato do banco. Vazio = já quitado.
          </span>
        </label>
        <button
          type="submit"
          className={`btn-primary ${editandoId ? "sm:col-span-2" : "sm:col-span-6"}`}
        >
          {editandoId ? "Salvar alterações" : "Cadastrar bem"}
        </button>
      </form>
    </>
  );

  return (
    <div>
      <NavBar />
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
        <div className="flex items-center justify-between">
          <h1 className="font-serif text-3xl text-ink">Bens</h1>
          <button
            onClick={() => (showForm ? cancelarEdicao() : (setErroForm(""), setShowForm(true)))}
            className="btn-primary"
          >
            {showForm ? "Cancelar" : "Novo bem"}
          </button>
        </div>

        <p className="text-sm text-sage">
          Apartamento, carro e outros bens entram no seu patrimônio: o valor atual soma
          nos ativos e o saldo devedor do financiamento entra nas dívidas. A parcela
          mensal continua sendo despesa do mês, sem contar duas vezes.
        </p>

        <ErroBanner mensagem={erro} />

        {showForm &&
          (editandoId ? (
            <FolhaDetalhe tamanho="media" eyebrow="Bem" titulo="Editar bem" aoFechar={cancelarEdicao}>
              {formulario}
            </FolhaDetalhe>
          ) : (
            formulario
          ))}

        {!carregando && bens.length === 0 && (
          <div className="card p-5 text-sm text-sage">
            Nenhum bem cadastrado ainda. Toque em "Novo bem" para incluir seu apartamento
            ou carro no patrimônio.
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {carregando && Array.from({ length: 3 }, (_, i) => <SkeletonBem key={i} />)}
          {!carregando &&
            bens.map((b) => (
              <div key={b.id} className="card p-5">
                <p className="font-semibold text-ink">{b.name}</p>
                <p className="text-xs text-sage">
                  {ROTULO_TIPO[b.kind]}
                  {b.entity ? ` · ${b.entity.name}` : ""}
                </p>
                <p className="mt-3 font-serif text-2xl leading-tight">
                  <Money valor={b.value} fluxo="neutro" semCor />
                </p>
                <p className="mt-1 text-xs text-sage">
                  {b.debt == null || b.debt === 0 ? (
                    "Sem dívida — bem quitado"
                  ) : (
                    <>
                      Saldo devedor <Money valor={b.debt} fluxo="neutro" semCor /> · já é
                      seu <Money valor={b.equity} fluxo="neutro" semCor />
                    </>
                  )}
                </p>
                <div className="mt-3">
                  <AcoesDaLinha
                    tipo="o bem"
                    nome={b.name}
                    aoEditar={() => editar(b)}
                    aoApagar={() => remover(b.id)}
                    consequencia="Ele sai do patrimônio. A parcela mensal, se houver, continua lançada."
                  />
                </div>
              </div>
            ))}
        </div>
      </main>
    </div>
  );
}
