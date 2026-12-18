// Monta o PDF do extrato (Versao 1.4.0) a partir dos mesmos itens e
// totais que a tela mostra na previa - o documento e a tela nao podem
// divergir, entao os dois consomem extrato.ts.

import { DocumentoPdf, PDF_VERDE, PDF_VERMELHO, type CelulaPdf } from "./pdf";
import {
  ROTULO_NATUREZA,
  ROTULO_TIPO,
  valorAssinadoCents,
  type ItemExtrato,
  type TotaisExtrato,
} from "./extrato";
import { formatDateBR, nomesMeses } from "./formato";

export type FaturaPdf = {
  cartao: string;
  mesFatura: string;
  fechamento: string;
  vencimento: string;
  total: number; // reais
  pago: number;
  restante: number;
  status: string;
};

export type DadosExtratoPdf = {
  casaNome: string;
  escopoRotulo: string;
  periodoRotulo: string;
  filtrosRotulo: string;
  geradoEm: string; // 'YYYY-MM-DD'
  itens: ItemExtrato[];
  totais: TotaisExtrato;
  fatura: FaturaPdf | null;
};

function reais(cents: number): string {
  const sinal = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const inteiro = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sinal}R$ ${inteiro},${String(abs % 100).padStart(2, "0")}`;
}

function tituloMes(chave: string): string {
  const [ano, mes] = chave.split("-");
  return `${nomesMeses[Number(mes) - 1]} de ${ano}`;
}

const STATUS_FATURA: Record<string, string> = {
  aberta: "Aberta (ainda recebendo compras)",
  fechada: "Fechada, aguardando pagamento",
  parcial: "Parcialmente paga",
  paga: "Paga",
  vencida: "Vencida",
  futura: "Futura",
};

export function gerarPdfExtrato(d: DadosExtratoPdf): Buffer {
  const doc = new DocumentoPdf(`WeFinance · Extrato gerado em ${formatDateBR(d.geradoEm)}`);

  doc.titulo(d.fatura ? `Fatura — ${d.fatura.cartao}` : "Extrato");
  doc.subtitulo(`${d.casaNome} · ${d.escopoRotulo}`);
  doc.subtitulo(`${d.periodoRotulo} · Gerado em ${formatDateBR(d.geradoEm)}`);
  if (d.filtrosRotulo) doc.subtitulo(`Filtros: ${d.filtrosRotulo}`);

  if (d.fatura) {
    const f = d.fatura;
    doc.secao(`Fatura de ${tituloMes(f.mesFatura)}`);
    doc.linhaResumo("Fechamento", formatDateBR(f.fechamento));
    doc.linhaResumo("Vencimento", formatDateBR(f.vencimento));
    doc.linhaResumo("Situação", STATUS_FATURA[f.status] ?? f.status);
    doc.linhaResumo("Total da fatura", reais(Math.round(f.total * 100)), true);
    doc.linhaResumo("Já pago", reais(Math.round(f.pago * 100)));
    doc.linhaResumo(
      "Falta pagar",
      reais(Math.round(f.restante * 100)),
      true,
      f.restante > 0 ? PDF_VERMELHO : PDF_VERDE
    );
    doc.nota(
      "Estornos aparecem identificados na lista e já estão abatidos do total: " +
        "o total da fatura é compras menos estornos."
    );
  }

  doc.secao(d.fatura ? "Compras e estornos da fatura" : "Lançamentos");

  if (d.itens.length === 0) {
    doc.nota("Nenhum lançamento encontrado com estes filtros.");
  } else {
    const colunas = [
      { titulo: "Data", largura: 50 },
      { titulo: "Descrição", largura: 150 },
      { titulo: "Categoria", largura: 78 },
      { titulo: "Conta", largura: 78 },
      { titulo: "Tipo", largura: 92 },
      { titulo: "Valor", largura: 63, alinhamento: "direita" as const },
    ];
    const linhas: CelulaPdf[][] = d.itens.map((i) => {
      const assinado = valorAssinadoCents(i);
      const parcela =
        i.parcela != null && i.parcelaTotal != null ? ` (${i.parcela}/${i.parcelaTotal})` : "";
      const detalhe =
        i.tipo === "transferencia"
          ? `${ROTULO_TIPO[i.tipo]} ${i.direcao === "saida" ? "(saiu)" : "(entrou)"}`
          : i.tipo === "estorno"
            ? "Estorno"
            : `${ROTULO_TIPO[i.tipo]} · ${ROTULO_NATUREZA[i.natureza]}`;
      return [
        { texto: formatDateBR(i.data) },
        { texto: `${i.descricao}${parcela}` },
        { texto: i.categoriaNome ?? "—" },
        { texto: i.contaNome },
        {
          texto: i.status === "pendente" ? `${detalhe} · pendente` : detalhe,
          cor: i.tipo === "estorno" ? PDF_VERDE : undefined,
        },
        {
          texto: reais(assinado),
          fonte: "negrito",
          cor: assinado < 0 ? PDF_VERMELHO : PDF_VERDE,
        },
      ];
    });
    doc.tabela(colunas, linhas);
  }

  doc.secao("Totais do período");
  doc.linhaResumo("Receitas", reais(d.totais.receitasCents));
  doc.linhaResumo("Gastos", reais(-d.totais.gastosCents));
  if (d.totais.estornosCents > 0) {
    doc.linhaResumo("Estornos (abatem os gastos)", reais(d.totais.estornosCents));
    doc.linhaResumo("Gastos líquidos", reais(-d.totais.gastosLiquidosCents));
  }
  if (d.totais.transferenciasCents > 0) {
    doc.linhaResumo(
      "Transferências entre contas (não entram nos totais)",
      reais(d.totais.transferenciasCents)
    );
  }
  doc.separador();
  doc.linhaResumo(
    "Saldo do período (receitas − gastos líquidos)",
    reais(d.totais.saldoPeriodoCents),
    true,
    d.totais.saldoPeriodoCents < 0 ? PDF_VERMELHO : PDF_VERDE
  );
  doc.linhaResumo("Lançamentos no extrato", String(d.totais.quantidade));
  doc.nota(
    "Transferências entre as suas contas e estornos de cartão aparecem identificados " +
      "na lista, mas não contam como receita nem como gasto nos totais."
  );

  return doc.gerar();
}
