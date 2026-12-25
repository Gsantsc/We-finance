// Gerador de PDF do WeFinance, sem biblioteca externa.
//
// O documento usa Noto Sans regular/negrito em subset Latin/WinAnsi
// EMbutida no arquivo (src/lib/fontesPdf.ts). Isso evita o PDF abrir
// em branco ou trocar de fonte no celular/visualizador, problema das
// fontes base nao embutidas. O conteudo e as fontes saem comprimidos.
//
// A API e' de layout, nao de desenho livre: cabecalho, cards, grafico
// de barras, tabelas com quebra de linha e paginacao segura. Quem
// monta o extrato/fatura nao precisa conhecer coordenadas do PDF.

import { deflateSync } from "node:zlib";
import {
  FONTE_NEGRITO_BASE64,
  FONTE_REGULAR_BASE64,
  LARGURAS_NEGRITO,
  LARGURAS_REGULAR,
} from "./fontesPdf";
import { FINANCE_GLYPHS, LOGO_LOCKUP, WE_GLYPHS, type LogoGlyph } from "./logoWe";

export type FontePdf = "regular" | "negrito";
export type CorPdf = readonly [number, number, number];

// WinAnsi: byte no PDF -> Unicode. A maior parte coincide com Latin-1;
// a faixa 0x80-0x9F tem pontuacao propria.
const WINANSI_UNICODE: Record<number, number> = {
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026,
  0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160,
  0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d, 0x91: 0x2018, 0x92: 0x2019,
  0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014,
  0x98: 0x02dc, 0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153,
  0x9e: 0x017e, 0x9f: 0x0178,
};
const UNICODE_WINANSI = new Map<number, number>();
for (let b = 32; b <= 255; b++) UNICODE_WINANSI.set(WINANSI_UNICODE[b] ?? b, b);

const SUBSTITUICOES: Record<string, string> = {
  "\u00a0": " ",
  "\u2212": "-",
  "\u2192": "->",
  "\u2713": "OK",
  "\u26a0": "!",
  "\u00b7": "•",
};

export function textoSeguroPdf(texto: string): string {
  let saida = "";
  for (const c of String(texto ?? "")) {
    if (SUBSTITUICOES[c]) saida += SUBSTITUICOES[c];
    else if (UNICODE_WINANSI.has(c.codePointAt(0) ?? 0)) saida += c;
    else if (c === "\n" || c === "\t") saida += " ";
    // Emoji/simbolos fora do subset nao entram: documento financeiro
    // precisa abrir igual em todo visualizador.
  }
  return saida.replace(/\s+/g, " ").trim();
}

function bytesPdf(texto: string): Buffer {
  const bytes: number[] = [];
  for (const c of textoSeguroPdf(texto)) {
    const byte = UNICODE_WINANSI.get(c.codePointAt(0) ?? 63) ?? 63;
    if (byte === 0x28 || byte === 0x29 || byte === 0x5c) bytes.push(0x5c);
    bytes.push(byte);
  }
  return Buffer.from(bytes);
}

function escaparPdf(texto: string): string {
  return bytesPdf(texto).toString("latin1");
}

export function larguraTextoPdf(texto: string, tamanho: number, fonte: FontePdf = "regular"): number {
  const larguras = fonte === "negrito" ? LARGURAS_NEGRITO : LARGURAS_REGULAR;
  let soma = 0;
  for (const c of textoSeguroPdf(texto)) {
    const byte = UNICODE_WINANSI.get(c.codePointAt(0) ?? 63) ?? 63;
    soma += larguras[Math.max(0, Math.min(223, byte - 32))] ?? 500;
  }
  return (soma / 1000) * tamanho;
}

export function quebrarTextoPdf(
  texto: string,
  larguraMaxima: number,
  tamanho: number,
  fonte: FontePdf = "regular",
  maxLinhas = 4
): string[] {
  const limpo = textoSeguroPdf(texto);
  if (!limpo) return [""];
  const palavras = limpo.split(" ");
  const linhas: string[] = [];
  let atual = "";
  const empurrar = () => {
    if (atual) linhas.push(atual);
    atual = "";
  };
  for (let palavra of palavras) {
    // Palavra gigante (link, nome sem espaco): quebra por caractere.
    while (larguraTextoPdf(palavra, tamanho, fonte) > larguraMaxima && palavra.length > 1) {
      let corte = palavra.length - 1;
      while (corte > 1 && larguraTextoPdf(palavra.slice(0, corte), tamanho, fonte) > larguraMaxima) corte--;
      if (atual) empurrar();
      linhas.push(palavra.slice(0, corte));
      palavra = palavra.slice(corte);
      if (linhas.length >= maxLinhas) break;
    }
    const candidata = atual ? `${atual} ${palavra}` : palavra;
    if (larguraTextoPdf(candidata, tamanho, fonte) <= larguraMaxima || !atual) atual = candidata;
    else {
      empurrar();
      atual = palavra;
    }
    if (linhas.length >= maxLinhas) break;
  }
  if (atual && linhas.length < maxLinhas) linhas.push(atual);
  if (linhas.length === maxLinhas) {
    const resto = palavras.join(" ");
    if (resto.length > linhas.join(" ").length) {
      let ultima = linhas[maxLinhas - 1];
      while (ultima.length > 1 && larguraTextoPdf(`${ultima}…`, tamanho, fonte) > larguraMaxima) {
        ultima = ultima.slice(0, -1).trimEnd();
      }
      linhas[maxLinhas - 1] = `${ultima}…`;
    }
  }
  return linhas.length ? linhas : [""];
}

function truncarPdf(texto: string, largura: number, tamanho: number, fonte: FontePdf = "regular"): string {
  const limpo = textoSeguroPdf(texto);
  if (larguraTextoPdf(limpo, tamanho, fonte) <= largura) return limpo;
  let corte = limpo;
  while (corte.length > 1 && larguraTextoPdf(`${corte}…`, tamanho, fonte) > largura) {
    corte = corte.slice(0, -1).trimEnd();
  }
  return `${corte}…`;
}

export type ColunaPdf = {
  titulo: string;
  largura: number;
  alinhamento?: "esquerda" | "direita" | "centro";
};

export type CelulaPdf = {
  texto: string;
  detalhe?: string;
  fonte?: FontePdf;
  cor?: CorPdf;
  corDetalhe?: CorPdf;
};

export type CardResumoPdf = {
  rotulo: string;
  valor: string;
  detalhe?: string;
  cor?: CorPdf;
  fundo?: CorPdf;
};

export type BarraGraficoPdf = {
  rotulo: string;
  valor: string;
  percentual: number; // 0-100
  detalhe?: string;
  cor?: CorPdf;
};

export type OpcoesDocumentoPdf = {
  tituloDocumento?: string;
  assunto?: string;
  autor?: string;
  palavrasChave?: string;
};

// A4. Margem menor que a antiga para caber composicao completa sem
// apertar a leitura no celular; rodape e cabecalho repetem por pagina.
const PAGINA = { largura: 595.28, altura: 841.89 };
const MARGEM = 36;
const LARGURA_UTIL = PAGINA.largura - MARGEM * 2;
const TOPO = PAGINA.altura - 42;
const BASE = MARGEM + 28;

const TINTA: CorPdf = [0.11, 0.16, 0.14];
const CINZA: CorPdf = [0.38, 0.45, 0.41];
const VERDE: CorPdf = [0.07, 0.34, 0.23];
const VERDE_ESCURO: CorPdf = [0.05, 0.22, 0.16];
const VERDE_CLARO: CorPdf = [0.91, 0.96, 0.93];
const DOURADO: CorPdf = [0.78, 0.55, 0.13];
const VERMELHO: CorPdf = [0.68, 0.24, 0.16];
const FUNDO: CorPdf = [0.98, 0.97, 0.94];
const LINHA: CorPdf = [0.82, 0.86, 0.83];
const BRANCO: CorPdf = [1, 1, 1];

function rgb(cor: CorPdf): string {
  return cor.map((n) => n.toFixed(3)).join(" ");
}


// --- Marca WeFinance vetorial (mesmos glifos do app, src/lib/logoWe.ts) ---
// Os caminhos SVG usam M/L/Q/Z com y para cima a partir da linha de base;
// aqui viram operadores de caminho do PDF (Q vira curva cubica equivalente).
const OURO_LOGO: CorPdf = [0.906, 0.718, 0.353]; // honeySoft
const CREME_LOGO: CorPdf = [0.984, 0.973, 0.945]; // cream
const PINHO_MARCA: CorPdf = [0.11, 0.227, 0.192]; // pine

function caminhoGlifoPdf(
  glyph: LogoGlyph,
  origemX: number,
  linhaBaseY: number,
  escala: number
): string {
  const px = (x: number) => (origemX + (glyph.x + x) * escala).toFixed(2);
  const py = (y: number) => (linhaBaseY + y * escala).toFixed(2);
  const tokens = glyph.d.match(/[MLQZ]|-?\d*\.?\d+/g) ?? [];
  const ops: string[] = [];
  let i = 0;
  let atual: [number, number] = [0, 0];
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === "M" || cmd === "L") {
      const x = num(), y = num();
      ops.push(`${px(x)} ${py(y)} ${cmd === "M" ? "m" : "l"}`);
      atual = [x, y];
    } else if (cmd === "Q") {
      const cx = num(), cy = num(), x = num(), y = num();
      const c1x = atual[0] + (2 / 3) * (cx - atual[0]);
      const c1y = atual[1] + (2 / 3) * (cy - atual[1]);
      const c2x = x + (2 / 3) * (cx - x);
      const c2y = y + (2 / 3) * (cy - y);
      ops.push(`${px(c1x)} ${py(c1y)} ${px(c2x)} ${py(c2y)} ${px(x)} ${py(y)} c`);
      atual = [x, y];
    } else if (cmd === "Z") {
      ops.push("h");
    }
  }
  return ops.join(" ");
}

function grupoLogoPdf(
  glyphs: LogoGlyph[],
  grupoX: number,
  x: number,
  linhaBaseY: number,
  escala: number,
  cor: CorPdf
): string {
  const caminhos = glyphs
    .map((g) => caminhoGlifoPdf(g, x + grupoX * escala, linhaBaseY, escala))
    .join(" ");
  return `${rgb(cor)} rg ${caminhos} f`;
}

/** Logo completo "We Finance" vetorial; devolve a altura ocupada. */
function logoCompletoPdf(x: number, linhaBaseY: number, largura: number): string {
  const escala = largura / 3800;
  return [
    grupoLogoPdf(WE_GLYPHS, LOGO_LOCKUP.weX, x, linhaBaseY, escala, OURO_LOGO),
    grupoLogoPdf(FINANCE_GLYPHS, LOGO_LOCKUP.financeX, x, linhaBaseY, escala, CREME_LOGO),
  ].join("\n");
}

/** So o "We", grande e translucido, como marca d'agua da pagina. */
function marcaDaguaPdf(): string {
  const largura = 340;
  const escala = largura / 1120;
  const x = (PAGINA.largura - largura) / 2;
  const linhaBaseY = PAGINA.altura / 2 - (720 * escala) / 2;
  const caminho = WE_GLYPHS.map((g) =>
    caminhoGlifoPdf(g, x + LOGO_LOCKUP.weX * escala, linhaBaseY, escala)
  ).join(" ");
  // Alpha baixo via ExtGState: aparece sobre o fundo sem competir com
  // texto, tabelas ou valores (leitura continua limpa).
  return `q /GSmarca gs ${rgb(PINHO_MARCA)} rg ${caminho} f Q`;
}

export class DocumentoPdf {
  private paginas: string[] = [];
  private atual: string[] = [];
  private y = TOPO;
  private rodapeTexto: string;
  private opcoes: OpcoesDocumentoPdf;
  private tituloDocumento = "";

  constructor(rodapeTexto: string, opcoes: OpcoesDocumentoPdf = {}) {
    this.rodapeTexto = rodapeTexto;
    this.opcoes = opcoes;
    this.tituloDocumento = opcoes.tituloDocumento ?? "";
    this.desenharFundo();
  }

  private desenharFundo() {
    this.retangulo(0, 0, PAGINA.largura, PAGINA.altura, FUNDO);
    if (this.paginas.length > 0) {
      // Logo completo pequeno no topo das paginas seguintes (fundo claro:
      // "Finance" em pinho para nao sumir no creme).
      const escalaTopo = 86 / 3800;
      this.atual.push(
        grupoLogoPdf(WE_GLYPHS, LOGO_LOCKUP.weX, MARGEM, PAGINA.altura - 29, escalaTopo, [0.663, 0.443, 0.11]),
        grupoLogoPdf(FINANCE_GLYPHS, LOGO_LOCKUP.financeX, MARGEM, PAGINA.altura - 29, escalaTopo, PINHO_MARCA)
      );
      if (this.tituloDocumento) {
        this.textoAbsoluto(
          truncarPdf(this.tituloDocumento, 330, 8, "regular"),
          MARGEM,
          PAGINA.altura - 27,
          8,
          "regular",
          CINZA,
          "direita",
          LARGURA_UTIL
        );
      }
      this.linha(MARGEM, PAGINA.altura - 34, PAGINA.largura - MARGEM, 0.7, LINHA);
      this.y = PAGINA.altura - 52;
    } else {
      this.y = TOPO;
    }
  }

  novaPagina() {
    this.paginas.push(this.atual.join("\n"));
    this.atual = [];
    this.desenharFundo();
  }

  /** Garante altura sem deixar titulo/cabecalho orfao no pe da pagina. */
  reservar(alturaNecessaria: number): boolean {
    if (this.y - alturaNecessaria < BASE) {
      this.novaPagina();
      return true;
    }
    return false;
  }

  private retangulo(x: number, yBase: number, largura: number, altura: number, cor: CorPdf) {
    this.atual.push(`${rgb(cor)} rg ${x.toFixed(1)} ${yBase.toFixed(1)} ${largura.toFixed(1)} ${altura.toFixed(1)} re f`);
  }

  private retanguloBorda(
    x: number,
    yBase: number,
    largura: number,
    altura: number,
    fundo: CorPdf,
    borda: CorPdf = LINHA,
    espessura = 0.7
  ) {
    this.atual.push(
      `${rgb(fundo)} rg ${rgb(borda)} RG ${espessura} w ` +
        `${x.toFixed(1)} ${yBase.toFixed(1)} ${largura.toFixed(1)} ${altura.toFixed(1)} re B`
    );
  }

  private linha(x1: number, y: number, x2: number, espessura = 0.7, cor: CorPdf = LINHA) {
    this.atual.push(`${rgb(cor)} RG ${espessura} w ${x1.toFixed(1)} ${y.toFixed(1)} m ${x2.toFixed(1)} ${y.toFixed(1)} l S`);
  }

  private textoAbsoluto(
    texto: string,
    x: number,
    y: number,
    tamanho: number,
    fonte: FontePdf = "regular",
    cor: CorPdf = TINTA,
    alinhamento: "esquerda" | "direita" | "centro" = "esquerda",
    larguraCaixa = LARGURA_UTIL
  ) {
    const fonteId = fonte === "negrito" ? "F2" : "F1";
    let posX = x;
    const largura = larguraTextoPdf(texto, tamanho, fonte);
    if (alinhamento === "direita") posX = x + larguraCaixa - largura;
    if (alinhamento === "centro") posX = x + (larguraCaixa - largura) / 2;
    this.atual.push(
      `BT /${fonteId} ${tamanho} Tf ${rgb(cor)} rg ` +
        `1 0 0 1 ${posX.toFixed(1)} ${y.toFixed(1)} Tm (${escaparPdf(texto)}) Tj ET`
    );
  }

  private texto(
    texto: string,
    x: number,
    tamanho: number,
    fonte: FontePdf = "regular",
    cor: CorPdf = TINTA,
    alinhamento: "esquerda" | "direita" | "centro" = "esquerda",
    larguraCaixa = LARGURA_UTIL
  ) {
    this.textoAbsoluto(texto, x, this.y, tamanho, fonte, cor, alinhamento, larguraCaixa);
  }

  titulo(texto: string, etiqueta = "WEFINANCE") {
    this.tituloDocumento = textoSeguroPdf(texto);
    const altura = 96;
    this.reservar(altura + 12);
    const topo = this.y + 14;
    this.retangulo(MARGEM, topo - altura, LARGURA_UTIL, altura, VERDE_ESCURO);
    this.retangulo(MARGEM, topo - altura, 5, altura, DOURADO);
    // Logo completo no cabecalho (vetorial, mesmos glifos do app) e a
    // etiqueta do documento alinhada a direita na mesma faixa.
    this.atual.push(logoCompletoPdf(MARGEM + 18, topo - 34, 168));
    this.textoAbsoluto(
      etiqueta.toUpperCase(),
      MARGEM,
      topo - 27,
      8,
      "negrito",
      [0.92, 0.78, 0.45],
      "direita",
      LARGURA_UTIL - 18
    );
    const linhas = quebrarTextoPdf(texto, LARGURA_UTIL - 36, 21, "negrito", 2);
    linhas.forEach((linha, i) => {
      this.textoAbsoluto(linha, MARGEM + 18, topo - 66 - i * 22, 21, "negrito", BRANCO);
    });
    this.y = topo - altura - 16;
  }

  subtitulo(texto: string) {
    for (const linha of quebrarTextoPdf(texto, LARGURA_UTIL, 9.5, "regular", 2)) {
      this.reservar(14);
      this.texto(linha, MARGEM, 9.5, "regular", CINZA);
      this.y -= 14;
    }
  }

  /** Bloco de identificacao: rotulo pequeno + valor, em grade. */
  identificacao(itens: { rotulo: string; valor: string }[]) {
    if (!itens.length) return;
    const colunas = itens.length >= 4 ? 4 : itens.length;
    const linhas = Math.ceil(itens.length / colunas);
    const altura = linhas * 34 + 10;
    this.reservar(altura + 8);
    const topo = this.y + 8;
    this.retanguloBorda(MARGEM, topo - altura, LARGURA_UTIL, altura, BRANCO);
    const larguraColuna = LARGURA_UTIL / colunas;
    itens.forEach((item, i) => {
      const col = i % colunas;
      const lin = Math.floor(i / colunas);
      const x = MARGEM + col * larguraColuna + 10;
      const y = topo - 18 - lin * 34;
      this.textoAbsoluto(item.rotulo.toUpperCase(), x, y, 6.8, "negrito", CINZA);
      const valorLinhas = quebrarTextoPdf(item.valor, larguraColuna - 18, 8.8, "negrito", 2);
      valorLinhas.forEach((linha, j) => this.textoAbsoluto(linha, x, y - 13 - j * 10, 8.8, "negrito", TINTA));
    });
    this.y = topo - altura - 14;
  }

  secao(texto: string, detalhe?: string) {
    this.reservar(detalhe ? 92 : 62);
    this.y -= 4;
    this.retangulo(MARGEM, this.y - 2, 4, 15, DOURADO);
    this.texto(texto, MARGEM + 11, 12.5, "negrito", VERDE_ESCURO);
    this.y -= 16;
    if (detalhe) {
      for (const linha of quebrarTextoPdf(detalhe, LARGURA_UTIL - 11, 8.6, "regular", 2)) {
        this.texto(linha, MARGEM + 11, 8.6, "regular", CINZA);
        this.y -= 12;
      }
    }
    this.y -= 4;
  }

  cardsResumo(cards: CardResumoPdf[]) {
    if (!cards.length) return;
    const colunas = cards.length >= 4 ? 4 : cards.length;
    const linhas = Math.ceil(cards.length / colunas);
    const alturaCard = 62;
    const espaco = 8;
    const alturaTotal = linhas * alturaCard + (linhas - 1) * espaco;
    this.reservar(alturaTotal + 10);
    const larguraCard = (LARGURA_UTIL - espaco * (colunas - 1)) / colunas;
    const topo = this.y + 6;
    cards.forEach((card, i) => {
      const col = i % colunas;
      const lin = Math.floor(i / colunas);
      const x = MARGEM + col * (larguraCard + espaco);
      const yBase = topo - (lin + 1) * alturaCard - lin * espaco;
      this.retanguloBorda(x, yBase, larguraCard, alturaCard, card.fundo ?? BRANCO);
      this.retangulo(x, yBase + alturaCard - 4, larguraCard, 4, card.cor ?? VERDE);
      this.textoAbsoluto(
        truncarPdf(card.rotulo.toUpperCase(), larguraCard - 18, 6.7, "negrito"),
        x + 9,
        yBase + alturaCard - 18,
        6.7,
        "negrito",
        CINZA
      );
      let tamanhoValor = 13;
      while (tamanhoValor > 8.5 && larguraTextoPdf(card.valor, tamanhoValor, "negrito") > larguraCard - 18) {
        tamanhoValor -= 0.5;
      }
      this.textoAbsoluto(card.valor, x + 9, yBase + 27, tamanhoValor, "negrito", card.cor ?? TINTA);
      if (card.detalhe) {
        this.textoAbsoluto(
          truncarPdf(card.detalhe, larguraCard - 18, 7.4, "regular"),
          x + 9,
          yBase + 13,
          7.4,
          "regular",
          CINZA
        );
      }
    });
    this.y = topo - alturaTotal - 14;
  }

  graficoBarras(barras: BarraGraficoPdf[]) {
    if (!barras.length) return;
    const alturaLinha = 27;
    this.reservar(barras.length * alturaLinha + 8);
    for (const barra of barras) {
      const rotuloLargura = 150;
      const valorLargura = 112;
      const barraX = MARGEM + rotuloLargura;
      const barraLargura = LARGURA_UTIL - rotuloLargura - valorLargura;
      this.texto(truncarPdf(barra.rotulo, rotuloLargura - 10, 8.6, "negrito"), MARGEM, 8.6, "negrito", TINTA);
      if (barra.detalhe) {
        this.textoAbsoluto(
          truncarPdf(barra.detalhe, rotuloLargura - 10, 7.2, "regular"),
          MARGEM,
          this.y - 10,
          7.2,
          "regular",
          CINZA
        );
      }
      this.retangulo(barraX, this.y - 8, barraLargura, 9, [0.89, 0.92, 0.9]);
      const preenchimento = Math.max(2, Math.min(100, barra.percentual) / 100 * barraLargura);
      this.retangulo(barraX, this.y - 8, preenchimento, 9, barra.cor ?? VERDE);
      this.texto(
        barra.valor,
        barraX + barraLargura + 8,
        8.6,
        "negrito",
        barra.cor ?? TINTA,
        "direita",
        valorLargura - 8
      );
      this.y -= alturaLinha;
    }
    this.y -= 4;
  }

  linhaResumo(rotulo: string, valor: string, destaque = false, corValor?: CorPdf) {
    this.reservar(destaque ? 22 : 17);
    const tamanho = destaque ? 10.5 : 9.3;
    const rotuloLinhas = quebrarTextoPdf(rotulo, LARGURA_UTIL - 150, tamanho, destaque ? "negrito" : "regular", 2);
    rotuloLinhas.forEach((linha, i) => {
      this.texto(linha, MARGEM, tamanho, destaque ? "negrito" : "regular", destaque ? TINTA : CINZA);
      if (i === 0) this.texto(valor, MARGEM, tamanho, "negrito", corValor ?? TINTA, "direita");
      this.y -= destaque ? 16 : 14;
    });
    if (destaque) {
      this.linha(MARGEM, this.y + 7, PAGINA.largura - MARGEM, 0.8, LINHA);
      this.y -= 9;
    }
  }

  separador() {
    this.reservar(12);
    this.linha(MARGEM, this.y, PAGINA.largura - MARGEM, 0.7, LINHA);
    this.y -= 12;
  }

  caixaDestaque(titulo: string, texto: string, cor: CorPdf = VERDE) {
    const linhas = quebrarTextoPdf(texto, LARGURA_UTIL - 28, 8.8, "regular", 4);
    const altura = 28 + linhas.length * 12;
    this.reservar(altura + 10);
    const topo = this.y + 8;
    this.retanguloBorda(MARGEM, topo - altura, LARGURA_UTIL, altura, VERDE_CLARO, [0.72, 0.84, 0.76]);
    this.retangulo(MARGEM, topo - altura, 5, altura, cor);
    this.textoAbsoluto(titulo, MARGEM + 14, topo - 18, 9.5, "negrito", VERDE_ESCURO);
    linhas.forEach((linha, i) => {
      this.textoAbsoluto(linha, MARGEM + 14, topo - 34 - i * 12, 8.8, "regular", TINTA);
    });
    this.y = topo - altura - 14;
  }

  grupoDia(titulo: string, resumo?: string) {
    // Grupo + cabecalho da tabela + primeira linha andam juntos:
    // nada de faixa do dia orfa no pe da pagina.
    this.reservar(112);
    const topo = this.y + 8;
    this.retangulo(MARGEM, topo - 25, LARGURA_UTIL, 25, [0.88, 0.93, 0.9]);
    this.textoAbsoluto(titulo.toUpperCase(), MARGEM + 10, topo - 17, 8.5, "negrito", VERDE_ESCURO);
    if (resumo) {
      this.textoAbsoluto(resumo, MARGEM, topo - 17, 8.3, "negrito", CINZA, "direita", LARGURA_UTIL - 10);
    }
    this.y = topo - 31;
  }

  /**
   * Tabela profissional: cabecalho repetido, zebra, celula principal
   * com detalhe embaixo e quebra de texto (sem cortar descricao).
   * Nenhuma linha e' partida entre paginas.
   */
  tabela(colunas: ColunaPdf[], linhas: CelulaPdf[][], opcoes: { cabecalho?: boolean } = {}) {
    const cabecalho = opcoes.cabecalho ?? true;
    const alturaCabecalho = 22;
    const desenharCabecalho = () => {
      if (!cabecalho) return;
      this.reservar(alturaCabecalho + 18);
      const topo = this.y + 8;
      this.retangulo(MARGEM, topo - alturaCabecalho, LARGURA_UTIL, alturaCabecalho, VERDE_ESCURO);
      let x = MARGEM;
      for (const col of colunas) {
        this.textoAbsoluto(
          truncarPdf(col.titulo.toUpperCase(), col.largura - 12, 7.2, "negrito"),
          x + 6,
          topo - 15,
          7.2,
          "negrito",
          BRANCO,
          col.alinhamento ?? "esquerda",
          col.largura - 12
        );
        x += col.largura;
      }
      this.y = topo - alturaCabecalho - 5;
    };

    desenharCabecalho();
    linhas.forEach((linha, indice) => {
      const preparadas = linha.map((celula, idx) => {
        const col = colunas[idx];
        const largura = (col?.largura ?? 100) - 12;
        return {
          celula,
          principais: quebrarTextoPdf(celula.texto, largura, 8.7, celula.fonte ?? "regular", 3),
          detalhes: celula.detalhe
            ? quebrarTextoPdf(celula.detalhe, largura, 7.3, "regular", 2)
            : [],
        };
      });
      const maxLinhas = Math.max(...preparadas.map((p) => p.principais.length + p.detalhes.length), 1);
      const alturaLinha = Math.max(24, 12 + maxLinhas * 10.5);
      if (this.y - alturaLinha < BASE) {
        this.novaPagina();
        desenharCabecalho();
      }
      const topo = this.y + 7;
      if (indice % 2 === 1) this.retangulo(MARGEM, topo - alturaLinha, LARGURA_UTIL, alturaLinha, [0.94, 0.96, 0.94]);
      let x = MARGEM;
      preparadas.forEach((p, idx) => {
        const col = colunas[idx];
        if (!col) return;
        let yy = topo - 13;
        for (const texto of p.principais) {
          this.textoAbsoluto(
            texto,
            x + 6,
            yy,
            8.7,
            p.celula.fonte ?? "regular",
            p.celula.cor ?? TINTA,
            col.alinhamento ?? "esquerda",
            col.largura - 12
          );
          yy -= 10.5;
        }
        for (const texto of p.detalhes) {
          this.textoAbsoluto(
            texto,
            x + 6,
            yy,
            7.3,
            "regular",
            p.celula.corDetalhe ?? CINZA,
            col.alinhamento ?? "esquerda",
            col.largura - 12
          );
          yy -= 10.5;
        }
        x += col.largura;
      });
      this.linha(MARGEM, topo - alturaLinha, PAGINA.largura - MARGEM, 0.45, [0.88, 0.9, 0.88]);
      this.y = topo - alturaLinha - 4;
    });
    this.y -= 6;
  }

  nota(texto: string) {
    for (const linha of quebrarTextoPdf(texto, LARGURA_UTIL, 8.5, "regular", 6)) {
      this.reservar(13);
      this.texto(linha, MARGEM, 8.5, "regular", CINZA);
      this.y -= 12;
    }
    this.y -= 3;
  }

  gerar(): Buffer {
    if (this.atual.length > 0) this.paginas.push(this.atual.join("\n"));
    const total = this.paginas.length;
    const objetos: Buffer[] = [];
    const adicionar = (conteudo: Buffer | string): number => {
      objetos.push(typeof conteudo === "string" ? Buffer.from(conteudo, "latin1") : conteudo);
      return objetos.length;
    };
    const stream = (dados: Buffer, extras = ""): Buffer => {
      const comprimido = deflateSync(dados, { level: 9 });
      return Buffer.concat([
        Buffer.from(`<< /Length ${comprimido.length} /Filter /FlateDecode ${extras}>>\nstream\n`, "latin1"),
        comprimido,
        Buffer.from("\nendstream", "latin1"),
      ]);
    };

    const fonte = (base64: string, larguras: readonly number[], nome: string, negrito: boolean) => {
      const arquivo = Buffer.from(base64, "base64");
      const idArquivo = adicionar(stream(arquivo, `/Length1 ${arquivo.length} `));
      const idDescritor = adicionar(
        `<< /Type /FontDescriptor /FontName /${nome} /Flags 32 ` +
          `/FontBBox [-1000 -500 2000 1100] /ItalicAngle 0 /Ascent 1069 /Descent -293 ` +
          `/CapHeight 714 /StemV ${negrito ? 120 : 80} /FontFile2 ${idArquivo} 0 R >>`
      );
      // ToUnicode: extracao/busca devolve o caractere certo, inclusive acento.
      let cmap = "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n" +
        "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n" +
        "/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<20> <FF>\nendcodespacerange\n";
      const entradas: string[] = [];
      for (let b = 32; b <= 255; b++) {
        const unicode = WINANSI_UNICODE[b] ?? b;
        entradas.push(`<${b.toString(16).padStart(2, "0").toUpperCase()}> <${unicode.toString(16).padStart(4, "0").toUpperCase()}>`);
      }
      for (let i = 0; i < entradas.length; i += 100) {
        const bloco = entradas.slice(i, i + 100);
        cmap += `${bloco.length} beginbfchar\n${bloco.join("\n")}\nendbfchar\n`;
      }
      cmap += "endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend";
      const idToUnicode = adicionar(stream(Buffer.from(cmap, "latin1")));
      return adicionar(
        `<< /Type /Font /Subtype /TrueType /BaseFont /${nome} /Encoding /WinAnsiEncoding ` +
          `/FirstChar 32 /LastChar 255 /Widths [${larguras.join(" ")}] ` +
          `/FontDescriptor ${idDescritor} 0 R /ToUnicode ${idToUnicode} 0 R >>`
      );
    };

    const fonteRegular = fonte(FONTE_REGULAR_BASE64, LARGURAS_REGULAR, "WEFNTA+NotoSans", false);
    const fonteNegrito = fonte(FONTE_NEGRITO_BASE64, LARGURAS_NEGRITO, "WEFNTB+NotoSans-Bold", true);

    const idMarca = adicionar("<< /Type /ExtGState /ca 0.07 /CA 0.07 >>");
    const idsPaginas: number[] = [];
    this.paginas.forEach((conteudo, i) => {
      const rodape =
        `${rgb(LINHA)} RG 0.6 w ${MARGEM} ${MARGEM + 8} m ${PAGINA.largura - MARGEM} ${MARGEM + 8} l S\n` +
        `BT /F1 7.5 Tf ${rgb(CINZA)} rg 1 0 0 1 ${MARGEM} ${(MARGEM - 6).toFixed(1)} Tm (${escaparPdf(this.rodapeTexto)}) Tj ET\n` +
        `BT /F1 7.5 Tf ${rgb(CINZA)} rg 1 0 0 1 ${(PAGINA.largura - MARGEM - larguraTextoPdf(`Página ${i + 1} de ${total}`, 7.5)).toFixed(1)} ${(MARGEM - 6).toFixed(1)} Tm (${escaparPdf(`Página ${i + 1} de ${total}`)}) Tj ET`;
      const idConteudo = adicionar(stream(Buffer.from(`${conteudo}\n${marcaDaguaPdf()}\n${rodape}`, "latin1")));
      const idPagina = adicionar(
        `<< /Type /Page /Parent 0 0 R /MediaBox [0 0 ${PAGINA.largura} ${PAGINA.altura}] ` +
          `/Resources << /Font << /F1 ${fonteRegular} 0 R /F2 ${fonteNegrito} 0 R >> /ExtGState << /GSmarca ${idMarca} 0 R >> >> ` +
          `/Contents ${idConteudo} 0 R >>`
      );
      idsPaginas.push(idPagina);
    });

    const idPaginas = adicionar(
      `<< /Type /Pages /Kids [${idsPaginas.map((id) => `${id} 0 R`).join(" ")}] /Count ${total} >>`
    );
    for (const id of idsPaginas) {
      objetos[id - 1] = Buffer.from(
        objetos[id - 1].toString("latin1").replace("/Parent 0 0 R", `/Parent ${idPaginas} 0 R`),
        "latin1"
      );
    }
    const idCatalogo = adicionar(
      `<< /Type /Catalog /Pages ${idPaginas} 0 R /PageMode /UseNone /Lang (pt-BR) >>`
    );
    const titulo = this.opcoes.tituloDocumento || this.tituloDocumento || "WeFinance";
    const textoInfo = (valor: string) =>
      `<FEFF${[...textoSeguroPdf(valor)].map((c) => (c.codePointAt(0) ?? 63).toString(16).padStart(4, "0").toUpperCase()).join("")}>`;
    const idInfo = adicionar(
      `<< /Title ${textoInfo(titulo)} /Author ${textoInfo(this.opcoes.autor ?? "WeFinance")} ` +
        `/Subject ${textoInfo(this.opcoes.assunto ?? titulo)} ` +
        `/Keywords ${textoInfo(this.opcoes.palavrasChave ?? "WeFinance, extrato, fatura")} ` +
        `/Creator (WeFinance) /Producer (WeFinance PDF) >>`
    );

    const partes: Buffer[] = [Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n", "latin1")];
    const offsets: number[] = [0];
    let posicao = partes[0].length;
    objetos.forEach((obj, i) => {
      offsets.push(posicao);
      const cabecalho = Buffer.from(`${i + 1} 0 obj\n`, "latin1");
      const rodape = Buffer.from("\nendobj\n", "latin1");
      partes.push(cabecalho, obj, rodape);
      posicao += cabecalho.length + obj.length + rodape.length;
    });

    const inicioXref = posicao;
    let xref = `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objetos.length; i++) {
      xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
    }
    xref +=
      `trailer\n<< /Size ${objetos.length + 1} /Root ${idCatalogo} 0 R /Info ${idInfo} 0 R >>\n` +
      `startxref\n${inicioXref}\n%%EOF\n`;
    partes.push(Buffer.from(xref, "latin1"));
    return Buffer.concat(partes);
  }
}

export {
  VERDE as PDF_VERDE,
  VERDE_ESCURO as PDF_VERDE_ESCURO,
  VERMELHO as PDF_VERMELHO,
  CINZA as PDF_CINZA,
  DOURADO as PDF_DOURADO,
  TINTA as PDF_TINTA,
  LARGURA_UTIL as PDF_LARGURA_UTIL,
};
