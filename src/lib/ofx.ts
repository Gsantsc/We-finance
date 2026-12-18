// Parser de extrato OFX (1.3.0) — regras puras, sem I/O.
//
// OFX é o formato que os bancos exportam ("extrato OFX/Money"). A versão
// 1.x é SGML (tags sem fechamento); a 2.x é XML. Este parser lê os dois
// com o mesmo caminho: extrai os blocos STMTTRN e, de cada um, tipo, data,
// valor, FITID e descrição. O FITID é o identificador único do lançamento
// no banco — é ele que impede importar o mesmo extrato duas vezes.

export type LinhaOfx = {
  /** "YYYY-MM-DD" */
  date: string;
  description: string;
  /** Reais com sinal: negativo = gasto, positivo = entrada. */
  amount: number;
  fitid: string | null;
  /** TRNTYPE original (DEBIT, CREDIT, PAYMENT...). */
  tipoOfx: string | null;
};

function campo(bloco: string, tag: string): string | null {
  // SGML: <TAG>valor (sem fechamento). XML: <TAG>valor</TAG>.
  const re = new RegExp(`<${tag}>([^<\\r\\n]+)`, "i");
  const m = bloco.match(re);
  return m ? m[1].trim() : null;
}

// DTPOSTED: YYYYMMDD[HHMMSS][.mmm][[gmt offset:tz]] -> "YYYY-MM-DD"
export function dataOfx(bruta: string | null): string | null {
  if (!bruta) return null;
  const m = bruta.trim().match(/^(\d{4})(\d{2})(\d{2})/);
  if (!m) return null;
  const [, y, mo, d] = m;
  const mes = Number(mo);
  const dia = Number(d);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  return `${y}-${mo}-${d}`;
}

// TRNAMT: "-13.50" ou "1500.00" (ponto decimal; alguns bancos usam vírgula).
export function valorOfx(bruto: string | null): number | null {
  if (!bruto) return null;
  const limpo = bruto.trim().replace(/\s/g, "");
  const normalizado = limpo.includes(",") && !limpo.includes(".")
    ? limpo.replace(",", ".")
    : limpo;
  const n = Number(normalizado);
  return Number.isFinite(n) ? n : null;
}

const TIPOS_GASTO = new Set([
  "DEBIT", "PAYMENT", "CHECK", "ATM", "POS", "FEE", "SRVCHG", "DIRECTDEBIT", "REPEATPMT",
]);
const TIPOS_ENTRADA = new Set(["CREDIT", "DEP", "DIRECTDEP", "INT", "DIV"]);

export function parseOfx(texto: string): LinhaOfx[] {
  const src = texto.replace(/^﻿/, "");
  const blocos = src.match(/<STMTTRN>[\s\S]*?(?=<STMTTRN>|<\/BANKTRANLIST>|<\/CCSTMTTRNRS>|$)/gi) ?? [];
  const linhas: LinhaOfx[] = [];
  for (const bloco of blocos) {
    const date = dataOfx(campo(bloco, "DTPOSTED") ?? campo(bloco, "DTUSER"));
    const amountBruto = valorOfx(campo(bloco, "TRNAMT"));
    if (!date || amountBruto == null || amountBruto === 0) continue;
    const tipoOfx = (campo(bloco, "TRNTYPE") ?? "").toUpperCase() || null;
    // O sinal do TRNAMT manda; o TRNTYPE só corrige quando o banco manda
    // valor positivo para um débito conhecido.
    let amount = amountBruto;
    if (amount > 0 && tipoOfx && TIPOS_GASTO.has(tipoOfx)) amount = -amount;
    if (amount < 0 && tipoOfx && TIPOS_ENTRADA.has(tipoOfx)) amount = Math.abs(amount);
    const description = (
      campo(bloco, "MEMO") ||
      campo(bloco, "NAME") ||
      campo(bloco, "PAYEE") ||
      "Lançamento do extrato"
    ).replace(/\s+/g, " ").trim().slice(0, 300);
    linhas.push({
      date,
      description,
      amount,
      fitid: campo(bloco, "FITID"),
      tipoOfx,
    });
  }
  return linhas;
}

export function pareceOfx(texto: string): boolean {
  return /OFXHEADER|<OFX>|<STMTTRN>/i.test(texto.slice(0, 4000));
}
