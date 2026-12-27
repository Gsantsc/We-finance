"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import NavBar from "@/components/NavBar";
import ErroBanner from "@/components/ErroBanner";
import AcoesDaLinha from "@/components/AcoesDaLinha";
import FolhaDetalhe from "@/components/FolhaDetalhe";
import { getJson, postJson, patchJson, deleteJson, mensagemDeErro } from "@/lib/http";

type Category = {
  id: string;
  name: string;
  icon: string;
  isIncome?: boolean;
  padrao?: boolean;
  painelFatia?: string | null;
};

const fatiaLabel: Record<string, string> = {
  SALARIO: "conta como Salário no painel",
  VA: "conta como VA no painel",
  VR: "conta como VR no painel",
  INVESTIMENTO: "conta como Investimento no painel",
};
type Rule = {
  id: string;
  matchType: "contains" | "starts_with" | "regex";
  pattern: string;
  categoryId: string;
  priority: number;
  active: boolean;
};

const matchLabel: Record<Rule["matchType"], string> = {
  contains: "contém",
  starts_with: "começa com",
  regex: "regex (avançado)",
};

export default function RegrasPage() {
  const [rules, setRules] = useState<Rule[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [erro, setErro] = useState("");
  const [form, setForm] = useState({ matchType: "contains", pattern: "", categoryId: "", priority: "0" });
  // UX-16: "Regex" assusta quem nao programa - fica atras do modo avancado.
  const [avancado, setAvancado] = useState(false);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [catForm, setCatForm] = useState({ name: "", icon: "💸", isIncome: false, painelFatia: "" });
  const [editandoCatId, setEditandoCatId] = useState<string | null>(null);

  // Edita no MESMO formulario de cima, que ja esta na tela - abrir um segundo
  // lugar para editar seria pedir para a pessoa reaprender o layout.
  function editar(r: Rule) {
    // Regra regex existente: abre ja no modo avancado, senao a opcao some.
    if (r.matchType === "regex") setAvancado(true);
    setEditandoId(r.id);
    setForm({
      matchType: r.matchType,
      pattern: r.pattern,
      categoryId: r.categoryId,
      priority: String(r.priority),
    });
  }

  function cancelarEdicao() {
    setEditandoId(null);
    setForm({ matchType: "contains", pattern: "", categoryId: "", priority: "0" });
  }

  const catById = new Map(categories.map((c) => [c.id, c]));

  async function load() {
    try {
      const [r, c] = await Promise.all([
        getJson<Rule[]>("/api/regras"),
        getJson<Category[]>("/api/categorias"),
      ]);
      setRules(r);
      setCategories(c);
      setErro("");
    } catch (e) {
      setErro(mensagemDeErro(e));
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function criar(e: React.FormEvent) {
    e.preventDefault();
    try {
      await postJson("/api/regras", {
        ...(editandoId ? { id: editandoId } : {}),
        matchType: form.matchType,
        pattern: form.pattern,
        categoryId: form.categoryId,
        priority: parseInt(form.priority || "0", 10),
      });
      setEditandoId(null);
      setForm({ matchType: "contains", pattern: "", categoryId: "", priority: "0" });
      await load();
    } catch (err) {
      setErro(mensagemDeErro(err));
    }
  }

  async function alternar(rule: Rule) {
    try {
      // patchJson (F5c): o fetch cru ignorava erro do servidor (a regra
      // parecia alternada e nao estava) e nao mostrava selo.
      await patchJson("/api/regras", { id: rule.id, active: !rule.active });
      await load();
    } catch (err) {
      setErro(mensagemDeErro(err));
    }
  }

  async function remover(id: string) {
    try {
      const r = await deleteJson<{ exclusaoId?: string }>(`/api/regras?id=${id}`);
      await load();
      return r.exclusaoId;
    } catch (err) {
      setErro(mensagemDeErro(err));
    }
  }

  function editarCategoria(c: Category) {
    setEditandoCatId(c.id);
    setCatForm({
      name: c.name,
      icon: c.icon,
      isIncome: !!c.isIncome,
      painelFatia: c.painelFatia ?? "",
    });
  }

  async function salvarCategoria(e: React.FormEvent) {
    e.preventDefault();
    try {
      await postJson("/api/categorias", {
        ...(editandoCatId ? { id: editandoCatId } : {}),
        name: catForm.name,
        icon: catForm.icon || "💸",
        isIncome: catForm.isIncome,
        painelFatia: catForm.painelFatia || null,
      });
      setEditandoCatId(null);
      setCatForm({ name: "", icon: "💸", isIncome: false, painelFatia: "" });
      await load();
    } catch (err) {
      setErro(mensagemDeErro(err));
    }
  }

  const formularioRegra = (
    <form onSubmit={criar} className={editandoId ? "grid gap-3 sm:grid-cols-2" : "grid gap-3 card p-5 sm:grid-cols-6"}>
          <select
            value={form.matchType}
            onChange={(e) => setForm({ ...form, matchType: e.target.value })}
            className="input sm:col-span-1"
            aria-label="Como o texto casa"
          >
            <option value="contains">Contém</option>
            <option value="starts_with">Começa com</option>
            {avancado && <option value="regex">Regex (avançado)</option>}
          </select>
          <input
            required
            placeholder='Texto (ex: "ifood")'
            value={form.pattern}
            onChange={(e) => setForm({ ...form, pattern: e.target.value })}
            className="input sm:col-span-2"
          />
          <select
            required
            value={form.categoryId}
            onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
            className="input sm:col-span-2"
          >
            <option value="" disabled>Categoria</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
            ))}
          </select>
          <button type="submit" className="btn-primary sm:col-span-1">
            {editandoId ? "Salvar" : "Criar"}
          </button>
          <label className="flex items-center gap-2 text-sm text-sage sm:col-span-2">
            <input
              type="checkbox"
              checked={avancado}
              onChange={(e) => {
                setAvancado(e.target.checked);
                if (!e.target.checked && form.matchType === "regex")
                  setForm({ ...form, matchType: "contains" });
              }}
            />
            Avançado
          </label>
          {editandoId && (
            <button type="button" onClick={cancelarEdicao} className={`btn-ghost ${editandoId ? "sm:col-span-2" : "sm:col-span-6"}}`}>
              Cancelar edição
            </button>
          )}
        </form>
  );

  const formularioCategoria = (
    <form onSubmit={salvarCategoria} className={editandoCatId ? "grid gap-3 sm:grid-cols-2" : "grid gap-3 card p-5 sm:grid-cols-6"}>
            <input
              required
              placeholder='Nome (ex: "Feira")'
              value={catForm.name}
              onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
              className="input sm:col-span-2"
            />
            <input
              placeholder="Ícone"
              value={catForm.icon}
              onChange={(e) => setCatForm({ ...catForm, icon: e.target.value })}
              className="input sm:col-span-1"
            />
            <select
              value={catForm.painelFatia}
              onChange={(e) => setCatForm({ ...catForm, painelFatia: e.target.value })}
              className="input sm:col-span-2"
            >
              <option value="">Não conta numa fatia do painel</option>
              <option value="SALARIO">Conta como Salário</option>
              <option value="VA">Conta como VA</option>
              <option value="VR">Conta como VR</option>
              <option value="INVESTIMENTO">Conta como Investimento</option>
            </select>
            <button type="submit" className="btn-primary sm:col-span-1">
              {editandoCatId ? "Salvar" : "Criar"}
            </button>
            <label className={`flex items-center gap-2 text-sm text-sage ${editandoCatId ? "sm:col-span-2" : "sm:col-span-6"}`}>
              <input
                type="checkbox"
                checked={catForm.isIncome}
                onChange={(e) => setCatForm({ ...catForm, isIncome: e.target.checked })}
              />
              É categoria de entrada (receita)
            </label>
            {editandoCatId && (
              <button
                type="button"
                onClick={() => {
                  setEditandoCatId(null);
                  setCatForm({ name: "", icon: "💸", isIncome: false, painelFatia: "" });
                }}
                className={`btn-ghost ${editandoCatId ? "sm:col-span-2" : "sm:col-span-6"}`}
              >
                Cancelar edição
              </button>
            )}
          </form>
  );

  return (
    <div>
      <NavBar />
      <main className="mx-auto max-w-4xl space-y-6 px-4 py-8">
        <div>
          <p className="eyebrow text-honey-deep">Automatizar</p>
          <h1 className="mt-1 font-serif text-3xl text-ink">Categorias</h1>
          <p className="mt-1 text-sm text-sage">
            Quando a descrição de um lançamento casa com o texto, a categoria é preenchida
            sozinha — na importação de planilha e nos lançamentos sem categoria. A regra de
            maior prioridade vence.
          </p>
        </div>

        <ErroBanner mensagem={erro} />

        {(editandoId) ? (
          <FolhaDetalhe tamanho="media" eyebrow="Categoria automática" titulo="Editar regra" aoFechar={cancelarEdicao}>
            {formularioRegra}
          </FolhaDetalhe>
        ) : (
          formularioRegra
        )}

        <div className="card divide-y divide-pine/8">
          {rules.map((r) => {
            const cat = catById.get(r.categoryId);
            return (
              <div key={r.id} className={`flex flex-wrap items-center gap-3 px-5 py-3.5 ${r.active ? "" : "opacity-50"}`}>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-ink">
                    Descrição <span className="text-sage">{matchLabel[r.matchType]}</span>{" "}
                    <strong>&ldquo;{r.pattern}&rdquo;</strong>{" "}
                    <span className="text-sage">→</span>{" "}
                    {cat ? `${cat.icon} ${cat.name}` : "categoria removida"}
                  </p>
                  {r.priority > 0 && <p className="text-xs text-sage">prioridade {r.priority}</p>}
                </div>
                <button onClick={() => alternar(r)} className="text-sm font-medium text-pine hover:text-honey-deep">
                  {r.active ? "Desativar" : "Ativar"}
                </button>
                <AcoesDaLinha
                  tipo="a regra"
                  nome={r.pattern}
                  aoEditar={() => editar(r)}
                  aoApagar={() => remover(r.id)}
                />
              </div>
            );
          })}
          {rules.length === 0 && (
            <p className="px-5 py-10 text-center text-sm text-sage">
              Nenhuma regra ainda. Crie uma acima — ex: descrição contém &ldquo;ifood&rdquo; → Alimentação.
            </p>
          )}
        </div>

        <section className="space-y-3">
          <div>
            <h2 className="font-serif text-xl text-ink">Categorias da sua casa</h2>
            <p className="mt-1 text-sm text-sage">
              As categorias padrão valem para todas as casas e não mudam. As da sua casa são
              só suas: criar ou renomear aqui não mexe em nenhuma outra casa, e renomear não
              muda os números do painel — quem decide a fatia (Salário, VA, VR, Investimento)
              é a escolha abaixo, não o nome.
            </p>
          </div>

          {editandoCatId ? (
            <FolhaDetalhe
              tamanho="media"
              eyebrow="Categoria"
              titulo="Editar categoria"
              aoFechar={() => {
                setEditandoCatId(null);
                setCatForm({ name: "", icon: "💸", isIncome: false, painelFatia: "" });
              }}
            >
              {formularioCategoria}
            </FolhaDetalhe>
          ) : (
            formularioCategoria
          )}

          <div className="card divide-y divide-pine/8">
            {categories.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <p className="min-w-0 flex-1 text-sm text-ink">
                  {c.icon} {c.name}
                  <span className="ml-2 text-xs text-sage">
                    {c.padrao ? "padrão" : "da sua casa"}
                    {c.painelFatia ? ` · ${fatiaLabel[c.painelFatia] ?? c.painelFatia}` : ""}
                  </span>
                </p>
                {!c.padrao && (
                  <button
                    onClick={() => editarCategoria(c)}
                    className="text-sm font-medium text-pine hover:text-honey-deep"
                  >
                    Renomear / editar
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>

        <p className="text-sm text-sage">
          Dica: importe uma planilha em{" "}
          <Link href="/importar-extrato" className="link-honey">Importar extrato</Link> e as regras
          categorizam tudo de uma vez.
        </p>
      </main>
    </div>
  );
}
