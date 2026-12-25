// Contador de parcelas de uma recorrencia com prazo (financiamento,
// emprestimo, assinatura com fim). O numero NAO pode ser "quantas
// ocorrencias foram geradas aqui": quem cadastra no meio do contrato
// (ou importa com D0) so tem as ultimas geradas, mas ja pagou as
// anteriores. Ex.: T-Cross com inicio 2026-03 e fim 2031-02: em
// 2026-12 sao 10 de 60 pagas, mesmo com so 3 ocorrencias no app.
//
// - `parcelasPagasAntes`: pagas antes do mes de `inicio` (cadastro no
//   meio do contrato). Soma no contador E no total; o que falta nao muda.
// - Meses decorridos de `inicio` ate hoje contam, exceto o mes atual
//   ainda nao pago (ele entra no "faltam", nao no "pagas").
// - Ocorrencias pagas registradas no app tambem contam (pre-pagamento),
//   valendo o maior dos dois lados, sem duplicar.

function indiceMes(mes: string): number {
  const [ano, m] = mes.split("-").map(Number);
  return ano * 12 + (m - 1);
}

export function contadorRecorrencia(args: {
  inicio: string | null;
  fim: string | null;
  mesAtual: string;
  pagoEsteMes: boolean;
  parcelasPagasAntes?: number | null;
  ocorrenciasPagas?: number;
}): { pagas: number; total: number | null; faltam: number | null } {
  const antes = Math.max(0, Math.floor(args.parcelasPagasAntes ?? 0));
  const registradas = Math.max(0, Math.floor(args.ocorrenciasPagas ?? 0));
  if (!args.inicio) {
    return { pagas: antes + registradas, total: null, faltam: null };
  }
  const inicio = indiceMes(args.inicio);
  const atual = indiceMes(args.mesAtual);
  const fim = args.fim ? indiceMes(args.fim) : null;
  const total = fim === null ? null : Math.max(0, fim - inicio + 1) + antes;
  // Meses de inicio ate o mes atual (ou ate o fim, se ja encerrou).
  const ultimoDecorrido = fim === null ? atual : Math.min(atual, fim);
  let decorridas = Math.max(0, ultimoDecorrido - inicio + 1);
  // Mes atual ainda nao pago nao entra nas pagas.
  if (atual >= inicio && (fim === null || atual <= fim) && !args.pagoEsteMes && decorridas > 0) {
    decorridas -= 1;
  }
  let pagas = Math.max(antes + decorridas, antes + registradas);
  if (total !== null) pagas = Math.min(pagas, total);
  return { pagas, total, faltam: total === null ? null : Math.max(0, total - pagas) };
}
