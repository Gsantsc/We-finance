// NOVO-15: transferencia em UMA linha so nas listas (Extrato, ultimos
// lancamentos do Inicio). Sem I/O - so exibicao.
//
// No banco, transferencia sao DOIS lancamentos (saida na conta de origem
// e entrada na de destino, ligados pelo transferGroupId), com as
// descricoes "Transferencia para <destino>" e "Transferencia de
// <origem>". Listar os dois lados mostrava a mesma transferencia
// quebrada em duas linhas. Aqui o par vira uma linha so, com o titulo
// no formato "Conta de origem → Conta de destino".
//
// Quando so um lado esta na lista (extrato filtrado por uma conta), a
// linha continua unica: o outro nome sai da propria descricao gravada
// ("... para X" / "... de Y"). Descricao personalizada (ex.:
// "Pagamento da fatura do cartao") e' mantida como titulo - so o par
// e' unificado.

export type LinhaTransferivel = {
  id: string;
  description: string;
  type?: string | null;
  transferGroupId?: string | null;
  transferDirection?: string | null;
  account?: { name?: string | null } | null;
  /** Preenchido quando a linha e' o par unificado (os dois lados). */
  transferenciaUnificada?: boolean;
};

const RE_GENERICA = /^Transfer[êe]ncia\s+(para|de)\s+(.+)$/i;

/** Titulo em uma linha: "Origem → Destino". Devolve null quando nao ha
 *  informacao suficiente (a tela mantem a descricao original). */
export function tituloTransferencia(
  origem?: string | null,
  destino?: string | null
): string | null {
  const o = (origem ?? "").trim();
  const d = (destino ?? "").trim();
  if (!o || !d) return null;
  return `${o} → ${d}`;
}

function ehTransferencia(l: LinhaTransferivel): boolean {
  return l.type === "transfer" && !!l.transferGroupId;
}

/** Nome do outro lado, extraido da descricao gravada do par. */
function outroLado(l: LinhaTransferivel): string | null {
  const m = RE_GENERICA.exec((l.description ?? "").trim());
  return m ? m[2].trim() : null;
}

/** Reescreve a descricao de UMA linha de transferencia para o formato
 *  "Origem → Destino" quando os dois nomes sao conhecidos. */
function reescrever<T extends LinhaTransferivel>(l: T, titulo: string | null): T {
  return titulo ? { ...l, description: titulo } : l;
}

export function unificarTransferencias<T extends LinhaTransferivel>(itens: T[]): T[] {
  const porGrupo = new Map<string, T[]>();
  for (const l of itens ?? []) {
    if (!ehTransferencia(l)) continue;
    const g = porGrupo.get(l.transferGroupId!) ?? [];
    g.push(l);
    porGrupo.set(l.transferGroupId!, g);
  }

  const saidaPorGrupo = new Map<string, T>();
  for (const [grupo, lados] of porGrupo) {
    const saida = lados.find((l) => l.transferDirection === "saida") ?? lados[0];
    saidaPorGrupo.set(grupo, saida);
  }

  const resultado: T[] = [];
  for (const l of itens ?? []) {
    if (!ehTransferencia(l)) {
      resultado.push(l);
      continue;
    }
    const grupo = l.transferGroupId!;
    const lados = porGrupo.get(grupo)!;
    const saida = saidaPorGrupo.get(grupo)!;

    if (lados.length >= 2) {
      // Par completo na lista: so a linha da saida fica, com o titulo
      // "Origem → Destino" (nomes das contas dos dois lados).
      if (l.id !== saida.id) continue;
      const entrada = lados.find((x) => x.id !== saida.id);
      // Descricao generica ("Transferencia para X") vira "Origem →
      // Destino"; descricao personalizada (ex.: pagamento de fatura)
      // e' o titulo que a pessoa deu - fica como esta, so unifica.
      const generica = RE_GENERICA.test((saida.description ?? "").trim());
      const titulo = generica
        ? tituloTransferencia(saida.account?.name, entrada?.account?.name)
        : null;
      resultado.push({ ...reescrever(saida, titulo), transferenciaUnificada: true });
      continue;
    }

    // So um lado visivel (filtro por conta): monta o titulo com o nome
    // da conta desta linha + o nome gravado na descricao.
    const outro = outroLado(l);
    const titulo =
      l.transferDirection === "entrada"
        ? tituloTransferencia(outro, l.account?.name)
        : tituloTransferencia(l.account?.name, outro);
    resultado.push(reescrever(l, titulo));
  }
  return resultado;
}
