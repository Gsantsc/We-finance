// PDF profissional do extrato e da fatura.
//
// O documento e a previa da tela consomem os mesmos itens/totais de
// extrato.ts. Aqui so muda a apresentacao: cabecalho, cards, grafico
// de categorias, segregacao por conta/cartao/status/dia e conferencia
// da composicao. Fatura continua completa: o periodo nao corta item.

import {
  DocumentoPdf,
  PDF_CINZA,
  PDF_DOURADO,
  PDF_VERDE,
  PDF_VERMELHO,
  type BarraGraficoPdf,
  type CardResumoPdf,
  type CelulaPdf,
} from "./pdf";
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
  moeda?: string;
  idioma?: string;
};

const STATUS_FATURA: Record<string, string> = {
  aberta: "Aberta",
  fechada: "Fechada",
  parcial: "Parcialmente paga",
  paga: "Paga",
  vencida: "Vencida",
  futura: "Futura",
};

const DIAS_SEMANA = [
  "Domingo",
  "Segunda-feira",
  "Terça-feira",
  "Quarta-feira",
  "Quinta-feira",
  "Sexta-feira",
  "Sábado",
];

function tituloMes(chave: string): string {
  const [ano, mes] = chave.split("-");
  return `${nomesMeses[Number(mes) - 1]} de ${ano}`;
}

function dataUtc(iso: string): Date {
  const [ano, mes, dia] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(ano, mes - 1, dia));
}

function rotuloDia(data: string, hoje: string): string {
  const diff = Math.round((dataUtc(hoje).getTime() - dataUtc(data).getTime()) / 86_400_000);
  const curta = formatDateBR(data).slice(0, 5);
  if (diff === 0) return `Hoje · ${curta}`;
  if (diff === 1) return `Ontem · ${curta}`;
  if (diff === -1) return `Amanhã · ${curta}`;
  return `${DIAS_SEMANA[dataUtc(data).getUTCDay()]} · ${formatDateBR(data)}`;
}

type ResumoConta = {
  nome: string;
  tipo: string;
  quantidade: number;
  entrouCents: number;
  saiuCents: number;
  liquidoCents: number;
  pendenteCents: number;
};

export function gerarPdfExtrato(d: DadosExtratoPdf): Buffer {
  const moeda = d.moeda ?? "BRL";
  const idioma = d.idioma ?? "pt-BR";
  const formatador = new Intl.NumberFormat(idioma, { style: "currency", currency: moeda });
  const dinheiro = (cents: number) => formatador.format(cents / 100).replace(/\u00a0/g, " ");
  const dinheiroAssinado = (cents: number) =>
    cents < 0 ? `-${dinheiro(Math.abs(cents))}` : dinheiro(cents);

  const itens = [...d.itens].sort((a, b) =>
    a.data === b.data ? b.id.localeCompare(a.id) : b.data.localeCompare(a.data)
  );
  const titulo = d.fatura ? `Fatura — ${d.fatura.cartao}` : "Extrato financeiro";
  const doc = new DocumentoPdf(`WeFinance · Gerado em ${formatDateBR(d.geradoEm)}`, {
    tituloDocumento: `${titulo} · ${d.periodoRotulo}`,
    assunto: d.fatura
      ? `Fatura completa de ${tituloMes(d.fatura.mesFatura)} do cartão ${d.fatura.cartao}`
      : `Extrato financeiro de ${d.casaNome}, ${d.periodoRotulo}`,
    autor: "WeFinance",
    palavrasChave: d.fatura ? "WeFinance, fatura, cartão, extrato" : "WeFinance, extrato, financeiro",
  });

  doc.titulo(titulo, d.fatura ? "WEFINANCE · FATURA COMPLETA" : "WEFINANCE · EXTRATO");
  doc.identificacao([
    { rotulo: "Casa", valor: d.casaNome },
    { rotulo: "Escopo", valor: d.escopoRotulo },
    { rotulo: "Período", valor: d.fatura ? tituloMes(d.fatura.mesFatura) : d.periodoRotulo },
    { rotulo: "Gerado em", valor: formatDateBR(d.geradoEm) },
  ]);
  if (d.filtrosRotulo) doc.nota(`Filtros aplicados: ${d.filtrosRotulo}. Os totais abaixo são dos itens exibidos.`);

  const pendentes = itens.filter((i) => i.status === "pendente");
  const pagos = itens.filter((i) => i.status === "pago");
  const pendenteCents = pendentes.reduce((s, i) => s + Math.abs(i.valorCents), 0);
  const pagoGastoCents = pagos
    .filter((i) => i.tipo === "gasto")
    .reduce((s, i) => s + Math.abs(i.valorCents), 0);

  if (d.fatura) {
    const f = d.fatura;
    const totalCents = Math.round(f.total * 100);
    const pagoCents = Math.round(f.pago * 100);
    const restanteCents = Math.round(f.restante * 100);
    doc.secao(
      `Fatura de ${tituloMes(f.mesFatura)}`,
      `Fecha em ${formatDateBR(f.fechamento)} · vence em ${formatDateBR(f.vencimento)} · situação: ${STATUS_FATURA[f.status] ?? f.status}.`
    );
    const cards: CardResumoPdf[] = [
      { rotulo: "Total da fatura", valor: dinheiro(totalCents), detalhe: "Compras menos estornos", cor: PDF_VERMELHO },
      { rotulo: "Já pago", valor: dinheiro(pagoCents), detalhe: totalCents > 0 ? `${Math.min(100, Math.round((pagoCents / totalCents) * 100))}% do total` : "Sem valor a pagar", cor: PDF_VERDE },
      {
        rotulo: "Falta pagar",
        valor: dinheiro(restanteCents),
        detalhe: restanteCents > 0 ? `Vence em ${formatDateBR(f.vencimento)}` : "Fatura quitada",
        cor: restanteCents > 0 ? PDF_VERMELHO : PDF_VERDE,
      },
      { rotulo: "Itens", valor: String(itens.length), detalhe: `${d.totais.estornosCents > 0 ? "Com estorno identificado" : "Compras da fatura"}`, cor: PDF_DOURADO },
    ];
    doc.cardsResumo(cards);
    if (totalCents > 0) {
      doc.graficoBarras([
        {
          rotulo: "Pagamento da fatura",
          valor: `${Math.min(100, Math.round((pagoCents / totalCents) * 100))}%`,
          percentual: (pagoCents / totalCents) * 100,
          detalhe: `${dinheiro(pagoCents)} de ${dinheiro(totalCents)}`,
          cor: PDF_VERDE,
        },
      ]);
    }
  } else {
    doc.secao("Resumo do período", "Receitas e gastos líquidos; transferências entre contas ficam fora do resultado.");
    doc.cardsResumo([
      { rotulo: "Entrou", valor: dinheiro(d.totais.receitasCents), detalhe: "Receitas do período", cor: PDF_VERDE },
      { rotulo: "Saiu", valor: dinheiro(d.totais.gastosLiquidosCents), detalhe: d.totais.estornosCents > 0 ? "Gastos já sem estornos" : "Gastos do período", cor: PDF_VERMELHO },
      {
        rotulo: "Saldo do período",
        valor: dinheiroAssinado(d.totais.saldoPeriodoCents),
        detalhe: "Entrou menos saiu",
        cor: d.totais.saldoPeriodoCents < 0 ? PDF_VERMELHO : PDF_VERDE,
      },
      {
        rotulo: "Pendente",
        valor: dinheiro(pendenteCents),
        detalhe: pendentes.length ? `${pendentes.length} lançamento(s) a pagar` : "Nada pendente",
        cor: pendenteCents > 0 ? PDF_DOURADO : PDF_VERDE,
      },
    ]);
  }

  // Composicao/conferencia: a conta que a pessoa confere de cabeca.
  doc.secao("Composição e conferência", "Cada total abaixo pode ser refeito a partir dos itens listados neste documento.");
  if (d.fatura) {
    const comprasCents = d.totais.gastosCents;
    const composicaoCents = comprasCents - d.totais.estornosCents;
    doc.linhaResumo("Compras da fatura", dinheiro(comprasCents));
    doc.linhaResumo("Estornos (abatem a fatura)", `-${dinheiro(d.totais.estornosCents)}`, false, PDF_VERDE);
    doc.linhaResumo("Composição dos itens exibidos", dinheiro(composicaoCents), true);
    doc.linhaResumo("Total oficial da fatura", dinheiro(Math.round(d.fatura.total * 100)), true);
    doc.linhaResumo("Já pago", `-${dinheiro(Math.round(d.fatura.pago * 100))}`, false, PDF_VERDE);
    doc.linhaResumo(
      "Falta pagar",
      dinheiro(Math.round(d.fatura.restante * 100)),
      true,
      d.fatura.restante > 0 ? PDF_VERMELHO : PDF_VERDE
    );
    if (composicaoCents !== Math.round(d.fatura.total * 100)) {
      doc.caixaDestaque(
        "Atenção aos filtros",
        "A composição dos itens exibidos não fecha com o total oficial porque algum filtro cortou itens da fatura. Sem filtros, este PDF traz a fatura completa e os dois valores batem.",
        PDF_DOURADO
      );
    } else {
      doc.caixaDestaque(
        "Fatura conferida",
        "Compras menos estornos fecham exatamente com o total oficial da fatura. Nenhum item foi cortado pelo período."
      );
    }
  } else {
    doc.linhaResumo("Receitas", dinheiro(d.totais.receitasCents), false, PDF_VERDE);
    doc.linhaResumo("Gastos brutos", `-${dinheiro(d.totais.gastosCents)}`, false, PDF_VERMELHO);
    if (d.totais.estornosCents > 0) {
      doc.linhaResumo("Estornos (abatem os gastos)", dinheiro(d.totais.estornosCents), false, PDF_VERDE);
      doc.linhaResumo("Gastos líquidos", `-${dinheiro(d.totais.gastosLiquidosCents)}`, false, PDF_VERMELHO);
    }
    doc.linhaResumo(
      "Saldo do período",
      dinheiroAssinado(d.totais.saldoPeriodoCents),
      true,
      d.totais.saldoPeriodoCents < 0 ? PDF_VERMELHO : PDF_VERDE
    );
    if (d.totais.transferenciasCents > 0) {
      doc.linhaResumo("Transferências entre contas (neutras)", dinheiro(d.totais.transferenciasCents));
    }
    doc.linhaResumo("Lançamentos exibidos", String(d.totais.quantidade));
  }

  // Grafico de categorias: gasto liquido por categoria.
  const porCategoria = new Map<string, { cents: number; quantidade: number }>();
  for (const i of itens) {
    if (i.tipo !== "gasto" && i.tipo !== "estorno") continue;
    const nome = i.categoriaNome ?? "Sem categoria";
    const atual = porCategoria.get(nome) ?? { cents: 0, quantidade: 0 };
    atual.cents += i.tipo === "gasto" ? Math.abs(i.valorCents) : -Math.abs(i.valorCents);
    atual.quantidade += 1;
    porCategoria.set(nome, atual);
  }
  const categorias = [...porCategoria.entries()]
    .filter(([, v]) => v.cents > 0)
    .sort((a, b) => b[1].cents - a[1].cents);
  if (categorias.length) {
    const totalCategorias = categorias.reduce((s, [, v]) => s + v.cents, 0);
    const principais = categorias.slice(0, 6);
    const outras = categorias.slice(6);
    const barras: BarraGraficoPdf[] = principais.map(([nome, v]) => ({
      rotulo: nome,
      valor: `${dinheiro(v.cents)} · ${Math.round((v.cents / totalCategorias) * 100)}%`,
      percentual: (v.cents / categorias[0][1].cents) * 100,
      detalhe: `${v.quantidade} lançamento(s)`,
      cor: PDF_VERMELHO,
    }));
    if (outras.length) {
      const cents = outras.reduce((s, [, v]) => s + v.cents, 0);
      barras.push({
        rotulo: "Outras categorias",
        valor: `${dinheiro(cents)} · ${Math.round((cents / totalCategorias) * 100)}%`,
        percentual: (cents / categorias[0][1].cents) * 100,
        detalhe: `${outras.length} categoria(s)`,
        cor: PDF_CINZA,
      });
    }
    doc.secao(d.fatura ? "Para onde foi a fatura" : "Gastos por categoria", "Valores líquidos: estorno abate a categoria da compra.");
    doc.graficoBarras(barras);
  }

  // Segregacao por contas, cartoes e cofrinhos/investimentos.
  const porConta = new Map<string, ResumoConta>();
  for (const i of itens) {
    const atual =
      porConta.get(i.contaId) ??
      {
        nome: i.contaNome,
        tipo: i.contaTipo,
        quantidade: 0,
        entrouCents: 0,
        saiuCents: 0,
        liquidoCents: 0,
        pendenteCents: 0,
      };
    const assinado = valorAssinadoCents(i);
    atual.quantidade += 1;
    atual.liquidoCents += assinado;
    if (assinado >= 0) atual.entrouCents += assinado;
    else atual.saiuCents += Math.abs(assinado);
    if (i.status === "pendente") atual.pendenteCents += Math.abs(i.valorCents);
    porConta.set(i.contaId, atual);
  }
  if (porConta.size) {
    doc.secao("Contas e cartões", "Movimentação dos itens exibidos, separada por tipo. Transferência aparece nos dois lados.");
    const grupos: { titulo: string; contas: ResumoConta[] }[] = [
      { titulo: "Contas", contas: [...porConta.values()].filter((c) => c.tipo !== "CARTAO" && c.tipo !== "INVESTIMENTO") },
      { titulo: "Cartões de crédito", contas: [...porConta.values()].filter((c) => c.tipo === "CARTAO") },
      { titulo: "Cofrinhos e investimentos", contas: [...porConta.values()].filter((c) => c.tipo === "INVESTIMENTO") },
    ];
    for (const grupo of grupos) {
      if (!grupo.contas.length) continue;
      doc.grupoDia(
        grupo.titulo,
        `${grupo.contas.length} ${grupo.titulo === "Cartões de crédito" ? (grupo.contas.length === 1 ? "cartão" : "cartões") : grupo.contas.length === 1 ? "conta" : "contas"}`
      );
      doc.tabela(
        [
          { titulo: "Conta / cartão", largura: 145 },
          { titulo: "Itens", largura: 42, alinhamento: "centro" },
          { titulo: "Entrou", largura: 88, alinhamento: "direita" },
          { titulo: "Saiu", largura: 88, alinhamento: "direita" },
          { titulo: "Líquido", largura: 88, alinhamento: "direita" },
          { titulo: "Pendente", largura: 72, alinhamento: "direita" },
        ],
        grupo.contas
          .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))
          .map((c): CelulaPdf[] => [
            { texto: c.nome, fonte: "negrito" },
            { texto: String(c.quantidade) },
            { texto: dinheiro(c.entrouCents), cor: PDF_VERDE },
            { texto: dinheiro(c.saiuCents), cor: PDF_VERMELHO },
            {
              texto: dinheiroAssinado(c.liquidoCents),
              fonte: "negrito",
              cor: c.liquidoCents < 0 ? PDF_VERMELHO : PDF_VERDE,
            },
            { texto: c.pendenteCents ? dinheiro(c.pendenteCents) : "—", cor: c.pendenteCents ? PDF_DOURADO : PDF_CINZA },
          ])
      );
    }
  }

  // Pagos x pendentes, sem misturar com o total do periodo.
  doc.secao("Pagos e pendentes", "Status dos itens exibidos. Em cartão, quem vence é a fatura; compra pendente aqui ainda não foi quitada.");
  doc.tabela(
    [
      { titulo: "Situação", largura: 170 },
      { titulo: "Lançamentos", largura: 110, alinhamento: "centro" },
      { titulo: "Gastos", largura: 120, alinhamento: "direita" },
      { titulo: "Leitura", largura: 123 },
    ],
    [
      [
        { texto: "Pago", fonte: "negrito", cor: PDF_VERDE },
        { texto: String(pagos.length) },
        { texto: dinheiro(pagoGastoCents), fonte: "negrito" },
        { texto: "Já quitado ou lançado", cor: PDF_CINZA },
      ],
      [
        { texto: "Pendente", fonte: "negrito", cor: pendentes.length ? PDF_DOURADO : PDF_VERDE },
        { texto: String(pendentes.length) },
        { texto: dinheiro(pendenteCents), fonte: "negrito", cor: pendentes.length ? PDF_DOURADO : PDF_VERDE },
        { texto: pendentes.length ? "Ainda a pagar" : "Nada a pagar", cor: PDF_CINZA },
      ],
    ]
  );

  // Detalhe completo segregado por dia, decrescente.
  doc.secao(
    d.fatura ? "Compras e estornos da fatura" : "Lançamentos",
    "Do mais recente para o mais antigo, agrupado por dia. Descrição completa, sem corte de coluna."
  );
  if (!itens.length) {
    doc.caixaDestaque("Nenhum lançamento", "Nenhum lançamento foi encontrado com estes filtros. Ajuste o período ou limpe os filtros e gere novamente.", PDF_DOURADO);
  } else {
    const porDia = new Map<string, ItemExtrato[]>();
    for (const i of itens) {
      const lista = porDia.get(i.data) ?? [];
      lista.push(i);
      porDia.set(i.data, lista);
    }
    for (const [data, itensDia] of porDia) {
      const entrou = itensDia
        .filter((i) => i.tipo === "receita" || i.tipo === "estorno")
        .reduce((s, i) => s + Math.abs(i.valorCents), 0);
      const saiu = itensDia
        .filter((i) => i.tipo === "gasto")
        .reduce((s, i) => s + Math.abs(i.valorCents), 0);
      const transferido = itensDia
        .filter((i) => i.tipo === "transferencia")
        .reduce((s, i) => s + Math.abs(i.valorCents), 0);
      const resumoDia =
        entrou || saiu
          ? `Entrou ${dinheiro(entrou)} · Saiu ${dinheiro(saiu)} · Saldo ${dinheiroAssinado(entrou - saiu)}`
          : `Transferências ${dinheiro(transferido)}`;
      doc.grupoDia(rotuloDia(data, d.geradoEm), resumoDia);
      doc.tabela(
        [
          { titulo: "Lançamento", largura: 238 },
          { titulo: "Categoria · conta", largura: 137 },
          { titulo: "Situação", largura: 66 },
          { titulo: "Valor", largura: 82, alinhamento: "direita" },
        ],
        itensDia.map((i): CelulaPdf[] => {
          const assinado = valorAssinadoCents(i);
          const parcela =
            i.parcela != null && i.parcelaTotal != null ? ` (${i.parcela}/${i.parcelaTotal})` : "";
          const detalheLancamento = [
            ROTULO_TIPO[i.tipo],
            ROTULO_NATUREZA[i.natureza],
            i.divisaoNome,
            i.tipo === "transferencia" ? (i.direcao === "saida" ? "Saiu desta conta" : "Entrou nesta conta") : null,
            i.mesFatura ? `Fatura ${tituloMes(i.mesFatura)}` : null,
          ]
            .filter(Boolean)
            .join(" · ");
          return [
            { texto: `${i.descricao}${parcela}`, fonte: "negrito", detalhe: detalheLancamento },
            {
              texto: i.categoriaNome ?? "Sem categoria",
              detalhe: `${i.contaTipo === "CARTAO" ? "Cartão" : i.contaTipo === "INVESTIMENTO" ? "Cofrinho" : "Conta"} · ${i.contaNome}`,
            },
            {
              texto: i.status === "pendente" ? "Pendente" : "Pago",
              fonte: "negrito",
              cor: i.status === "pendente" ? PDF_DOURADO : PDF_VERDE,
              detalhe: formatDateBR(i.data),
            },
            {
              texto: dinheiroAssinado(assinado),
              fonte: "negrito",
              cor: assinado < 0 ? PDF_VERMELHO : PDF_VERDE,
            },
          ];
        })
      );
    }
  }

  doc.secao("Fechamento do documento");
  doc.linhaResumo("Itens listados", String(itens.length));
  doc.linhaResumo("Pagos", String(pagos.length));
  doc.linhaResumo("Pendentes", String(pendentes.length));
  if (d.fatura) {
    doc.linhaResumo("Total oficial da fatura", dinheiro(Math.round(d.fatura.total * 100)), true);
    doc.linhaResumo("Falta pagar", dinheiro(Math.round(d.fatura.restante * 100)), true, d.fatura.restante > 0 ? PDF_VERMELHO : PDF_VERDE);
  } else {
    doc.linhaResumo(
      "Saldo do período",
      dinheiroAssinado(d.totais.saldoPeriodoCents),
      true,
      d.totais.saldoPeriodoCents < 0 ? PDF_VERMELHO : PDF_VERDE
    );
  }
  doc.nota(
    "Transferências entre contas e pagamento de fatura aparecem identificados, mas não contam como receita nem gasto novo. " +
      "Estorno abate o gasto/fatura e não vira receita comum. Documento gerado pelo WeFinance a partir dos lançamentos da casa."
  );

  return doc.gerar();
}
