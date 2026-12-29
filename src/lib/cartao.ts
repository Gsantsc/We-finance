// Regras puras da Versao 1.2.0: fatura de cartao de credito.
// Sem I/O - as mesmas funcoes rodam na tela (previa) e no servidor,
// para a fatura mostrada nunca divergir da fatura cobrada.
//
// Vocabulario (o mesmo da tela, em linguagem simples):
// - FECHAMENTO: dia em que a fatura "fecha" e para de receber compras.
// - VENCIMENTO: dia em que a fatura fechada vence (dia de pagar).
// - FATURA ABERTA: a que esta recebendo compras agora (ainda nao fechou).
// - FATURA FECHADA: ja fechou e aguarda pagamento.
// - FATURA FUTURA: parcelas que ainda vao cair em faturas seguintes.
// - LIMITE DISPONIVEL: limite do cartao menos tudo que ainda falta pagar
//   (faturas fechadas + aberta + futuras). Estorno e pagamento devolvem
//   limite na hora.
//
// A chave de uma fatura e' o MES DO VENCIMENTO ('YYYY-MM'): e' o mes em
// que o dinheiro sai, o mesmo criterio da tela "A pagar".

import { addMonthKey } from "./rules";

export type ConfigCartao = {
  limiteCents: number | null;
  diaFechamento: number; // 1..31
  diaVencimento: number; // 1..31
};

function clampDia(dia: number): number {
  return Math.min(31, Math.max(1, Math.trunc(dia) || 1));
}

// Dia 31 num mes de 30 cai no ultimo dia (mesma regra de vencimentoNoMes).
function dataNoMes(mes: string, dia: number): string {
  const [ano, m] = mes.split("-").map(Number);
  const ultimoDia = new Date(ano, m, 0).getDate();
  const d = Math.min(clampDia(dia), ultimoDia);
  return `${mes}-${String(d).padStart(2, "0")}`;
}

export type FaturaDoLancamento = {
  /** Mes do vencimento ('YYYY-MM') - a chave da fatura. */
  mesFatura: string;
  /** Data em que a fatura fecha ('YYYY-MM-DD'). */
  fechamento: string;
  /** Data em que a fatura vence ('YYYY-MM-DD'). */
  vencimento: string;
};

// Em qual fatura cai um lancamento feito em `data`?
//
// Compra ATÉ o dia de fechamento entra na fatura que fecha neste mes;
// compra DEPOIS do fechamento so entra na fatura seguinte. O vencimento
// e' no mesmo mes do fechamento quando o dia de vencimento e' maior que
// o de fechamento (fecha dia 10, vence dia 17); senao, vence no mes
// seguinte (fecha dia 25, vence dia 5 do mes que vem).
export function faturaDoLancamento(data: string, cfg: ConfigCartao): FaturaDoLancamento {
  const dia = Number(data.slice(8, 10));
  const mesCompra = data.slice(0, 7);
  const fechamentoDia = clampDia(cfg.diaFechamento);
  const mesFechamento = dia < fechamentoDia ? mesCompra : addMonthKey(mesCompra, 1);
  const fechamento = dataNoMes(mesFechamento, fechamentoDia);
  const mesVencimento =
    clampDia(cfg.diaVencimento) > fechamentoDia ? mesFechamento : addMonthKey(mesFechamento, 1);
  const vencimento = dataNoMes(mesVencimento, cfg.diaVencimento);
  return { mesFatura: mesVencimento, fechamento, vencimento };
}

// A fatura que esta recebendo compras hoje (a "aberta").
export function faturaAtual(hoje: string, cfg: ConfigCartao): FaturaDoLancamento {
  return faturaDoLancamento(hoje, cfg);
}

export type LancamentoCartao = {
  id: string;
  descricao: string;
  data: string; // 'YYYY-MM-DD'
  /** Positivo = compra; negativo = estorno (credito). */
  valorCents: number;
  tipo: "compra" | "estorno";
  parcela?: number | null;
  parcelaTotal?: number | null;
  /** Para estorno: id do lancamento original (define a fatura). */
  estornoDeId?: string | null;
  categoriaNome?: string | null;
  categoriaIcone?: string | null;
  /** Item ja quitado (fatura paga na origem): conta como pago da fatura. */
  pago?: boolean;
  /** Compra que ja tem estorno vinculado (varredura pelo estornoDeId
   *  de TODOS os lancamentos do cartao, nao so os desta fatura: o
   *  estorno de hoje pode cair numa fatura diferente da compra). */
  estornado?: boolean;
  /** false = fixa futura que so consome limite quando a fatura abrir. */
  consumirLimite?: boolean;
  /**
   * Legado da primeira importacao do Meu Controle (futuro na importacao
   * ou anterior a trava D0) que a conversao atual exclui e o restore
   * apaga ao reimportar (removerTransacoesMc/reconciliar). Enquanto o
   * restore nao roda, ele continua no total/restante (o saldo tambem
   * inclui), mas NUNCA faz a fatura parecer vencida nem alerta no sino.
   */
  legado?: boolean;
};

export type SinaisLegado = {
  fingerprint?: string | null;
  /** Data em que a linha entrou no clone ('YYYY-MM-DD'). */
  criadoEm?: string | null;
  billId?: string | null;
  /** Competencia da ocorrencia de fixa ('YYYY-MM'). */
  occurrenceMonth?: string | null;
  /** gerar_a_partir_de do molde da fixa ('YYYY-MM'). */
  gerarAPartirDe?: string | null;
  installmentGroupId?: string | null;
  /** Fechamento/vencimento do cartao: definem a fatura aberta na importacao. */
  diaFechamento?: number | null;
  diaVencimento?: number | null;
};

/**
 * A linha e' legado importado futuro/pre-D0? Mesmo criterio da limpeza
 * do restore, so com os sinais que a leitura tem:
 * - importada do Meu Controle (fingerprint mc-lanc-*) anterior a trava
 *   D0, ou com data posterior ao dia em que entrou (era futura na
 *   importacao) sem ser parcela de cartao ja assumida (grupo/parcela,
 *   que a conversao mantem futura de proposito);
 * - ocorrencia de fixa anterior ao mes em que o molde comeca a gerar
 *   (gerada/importada antes da trava; geracao legitima nunca faz isso).
 * Lancamento manual e parcela futura nunca sao legado. Item futuro da
 * fatura que estava ABERTA no dia da importacao tambem nao: a conversao
 * preserva esse item de proposito (sem ele a fatura aberta zerava), e
 * chama-lo de legado zerava o restanteReal e suprimia vencida/sino
 * depois do fechamento.
 */
export function ehLegadoImportado(
  l: { data: string; parcelaTotal?: number | null } & SinaisLegado,
  d0: string | null
): boolean {
  const mesOcorrencia = l.occurrenceMonth ?? l.data.slice(0, 7);
  if (l.billId && l.gerarAPartirDe && mesOcorrencia < l.gerarAPartirDe) return true;
  if (!l.fingerprint?.startsWith("mc-lanc-")) return false;
  if (d0 && l.data.slice(0, 7) < d0) return true;
  const parcelaAssumida = !!l.installmentGroupId || (l.parcelaTotal ?? 0) > 1;
  if (!l.criadoEm || l.data <= l.criadoEm || parcelaAssumida) return false;
  if (l.diaFechamento != null && l.diaVencimento != null) {
    const cfg = { limiteCents: null, diaFechamento: l.diaFechamento, diaVencimento: l.diaVencimento };
    if (faturaDoLancamento(l.data, cfg).mesFatura === faturaAtual(l.criadoEm, cfg).mesFatura) {
      return false; // item preservado da fatura aberta na importacao
    }
  }
  return true;
}

export type PagamentoFatura = {
  mesFatura: string;
  valorCents: number;
  data: string;
};

export type StatusFatura = "aberta" | "fechada" | "parcial" | "paga" | "vencida" | "futura";

export type Fatura = {
  mesFatura: string;
  fechamento: string;
  vencimento: string;
  /** Compras menos estornos da fatura (pode ser negativo = credito). */
  totalCents: number;
  /** Quanto ja foi pago (pagamentos + credito vindo de faturas anteriores). */
  pagoCents: number;
  /** Quanto ainda falta pagar (inclui legado, igual ao saldo). */
  restanteCents: number;
  /** Parte do total que e' legado importado aguardando limpeza do restore. */
  legadoCents: number;
  /**
   * Quanto falta pagar sem contar o legado: e' este numero que decide
   * "vencida" e o alerta do sino. Sem legado, igual a restanteCents.
   */
  restanteRealCents: number;
  status: StatusFatura;
  itens: LancamentoCartao[];
};

// Monta as faturas do cartao a partir dos lancamentos e pagamentos.
//
// Estorno entra na fatura da PROPRIA data, nas regras normais de
// fechamento (regra do estorno em 1 toque, igual ao Meu Controle
// Financeiro): ele abate o total da fatura em que caiu e, se ela
// fechar negativa, o credito abate as faturas seguintes - igual ao
// banco: o dinheiro volta como saldo a favor, nunca como receita.
export function montarFaturas(
  lancamentos: LancamentoCartao[],
  pagamentos: PagamentoFatura[],
  cfg: ConfigCartao,
  hoje: string
): Fatura[] {
  const grupos = new Map<string, { info: FaturaDoLancamento; itens: LancamentoCartao[] }>();

  for (const l of lancamentos) {
    // Cada lancamento - compra ou estorno - cai na fatura da propria
    // data, pelas regras normais de fechamento.
    const info = faturaDoLancamento(l.data, cfg);
    const grupo = grupos.get(info.mesFatura) ?? { info, itens: [] };
    grupo.itens.push(l);
    grupos.set(info.mesFatura, grupo);
  }

  const pagoPorFatura = new Map<string, number>();
  for (const p of pagamentos) {
    pagoPorFatura.set(p.mesFatura, (pagoPorFatura.get(p.mesFatura) ?? 0) + p.valorCents);
  }

  const atual = faturaAtual(hoje, cfg);
  const meses = [...grupos.keys()].sort();

  let credito = 0; // sobra de estorno/pagamento que abate a proxima fatura
  const faturas: Fatura[] = [];
  for (const mes of meses) {
    const { info, itens } = grupos.get(mes)!;
    itens.sort((a, b) => a.data.localeCompare(b.data) || a.id.localeCompare(b.id));
    const totalCents = itens.reduce((s, i) => s + i.valorCents, 0);
    // Itens pagos (fatura quitada) + pagamentos parciais registrados.
    const pagoDireto = (pagoPorFatura.get(mes) ?? 0) + itens.filter((i) => i.pago).reduce((s2, i) => s2 + i.valorCents, 0);
    const disponivel = credito + pagoDireto;
    let restanteCents = totalCents - disponivel;
    let pagoCents = disponivel;
    if (restanteCents < 0) {
      credito = -restanteCents;
      pagoCents = totalCents > 0 ? totalCents : disponivel;
      restanteCents = 0;
    } else {
      credito = 0;
    }

    // Legado importado (futuro/pre-D0) nao vira "vencida": o restante
    // real tira o legado do total antes de descontar o que ja foi pago.
    const legadoCents = itens.filter((i) => i.legado).reduce((s, i) => s + i.valorCents, 0);
    const restanteRealCents = Math.max(
      0,
      Math.min(restanteCents, totalCents - legadoCents - disponivel)
    );

    let status: StatusFatura;
    if (restanteCents === 0) {
      status = "paga";
    } else if (info.vencimento < hoje) {
      // So o restante real vencido chama de vencida/parcial; fatura que
      // so deve legado fica "fechada" (a conferir), nunca vencida.
      status = restanteRealCents === 0 ? "fechada" : pagoCents > 0 ? "parcial" : "vencida";
    } else if (hoje > info.fechamento) {
      status = pagoCents > 0 && restanteRealCents > 0 ? "parcial" : "fechada";
    } else if (mes === atual.mesFatura) {
      // Fatura atual ainda recebendo compras e' ABERTA mesmo com item
      // ja pago/adiantado dentro dela; "parcial" zerava a fatura aberta
      // na tela (faturaAberta so encontra status aberta).
      status = "aberta";
    } else {
      status = "futura";
    }

    faturas.push({
      mesFatura: mes,
      fechamento: info.fechamento,
      vencimento: info.vencimento,
      totalCents,
      pagoCents,
      restanteCents,
      legadoCents,
      restanteRealCents,
      status,
      itens,
    });
  }
  return faturas;
}

export type ResumoCartao = {
  /** Tudo que ainda falta pagar (todas as faturas). */
  devidoCents: number;
  /** Limite menos o devido; null quando o cartao nao tem limite cadastrado. */
  limiteDisponivelCents: number | null;
  /** Percentual do limite em uso (0-100+), null sem limite. */
  usoLimitePct: number | null;
  /** A fatura aberta (recebendo compras), se houver. */
  faturaAberta: Fatura | null;
  /** A fatura fechada/vencida mais antiga aguardando pagamento. */
  faturaAPagar: Fatura | null;
  /**
   * Soma das faturas que ainda vem: a PROXIMA (a em aberto atual)
   * mais as futuras (parcelas que ainda vem) - NOVO-16. Antes somava
   * so' as futuras e o total ficava R$ 0,00 para quem so' tinha a
   * fatura atual em aberto.
   */
  futurasCents: number;
};

export function resumirCartao(faturas: Fatura[], cfg: ConfigCartao, hoje?: string): ResumoCartao {
  const devidoCents = faturas.reduce((s, f) => s + f.restanteCents, 0);
  // Limite usado (regra Meu Controle): item nao pago que consome limite,
  // ou cuja fatura ja e' a atual/anterior; fixa futura com
  // consumirLimite=false so entra quando a fatura dela abrir.
  const mesAtual = hoje ? faturaAtual(hoje, cfg).mesFatura : null;
  let usadoCents = 0;
  for (const f of faturas) {
    if (f.restanteCents <= 0) continue;
    const itensQueConsomem = f.itens
      .filter((i) => !i.pago && (i.consumirLimite !== false || (mesAtual != null && f.mesFatura <= mesAtual)))
      .reduce((s2, i) => s2 + i.valorCents, 0);
    usadoCents += Math.max(0, Math.min(f.restanteCents, itensQueConsomem));
  }
  const limiteDisponivelCents = cfg.limiteCents == null ? null : cfg.limiteCents - usadoCents;
  const usoLimitePct =
    cfg.limiteCents == null || cfg.limiteCents <= 0
      ? null
      : Math.round((usadoCents / cfg.limiteCents) * 100);
  const faturaAberta = faturas.find((f) => f.status === "aberta") ?? null;
  // Fatura que so deve legado nao e' "a pagar agora" (some no restore).
  const faturaAPagar =
    faturas.find(
      (f) => f.restanteRealCents > 0 && ["vencida", "fechada", "parcial"].includes(f.status)
    ) ?? null;
  // NOVO-16: "Futuras" = a proxima fatura (a em aberto atual) + as
  // futuras. So' as seguintes dava R$ 0,00 quando nao ha parcelamento
  // alem da fatura atual.
  const futurasCents = faturas
    .filter((f) => f.status === "futura" || f.status === "aberta")
    .reduce((s, f) => s + f.restanteCents, 0);
  return { devidoCents, limiteDisponivelCents, usoLimitePct, faturaAberta, faturaAPagar, futurasCents };
}

/**
 * NOVO-11: aviso de compra acima do limite, ANTES de lancar.
 * A compra (no parcelado, o VALOR TOTAL dela - e' ele que o limite
 * enxerga) passa do limite disponivel do cartao? Devolve os numeros
 * para a tela montar o aviso; null = sem aviso (sem limite
 * cadastrado, sem disponivel calculado ou compra dentro do limite).
 * Avisar e' tudo que acontece - lancar continua permitido.
 */
export function alertaLimiteCartao(p: {
  limiteDisponivelCents: number | null | undefined;
  valorCompraCents: number;
}): { disponivelCents: number; valorCompraCents: number; excessoCents: number } | null {
  if (p.limiteDisponivelCents == null) return null;
  if (!(p.valorCompraCents > 0)) return null;
  if (p.valorCompraCents <= p.limiteDisponivelCents) return null;
  return {
    disponivelCents: p.limiteDisponivelCents,
    valorCompraCents: p.valorCompraCents,
    excessoCents: p.valorCompraCents - p.limiteDisponivelCents,
  };
}

// Previa de parcelamento no cartao: em qual fatura cai a 1a parcela e
// quanto vai cada uma. E' o que a tela mostra ANTES de salvar.
export function previaParcelasCartao(
  dataCompra: string,
  parcelasCents: number[],
  cfg: ConfigCartao
): { mesPrimeiraFatura: string; vencimentoPrimeira: string; mesesFaturas: string[] } {
  const mesesFaturas = parcelasCents.map((_, i) => {
    // A parcela i e' lancada i meses depois da compra (competencia mensal).
    const [ano, mes] = dataCompra.slice(0, 7).split("-").map(Number);
    const totalMeses = ano * 12 + (mes - 1) + i;
    const anoI = Math.floor(totalMeses / 12);
    const mesI = (totalMeses % 12) + 1;
    const dia = Math.min(Number(dataCompra.slice(8, 10)), new Date(anoI, mesI, 0).getDate());
    const dataParcela = `${anoI}-${String(mesI).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
    return faturaDoLancamento(dataParcela, cfg).mesFatura;
  });
  const primeira = faturaDoLancamento(dataCompra, cfg);
  return {
    mesPrimeiraFatura: mesesFaturas[0] ?? primeira.mesFatura,
    vencimentoPrimeira: primeira.vencimento,
    mesesFaturas,
  };
}

// Quanto de estorno ainda cabe numa compra: o total menos os estornos
// ja lancados. Estorno nunca passa do valor da compra.
export function estornoMaximoCents(valorOriginalCents: number, estornosCents: number[]): number {
  const jaEstornado = estornosCents.reduce((s, x) => s + Math.abs(x), 0);
  return Math.max(0, Math.abs(valorOriginalCents) - jaEstornado);
}
