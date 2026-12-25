"use client";
import { useState } from "react";
import { getJson, postJson, mensagemDeErro } from "@/lib/http";
import { iconeCategoria, nomeCategoriaPt, normalizarNomeCategoria } from "@/lib/categorias";

export type CategoriaRapida = { id: string; name: string; icon: string; isIncome?: boolean };

/**
 * Botão + no seletor de categoria: cria a categoria na hora, sem sair
 * do lançamento. Nome em inglês (Health) mescla na equivalente em
 * português (Saúde) em vez de duplicar; ícone próprio sugerido pelo
 * nome, editável antes de criar.
 */
export default function NovaCategoriaRapida({
  isIncome = false,
  aoCriar,
}: {
  isIncome?: boolean;
  aoCriar: (categoria: CategoriaRapida) => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [nome, setNome] = useState("");
  const [icone, setIcone] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");

  const nomePt = nomeCategoriaPt(nome);
  const iconeFinal = icone.trim() || iconeCategoria(nome || "categoria");

  async function criar() {
    const limpo = nome.trim();
    if (!limpo || salvando) return;
    setSalvando(true);
    setErro("");
    try {
      const criada = await postJson<CategoriaRapida>("/api/categorias", {
        name: limpo,
        icon: iconeFinal,
        isIncome,
      });
      aoCriar(criada);
      setNome("");
      setIcone("");
      setAberto(false);
    } catch (e) {
      // Já existe com esse nome: seleciona a existente em vez de travar.
      try {
        const todas = await getJson<CategoriaRapida[]>("/api/categorias");
        const existente = todas.find(
          (c) => normalizarNomeCategoria(c.name) === normalizarNomeCategoria(nomePt)
        );
        if (existente) {
          aoCriar(existente);
          setNome("");
          setIcone("");
          setAberto(false);
          return;
        }
      } catch {
        /* cai no erro original abaixo */
      }
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  if (!aberto) {
    return (
      <button
        type="button"
        onClick={() => setAberto(true)}
        aria-label="Nova categoria"
        title="Nova categoria"
        className="chip border border-dashed border-pine/30 bg-transparent font-semibold text-pine hover:bg-pine/[0.06]"
      >
        + Nova categoria
      </button>
    );
  }

  return (
    <span className="flex w-full flex-wrap items-center gap-2 rounded-xl border border-pine/15 bg-pine/[0.03] px-2.5 py-2">
      <input
        aria-label="Ícone da nova categoria"
        value={icone}
        placeholder={iconeCategoria(nome || "categoria")}
        onChange={(e) => setIcone(e.target.value.slice(0, 8))}
        className="input w-14 px-2 text-center"
      />
      <input
        aria-label="Nome da nova categoria"
        autoFocus
        value={nome}
        placeholder="Nome da categoria"
        onChange={(e) => setNome(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void criar();
          }
          if (e.key === "Escape") setAberto(false);
        }}
        className="input min-w-36 flex-1"
      />
      <button
        type="button"
        disabled={salvando || !nome.trim()}
        onClick={() => void criar()}
        className="btn-primary px-3 py-2 text-sm disabled:opacity-60"
      >
        {salvando ? "Criando…" : `Criar ${iconeFinal}`}
      </button>
      <button type="button" onClick={() => setAberto(false)} className="btn-ghost px-2 py-2 text-sm">
        Cancelar
      </button>
      {nome.trim() && nomePt !== nome.trim() && (
        <span className="w-full text-xs text-sage">
          “{nome.trim()}” entra como <strong>{nomePt}</strong> — se já existir, usa a que já tem, sem duplicar.
        </span>
      )}
      {erro && <span className="w-full text-xs text-red-700">{erro}</span>}
    </span>
  );
}
