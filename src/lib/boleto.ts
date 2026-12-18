// Leitura de boleto e carnê (1.3.0) — regras puras, sem I/O.
//
// A câmera lê o código de barras (44 dígitos) ou a pessoa cola a linha
// digitável (47 dígitos na cobrança, 48 na arrecadação). Daqui saem valor e
// vencimento para a prévia editável — nada é gravado sem confirmação.
// Os dígitos verificadores são conferidos: código com DV errado volta com
// `valido: false` e a tela avisa para conferir, em vez de fingir certeza.

export type BoletoLido = {
  /** Código de barras de 44 dígitos, já reconstruído. */
  codigoBarras: string;
  valorCents: number | null;
  /** "YYYY-MM-DD" ou null quando o fator é 0000 (sem vencimento). */
  vencimento: string | null;
  /** Dígitos verificadores conferem? */
  valido: boolean;
  tipo: "cobranca" | "arrecadacao";
};

function soDigitos(s: string): string {
  return s.replace(/\D/g, "");
}

// Módulo 10 (linha digitável): pesos 2,1 alternados da direita para a esquerda.
export function digitoMod10(campo: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = campo.length - 1; i >= 0; i--) {
    const produto = Number(campo[i]) * peso;
    soma += produto > 9 ? Math.floor(produto / 10) + (produto % 10) : produto;
    peso = peso === 2 ? 1 : 2;
  }
  const resto = soma % 10;
  return resto === 0 ? 0 : 10 - resto;
}

// Módulo 11 (DV geral do código de barras, pesos 2..9 da direita p/ esquerda).
export function digitoMod11(codigoSemDv: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = codigoSemDv.length - 1; i >= 0; i--) {
    soma += Number(codigoSemDv[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const dv = 11 - (soma % 11);
  return dv === 0 || dv === 10 || dv === 11 ? 1 : dv;
}

// Fator de vencimento -> data. Ciclo antigo: dias desde 07/10/1997.
// Ciclo novo (Febraban): em 22/02/2025 o fator reiniciou em 1000, então
// fatores >= 1000 podem pertencer aos dois ciclos. Escolhemos a data do
// ciclo novo quando ela cai a partir de 22/02/2025 e a do ciclo antigo já
// ficou para trás em relação a hoje; sem `hoje`, o ciclo antigo manda
// (comportamento clássico, determinístico para teste).
export function vencimentoDoFator(fator: number, hoje?: string): string | null {
  if (!Number.isFinite(fator) || fator <= 0) return null;
  const baseAntiga = Date.UTC(1997, 9, 7);
  const antiga = new Date(baseAntiga + fator * 86400000).toISOString().slice(0, 10);
  if (fator < 1000) return antiga;
  const baseNova = Date.UTC(2025, 1, 22);
  const nova = new Date(baseNova + (fator - 1000) * 86400000).toISOString().slice(0, 10);
  if (!hoje) return antiga;
  // Os dois ciclos produzem datas candidatas; a certa é a mais próxima de
  // hoje (boleto emitido agora vence perto de agora, não décadas adiante).
  const distancia = (d: string) => Math.abs(Date.parse(d) - Date.parse(hoje));
  return distancia(nova) < distancia(antiga) ? nova : antiga;
}

function valorDoCodigo(valor10: string): number | null {
  const cents = Number(valor10);
  return Number.isFinite(cents) && cents > 0 ? cents : null;
}

// Código de barras de cobrança (44): banco(3) moeda(1) DV(1) fator(4) valor(10) livre(25)
function lerCodigoBarrasCobranca(codigo: string, hoje?: string): BoletoLido {
  const semDv = codigo.slice(0, 4) + codigo.slice(5);
  const valido = digitoMod11(semDv) === Number(codigo[4]);
  return {
    codigoBarras: codigo,
    valorCents: valorDoCodigo(codigo.slice(9, 19)),
    vencimento: vencimentoDoFator(Number(codigo.slice(5, 9)), hoje),
    valido,
    tipo: "cobranca",
  };
}

// Arrecadação (código começa com 8): valor nas posições 4-14 (11 dígitos,
// com DV de valor na posição 3 quando o identificador de valor é 6/7/8/9).
function lerCodigoBarrasArrecadacao(codigo: string): BoletoLido {
  const identificadorValor = codigo[2];
  const valorBruto = codigo.slice(4, 15);
  // Identificadores 8/9: valor em centavos; 6/7: quantidade (sem valor em R$).
  const valorCents =
    identificadorValor === "8" || identificadorValor === "9"
      ? valorDoCodigo(valorBruto)
      : null;
  // DV geral (posição 4): módulo 10 para identificadores 6/7, módulo 11
  // para 8/9, calculado sobre os demais 43 dígitos.
  const resto = codigo.slice(0, 3) + codigo.slice(4);
  const dvEsperado =
    identificadorValor === "8" || identificadorValor === "9"
      ? digitoMod11(resto)
      : digitoMod10(resto);
  return {
    codigoBarras: codigo,
    valorCents,
    vencimento: null, // arrecadação não carrega fator de vencimento no código
    valido: dvEsperado === Number(codigo[3]),
    tipo: "arrecadacao",
  };
}

// Linha digitável de cobrança (47): três campos com DV mod10 + DV geral +
// fator/valor. Reconstrói o código de barras e confere todos os DVs.
function lerLinhaDigitavelCobranca(linha: string, hoje?: string): BoletoLido {
  const campo1 = linha.slice(0, 10);
  const campo2 = linha.slice(10, 21);
  const campo3 = linha.slice(21, 32);
  const dvGeral = linha[32];
  const fatorValor = linha.slice(33, 47);
  const dvsOk =
    digitoMod10(campo1.slice(0, 9)) === Number(campo1[9]) &&
    digitoMod10(campo2.slice(0, 10)) === Number(campo2[10]) &&
    digitoMod10(campo3.slice(0, 10)) === Number(campo3[10]);
  const codigo =
    campo1.slice(0, 4) +
    dvGeral +
    fatorValor +
    campo1.slice(4, 9) +
    campo2.slice(0, 10) +
    campo3.slice(0, 10);
  const lido = lerCodigoBarrasCobranca(codigo, hoje);
  return { ...lido, valido: dvsOk && lido.valido };
}

// Linha digitável de arrecadação (48): quatro campos de 11 + DV mod10.
function lerLinhaDigitavelArrecadacao(linha: string): BoletoLido {
  const campos = [0, 12, 24, 36].map((i) => linha.slice(i, i + 12));
  const dvsOk = campos.every((c) => digitoMod10(c.slice(0, 11)) === Number(c[11]));
  const codigo = campos.map((c) => c.slice(0, 11)).join("");
  const lido = lerCodigoBarrasArrecadacao(codigo);
  return { ...lido, valido: dvsOk };
}

// Ponto de entrada: aceita código de barras (44), linha digitável (47/48)
// ou texto com o código no meio (ex.: colado de um PDF/e-mail).
export function lerBoleto(texto: string, hoje?: string): BoletoLido | null {
  const digitos = soDigitos(texto);
  if (digitos.length === 44) {
    return digitos.startsWith("8")
      ? lerCodigoBarrasArrecadacao(digitos)
      : lerCodigoBarrasCobranca(digitos, hoje);
  }
  if (digitos.length === 47) return lerLinhaDigitavelCobranca(digitos, hoje);
  if (digitos.length === 48) return lerLinhaDigitavelArrecadacao(digitos);
  // Texto maior: procura a primeira sequência plausível.
  const m = texto.match(/[\d][\d.\s]{42,60}\d/);
  if (m) {
    const d = soDigitos(m[0]);
    if (d.length >= 44 && d.length <= 48) return lerBoleto(d, hoje);
  }
  return null;
}

export type ParcelaCarne = {
  numero: number;
  valorCents: number | null;
  vencimento: string | null;
  valido: boolean;
  codigoBarras: string;
};

// Carnê: várias linhas digitáveis/códigos (um por parcela), colados ou
// lidos em sequência pela câmera. Ordena por vencimento e numera.
export function lerCarne(texto: string, hoje?: string): ParcelaCarne[] {
  // Candidatos: linha digitável formatada (com pontos/espaços) ou sequência
  // crua de 44-48 dígitos. Coletados por posição para não fundir parcelas.
  const candidatos: { inicio: number; texto: string }[] = [];
  const formatada = /\d{5}\.?\d{5}\s?\d{5}\.?\d{6}\s?\d{5}\.?\d{6}\s?\d\s?\d{14}/g;
  const crua = /\b\d{44,48}\b/g;
  for (const re of [formatada, crua]) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(texto)) != null) {
      candidatos.push({ inicio: m.index, texto: m[0] });
    }
  }
  // Linhas soltas com separadores variados (coladas de PDF): dígitos da linha.
  for (const linha of texto.split(/\n|;/)) {
    const d = soDigitos(linha);
    if (d.length >= 44 && d.length <= 48) {
      candidatos.push({ inicio: texto.indexOf(linha), texto: d });
    }
  }
  candidatos.sort((a, b) => a.inicio - b.inicio);
  const parcelas: ParcelaCarne[] = [];
  const vistos = new Set<string>();
  for (const c of candidatos) {
    const boleto = lerBoleto(c.texto, hoje);
    if (!boleto || vistos.has(boleto.codigoBarras)) continue;
    vistos.add(boleto.codigoBarras);
    parcelas.push({
      numero: 0,
      valorCents: boleto.valorCents,
      vencimento: boleto.vencimento,
      valido: boleto.valido,
      codigoBarras: boleto.codigoBarras,
    });
  }
  parcelas.sort((a, b) => (a.vencimento ?? "9999").localeCompare(b.vencimento ?? "9999"));
  parcelas.forEach((p, i) => (p.numero = i + 1));
  return parcelas;
}

// Monta uma linha digitável válida a partir de um código de barras de
// cobrança — usado nos testes e para exibir o código de forma legível.
export function linhaDigitavelDoCodigo(codigo: string): string | null {
  if (codigo.length !== 44 || codigo.startsWith("8")) return null;
  const campo1 = codigo.slice(0, 4) + codigo.slice(19, 24);
  const campo2 = codigo.slice(24, 34);
  const campo3 = codigo.slice(34, 44);
  return (
    campo1 + digitoMod10(campo1) +
    campo2 + digitoMod10(campo2) +
    campo3 + digitoMod10(campo3) +
    codigo[4] +
    codigo.slice(5, 19)
  );
}
