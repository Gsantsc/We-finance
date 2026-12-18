// Leitura de cupom fiscal NFC-e pelo QR Code (1.3.0) — regras puras.
//
// O QR da NFC-e carrega a chave de acesso (44 dígitos) e, na versão 2,
// o valor total da nota. Da chave saem UF, mês/ano de emissão, CNPJ do
// emissor e número da nota. A consulta à SEFAZ para listar os itens é
// feita pela tela como MELHOR ESFORÇO: se a rede/CORS falhar, a prévia
// segue com o que o QR trouxe e a pessoa edita — nunca trava o fluxo.

export type NfceLida = {
  chave: string;
  uf: string;
  /** "YYYY-MM" da emissão (a chave não carrega o dia). */
  mesEmissao: string;
  cnpj: string;
  modelo: string;
  numero: string;
  valorCents: number | null;
  /** URL original do QR (para a tentativa de consulta à SEFAZ). */
  url: string | null;
};

const UFS: Record<string, string> = {
  "11": "RO", "12": "AC", "13": "AM", "14": "RR", "15": "PA", "16": "AP",
  "17": "TO", "21": "MA", "22": "PI", "23": "CE", "24": "RN", "25": "PB",
  "26": "PE", "27": "AL", "28": "SE", "29": "BA", "31": "MG", "32": "ES",
  "33": "RJ", "35": "SP", "41": "PR", "42": "SC", "43": "RS", "50": "MS",
  "51": "MT", "52": "GO", "53": "DF",
};

// DV da chave de acesso: módulo 11 com pesos 2..9 da direita para a esquerda.
export function chaveNfceValida(chave: string): boolean {
  if (!/^\d{44}$/.test(chave)) return false;
  let soma = 0;
  let peso = 2;
  for (let i = 42; i >= 0; i--) {
    soma += Number(chave[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  const dv = resto === 0 || resto === 1 ? 0 : 11 - resto;
  return dv === Number(chave[43]);
}

function extrairChave(texto: string): string | null {
  // Direto: 44 dígitos seguidos.
  const direta = texto.match(/\b(\d{44})\b/);
  if (direta && chaveNfceValida(direta[1])) return direta[1];
  // Dentro da URL: parâmetro p= (formato chave|versao|...) ou chNFe=.
  try {
    const url = new URL(texto.trim());
    const p = url.searchParams.get("p") ?? url.searchParams.get("chNFe") ?? "";
    const dentro = p.match(/(\d{44})/);
    if (dentro && chaveNfceValida(dentro[1])) return dentro[1];
  } catch {
    // não é URL; segue para a busca genérica
  }
  const generica = texto.match(/(\d{44})/);
  if (generica && chaveNfceValida(generica[1])) return generica[1];
  return null;
}

function extrairValor(texto: string): number | null {
  // QR versão 2: p=chave|2|ambiente|data|valor|icms|digest|... — o valor
  // é o primeiro campo decimal depois dos três primeiros.
  const p = texto.match(/[?&]p=([^&]+)/);
  if (p) {
    const campos = decodeURIComponent(p[1]).split("|");
    for (let i = 3; i < campos.length; i++) {
      const m = campos[i].match(/^(\d+)\.(\d{2})$/);
      if (m) return Number(m[1]) * 100 + Number(m[2]);
    }
  }
  // Versão 1 traz parâmetros nomeados (vNF).
  const vnf = texto.match(/[?&]vNF=([\d.]+)/);
  if (vnf) {
    const v = Number(vnf[1]);
    if (Number.isFinite(v) && v > 0) return Math.round(v * 100);
  }
  return null;
}

export function lerNfce(texto: string): NfceLida | null {
  const chave = extrairChave(texto);
  if (!chave) return null;
  const ano = 2000 + Number(chave.slice(2, 4));
  const mes = chave.slice(4, 6);
  let url: string | null = null;
  try {
    url = new URL(texto.trim()).toString();
  } catch {
    url = null;
  }
  return {
    chave,
    uf: UFS[chave.slice(0, 2)] ?? chave.slice(0, 2),
    mesEmissao: `${ano}-${mes}`,
    cnpj: chave.slice(6, 20),
    modelo: chave.slice(20, 22),
    numero: String(Number(chave.slice(25, 34))),
    valorCents: extrairValor(texto),
    url,
  };
}

// Melhor esforço sobre a página da SEFAZ: procura um "valor total" no HTML
// retornado. Retorna null quando não encontra — a tela então usa só o QR.
export function extrairValorDaPaginaSefaz(html: string): number | null {
  const texto = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const m = texto.match(/valor\s*(?:total|a\s*pagar)[^0-9]{0,40}([\d.]+,\d{2})/i);
  if (!m) return null;
  const v = Number(m[1].replace(/\./g, "").replace(",", "."));
  return Number.isFinite(v) && v > 0 ? Math.round(v * 100) : null;
}

// Descrição sugerida para a prévia (a pessoa edita antes de salvar).
export function descricaoNfce(nfce: NfceLida): string {
  return `Compra cupom fiscal ${nfce.numero} (${nfce.uf})`;
}
