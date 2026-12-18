import { describe, expect, it } from "vitest";
import { DocumentoPdf } from "@/lib/pdf";
import { gerarPdfExtrato } from "@/lib/extratoPdf";
import { totalizarExtrato, type ItemExtrato } from "@/lib/extrato";

function textoDoPdf(pdf: Buffer): string {
  // O PDF guarda texto em WinAnsi: o travessao e' o byte 0x97, que em
  // latin1 nao e' o caractere "—". Normaliza para a assercao ler igual.
  return pdf.toString("latin1").replace(/\u0097/g, "—").replace(/\u0096/g, "–");
}

describe("DocumentoPdf", () => {
  it("gera um PDF valido com cabecalho, xref e fim", () => {
    const doc = new DocumentoPdf("rodape de teste");
    doc.titulo("Extrato de dezembro");
    doc.subtitulo("Casa · Geral do período");
    doc.secao("Totais");
    doc.linhaResumo("Saldo do período", "R$ 3.120,00", true);
    const pdf = doc.gerar();
    const texto = textoDoPdf(pdf);
    expect(texto.startsWith("%PDF-1.4")).toBe(true);
    expect(texto).toContain("%%EOF");
    expect(texto).toContain("startxref");
    expect(texto).toContain("/Type /Catalog");
    // Acentos saem em WinAnsi (bytes latin1), nao em UTF-8 quebrado.
    expect(texto).toContain("período");
    expect(texto).toContain("Página 1 de 1");
  });

  it("tabela longa pagina e repete o cabecalho", () => {
    const doc = new DocumentoPdf("rodape");
    doc.titulo("Extrato");
    const linhas = Array.from({ length: 120 }, (_, i) => [
      { texto: `Lançamento ${i + 1}` },
      { texto: "R$ 10,00", fonte: "negrito" as const },
    ]);
    doc.tabela(
      [
        { titulo: "Descrição", largura: 300 },
        { titulo: "Valor", largura: 100, alinhamento: "direita" },
      ],
      linhas
    );
    const texto = textoDoPdf(doc.gerar());
    expect(texto).toContain("Página 2 de");
    expect(texto).toContain("Lançamento 120");
    // Cabecalho aparece mais de uma vez (uma por pagina).
    expect(texto.split("DESCRIÇÃO").length).toBeGreaterThan(2);
  });
});

describe("gerarPdfExtrato", () => {
  const itens: ItemExtrato[] = [
    {
      id: "1", data: "2026-12-05", descricao: "Salário", tipo: "receita", natureza: "avulso",
      status: "pago", valorCents: 500000, contaId: "c1", contaNome: "Banco", contaTipo: "CORRENTE",
      divisaoId: null, divisaoNome: null, categoriaId: null, categoriaNome: "Salário",
    },
    {
      id: "2", data: "2026-12-10", descricao: "TV", tipo: "gasto", natureza: "parcela",
      status: "pendente", valorCents: 20000, contaId: "c2", contaNome: "Cartão BV", contaTipo: "CARTAO",
      divisaoId: null, divisaoNome: null, categoriaId: null, categoriaNome: "Casa",
      parcela: 3, parcelaTotal: 12, mesFatura: "2026-12",
    },
    {
      id: "3", data: "2026-12-12", descricao: "Estorno TV", tipo: "estorno", natureza: "estorno",
      status: "pago", valorCents: 20000, contaId: "c2", contaNome: "Cartão BV", contaTipo: "CARTAO",
      divisaoId: null, divisaoNome: null, categoriaId: null, categoriaNome: "Casa", mesFatura: "2026-12",
    },
  ];

  it("extrato geral traz totais neutros e itens identificados", () => {
    const pdf = gerarPdfExtrato({
      casaNome: "Casa do Gabriel",
      escopoRotulo: "Geral do período",
      periodoRotulo: "Este mês",
      filtrosRotulo: "",
      geradoEm: "2026-12-18",
      itens,
      totais: totalizarExtrato(itens),
      fatura: null,
    });
    const texto = textoDoPdf(pdf);
    expect(texto).toContain("Extrato");
    expect(texto).toContain("Casa do Gabriel");
    expect(texto).toContain("Estorno TV");
    expect(texto).toContain("Saldo do período");
    expect(texto).toContain("R$ 5.000,00");
  });

  it("PDF da fatura traz fechamento, vencimento e total da fatura", () => {
    const pdf = gerarPdfExtrato({
      casaNome: "Casa",
      escopoRotulo: "Fatura de 2026-12 — Cartão BV",
      periodoRotulo: "Fatura completa",
      filtrosRotulo: "",
      geradoEm: "2026-12-18",
      itens: itens.filter((i) => i.contaId === "c2"),
      totais: totalizarExtrato(itens.filter((i) => i.contaId === "c2")),
      fatura: {
        cartao: "Cartão BV",
        mesFatura: "2026-12",
        fechamento: "2026-12-10",
        vencimento: "2026-12-17",
        total: 0,
        pago: 0,
        restante: 0,
        status: "paga",
      },
    });
    const texto = textoDoPdf(pdf);
    expect(texto).toContain("Fatura — Cartão BV");
    expect(texto).toContain("Fechamento");
    expect(texto).toContain("17/12/2026");
    expect(texto).toContain("Total da fatura");
  });
});
