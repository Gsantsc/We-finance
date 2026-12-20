// Regras puras da Versao 1.4.0: saldo comprometido ("quanto sobra de
// verdade") e projecao simples. Sem I/O - as mesmas funcoes rodam na
// tela e no servidor, para o numero mostrado nunca divergir da conta.
//
// A pergunta que esta conta responde e' "posso gastar?". Saldo em conta
// sozinho mente: parte dele ja tem destino (conta que vence, fatura que
// fechou, compras do cartao que ainda vao fechar). A formula, na mesma
// linguagem da tela:
//
//   sobra de verdade = saldo nas contas
//                    − contas e parcelas a pagar ate o fim do mes
//                    − faturas fechadas ainda nao pagas
//                    − fatura aberta (reserva: ja foi comprado, so nao
//                      fechou ainda)
//
// "Pode gastar por dia" reparte a sobra pelos dias que faltam no mes.

export type EntradaSaldo = {
  /** Soma dos saldos das contas que guardam dinheiro (sem cartoes). */
  saldoContasCents: number;
  /**
   * Compromissos ainda nao pagos com vencimento ate o fim do mes
   * corrente, SEM contar o que ja saiu do saldo (gasto avulso ja
   * debitado nao entra aqui - senao subtrairia duas vezes) e sem as
   * compras de cartao com fatura configurada (elas entram pelas
   * faturas, abaixo).
   */
  pendentesCents: number;
  /** Faturas ja fechadas (ou vencidas) ainda nao pagas, somadas. */
  faturasFechadasCents: number;
  /** Fatura aberta de cada cartao: reserva do que ja foi comprado. */
  faturaAbertaCents: number;
  /** Hoje em 'YYYY-MM-DD' (fuso de Sao Paulo, vindo de quem chama). */
  hoje: string;
};

export type SaldoComprometido = {
  saldoContasCents: number;
  pendentesCents: number;
  faturasFechadasCents: number;
  faturaAbertaCents: number;
  /** O que sobra depois de reservar tudo: a resposta do "posso gastar?". */
  disponivelCents: number;
  /** Dias que faltam no mes, contando hoje (minimo 1). */
  diasRestantes: number;
  /** Sobra repartida pelos dias restantes; 0 quando nao sobra nada. */
  podeGastarPorDiaCents: number;
  /** Quanto ja esta comprometido do saldo (0-100+), para a barra. */
  comprometidoPct: number;
};

function diasNoMesDe(hoje: string): number {
  const [ano, mes] = hoje.slice(0, 7).split("-").map(Number);
  return new Date(ano, mes, 0).getDate();
}

export function calcularSaldoComprometido(e: EntradaSaldo): SaldoComprometido {
  const disponivelCents =
    e.saldoContasCents - e.pendentesCents - e.faturasFechadasCents - e.faturaAbertaCents;

  const diaHoje = Number(e.hoje.slice(8, 10)) || 1;
  const diasRestantes = Math.max(1, diasNoMesDe(e.hoje) - diaHoje + 1);

  // Nao sobrou nada: "pode gastar por dia" e' zero, nao um numero
  // negativo disfarcado de permissao. O disponivel negativo continua
  // visivel na conta - e' ele que avisa que falta dinheiro.
  const podeGastarPorDiaCents =
    disponivelCents <= 0 ? 0 : Math.floor(disponivelCents / diasRestantes);

  const comprometidoCents = e.pendentesCents + e.faturasFechadasCents + e.faturaAbertaCents;
  const comprometidoPct =
    e.saldoContasCents <= 0
      ? comprometidoCents > 0
        ? 100
        : 0
      : Math.round((comprometidoCents / e.saldoContasCents) * 100);

  return {
    saldoContasCents: e.saldoContasCents,
    pendentesCents: e.pendentesCents,
    faturasFechadasCents: e.faturasFechadasCents,
    faturaAbertaCents: e.faturaAbertaCents,
    disponivelCents,
    diasRestantes,
    podeGastarPorDiaCents,
    comprometidoPct,
  };
}

// Em qual balde uma fatura entra no saldo comprometido?
//
// O criterio e' a data de fechamento, nao o rotulo de status: uma
// fatura "parcial" pode estar aberta (pagou um pedaco antes de fechar)
// ou fechada. Fechou = ja virou conta a pagar de verdade; nao fechou =
// reserva. Fatura futura (parcelas que ainda vem) nao entra em nenhum
// dos dois - ela aparece na projecao, nao no saldo de hoje.
export function baldeDaFatura(
  fatura: { fechamento: string; restanteCents: number; status: string },
  hoje: string
): "fechada" | "aberta" | null {
  if (fatura.restanteCents <= 0) return null;
  if (fatura.status === "futura") return null;
  return hoje > fatura.fechamento ? "fechada" : "aberta";
}

// Projecao simples dos proximos meses: so compromissos JA conhecidos
// (contas fixas e parcelas lancadas). Nenhuma receita e' inventada - a
// linha mostra "se nada mais entrar, e' assim que o saldo anda".
export type MesProjetado = {
  month: string;
  /** Contas fixas + parcelas ja lancadas daquele mes. */
  comprometidoCents: number;
  /** Receita recorrente cadastrada e ativa naquele mes (conhecida). */
  receitaConhecidaCents: number;
  /** Sobra de hoje mais receitas conhecidas menos compromissos acumulados. */
  saldoProjetadoCents: number;
};

export function projetarSaldo(
  disponivelHojeCents: number,
  meses: { month: string; comprometidoCents: number; receitaConhecidaCents?: number }[]
): MesProjetado[] {
  let acumulado = 0;
  return meses.map((m) => {
    const receita = m.receitaConhecidaCents ?? 0;
    acumulado += m.comprometidoCents - receita;
    return {
      month: m.month,
      comprometidoCents: m.comprometidoCents,
      receitaConhecidaCents: receita,
      saldoProjetadoCents: disponivelHojeCents - acumulado,
    };
  });
}
