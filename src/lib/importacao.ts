// Regras puras da importação com modelo (2.2.0 Fatia 1): ler a matriz
// do modelo, resolver tipo pelo Tipo/sinal, resolver conta por nome e
// detectar pares prováveis de transferência/pagamento de fatura.
// Sem I/O — a tela usa para montar a prévia e o servidor revalida com
// as mesmas funções antes de gravar.

import { parseAmount, parseDateBR } from "./csv";
import { ehCategoriaReceita, valorComSinalDoTipo } from "./inicioControle";

export { valorComSinalDoTipo };

export type TipoImportacao = "receita" | "despesa" | "transferencia" | "pagamento_fatura";

export interface LinhaModelo {
  indice: number; // linha na planilha (0-based, sem o cabeçalho)
  date: string; // YYYY-MM-DD
  description: string;
  amount: number; // reais, com sinal como veio
  tipo: TipoImportacao;
  tipoVeioDoArquivo: boolean;
  categoryName: string | null;
  contaNome: string;
  contaDestinoNome: string | null;
  pago: boolean;
  parcela: { atual: number; total: number } | null;
  divisaoNome: string | null;
}

export interface ContaResolvivel {
  id: string;
  name: string;
  type: string; // ex.: "CARTAO" para cartão
  entityName?: string | null; // nome da divisão (Casa/Pessoal/PJ)
}

export function normalizarNome(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

// Tipo da linha: o Tipo explícito vence o sinal; sem Tipo, categoria
// de receita (Salário/vale/renda) é receita mesmo com valor negativo
// — salário nunca entra negativo. Só então o sinal decide (negativo =
// despesa, positivo = receita). Transferência e pagamento de fatura
// só existem com Tipo explícito — sinal sozinho nunca cria
// transferência.
export function resolverTipo(
  tipoTexto: string | null | undefined,
  amount: number,
  categoriaTexto?: string | null
): { tipo: TipoImportacao; explicito: boolean } {
  const t = normalizarNome(tipoTexto ?? "").replace(/_/g, " ");
  if (t === "transferencia") return { tipo: "transferencia", explicito: true };
  if (t === "pagamento de fatura" || t === "pagamento fatura" || t === "fatura") return { tipo: "pagamento_fatura", explicito: true };
  if (t === "receita" || t === "entrada") return { tipo: "receita", explicito: true };
  if (t === "despesa" || t === "gasto" || t === "saida") return { tipo: "despesa", explicito: true };
  if (ehCategoriaReceita(categoriaTexto)) return { tipo: "receita", explicito: false };
  return { tipo: amount < 0 ? "despesa" : "receita", explicito: false };
}

export function parseParcela(texto: string | null | undefined): { atual: number; total: number } | null {
  const m = String(texto ?? "").trim().match(/^(\d{1,3})\s*\/\s*(\d{1,3})$/);
  if (!m) return null;
  const atual = Number(m[1]);
  const total = Number(m[2]);
  if (total < 2 || atual < 1 || atual > total) return null;
  return { atual, total };
}

export function parsePago(texto: string | null | undefined): boolean {
  const t = normalizarNome(texto ?? "");
  if (t === "pendente" || t === "a pagar" || t === "nao" || t === "não") return false;
  return true; // "Pago" ou vazio: o dinheiro já moveu
}

const CABECALHOS: Record<string, string> = {
  data: "data",
  descricao: "descricao",
  valor: "valor",
  tipo: "tipo",
  categoria: "categoria",
  "conta/cartao": "conta",
  conta: "conta",
  cartao: "conta",
  "conta destino": "destino",
  destino: "destino",
  "pago/pendente": "pago",
  pago: "pago",
  parcela: "parcela",
  divisao: "divisao",
};

// Matriz (CSV ou XLSX já lidos) -> linhas do modelo. A primeira linha
// é o cabeçalho; colunas são reconhecidas pelo nome (sem acento/caixa).
// Linhas sem data ou sem valor válido são devolvidas em `erros`.
export function parseModeloMatriz(matriz: string[][]): { linhas: LinhaModelo[]; erros: { indice: number; motivo: string }[] } {
  const linhas: LinhaModelo[] = [];
  const erros: { indice: number; motivo: string }[] = [];
  if (matriz.length === 0) return { linhas, erros: [{ indice: -1, motivo: "arquivo vazio" }] };
  const cabecalho = matriz[0].map((c) => CABECALHOS[normalizarNome(c)] ?? "");
  const col = (nome: string) => cabecalho.indexOf(nome);
  const iData = col("data"), iDesc = col("descricao"), iValor = col("valor");
  if (iData < 0 || iValor < 0) {
    return { linhas, erros: [{ indice: -1, motivo: "cabeçalho sem Data/Valor — baixe o modelo e preencha as colunas dele" }] };
  }
  const iTipo = col("tipo"), iCat = col("categoria"), iConta = col("conta"),
    iDestino = col("destino"), iPago = col("pago"), iParcela = col("parcela"), iDivisao = col("divisao");
  const cel = (linha: string[], i: number) => (i >= 0 ? (linha[i] ?? "").trim() : "");

  matriz.slice(1).forEach((linha, k) => {
    const indice = k;
    const date = parseDateBR(cel(linha, iData));
    const amount = parseAmount(cel(linha, iValor));
    if (!date) { erros.push({ indice, motivo: "data não reconhecida (use DD/MM/YYYY)" }); return; }
    if (amount === null || amount === 0) { erros.push({ indice, motivo: "valor não reconhecido ou zero" }); return; }
    const categoria = cel(linha, iCat) || null;
    const { tipo, explicito } = resolverTipo(cel(linha, iTipo), amount, categoria);
    linhas.push({
      indice,
      date,
      description: cel(linha, iDesc) || "Sem descrição",
      // Sinal pelo tipo ja na leitura: receita/salario positivo na
      // previa e no envio, despesa negativa, venha o arquivo como vier.
      amount: valorComSinalDoTipo(tipo, amount),
      tipo,
      tipoVeioDoArquivo: explicito,
      categoryName: categoria,
      contaNome: cel(linha, iConta),
      contaDestinoNome: cel(linha, iDestino) || null,
      pago: parsePago(cel(linha, iPago)),
      parcela: parseParcela(cel(linha, iParcela)),
      divisaoNome: cel(linha, iDivisao) || null,
    });
  });
  return { linhas, erros };
}

export type ResolucaoConta =
  | { status: "ok"; conta: ContaResolvivel }
  | { status: "nao_reconhecida" }
  | { status: "ambigua"; candidatas: ContaResolvivel[] };

// Resolve a conta pelo nome exato (sem acento/caixa). Nome repetido em
// divisões diferentes só resolve com a Divisão da linha; sem ela, é
// ambígua e a prévia pede a escolha — nunca chuta a conta errada.
export function resolverConta(nome: string, contas: ContaResolvivel[], divisaoNome?: string | null): ResolucaoConta {
  const alvo = normalizarNome(nome);
  if (!alvo) return { status: "nao_reconhecida" };
  const candidatas = contas.filter((c) => normalizarNome(c.name) === alvo);
  if (candidatas.length === 0) return { status: "nao_reconhecida" };
  if (candidatas.length === 1) return { status: "ok", conta: candidatas[0] };
  if (divisaoNome) {
    const daDivisao = candidatas.filter((c) => normalizarNome(c.entityName ?? "") === normalizarNome(divisaoNome));
    if (daDivisao.length === 1) return { status: "ok", conta: daDivisao[0] };
  }
  return { status: "ambigua", candidatas };
}

export interface LinhaResolvida {
  indice: number;
  date: string;
  description: string;
  cents: number; // positivo
  tipo: TipoImportacao;
  contaId: string | null;
  contaDestinoId: string | null;
  pago: boolean;
}

export interface SugestaoPar {
  tipo: "transferencia" | "pagamento_fatura";
  saidaIndice: number; // índice da linha de saída (despesa) no arquivo
  entradaIndice: number | null; // índice da linha de entrada, quando o par está no arquivo
  existenteId: string | null; // lançamento já gravado que fecha o par, quando fora do arquivo
  diasDiferenca: number;
  motivo: string;
}

function diasEntre(a: string, b: string): number {
  const da = Date.parse(a + "T00:00:00Z");
  const db = Date.parse(b + "T00:00:00Z");
  return Math.abs(Math.round((da - db) / 86400000));
}

// Detecta pares prováveis dentro do arquivo: uma saída (despesa) e uma
// entrada (receita) de mesmo valor, em contas diferentes, a no máximo
// ±2 dias (D-220-1). Cada linha entra em no máximo um par; em empate,
// vence a menor distância em dias. Só sugere — converter é confirmação
// da pessoa na prévia.
export function detectarParesNoArquivo(linhas: LinhaResolvida[]): SugestaoPar[] {
  const sugestoes: SugestaoPar[] = [];
  const usadas = new Set<number>();
  const saidas = linhas.filter((l) => l.tipo === "despesa" && l.contaId);
  const entradas = linhas.filter((l) => l.tipo === "receita" && l.contaId);
  const candidatos: { s: LinhaResolvida; e: LinhaResolvida; dias: number }[] = [];
  for (const s of saidas) {
    for (const e of entradas) {
      if (s.cents !== e.cents) continue;
      if (s.contaId === e.contaId) continue;
      const dias = diasEntre(s.date, e.date);
      if (dias > 2) continue;
      candidatos.push({ s, e, dias });
    }
  }
  candidatos.sort((a, b) => a.dias - b.dias || a.s.indice - b.s.indice);
  for (const c of candidatos) {
    if (usadas.has(c.s.indice) || usadas.has(c.e.indice)) continue;
    usadas.add(c.s.indice);
    usadas.add(c.e.indice);
    sugestoes.push({
      tipo: "transferencia",
      saidaIndice: c.s.indice,
      entradaIndice: c.e.indice,
      existenteId: null,
      diasDiferenca: c.dias,
      motivo: c.dias === 0
        ? "mesmo valor, contas diferentes, mesmo dia — parece transferência"
        : `mesmo valor, contas diferentes, ${c.dias} dia(s) de diferença — parece transferência`,
    });
  }
  return sugestoes;
}
