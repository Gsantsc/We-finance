// Regras puras de prazo de meta (BUG-07). Sem I/O.
//
// Criar meta com prazo no passado nascia "vencida" sem ninguem avisar
// (QA criou meta de dez/2026 com prazo 10/01/2025). Na CRIACAO o prazo
// precisa ser futuro; meta ANTIGA que venceu sem concluir nao e'
// reescrita - ela ganha o selo "prazo vencido" na tela.

/** Prazo aceitavel ao criar: data ('YYYY-MM-DD') estritamente depois de hoje. */
export function prazoDeMetaValido(
  targetDate: string | null | undefined,
  hoje: string
): boolean {
  if (!targetDate) return true; // sem prazo e' permitido
  return targetDate.slice(0, 10) > hoje.slice(0, 10);
}

/** Meta existente com prazo ja passado e ainda nao concluida. */
export function metaComPrazoVencido(
  meta: { targetDate?: string | null; concluida?: boolean | null },
  hoje: string
): boolean {
  if (!meta.targetDate || meta.concluida) return false;
  return meta.targetDate.slice(0, 10) < hoje.slice(0, 10);
}
