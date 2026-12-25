"use client";

// Cadastro da chave Pix na hora, dentro do popup de cobrança: salva em
// Minha casa (households.pix_key via /api/casa acao=pix) e avisa quem
// chamou para regenerar a mensagem já com a chave.
import { useState } from "react";
import { mensagemDeErro, postJson } from "@/lib/http";

export default function CadastrarPixInline({
  aoSalvar,
}: {
  aoSalvar: (pixKey: string) => void;
}) {
  const [valor, setValor] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function salvar() {
    const pixKey = valor.trim();
    if (!pixKey) {
      setErro("Digite a chave Pix (e-mail, telefone, CPF/CNPJ ou aleatória).");
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      const r = await postJson<{ pixKey: string | null }>("/api/casa", {
        acao: "pix",
        pixKey,
      });
      aoSalvar(r.pixKey ?? pixKey);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="rounded-xl border border-honey/40 bg-honey/10 px-4 py-3">
      <p className="text-sm font-medium text-ink">
        Nenhuma chave Pix cadastrada ainda
      </p>
      <p className="mt-0.5 text-xs text-sage">
        Cadastre agora: fica salva em Minha casa e já entra nesta mensagem.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <input
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void salvar();
            }
          }}
          placeholder="Sua chave Pix"
          aria-label="Sua chave Pix"
          autoComplete="off"
          className="input min-w-0 flex-1 text-sm"
        />
        <button
          type="button"
          onClick={() => void salvar()}
          disabled={salvando}
          data-motivo-sem-acao="Salvando a chave Pix, já está em andamento."
          className="btn-primary shrink-0 disabled:opacity-60"
        >
          {salvando ? "Salvando..." : "Salvar chave Pix"}
        </button>
      </div>
      {erro && <p className="mt-2 text-xs font-medium text-clay">{erro}</p>}
    </div>
  );
}
