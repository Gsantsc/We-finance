// Regras puras da Versao 1.4.0: montagem do extrato para exportar
// (PDF/CSV). Sem I/O - a tela mostra a previa com estas funcoes e o
// servidor gera o arquivo com as mesmas, para o total do PDF conferir
// com o total da tela.
//
// Vocabulario (o mesmo da tela "O que voce quer extratar?"):
// - ESCOPO: o recorte do extrato - geral, uma conta, um cartao, uma
//   fatura especifica ou uma divisao (Casa/Pessoal/PJ).
// - TIPO: receita, gasto, transferencia ou estorno.
// - NATUREZA: de onde o lancamento veio - conta fixa, parcela,
//   avulso, transferencia ou estorno.
// - STATUS: pago ou pendente (mesma leitura da tela A pagar: gasto
//   sem data de pagamento esta pendente; receita, transferencia e
//   estorno ja nascem quitados).
//
// Transferencia e estorno sao NEUTROS nos totais de receita/gasto:
// aparecem no extrato identificados, mas nao inflam nenhum dos dois
// lados - igual ao resumo do mes.
//
// O RESULTADO do periodo segue a fonte unica de resultadoMes.ts
// (NOVO-05): mesma regra do Inicio (v_monthly_overview) e do
// Dashboard - valor liquido da divisao com outra pessoa, estorno
// abatendo a despesa, transferencia e pagamento de fatura fora.

import { resultadoDoMes } from "./resultadoMes";

export type TipoExtrato = "receita" | "gasto" | "transferencia" | "estorno";
export type NaturezaExtrato = "fixa" | "parcela" | "avulso" | "transferencia" | "estorno";
export type StatusExtrato = "pago" | "pendente";
export type EscopoExtrato = "geral" | "conta" | "cartao" | "fatura" | "divisao";

export type ItemExtrato = {
  id: string;
  data: string; // 'YYYY-MM-DD'
  descricao: string;
  tipo: TipoExtrato;
  natureza: NaturezaExtrato;
  status: StatusExtrato;
  /** Valor absoluto em centavos; o sinal sai do tipo/direcao. */
  valorCents: number;
  /** So transferencia: 'saida' | 'entrada' (o lado desta conta). */
  direcao?: "saida" | "entrada" | null;
  contaId: string;
  contaNome: string;
  contaTipo: string;
  divisaoId: string | null;
  divisaoNome: string | null;
  categoriaId: string | null;
  categoriaNome: string | null;
  parcela?: number | null;
  parcelaTotal?: number | null;
  /** Fatura (mes do vencimento) quando o item e' de cartao configurado. */
  mesFatura?: string | null;
  /**
   * Parte do valor dividida com outra pessoa (transaction_splits),
   * em centavos. So' entra no RESULTADO canonico (resultadoMes.ts);
   * os totais de extrato/fatura continuam com o valor cheio do item.
   */
  divisaoCents?: number | null;
  /** So' estorno: ajuste da divisao (estorno_split_adjustments). */
  ajusteDivisaoCents?: number | null;
};

// Sinal do item no saldo do periodo: receita e estorno entram (+),
// gasto sai (−), transferencia depende do lado. O estorno entra como
// credito na conta do cartao, mas continua FORA do total de receitas
// (ver totalizarExtrato) - sinal e total sao perguntas diferentes.
export function sinalDoItem(i: ItemExtrato): 1 | -1 {
  if (i.tipo === "gasto") return -1;
  if (i.tipo === "transferencia") return i.direcao === "saida" ? -1 : 1;
  return 1;
}

export function valorAssinadoCents(i: ItemExtrato): number {
  return sinalDoItem(i) * Math.abs(i.valorCents);
}

export type FiltrosExtrato = {
  escopo: EscopoExtrato;
  contaId?: string | null;
  divisaoId?: string | null;
  mesFatura?: string | null;
  /** Periodo inclusivo 'YYYY-MM-DD'; null = sem limite daquele lado. */
  de?: string | null;
  ate?: string | null;
  tipo?: TipoExtrato | null;
  natureza?: NaturezaExtrato | null;
  status?: StatusExtrato | null;
  categoriaId?: string | null;
  busca?: string | null;
  valorMinCents?: number | null;
  valorMaxCents?: number | null;
};

function semAcento(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

export function aplicarFiltrosExtrato(itens: ItemExtrato[], f: FiltrosExtrato): ItemExtrato[] {
  const busca = f.busca ? semAcento(f.busca) : "";
  return itens.filter((i) => {
    if (f.escopo === "conta" || f.escopo === "cartao") {
      if (i.contaId !== f.contaId) return false;
    }
    if (f.escopo === "fatura") {
      // Fatura COMPLETA, sempre: quem manda e' a fatura. Periodo,
      // busca, categoria, tipo, status e faixa de valor NAO cortam
      // itens dela - senao o PDF sai com total oficial maior que a
      // soma dos itens exibidos (reclamacao real de 2026-12-23).
      return i.contaId === f.contaId && i.mesFatura === f.mesFatura;
    }
    if (f.escopo === "divisao") {
      if (i.divisaoId !== f.divisaoId) return false;
    }
    if (f.de && i.data < f.de) return false;
    if (f.ate && i.data > f.ate) return false;
    if (f.tipo && i.tipo !== f.tipo) return false;
    if (f.natureza && i.natureza !== f.natureza) return false;
    if (f.status && i.status !== f.status) return false;
    if (f.categoriaId && i.categoriaId !== f.categoriaId) return false;
    if (f.valorMinCents != null && Math.abs(i.valorCents) < f.valorMinCents) return false;
    if (f.valorMaxCents != null && Math.abs(i.valorCents) > f.valorMaxCents) return false;
    if (busca) {
      const alvo = semAcento(`${i.descricao} ${i.categoriaNome ?? ""}`);
      if (!alvo.includes(busca)) return false;
    }
    return true;
  });
}

export type TotaisExtrato = {
  receitasCents: number;
  gastosCents: number;
  /** Gastos menos estornos: o gasto liquido do periodo. */
  gastosLiquidosCents: number;
  estornosCents: number;
  /** Transferencias somadas pelo lado (neutras nos totais acima). */
  transferenciasCents: number;
  /** Saldo do periodo: receitas − gastos liquidos (transferencia fora). */
  saldoPeriodoCents: number;
  /**
   * Resultado canonico do periodo (NOVO-05, resultadoMes.ts): a
   * MESMA regra do Inicio e do Dashboard - receitas/despesas pelo
   * valor da casa (liquido da divisao), estorno abatendo a despesa
   * com piso zero, transferencia/ajuste fora. No escopo geral e' ele
   * que a previa/PDF/CSV mostram como resultado do periodo.
   */
  receitasMesCents: number;
  despesasBrutasMesCents: number;
  estornosMesCents: number;
  despesasMesCents: number;
  resultadoMesCents: number;
  quantidade: number;
};

export function totalizarExtrato(itens: ItemExtrato[]): TotaisExtrato {
  let receitas = 0;
  let gastos = 0;
  let estornos = 0;
  // Transferencia tem dois lados no ledger (saida e entrada): somar os
  // dois dobrava o "movimentado". O total e' o de UM lado - no escopo
  // geral os dois lados somam igual; num escopo de conta so um lado
  // existe. max() cobre os dois casos sem dobrar.
  let transferenciasSaida = 0;
  let transferenciasEntrada = 0;
  for (const i of itens) {
    const v = Math.abs(i.valorCents);
    if (i.tipo === "receita") receitas += v;
    else if (i.tipo === "gasto") gastos += v;
    else if (i.tipo === "estorno") estornos += v;
    else if (i.direcao === "entrada") transferenciasEntrada += v;
    else transferenciasSaida += v;
  }
  const transferencias = Math.max(transferenciasSaida, transferenciasEntrada);
  const gastosLiquidos = gastos - estornos;
  // Resultado canonico (NOVO-05): os mesmos itens, lidos pela regra
  // unica de resultadoMes.ts - e' o numero que tem que bater com o
  // Inicio e com o Dashboard para o mesmo mes.
  const canonico = resultadoDoMes(
    itens.map((i) => ({
      type:
        i.tipo === "receita"
          ? "income"
          : i.tipo === "gasto"
            ? "expense"
            : i.tipo === "estorno"
              ? "estorno"
              : "transfer",
      amountCents: i.valorCents,
      divisaoCents: i.divisaoCents ?? 0,
      ajusteDivisaoCents: i.ajusteDivisaoCents ?? 0,
    }))
  );
  return {
    receitasCents: receitas,
    gastosCents: gastos,
    gastosLiquidosCents: gastosLiquidos,
    estornosCents: estornos,
    transferenciasCents: transferencias,
    saldoPeriodoCents: receitas - gastosLiquidos,
    receitasMesCents: canonico.receitasCents,
    despesasBrutasMesCents: canonico.despesasBrutasCents,
    estornosMesCents: canonico.estornosCents,
    despesasMesCents: canonico.despesasCents,
    resultadoMesCents: canonico.resultadoCents,
    quantidade: itens.length,
  };
}

// Atalhos de periodo da tela: Este mes / Mes anterior / Tudo.
export function periodoDoAtalho(
  atalho: "este-mes" | "mes-anterior" | "tudo",
  hoje: string
): { de: string | null; ate: string | null } {
  if (atalho === "tudo") return { de: null, ate: null };
  const mes = hoje.slice(0, 7);
  const [ano, m] = mes.split("-").map(Number);
  const alvo = atalho === "este-mes" ? { ano, m } : m === 1 ? { ano: ano - 1, m: 12 } : { ano, m: m - 1 };
  const mm = String(alvo.m).padStart(2, "0");
  const ultimoDia = new Date(alvo.ano, alvo.m, 0).getDate();
  return {
    de: `${alvo.ano}-${mm}-01`,
    ate: `${alvo.ano}-${mm}-${String(ultimoDia).padStart(2, "0")}`,
  };
}

export const ROTULO_TIPO: Record<TipoExtrato, string> = {
  receita: "Receita",
  gasto: "Gasto",
  transferencia: "Transferência",
  estorno: "Estorno",
};

export const ROTULO_NATUREZA: Record<NaturezaExtrato, string> = {
  fixa: "Conta fixa",
  parcela: "Parcela",
  avulso: "Avulso",
  transferencia: "Transferência",
  estorno: "Estorno",
};

function celulaCsv(texto: string): string {
  return /[";\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}

function valorCsv(cents: number): string {
  // Formato que a planilha em pt-BR entende: 1.234,56 com sinal.
  const sinal = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const inteiro = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sinal}${inteiro},${String(abs % 100).padStart(2, "0")}`;
}

function dataCsv(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
}

// CSV do extrato: uma linha por lancamento + totais no fim. Separador
// ';' e BOM UTF-8 para abrir certo no Excel em portugues.
export function montarCsvExtrato(itens: ItemExtrato[]): string {
  const linhas: string[] = [
    "Data;Descrição;Tipo;Natureza;Status;Categoria;Conta;Divisão;Parcela;Valor (R$)",
  ];
  for (const i of itens) {
    const parcela =
      i.parcela != null && i.parcelaTotal != null ? `${i.parcela}/${i.parcelaTotal}` : "";
    linhas.push(
      [
        dataCsv(i.data),
        celulaCsv(i.descricao),
        ROTULO_TIPO[i.tipo],
        ROTULO_NATUREZA[i.natureza],
        i.status === "pago" ? "Pago" : "Pendente",
        celulaCsv(i.categoriaNome ?? ""),
        celulaCsv(i.contaNome),
        celulaCsv(i.divisaoNome ?? ""),
        parcela,
        valorCsv(valorAssinadoCents(i)),
      ].join(";")
    );
  }
  const t = totalizarExtrato(itens);
  linhas.push("");
  linhas.push(`Total de receitas;;;;;;;${""};${valorCsv(t.receitasCents)}`);
  linhas.push(`Total de gastos;;;;;;;${""};${valorCsv(-t.gastosCents)}`);
  if (t.estornosCents > 0) {
    linhas.push(`Estornos (abatem os gastos);;;;;;;${""};${valorCsv(t.estornosCents)}`);
    linhas.push(`Gastos líquidos;;;;;;;${""};${valorCsv(-t.gastosLiquidosCents)}`);
  }
  linhas.push(`Saldo do período;;;;;;;${""};${valorCsv(t.saldoPeriodoCents)}`);
  return "﻿" + linhas.join("\r\n") + "\r\n";
}
