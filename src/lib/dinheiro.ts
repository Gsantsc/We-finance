// Dinheiro: como e' guardado, como e' somado e como e' exibido.
//
// ---------------------------------------------------------------------------
// DECISAO DE DOMINIO — o sinal NAO existe no banco
// ---------------------------------------------------------------------------
// transactions.amount_cents e' bigint e SEMPRE POSITIVO (ha um CHECK no banco:
// transactions_amount_nonneg). O sentido do dinheiro vem de transactions.type,
// que e' 'income' ou 'expense'. O mesmo vale para bills.amount, goals.*,
// budgets.amount e accounts.balance - todos magnitudes, exceto accounts.balance,
// que e' saldo e pode ser negativo de verdade (cartao, cheque especial).
//
// Consequencia pratica, e a origem do bug de dupla negacao:
//   - as agregacoes (v_monthly_overview, resumoDoMes) devolvem MAGNITUDES.
//     `saiu = 4560.32` quer dizer "sairam 4.560,32", nao "-4.560,32".
//   - o sinal e' aplicado UMA VEZ, na hora de mostrar.
//
// Por isso formatarDinheiro/<Money> recebem o fluxo em vez de confiar no sinal
// do numero: com "saida" o valor e' forcado a negativo via -Math.abs(), entao
// passar 4560.32 ou -4560.32 da o mesmo resultado. Dupla negacao fica impossivel
// por construcao, e nao por disciplina de quem chama.
//
// Valores em reais circulam como number apenas na BORDA (API -> tela). Toda
// conta que importa acontece em centavos inteiros no banco ou em rules.ts.

import { lerValorBR } from "./rules";

export type Fluxo =
  | "entrada" // dinheiro que chega: positivo, verde
  | "saida" // dinheiro que sai: negativo, vermelho
  | "auto" // o proprio numero manda (ex.: sobra, saldo, variacao)
  | "neutro"; // magnitude pura, sem sinal nem cor (ex.: um alvo de meta)

export const MOEDAS = ["BRL","USD","EUR","GBP","MXN","ARS"] as const;
export function moedaAtual(): string {
  if (typeof window === "undefined") return "BRL";
  const m = localStorage.getItem("wf_moeda") || "BRL";
  return (MOEDAS as readonly string[]).includes(m) ? m : "BRL";
}
export function idiomaAtual(): string {
  if (typeof window === "undefined") return "pt-BR";
  return localStorage.getItem("wf_idioma") || "pt-BR";
}
function fmt() { return new Intl.NumberFormat(idiomaAtual(), { style: "currency", currency: moedaAtual() }); }

// Sinal explicito para saida/entrada. O "−" e' o menos tipografico (U+2212),
// nao o hifen: alinha melhor com os digitos tabulares das tabelas.
const MENOS = "−";

export function valorComFluxo(valor: number, fluxo: Fluxo = "auto"): number {
  if (fluxo === "saida") return -Math.abs(valor);
  if (fluxo === "entrada") return Math.abs(valor);
  if (fluxo === "neutro") return Math.abs(valor);
  return valor;
}

export function formatarDinheiro(valor: number, fluxo: Fluxo = "auto"): string {
  const v = valorComFluxo(valor, fluxo);
  // Zero nunca leva sinal: "−R$ 0,00" e' ruido e sugere um debito que nao existe.
  if (v === 0) return fmt().format(0);
  if (v < 0) return `${MENOS}${fmt().format(Math.abs(v))}`;
  return fmt().format(v);
}

// Classe de cor correspondente, para a cor nunca discordar do sinal.
export function corDoFluxo(valor: number, fluxo: Fluxo = "auto"): string {
  const v = valorComFluxo(valor, fluxo);
  if (v === 0) return "text-ink";
  return v < 0 ? "text-clay" : "text-pine-600";
}

// ---------------------------------------------------------------------------
// Campo de valor: mascara em centavos na moeda ESCOLHIDA, sem converter.
//
// O valor guardado nao muda quando a pessoa troca a moeda - so o simbolo
// e o formato mudam (R$ 1.500,50 vira $1,500.50 com o mesmo numero).
// Digitar anda pelos centavos: 1 -> 0,01, 12 -> 0,12, 123 -> 1,23.
// Colar "1.500,50" ou "1500.50" cai no mesmo valor, porque a mascara
// le so os digitos como centavos.
// ---------------------------------------------------------------------------

export function simboloMoedaAtual(): string {
  return (
    fmt()
      .formatToParts(0)
      .find((p) => p.type === "currency")?.value ?? "R$"
  );
}

/** Formata centavos inteiros como o campo mostra: simbolo + agrupado + 2 casas. */
export function formatarCentavosCampo(
  centavos: number,
  moeda: string = moedaAtual(),
  idioma: string = idiomaAtual()
): string {
  const f = new Intl.NumberFormat(idioma, { style: "currency", currency: moeda });
  const v = centavos / 100;
  if (v < 0) return `${MENOS}${f.format(Math.abs(v))}`;
  return f.format(v);
}

/**
 * Le o texto cru do campo (o que a pessoa digitou/colou, ja com simbolo
 * e separadores da mascara) e devolve centavos inteiros, ou null se
 * nao ha digito nenhum (campo vazio).
 */
export function centavosDoTextoCampo(
  texto: string,
  permitirNegativo = false
): number | null {
  const digitos = texto.replace(/\D/g, "");
  if (!digitos) return null;
  const centavos = Number(digitos.replace(/^0+(?=\d)/, ""));
  if (!Number.isFinite(centavos)) return null;
  const negativo = permitirNegativo && /[-−]/.test(texto);
  return negativo ? -centavos : centavos;
}

/** Valor canonico do estado ("4145.56") -> texto formatado do campo. */
export function textoCampoMoeda(valorCanonico: string | number): string {
  if (valorCanonico === "" || valorCanonico == null) return "";
  const n = typeof valorCanonico === "number" ? valorCanonico : lerValorBR(valorCanonico);
  if (n == null || !Number.isFinite(n)) return "";
  return formatarCentavosCampo(Math.round(n * 100));
}

/** Centavos -> valor canonico do estado ("4145.56"), que os parsers ja leem. */
export function canonicoDosCentavos(centavos: number | null): string {
  if (centavos == null) return "";
  return (centavos / 100).toFixed(2);
}
