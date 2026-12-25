// Regra D0 (inicio do controle) + sinal pelo tipo.
//
// D0 e' o mes em que a pessoa comecou a controlar (db.inicio no Meu
// Controle, households.inicio_controle aqui, 'YYYY-MM'). O passado
// anterior ao D0 NAO suja o presente:
// - saldo = saldoInicial (o saldo NA data de corte) + movimentos de
//   meses >= D0; lancamento pre-D0 nao move saldo de novo;
// - resultado/pendentes/faturas so contam competencia >= D0;
// - fixa antiga so gera ocorrencia a partir do D0 (gerar_a_partir_de).
// Sem D0 (null), nada e' cortado: casa que nunca importou segue igual.
//
// Sinal: o TIPO define, o valor e' magnitude. Receita/salario e'
// positivo mesmo se a origem gravou negativo; despesa e' negativa na
// exibicao mesmo se veio positiva. No banco amount_cents/bills.amount
// sao sempre >= 0 (ver dinheiro.ts).

export function mesD0Valido(v: unknown): v is string {
  return typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
}

/** Mes 'YYYY-MM' de uma data 'YYYY-MM-DD' ou de um mes ja pronto. */
export function mesDe(dataOuMes: string): string {
  return String(dataOuMes).slice(0, 7);
}

/** A data/mes esta antes da trava D0? Sem D0, nunca esta. */
export function antesDoInicioControle(
  dataOuMes: string | null | undefined,
  d0: string | null | undefined
): boolean {
  if (!d0 || !dataOuMes) return false;
  return mesDe(dataOuMes) < d0;
}

export function aPartirDoInicioControle(
  dataOuMes: string | null | undefined,
  d0: string | null | undefined
): boolean {
  return !antesDoInicioControle(dataOuMes, d0);
}

/** Primeiro mes em que algo pode gerar/contar: max(mes, D0). */
export function clampMesD0(
  mes: string | null | undefined,
  d0: string | null | undefined
): string | null {
  if (mes && d0) return mes > d0 ? mes : d0;
  return mes ?? d0 ?? null;
}

function semAcento(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/**
 * Categoria que e' entrada por definicao (salario/vale/renda). Serve
 * para a linha sem tipo explicito nao virar despesa so porque o valor
 * veio negativo da origem: salario e' receita, positivo.
 */
export function ehCategoriaReceita(nome: string | null | undefined): boolean {
  if (!nome) return false;
  const n = semAcento(nome);
  return (
    n.startsWith("salario") ||
    n.startsWith("vale alimenta") ||
    n.startsWith("vale refei") ||
    n === "renda" ||
    n.startsWith("renda ") ||
    n.startsWith("outras receitas")
  );
}

/** Fatia do painel (SALARIO/VA/VR/INVESTIMENTO) pelo nome da categoria. */
export function painelFatiaPorNome(
  nome: string | null | undefined
): "SALARIO" | "VA" | "VR" | "INVESTIMENTO" | null {
  if (!nome) return null;
  const n = semAcento(nome);
  if (n.startsWith("vale alimenta")) return "VA";
  if (n.startsWith("vale refei")) return "VR";
  if (n.startsWith("investimento")) return "INVESTIMENTO";
  if (n.startsWith("salario")) return "SALARIO";
  return null;
}

export type TipoComSinal =
  | "receita"
  | "despesa"
  | "transferencia"
  | "pagamento_fatura"
  | "income"
  | "expense"
  | "estorno";

/**
 * Valor com o sinal do TIPO (reais): receita/estorno positivo,
 * despesa/transferencia/pagamento de fatura negativo (saiu da conta).
 * A magnitude e' a do valor informado, venha ele com o sinal que vier.
 */
export function valorComSinalDoTipo(tipo: TipoComSinal, valor: number): number {
  const magnitude = Math.abs(valor);
  return tipo === "receita" || tipo === "income" || tipo === "estorno"
    ? magnitude
    : -magnitude;
}

/** Magnitude em centavos (inteiro >= 0) de um valor em reais. */
export function magnitudeCents(valorReais: number): number {
  return Math.round(Math.abs(valorReais) * 100);
}

/** Magnitude de um bigint em texto (backup), sem passar por float. */
export function magnitudeBigintTexto(v: string): string {
  return v.startsWith("-") ? v.slice(1) : v;
}
