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
// "Pode gastar por dia" reparte a sobra pelos dias ate o PROXIMO
// RECEBIMENTO (proxima receita fixa cadastrada); sem receita fixa futura
// conhecida, reparte pelos dias que faltam no mes (decisao BUG-09,
// 2026-12-27: dividir ate o fim do mes com salario recem-recebido
// inflava o valor/dia, porque a sobra precisa durar ate o proximo
// salario, nao ate o dia 31).
//
// BUG-09, decisao do Cleyton (2026-12-27, ajustes 2): a BASE do "pode
// gastar por dia" e' SO o saldo disponivel atual - dinheiro que ja
// esta na conta (recebido/confirmado) menos o que ja tem destino.
// Recebimento futuro NAO confirmado ("recebi" nao marcado) NAO entra
// na base: nada de contar com dinheiro que ainda nao chegou. A data
// do proximo recebimento serve apenas como HORIZONTE (quantos dias a
// sobra precisa durar), nunca como valor somado. E se o recebimento
// ja foi confirmado, ele ja esta dentro do saldo das contas - somar
// de novo seria contar duas vezes.

/**
 * Liquido projetado de um mes: receita fixa - contas fixas - parcelas.
 * FUNCAO UNICA (BUG-01): a projecao de "A pagar > Proximos 12 meses" e a
 * do Dashboard chamam esta mesma conta - quando cada tela somava do seu
 * jeito, uma mostrava +R$ 1.131,97 verde e a outra -R$ 1.131,97 para o
 * mesmo mes sem receita. Sem receita fixa, o liquido e' NEGATIVO.
 * Tudo em centavos inteiros.
 */
export function liquidoProjecaoCents(
  receitaFixaCents: number,
  contasFixasCents: number,
  parcelasCents: number
): number {
  return (
    Math.trunc(receitaFixaCents) -
    Math.trunc(contasFixasCents) -
    Math.trunc(parcelasCents)
  );
}

/**
 * NOVO-12 (decisao do Cleyton, 2026-12-27): quem decide se uma conta
 * entra no saldo disponivel e' a pessoa, conta a conta - vale e
 * poupanca NAO sao removidos automaticamente. A flag
 * `entra_no_disponivel` (migration 0050) nasce LIGADA (true), que e' o
 * comportamento que sempre existiu: nenhuma conta sai do calculo sem
 * a pessoa desligar. Ausente/null (linha antiga, backup velho) tambem
 * conta como ligada, pelo mesmo motivo.
 */
export type ContaParaDisponivel = {
  saldoCents: number;
  /** Tipo da conta (accounts.type). CARTAO nao guarda dinheiro: nunca entra. */
  tipo?: string | null;
  entraNoDisponivel?: boolean | null;
};

export function contaEntraNoDisponivel(c: ContaParaDisponivel): boolean {
  if (c.tipo === "CARTAO") return false;
  return c.entraNoDisponivel !== false;
}

/**
 * Soma, em centavos, os saldos das contas que entram no saldo
 * disponivel (a base do "posso gastar?"). Conta desligada pela pessoa
 * fica fora; conta ligada (ou sem a flag) entra. E' esta soma - menos
 * pendentes e faturas, em calcularSaldoComprometido - que vira o
 * saldo disponivel, inclusive para o "pode gastar por dia" (BUG-09).
 */
export function somarSaldoNoDisponivelCents(contas: ContaParaDisponivel[]): number {
  let total = 0;
  for (const c of contas ?? []) {
    if (contaEntraNoDisponivel(c)) total += Math.trunc(c.saldoCents);
  }
  return total;
}

export type EntradaSaldo = {  /** Soma dos saldos das contas que guardam dinheiro (sem cartoes). */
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
  /**
   * Data ('YYYY-MM-DD') da proxima receita fixa (salario etc.), estritamente
   * depois de hoje. Presente e futura, o "pode gastar por dia" divide a sobra
   * pelos dias ate ela (BUG-09); ausente/passada, cai no fim do mes.
   * SO HORIZONTE: o VALOR dessa receita nao entra na base - enquanto
   * nao for confirmada ("recebi"), ela nao e' dinheiro na conta
   * (decisao do Cleyton, 2026-12-27). Confirmada, ja esta no saldo.
   */
  proximaReceitaEm?: string | null;
};

export type SaldoComprometido = {
  saldoContasCents: number;
  pendentesCents: number;
  faturasFechadasCents: number;
  faturaAbertaCents: number;
  /** O que sobra depois de reservar tudo: a resposta do "posso gastar?". */
  disponivelCents: number;
  /** Dias do periodo de divisao, contando hoje (minimo 1). */
  diasRestantes: number;
  /** Base do "pode gastar por dia": proximo recebimento ou fim do mes. */
  basePodeGastar: "proximo_recebimento" | "fim_do_mes";
  /** Data do proximo recebimento quando basePodeGastar usa ele. */
  proximaReceitaEm: string | null;
  /** Sobra repartida pelos dias restantes; 0 quando nao sobra nada. */
  podeGastarPorDiaCents: number;
  /** Quanto ja esta comprometido do saldo (0-100+), para a barra. */
  comprometidoPct: number;
};

function diasNoMesDe(hoje: string): number {
  const [ano, mes] = hoje.slice(0, 7).split("-").map(Number);
  return new Date(ano, mes, 0).getDate();
}

/**
 * BUG-09 (decisao do Cleyton, 2026-12-27): "pode gastar por dia" =
 * saldo disponivel atual / dias do horizonte. A assinatura e' a
 * garantia: so entram o disponivel (dinheiro ja na conta, confirmado)
 * e os dias - NAO existe parametro para receita futura nao confirmada
 * somar na base. Sem sobra, o valor e' zero (nunca negativo).
 */
export function podeGastarPorDiaCents(disponivelCents: number, diasRestantes: number): number {
  if (disponivelCents <= 0) return 0;
  return Math.floor(disponivelCents / Math.max(1, Math.trunc(diasRestantes)));
}

export function calcularSaldoComprometido(e: EntradaSaldo): SaldoComprometido {
  const disponivelCents =
    e.saldoContasCents - e.pendentesCents - e.faturasFechadasCents - e.faturaAbertaCents;

  const diaHoje = Number(e.hoje.slice(8, 10)) || 1;
  const diasAteFimDoMes = Math.max(1, diasNoMesDe(e.hoje) - diaHoje + 1);

  // BUG-09: havendo proxima receita fixa DEPOIS de hoje, a sobra precisa
  // durar ate ela - os dias sao de hoje (inclusive) ate a vespera do
  // recebimento. Receita de hoje ou do passado nao encurta o periodo:
  // o dinheiro dela ja esta (ou deveria estar) no saldo.
  const proximaReceitaEm =
    e.proximaReceitaEm && e.proximaReceitaEm > e.hoje ? e.proximaReceitaEm : null;
  const diasAteReceita = proximaReceitaEm
    ? Math.round(
        (new Date(`${proximaReceitaEm}T12:00:00Z`).getTime() -
          new Date(`${e.hoje}T12:00:00Z`).getTime()) /
          86_400_000
      )
    : null;
  const basePodeGastar: SaldoComprometido["basePodeGastar"] =
    diasAteReceita != null && diasAteReceita >= 1 ? "proximo_recebimento" : "fim_do_mes";
  const diasRestantes =
    basePodeGastar === "proximo_recebimento" ? Math.max(1, diasAteReceita!) : diasAteFimDoMes;

  // Nao sobrou nada: "pode gastar por dia" e' zero, nao um numero
  // negativo disfarcado de permissao. O disponivel negativo continua
  // visivel na conta - e' ele que avisa que falta dinheiro.
  const podeGastarPorDia = podeGastarPorDiaCents(disponivelCents, diasRestantes);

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
    basePodeGastar,
    proximaReceitaEm: basePodeGastar === "proximo_recebimento" ? proximaReceitaEm : null,
    podeGastarPorDiaCents: podeGastarPorDia,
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
