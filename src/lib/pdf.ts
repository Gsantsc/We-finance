// Gerador de PDF minimo, sem dependencia externa (Versao 1.4.0).
//
// Por que nao uma biblioteca? O extrato precisa de texto, tabela e
// paginacao - nada alem disso. Uma lib de PDF somaria centenas de KB
// ao bundle do servidor e uma superficie nova para auditar; este
// arquivo escreve o PDF direto (objetos + xref), com as fontes base
// Helvetica do proprio formato. Se um dia o PDF precisar de imagem ou
// grafico, ai sim vale trocar por uma lib.
//
// Texto sai em WinAnsi (o subconjunto latino das fontes base): acentos
// do portugues funcionam; emoji e simbolos fora do mapa viram texto
// simples ou somem - extrato e' documento, nao precisa de emoji.

type Fonte = "regular" | "negrito";

// Mapa dos caracteres latinos mais comuns para WinAnsi. O que nao esta
// aqui e nao e' ASCII vira '?' apenas se nao tiver substituto simples.
const WINANSI: Record<string, number> = {
  "À": 0xc0, "Á": 0xc1, "Â": 0xc2, "Ã": 0xc3, "Ä": 0xc4, "Å": 0xc5, "Æ": 0xc6,
  "Ç": 0xc7, "È": 0xc8, "É": 0xc9, "Ê": 0xca, "Ë": 0xcb, "Ì": 0xcc, "Í": 0xcd,
  "Î": 0xce, "Ï": 0xcf, "Ð": 0xd0, "Ñ": 0xd1, "Ò": 0xd2, "Ó": 0xd3, "Ô": 0xd4,
  "Õ": 0xd5, "Ö": 0xd6, "Ø": 0xd8, "Ù": 0xd9, "Ú": 0xda, "Û": 0xdb, "Ü": 0xdc,
  "Ý": 0xdd, "Þ": 0xde, "ß": 0xdf, "à": 0xe0, "á": 0xe1, "â": 0xe2, "ã": 0xe3,
  "ä": 0xe4, "å": 0xe5, "æ": 0xe6, "ç": 0xe7, "è": 0xe8, "é": 0xe9, "ê": 0xea,
  "ë": 0xeb, "ì": 0xec, "í": 0xed, "î": 0xee, "ï": 0xef, "ð": 0xf0, "ñ": 0xf1,
  "ò": 0xf2, "ó": 0xf3, "ô": 0xf4, "õ": 0xf5, "ö": 0xf6, "ø": 0xf8, "ù": 0xf9,
  "ú": 0xfa, "û": 0xfb, "ü": 0xfc, "ý": 0xfd, "þ": 0xfe, "ÿ": 0xff,
  "–": 0x96, "—": 0x97, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94,
  "•": 0x95, "…": 0x85, "€": 0x80, "−": 0x2d,
};

// Larguras aproximadas da Helvetica (unidades de 1000) para os
// caracteres que aparecem num extrato. Precisao de tipografia nao e'
// o objetivo: basta alinhar coluna de valor a direita sem estourar.
const LARGURAS: Record<string, number> = {
  " ": 278, "!": 278, '"': 355, "#": 556, $: 556, "%": 889, "&": 667, "'": 222,
  "(": 333, ")": 333, "*": 389, "+": 584, ",": 278, "-": 333, ".": 278, "/": 278,
  ":": 278, ";": 278, "<": 584, "=": 584, ">": 584, "?": 556, "@": 1015,
  "[": 278, "\\": 278, "]": 278, "^": 469, _: 556, "`": 222, "{": 334, "|": 260,
  "}": 334, "~": 584, "–": 556, "—": 1000, "•": 556, "…": 1000,
  "R": 722,
};
for (let d = 0; d <= 9; d++) LARGURAS[String(d)] = 556;
for (const c of "ABCDEFGHJKLMNOPQRSTUVWXYZ") LARGURAS[c] = 667;
LARGURAS["I"] = 278;
LARGURAS["M"] = 833;
LARGURAS["W"] = 944;
for (const c of "abcdefghijklmnopqrstuvwxyz") LARGURAS[c] = 500;
LARGURAS["i"] = 278;
LARGURAS["j"] = 278;
LARGURAS["l"] = 278;
LARGURAS["f"] = 278;
LARGURAS["t"] = 278;
LARGURAS["r"] = 333;
LARGURAS["m"] = 833;
LARGURAS["w"] = 722;
for (const c of "ÀÁÂÃÄÅÇÈÉÊËÌÍÎÏÑÒÓÔÕÖÙÚÛÜÝ") LARGURAS[c] = 667;
for (const c of "àáâãäåçèéêëìíîïñòóôõöùúûüýÿ") LARGURAS[c] = 500;

function larguraTexto(texto: string, tamanho: number): number {
  let soma = 0;
  for (const c of texto) soma += LARGURAS[c] ?? 500;
  return (soma / 1000) * tamanho;
}

// Converte para bytes WinAnsi e escapa o que o PDF exige.
function bytesPdf(texto: string): Buffer {
  const bytes: number[] = [];
  for (const c of texto) {
    const codigo = c.codePointAt(0) ?? 63;
    if (codigo < 128) {
      if (c === "(" || c === ")" || c === "\\") bytes.push(0x5c);
      bytes.push(codigo);
    } else if (WINANSI[c] != null) {
      bytes.push(WINANSI[c]);
    } else if (codigo <= 0xff) {
      bytes.push(codigo);
    }
    // Fora do WinAnsi (emoji etc.): simplesmente nao entra.
  }
  return Buffer.from(bytes);
}

function escaparPdf(texto: string): string {
  return bytesPdf(texto).toString("latin1");
}

export type ColunaPdf = {
  titulo: string;
  largura: number;
  alinhamento?: "esquerda" | "direita" | "centro";
};

export type CelulaPdf = {
  texto: string;
  fonte?: Fonte;
  /** Cor do texto em RGB 0-1; padrao: tinta escura. */
  cor?: [number, number, number];
};

// A4 em pontos. Margens generosas: extrato e' para ler e imprimir.
const PAGINA = { largura: 595, altura: 842 };
const MARGEM = 42;
const LARGURA_UTIL = PAGINA.largura - MARGEM * 2;
const TINTA: [number, number, number] = [0.12, 0.14, 0.13];
const CINZA: [number, number, number] = [0.42, 0.47, 0.44];
const VERDE: [number, number, number] = [0.1, 0.35, 0.24];
const VERMELHO: [number, number, number] = [0.62, 0.25, 0.18];

export class DocumentoPdf {
  private paginas: string[] = [];
  private atual: string[] = [];
  private y = 0;
  private rodapeTexto: string;

  constructor(rodapeTexto: string) {
    this.rodapeTexto = rodapeTexto;
    this.novaPagina();
  }

  private novaPagina() {
    if (this.atual.length > 0) this.paginas.push(this.atual.join("\n"));
    this.atual = [];
    this.y = PAGINA.altura - MARGEM;
  }

  private texto(
    texto: string,
    x: number,
    tamanho: number,
    fonte: Fonte = "regular",
    cor: [number, number, number] = TINTA,
    alinhamento: "esquerda" | "direita" | "centro" = "esquerda",
    larguraCaixa = LARGURA_UTIL
  ) {
    const fonteId = fonte === "negrito" ? "F2" : "F1";
    let posX = x;
    if (alinhamento === "direita") posX = x + larguraCaixa - larguraTexto(texto, tamanho);
    if (alinhamento === "centro") posX = x + (larguraCaixa - larguraTexto(texto, tamanho)) / 2;
    this.atual.push(
      `BT /${fonteId} ${tamanho} Tf ${cor[0]} ${cor[1]} ${cor[2]} rg ` +
        `1 0 0 1 ${posX.toFixed(1)} ${this.y.toFixed(1)} Tm (${escaparPdf(texto)}) Tj ET`
    );
  }

  private linhaHorizontal(espessura = 0.6, cor: [number, number, number] = [0.82, 0.85, 0.83]) {
    this.atual.push(
      `${cor[0]} ${cor[1]} ${cor[2]} RG ${espessura} w ` +
        `${MARGEM} ${this.y.toFixed(1)} m ${PAGINA.largura - MARGEM} ${this.y.toFixed(1)} l S`
    );
  }

  private garantirEspaco(alturaNecessaria: number) {
    if (this.y - alturaNecessaria < MARGEM + 24) this.novaPagina();
  }

  titulo(texto: string) {
    this.garantirEspaco(30);
    this.texto(texto, MARGEM, 19, "negrito");
    this.y -= 8;
    this.linhaHorizontal(1.4, VERDE);
    this.y -= 16;
  }

  subtitulo(texto: string) {
    this.garantirEspaco(18);
    this.texto(texto, MARGEM, 9.5, "regular", CINZA);
    this.y -= 14;
  }

  secao(texto: string) {
    this.garantirEspaco(26);
    this.y -= 4;
    this.texto(texto.toUpperCase(), MARGEM, 9, "negrito", VERDE);
    this.y -= 15;
  }

  // Linha "rotulo ........ valor" dos blocos de resumo.
  linhaResumo(rotulo: string, valor: string, destaque = false, corValor?: [number, number, number]) {
    this.garantirEspaco(16);
    const tamanho = destaque ? 11 : 9.5;
    this.texto(rotulo, MARGEM, tamanho, destaque ? "negrito" : "regular");
    this.texto(valor, MARGEM, tamanho, "negrito", corValor ?? TINTA, "direita");
    this.y -= destaque ? 17 : 14;
  }

  separador() {
    this.garantirEspaco(10);
    this.linhaHorizontal();
    this.y -= 10;
  }

  // Tabela com cabecalho repetido a cada pagina. Celula longa e'
  // cortada com reticencias na largura da coluna - extrato nao pode
  // vazar para fora da pagina.
  tabela(colunas: ColunaPdf[], linhas: CelulaPdf[][]) {
    const alturaLinha = 13.5;
    const desenharCabecalho = () => {
      this.garantirEspaco(alturaLinha + 8);
      let x = MARGEM;
      for (const col of colunas) {
        this.texto(
          col.titulo.toUpperCase(),
          x + 2,
          7.5,
          "negrito",
          CINZA,
          col.alinhamento ?? "esquerda",
          col.largura - 4
        );
        x += col.largura;
      }
      this.y -= 4;
      this.linhaHorizontal(0.9, [0.65, 0.7, 0.67]);
      this.y -= alturaLinha - 3;
    };

    desenharCabecalho();
    for (const linha of linhas) {
      if (this.y < MARGEM + 24) {
        this.novaPagina();
        desenharCabecalho();
      }
      let x = MARGEM;
      linha.forEach((celula, idx) => {
        const col = colunas[idx];
        if (!col) return;
        const tamanho = 8.6;
        let texto = celula.texto;
        const larguraMax = col.largura - 6;
        while (texto.length > 1 && larguraTexto(texto, tamanho) > larguraMax) {
          texto = texto.slice(0, -1);
        }
        if (texto !== celula.texto) texto = `${texto.slice(0, -1)}…`;
        this.texto(
          texto,
          x + 2,
          tamanho,
          celula.fonte ?? "regular",
          celula.cor ?? TINTA,
          col.alinhamento ?? "esquerda",
          col.largura - 4
        );
        x += col.largura;
      });
      this.y -= alturaLinha;
    }
    this.y -= 2;
  }

  nota(texto: string) {
    // Quebra manual em linhas de ate ~95 caracteres.
    const palavras = texto.split(/\s+/);
    let linha = "";
    const linhas: string[] = [];
    for (const p of palavras) {
      if (larguraTexto(`${linha} ${p}`, 8.4) > LARGURA_UTIL && linha) {
        linhas.push(linha);
        linha = p;
      } else {
        linha = linha ? `${linha} ${p}` : p;
      }
    }
    if (linha) linhas.push(linha);
    for (const l of linhas) {
      this.garantirEspaco(12);
      this.texto(l, MARGEM, 8.4, "regular", CINZA);
      this.y -= 11.5;
    }
    this.y -= 2;
  }

  // Fecha o documento: rodape com pagina em cada folha e a estrutura
  // de objetos/xref do PDF.
  gerar(): Buffer {
    if (this.atual.length > 0) this.paginas.push(this.atual.join("\n"));
    const total = this.paginas.length;

    const objetos: Buffer[] = [];
    const adicionar = (conteudo: Buffer | string): number => {
      objetos.push(typeof conteudo === "string" ? Buffer.from(conteudo, "latin1") : conteudo);
      return objetos.length; // ids comecam em 1
    };

    const fonteRegular = adicionar(
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
    );
    const fonteNegrito = adicionar(
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"
    );

    const idsPaginas: number[] = [];
    this.paginas.forEach((conteudo, i) => {
      const rodape =
        `BT /F1 7.5 Tf ${CINZA[0]} ${CINZA[1]} ${CINZA[2]} rg ` +
        `1 0 0 1 ${MARGEM} ${(MARGEM - 16).toFixed(1)} Tm (${escaparPdf(this.rodapeTexto)}) Tj ET\n` +
        `BT /F1 7.5 Tf ${CINZA[0]} ${CINZA[1]} ${CINZA[2]} rg ` +
        `1 0 0 1 ${(PAGINA.largura - MARGEM - larguraTexto(`Página ${i + 1} de ${total}`, 7.5)).toFixed(1)} ${(MARGEM - 16).toFixed(1)} Tm (${escaparPdf(`Página ${i + 1} de ${total}`)}) Tj ET`;
      const fluxo = Buffer.from(`${conteudo}\n${rodape}`, "latin1");
      const idConteudo = adicionar(
        Buffer.concat([
          Buffer.from(`<< /Length ${fluxo.length} >>\nstream\n`, "latin1"),
          fluxo,
          Buffer.from("\nendstream", "latin1"),
        ])
      );
      const idPagina = adicionar(
        `<< /Type /Page /Parent 0 0 R /MediaBox [0 0 ${PAGINA.largura} ${PAGINA.altura}] ` +
          `/Resources << /Font << /F1 ${fonteRegular} 0 R /F2 ${fonteNegrito} 0 R >> >> ` +
          `/Contents ${idConteudo} 0 R >>`
      );
      idsPaginas.push(idPagina);
    });

    const idPaginas = adicionar(
      `<< /Type /Pages /Kids [${idsPaginas.map((id) => `${id} 0 R`).join(" ")}] /Count ${total} >>`
    );
    // Corrige o /Parent das paginas agora que o id do Pages existe.
    for (const id of idsPaginas) {
      objetos[id - 1] = Buffer.from(
        objetos[id - 1].toString("latin1").replace("/Parent 0 0 R", `/Parent ${idPaginas} 0 R`),
        "latin1"
      );
    }
    const idCatalogo = adicionar(`<< /Type /Catalog /Pages ${idPaginas} 0 R >>`);

    const partes: Buffer[] = [Buffer.from("%PDF-1.4\n", "latin1")];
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
    xref += `trailer\n<< /Size ${objetos.length + 1} /Root ${idCatalogo} 0 R >>\nstartxref\n${inicioXref}\n%%EOF\n`;
    partes.push(Buffer.from(xref, "latin1"));

    return Buffer.concat(partes);
  }
}

export { VERDE as PDF_VERDE, VERMELHO as PDF_VERMELHO, CINZA as PDF_CINZA };
