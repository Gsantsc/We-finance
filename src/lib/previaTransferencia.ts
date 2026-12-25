// Prévia dos saldos de uma transferência, em centavos exatos.
// Nova: origem perde o valor, destino ganha. Edição: os saldos atuais
// JÁ incluem a transferência antiga, então só a diferença mexe.
export type PreviaSaldos = {
  origemAtualCents: number;
  origemFicaraCents: number;
  destinoAtualCents: number;
  destinoFicaraCents: number;
  insuficiente: boolean;
  faltaCents: number;
};

export function previaSaldosTransferencia(args: {
  saldoOrigem: number;
  saldoDestino: number;
  valor: number;
  valorAnterior?: number | null;
}): PreviaSaldos {
  const origemAtualCents = Math.round(args.saldoOrigem * 100);
  const destinoAtualCents = Math.round(args.saldoDestino * 100);
  const deltaCents =
    Math.round(Math.max(0, args.valor) * 100) -
    Math.round(Math.max(0, args.valorAnterior ?? 0) * 100);
  const origemFicaraCents = origemAtualCents - deltaCents;
  const destinoFicaraCents = destinoAtualCents + deltaCents;
  return {
    origemAtualCents,
    origemFicaraCents,
    destinoAtualCents,
    destinoFicaraCents,
    insuficiente: origemFicaraCents < 0,
    faltaCents: Math.max(0, -origemFicaraCents),
  };
}
