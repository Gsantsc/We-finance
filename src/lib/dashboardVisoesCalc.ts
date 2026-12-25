import { addMonthKey } from "./rules";
export function janelaPeriodo(mesFim: string, meses: number) {
  const n = [1, 3, 6, 12].includes(meses) ? meses : 6;
  const inicio = addMonthKey(mesFim, -(n - 1));
  const fimAnterior = addMonthKey(inicio, -1);
  const inicioAnterior = addMonthKey(fimAnterior, -(n - 1));
  return { meses: n, inicio, fim: mesFim, inicioAnterior, fimAnterior };
}
export function variacaoPct(atual: number, anterior: number): number | null {
  if (!anterior) return atual ? null : 0;
  return ((atual - anterior) / Math.abs(anterior)) * 100;
}
