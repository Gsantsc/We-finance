"use client";

// Opções de um <select> de contas segregadas: Contas / Cartões de
// crédito / Cofrinhos (INVESTIMENTO), via <optgroup>. Grupo vazio some.
import { agruparContas } from "@/lib/contasCartoes";

export type ContaOpcao = {
  id: string;
  name: string;
  type?: string | null;
  entity?: { id: string; name: string } | null;
};

export default function OpcoesContasAgrupadas<T extends ContaOpcao>({
  contas,
  rotulo,
}: {
  contas: T[];
  rotulo?: (conta: T) => string;
}) {
  const grupos = agruparContas(contas);
  const texto = rotulo ?? ((c: T) => `${c.name}${c.entity ? ` (${c.entity.name})` : ""}`);
  const bloco = (titulo: string, lista: T[]) =>
    lista.length === 0 ? null : (
      <optgroup key={titulo} label={titulo}>
        {lista.map((c) => (
          <option key={c.id} value={c.id}>
            {texto(c)}
          </option>
        ))}
      </optgroup>
    );
  return (
    <>
      {bloco("Contas", grupos.contas)}
      {bloco("Cartões de crédito", grupos.cartoes)}
      {bloco("Cofrinhos", grupos.investimentos)}
    </>
  );
}
