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

/** Rotulo curto para eixo/valor sobre a barra: 16422 -> "16,4 mil". */
export function valorCurtoGrafico(valor: number): string {
  const sinal = valor < 0 ? "−" : "";
  const abs = Math.abs(valor);
  const fmt = (n: number, casas = 1) =>
    n.toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });
  if (abs >= 1_000_000) return `${sinal}${fmt(abs / 1_000_000)} mi`;
  if (abs >= 10_000) return `${sinal}${fmt(abs / 1_000, abs >= 100_000 ? 0 : 1)} mil`;
  if (abs >= 1_000) return `${sinal}${fmt(abs / 1_000)} mil`;
  return `${sinal}${fmt(abs, abs % 1 ? 2 : 0)}`;
}

/** Marcas do eixo Y (topo -> base), sempre incluindo o zero. */
export function marcasEixo(max: number, min = 0, divisoes = 4): number[] {
  const topo = Math.max(max, 0);
  const base = Math.min(min, 0);
  if (topo === base) return [topo, 0];
  return Array.from({ length: divisoes + 1 }, (_, i) => topo - ((topo - base) * i) / divisoes);
}

export type PontoFluxo = { date: string; entradas: number; saidas: number; acumulado: number };

/**
 * Completa os dias sem movimento do mes (acumulado carregado), para o eixo X
 * ser o calendario de verdade e nao so os dias com lancamento. `ateDia`
 * limita ao dia de hoje quando o mes ainda esta correndo.
 */
export function preencherFluxoDiario(mes: string, pontos: PontoFluxo[], ateDia?: number): PontoFluxo[] {
  const [ano, m] = mes.split("-").map(Number);
  const diasNoMes = new Date(Date.UTC(ano, m, 0)).getUTCDate();
  const ultimo = Math.max(0, Math.min(diasNoMes, ateDia ?? diasNoMes));
  const porData = new Map(pontos.map((p) => [p.date, p]));
  const saida: PontoFluxo[] = [];
  let acumulado = 0;
  for (let dia = 1; dia <= ultimo; dia++) {
    const date = `${mes}-${String(dia).padStart(2, "0")}`;
    const p = porData.get(date);
    if (p) acumulado = p.acumulado;
    saida.push({ date, entradas: p?.entradas ?? 0, saidas: p?.saidas ?? 0, acumulado });
  }
  return saida;
}
