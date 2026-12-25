import { NextRequest, NextResponse } from "next/server";
import { requireHousehold, ApiError } from "@/lib/api";
import { corpoDeErro } from "@/lib/errors";
import { extratoParaExportacao, getHousehold } from "@/lib/repo";
import {
  montarCsvExtrato,
  periodoDoAtalho,
  ROTULO_NATUREZA,
  ROTULO_TIPO,
  type EscopoExtrato,
  type FiltrosExtrato,
  type ItemExtrato,
  type NaturezaExtrato,
  type StatusExtrato,
  type TipoExtrato,
  type TotaisExtrato,
} from "@/lib/extrato";
import { gerarPdfExtrato, type FaturaPdf } from "@/lib/extratoPdf";
import { centsDoParametro } from "@/lib/filtrosExtrato";
import { dataDeHojeSP } from "@/lib/rules";
import { formatDateBR } from "@/lib/formato";
import { MOEDAS } from "@/lib/dinheiro";

// Extrato para exportar (1.4.0): o mesmo recorte em tres formatos -
// JSON (previa da tela), PDF (o documento) e CSV (a planilha). Os
// tres saem dos mesmos itens e totais de extrato.ts, entao o total da
// previa e' o total do arquivo.

const ESCOPOS: EscopoExtrato[] = ["geral", "conta", "cartao", "fatura", "divisao"];
const TIPOS: TipoExtrato[] = ["receita", "gasto", "transferencia", "estorno"];
const NATUREZAS: NaturezaExtrato[] = ["fixa", "parcela", "avulso", "transferencia", "estorno"];
const STATUS: StatusExtrato[] = ["pago", "pendente"];
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const MES = /^\d{4}-(0[1-9]|1[0-2])$/;

function umDe<T extends string>(valor: string | null, opcoes: T[], campo: string): T | null {
  if (valor == null || valor === "") return null;
  if (!opcoes.includes(valor as T)) throw new ApiError(`${campo} inválido.`, 400, "VALIDACAO");
  return valor as T;
}

function dataValida(valor: string | null, campo: string): string | null {
  if (valor == null || valor === "") return null;
  if (!DATA.test(valor)) throw new ApiError(`${campo} inválida: use AAAA-MM-DD.`, 400, "VALIDACAO");
  return valor;
}

export async function GET(req: NextRequest) {
  try {
    const { householdId } = await requireHousehold();
    const p = new URL(req.url).searchParams;
    const hoje = dataDeHojeSP();

    const formato = p.get("formato") ?? "json";
    if (!["json", "pdf", "csv"].includes(formato)) {
      throw new ApiError("Formato inválido: use json, pdf ou csv.", 400, "VALIDACAO");
    }
    const escopo = umDe(p.get("escopo"), ESCOPOS, "Escopo") ?? "geral";

    // Periodo: atalho (este-mes/mes-anterior/tudo) ou De/Ate explicitos.
    const atalho = p.get("atalho");
    let de: string | null = null;
    let ate: string | null = null;
    let periodoRotulo = "Todo o período";
    if (atalho === "este-mes" || atalho === "mes-anterior" || atalho === "tudo") {
      ({ de, ate } = periodoDoAtalho(atalho, hoje));
      periodoRotulo =
        atalho === "este-mes" ? "Este mês" : atalho === "mes-anterior" ? "Mês anterior" : "Todo o período";
    } else {
      de = dataValida(p.get("de"), "Data inicial");
      ate = dataValida(p.get("ate"), "Data final");
      if (de && ate && de > ate) {
        throw new ApiError("A data inicial precisa ser antes da data final.", 400, "VALIDACAO");
      }
      if (de || ate) {
        periodoRotulo = `De ${de ? formatDateBR(de) : "o início"} até ${ate ? formatDateBR(ate) : "hoje"}`;
      }
    }

    const mesFatura = p.get("mesFatura");
    if (mesFatura && !MES.test(mesFatura)) {
      throw new ApiError("Mês da fatura inválido: use AAAA-MM.", 400, "VALIDACAO");
    }

    const filtros: FiltrosExtrato = {
      escopo,
      contaId: p.get("contaId"),
      divisaoId: p.get("divisaoId"),
      mesFatura,
      de,
      ate,
      tipo: umDe(p.get("tipo"), TIPOS, "Tipo"),
      natureza: umDe(p.get("natureza"), NATUREZAS, "Natureza"),
      status: umDe(p.get("status"), STATUS, "Status"),
      categoriaId: p.get("categoriaId"),
      busca: p.get("busca"),
      valorMinCents: centsDoParametro(p.get("valorMin")),
      valorMaxCents: centsDoParametro(p.get("valorMax")),
    };

    const dados = await extratoParaExportacao(householdId, filtros);
    const itens = dados.itensCents as ItemExtrato[];
    const totais = dados.totaisCents as TotaisExtrato;
    const fatura = (dados.fatura as FaturaPdf | null) ?? null;

    if (formato === "json") {
      return NextResponse.json({
        escopoRotulo: dados.escopoRotulo,
        periodoRotulo,
        fatura,
        // Previa leve da tela de exportar: so contagem/totais, sem
        // trafegar a lista inteira a cada troca de modo/filtro.
        itens: p.get("leve") === "1" ? [] : dados.itens,
        totais: dados.totais,
      });
    }

    const nomeBase =
      escopo === "fatura"
        ? `fatura-${mesFatura}`
        : `extrato-${de ?? "inicio"}-${ate ?? "hoje"}`;

    if (formato === "csv") {
      return new NextResponse(montarCsvExtrato(itens), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${nomeBase}.csv"`,
        },
      });
    }

    // Fatura completa nao tem filtro: nenhum rotulo de recorte nela.
    const partesFiltro: string[] = [];
    if (escopo !== "fatura") {
    if (filtros.tipo) partesFiltro.push(`Tipo: ${ROTULO_TIPO[filtros.tipo]}`);
    if (filtros.natureza) partesFiltro.push(`Natureza: ${ROTULO_NATUREZA[filtros.natureza]}`);
    if (filtros.status) partesFiltro.push(`Status: ${filtros.status === "pago" ? "Pago" : "Pendente"}`);
    if (filtros.busca) partesFiltro.push(`Busca: "${filtros.busca}"`);
    }

    const moedaParam = p.get("moeda") ?? "BRL";
    const moeda = (MOEDAS as readonly string[]).includes(moedaParam) ? moedaParam : "BRL";
    const idiomaParam = p.get("idioma") ?? "pt-BR";
    const idioma = ["pt-BR", "en-US", "es-ES"].includes(idiomaParam) ? idiomaParam : "pt-BR";
    const casa = await getHousehold(householdId);
    const pdf = gerarPdfExtrato({
      casaNome: casa?.name ?? "Minha casa",
      escopoRotulo: dados.escopoRotulo,
      periodoRotulo: escopo === "fatura" ? "Fatura completa" : periodoRotulo,
      filtrosRotulo: partesFiltro.join(" · "),
      geradoEm: hoje,
      itens,
      totais,
      fatura,
      moeda,
      idioma,
    });

    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        // Inline abre no visualizador do celular (compartilhar/imprimir);
        // o botao Baixar da tela usa download para forcar salvar.
        "Content-Disposition": `inline; filename="${nomeBase}.pdf"`,
        "Content-Length": String(pdf.length),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    const { body, status } = corpoDeErro(err);
    if (status >= 500) console.error("[api] erro não tratado:", err);
    return NextResponse.json(body, { status });
  }
}
