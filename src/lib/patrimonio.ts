// Patrimônio líquido: a fórmula, escrita uma vez e testada.
//
// ---------------------------------------------------------------------------
//   PATRIMÔNIO LÍQUIDO = ATIVOS − PASSIVOS
//
//   ATIVOS   = saldos positivos das contas (corrente, poupança, dinheiro, vales)
//            + saldos positivos das contas de investimento
//            + valor atual dos bens (apartamento, carro e afins)
//
//   PASSIVOS = saldos NEGATIVOS de conta (fatura de cartão, cheque especial)
//            + saldo devedor dos parcelamentos
//            + contas fixas do mês ainda em aberto
//            + saldo devedor dos bens (financiamento do apartamento/carro)
// ---------------------------------------------------------------------------
//
// Duas regras que o calculo antigo errava:
//
// 1. SALDO DEVEDOR = parcela x parcelas que AINDA NAO VENCERAM, mais a
//    parcela do mes corrente ainda nao paga.
//    Nao e' o valor original do emprestimo (ignora tudo que ja foi amortizado)
//    e nao e' o total de parcelas (a que ja venceu e foi paga nao e' mais
//    compromisso). A parcela do mes corrente nao paga e' divida de verdade:
//    ela esta dentro da fatura aberta (cartao) ou vencendo agora (conta), e
//    o saldo das contas nao a enxerga - sem ela o patrimonio fica otimista.
//
// 2. Conta com saldo NEGATIVO e' passivo, nao ativo negativo. Somar tudo num
//    balde so dava o mesmo total liquido, mas escondia o tamanho da divida: uma
//    pessoa com 10.000 na conta e 9.000 de fatura nao tem "1.000 de patrimonio"
//    e pronto - ela tem 10.000 de ativo e 9.000 de passivo, e isso muda a
//    leitura. Por isso o breakdown separa os dois lados.
//
// TUDO EM CENTAVOS INTEIROS. Nenhuma etapa passa por float: 0.1 + 0.2 nao e'
// 0.3, e num saldo de patrimonio esse erro se acumula a cada conta somada.

/** Conta de investimento entra num grupo proprio no detalhamento. */
export const TIPO_INVESTIMENTO = "INVESTIMENTO";

export type ContaSaldo = {
  id: string;
  nome: string;
  tipo: string;
  saldoCents: number;
};

export type ParcelamentoAberto = {
  groupId: string;
  descricao: string;
  /** Valor de referencia da parcela — usado só no rótulo. */
  parcelaCents: number;
  parcelasRestantes: number;
  /**
   * SOMA das parcelas que ainda nao venceram.
   *
   * Vem somado, nao multiplicado: numa compra dividida com resto na ultima
   * parcela (33,33 / 33,33 / 33,34) o produto parcela x quantidade erraria por
   * centavos, e centavo errado em divida vira desconfianca no numero inteiro.
   */
  saldoDevedorCents: number;
};

export type ContaFixaAberta = {
  id: string;
  nome: string;
  valorCents: number;
};

export type BemPatrimonio = {
  id: string;
  nome: string;
  /** IMOVEL | VEICULO | OUTRO - so para o rotulo do detalhamento. */
  tipo: string;
  valorCents: number;
  /**
   * O que ainda falta pagar do financiamento. null/0 = bem quitado.
   * E' ESTE numero que entra como passivo - a parcela mensal continua
   * despesa do mes e nao soma de novo aqui (sem dupla contagem).
   */
  saldoDevedorCents?: number | null;
};

export type EntradaPatrimonio = {
  contas: ContaSaldo[];
  parcelamentos: ParcelamentoAberto[];
  contasFixas: ContaFixaAberta[];
  /** Opcional: casas sem bem cadastrado calculam como sempre. */
  bens?: BemPatrimonio[];
};

const ROTULO_TIPO_BEM: Record<string, string> = {
  IMOVEL: "Imóvel",
  VEICULO: "Veículo",
  OUTRO: "Bem",
};

export type ItemPatrimonio = {
  rotulo: string;
  valorCents: number;
  detalhe?: string;
};

export type PatrimonyBreakdown = {
  ativosCents: number;
  passivosCents: number;
  liquidoCents: number;
  ativos: ItemPatrimonio[];
  passivos: ItemPatrimonio[];
};

export function calculatePatrimony(entrada: EntradaPatrimonio): PatrimonyBreakdown {
  const ativos: ItemPatrimonio[] = [];
  const passivos: ItemPatrimonio[] = [];

  for (const c of entrada.contas) {
    if (c.saldoCents > 0) {
      ativos.push({
        rotulo: c.nome,
        valorCents: c.saldoCents,
        detalhe: c.tipo === TIPO_INVESTIMENTO ? "Investimento" : "Conta",
      });
    } else if (c.saldoCents < 0) {
      // Cartao e cheque especial: o saldo negativo E' a divida.
      passivos.push({
        rotulo: c.nome,
        valorCents: Math.abs(c.saldoCents),
        detalhe: "Saldo negativo",
      });
    }
    // Saldo zero nao entra em lado nenhum - so polui o detalhamento.
  }

  for (const p of entrada.parcelamentos) {
    const restantes = Math.max(0, Math.trunc(p.parcelasRestantes));
    const saldo = Math.max(0, Math.trunc(p.saldoDevedorCents));
    if (restantes === 0 || saldo === 0) continue; // quitado nao e' passivo
    passivos.push({
      rotulo: p.descricao,
      valorCents: saldo,
      // Sem formatar moeda aqui: esta funcao e pura e nao conhece locale.
      // O valor total do item ja aparece formatado ao lado, na UI.
      detalhe: `${restantes} ${restantes === 1 ? "parcela restante" : "parcelas restantes"}`,
    });
  }

  for (const bem of entrada.bens ?? []) {
    const valor = Math.max(0, Math.trunc(bem.valorCents));
    const divida = Math.max(0, Math.trunc(bem.saldoDevedorCents ?? 0));
    if (valor > 0) {
      ativos.push({
        rotulo: bem.nome,
        valorCents: valor,
        detalhe: ROTULO_TIPO_BEM[bem.tipo] ?? "Bem",
      });
    }
    if (divida > 0) {
      passivos.push({
        rotulo: bem.nome,
        valorCents: divida,
        detalhe: "Saldo devedor do bem",
      });
    }
    // Bem de valor zero e sem divida nao polui nenhum dos lados.
  }

  for (const b of entrada.contasFixas) {
    if (b.valorCents <= 0) continue;
    passivos.push({ rotulo: b.nome, valorCents: b.valorCents, detalhe: "Conta fixa em aberto" });
  }

  const ativosCents = ativos.reduce((s, i) => s + i.valorCents, 0);
  const passivosCents = passivos.reduce((s, i) => s + i.valorCents, 0);

  // Do maior para o menor: quem audita quer ver primeiro o que pesa.
  ativos.sort((a, b) => b.valorCents - a.valorCents);
  passivos.sort((a, b) => b.valorCents - a.valorCents);

  return { ativosCents, passivosCents, liquidoCents: ativosCents - passivosCents, ativos, passivos };
}
