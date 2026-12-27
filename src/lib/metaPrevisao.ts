// Previsao de meta (UX-13): a tela mostrava quanto falta, mas nao
// QUANDO chega. Com o valor guardado por mes (campo "Guardar por mes"
// da meta; sem ele, o aporte do mes atual), da para dizer o ritmo e
// avisar quando o prazo escolhido nao fecha nesse ritmo.

export type PrevisaoMeta = {
  /** Meses ate completar, arredondado para cima. */
  meses: number;
  /** Meses do mes atual ate o mes do prazo; null sem prazo. */
  mesesAtePrazo: number | null;
  /** false quando o ritmo nao alcanca o prazo; null sem prazo. */
  alcancaNoPrazo: boolean | null;
  /** Quanto faltaria na data do prazo, seguindo o ritmo (0 se alcanca). */
  faltaNoPrazo: number;
};

/** Ritmo mensal da meta: o planejado; sem planejado, o aporte deste mes. */
export function ritmoMensalMeta(
  planejadoPorMes: number,
  aporteDesteMes: number,
): number {
  if (planejadoPorMes > 0) return planejadoPorMes;
  if (aporteDesteMes > 0) return aporteDesteMes;
  return 0;
}

function mesesEntre(anoMesA: string, anoMesB: string): number {
  const [aA, mA] = anoMesA.split("-").map(Number);
  const [aB, mB] = anoMesB.split("-").map(Number);
  return (aB - aA) * 12 + (mB - mA);
}

export function previsaoMeta({
  restante,
  ritmoMensal,
  prazo,
  hoje,
}: {
  restante: number;
  ritmoMensal: number;
  /** "YYYY-MM-DD" ou null. */
  prazo: string | null;
  /** "YYYY-MM-DD" de hoje (SP). */
  hoje: string;
}): PrevisaoMeta | null {
  if (restante <= 0 || ritmoMensal <= 0) return null;
  const meses = Math.ceil(restante / ritmoMensal);
  const mesesAtePrazo = prazo ? Math.max(0, mesesEntre(hoje.slice(0, 7), prazo.slice(0, 7))) : null;
  const alcancaNoPrazo = mesesAtePrazo == null ? null : meses <= mesesAtePrazo;
  const faltaNoPrazo =
    mesesAtePrazo == null ? 0 : Math.max(0, restante - ritmoMensal * mesesAtePrazo);
  return { meses, mesesAtePrazo, alcancaNoPrazo, faltaNoPrazo };
}

/** Frase principal da previsao, pronta para a tela. */
export function frasePrevisaoMeta(p: PrevisaoMeta, ritmoMensal: number): string {
  const ritmo = ritmoMensal.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
  return p.meses <= 1
    ? `No ritmo de ${ritmo} por mês, você chega no mês que vem.`
    : `No ritmo de ${ritmo} por mês, você chega em ${p.meses} meses.`;
}
