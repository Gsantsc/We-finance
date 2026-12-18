"use client";

import { useEffect, useMemo, useState } from "react";
import { getJson } from "@/lib/http";
import { lerValorBR } from "@/lib/rules";
import { dividirValorCents, partesPorParcela } from "@/lib/divisao";
import Money from "./Money";

export type PessoaSugerida = { nome: string; userId: string | null; membro: boolean };
export type ParticipanteForm = { nome: string; valor: string; userId: string | null };

export type DivisaoPayload = {
  participantes: { nome: string; valor: number | null; userId: string | null }[];
};

// Bloco "So eu / Dividir com alguem" do formulario de lancamento.
// A previa usa as MESMAS funcoes puras do servidor (divisao.ts), entao
// o que a pessoa ve antes de salvar e' exatamente o que sera gravado.
export default function DivisaoForm({
  totalCents,
  parcelasCents,
  ativo,
  setAtivo,
  participantes,
  setParticipantes,
}: {
  totalCents: number;
  // Quando parcelado, as parcelas em centavos (a divisao e' por parcela).
  parcelasCents?: number[] | null;
  ativo: boolean;
  setAtivo: (v: boolean) => void;
  participantes: ParticipanteForm[];
  setParticipantes: (p: ParticipanteForm[]) => void;
}) {
  const [sugeridas, setSugeridas] = useState<PessoaSugerida[]>([]);

  useEffect(() => {
    if (!ativo) return;
    getJson<{ pessoasSugeridas: PessoaSugerida[] }>("/api/dividir")
      .then((r) => setSugeridas(r.pessoasSugeridas ?? []))
      .catch(() => setSugeridas([]));
  }, [ativo]);

  const participantesValidos = participantes.filter((p) => p.nome.trim());
  const previa = useMemo(() => {
    if (!ativo || totalCents <= 0 || participantesValidos.length === 0) return null;
    try {
      const emCentavos = participantesValidos.map((p) => ({
        nome: p.nome.trim(),
        valorCents: p.valor.trim() ? Math.round((lerValorBR(p.valor) ?? 0) * 100) : null,
      }));
      if (parcelasCents && parcelasCents.length > 1) {
        const porParcela = partesPorParcela(parcelasCents, emCentavos);
        const primeira = porParcela[0];
        return {
          texto: `Em cada parcela: ${primeira.partes
            .map((p) => `${p.nome} ${(p.shareCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}`)
            .join(", ")} — sua parte ${(primeira.minhaParteCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}. A fatura continua igual; a divisão só entra no acerto.`,
        };
      }
      const { partes, minhaParteCents } = dividirValorCents(totalCents, emCentavos);
      return {
        texto: `${partes
          .map((p) => `${p.nome} ${(p.shareCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}`)
          .join(", ")} — sua parte ${(minhaParteCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}.`,
      };
    } catch {
      return { texto: "Confira os valores: a soma das partes fixas não pode passar do total." };
    }
  }, [ativo, totalCents, parcelasCents, participantesValidos]);

  function atualizar(i: number, patch: Partial<ParticipanteForm>) {
    setParticipantes(participantes.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  }

  function escolherNome(i: number, nome: string) {
    const sugerida = sugeridas.find((s) => s.nome.toLowerCase() === nome.trim().toLowerCase());
    atualizar(i, { nome, userId: sugerida?.userId ?? null });
  }

  return (
    <fieldset className="rounded-xl border border-pine/15 bg-pine/[0.03] px-4 py-3">
      <legend className="px-1 text-sm font-medium text-ink">Dividir com alguém?</legend>
      <div className="flex flex-wrap gap-4 text-sm text-ink/75">
        <label className="flex items-center gap-2">
          <input type="radio" name="dividir" checked={!ativo} onChange={() => setAtivo(false)} />
          Só eu
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="dividir"
            checked={ativo}
            onChange={() => {
              setAtivo(true);
              if (participantes.length === 0) {
                setParticipantes([{ nome: "", valor: "", userId: null }]);
              }
            }}
          />
          Dividir com alguém
        </label>
      </div>

      {ativo && (
        <div className="mt-3 space-y-2">
          {participantes.map((p, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <input
                list="pessoas-divisao"
                placeholder="Nome da pessoa"
                value={p.nome}
                onChange={(e) => escolherNome(i, e.target.value)}
                className="input min-w-[160px] flex-1"
                aria-label={`Pessoa ${i + 1} da divisão`}
              />
              <input
                inputMode="decimal"
                placeholder="Parte fixa (opcional)"
                value={p.valor}
                onChange={(e) => atualizar(i, { valor: e.target.value })}
                className="input w-40"
                aria-label={`Parte fixa de ${p.nome || `pessoa ${i + 1}`}`}
              />
              {participantes.length > 1 && (
                <button
                  type="button"
                  onClick={() => setParticipantes(participantes.filter((_, j) => j !== i))}
                  className="btn-ghost text-sm"
                >
                  Tirar
                </button>
              )}
            </div>
          ))}
          <datalist id="pessoas-divisao">
            {sugeridas.map((s) => (
              <option key={s.nome} value={s.nome} />
            ))}
          </datalist>
          {participantes.length < 3 && (
            <button
              type="button"
              onClick={() => setParticipantes([...participantes, { nome: "", valor: "", userId: null }])}
              className="btn-ghost text-sm"
            >
              + Outra pessoa
            </button>
          )}
          <p className="text-xs text-sage">
            Sem valor fixo, a parte é automática (divide igualmente). Com valor fixo, a pessoa
            fica com aquele valor e o resto divide entre os demais.
          </p>
          {previa && (
            <p className="rounded-lg bg-cream px-3 py-2 text-sm text-ink">
              <strong>Prévia:</strong> {previa.texto}
            </p>
          )}
          {totalCents > 0 && (
            <p className="text-xs text-sage">
              Total do lançamento: <Money valor={totalCents / 100} fluxo="neutro" semCor />
            </p>
          )}
        </div>
      )}
    </fieldset>
  );
}

// Monta o payload da API a partir do formulario (null = sem divisao).
export function payloadDivisao(
  ativo: boolean,
  participantes: ParticipanteForm[]
): DivisaoPayload | null {
  if (!ativo) return null;
  const validos = participantes.filter((p) => p.nome.trim());
  if (validos.length === 0) return null;
  return {
    participantes: validos.map((p) => ({
      nome: p.nome.trim(),
      valor: p.valor.trim() ? lerValorBR(p.valor) : null,
      userId: p.userId,
    })),
  };
}
