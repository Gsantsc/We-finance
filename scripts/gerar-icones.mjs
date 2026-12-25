// Gera logo, icones, favicon e splash do WeFinance a partir do "We" atual:
// Instrument Serif italica dourada sobre o verde-pinho da marca. Os vetores
// vivem em src/lib/logoWe.ts (mesma fonte do componente LogoWe); aqui eles
// sao rasterizados sem biblioteca grafica, so com o zlib do Node.
//
// Rode com: npm run icones
//
// Saida em public/: icones PWA/iPhone, favicon, logos claro/escuro em PNG
// transparente, simbolos e splash screens do iPhone (apple-touch-startup).

import { deflateSync } from "node:zlib";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

// ---------- vetores da marca ----------

const fonte = readFileSync(path.join(process.cwd(), "src/lib/logoWe.ts"), "utf8");
function glyphs(nome) {
  const achado = fonte.match(new RegExp(`export const ${nome}[^=]*= (\\[.*\\]);`));
  if (!achado) throw new Error(`Nao achei ${nome} em src/lib/logoWe.ts`);
  return JSON.parse(achado[1]);
}
const WE = glyphs("WE_GLYPHS");
const FINANCE = glyphs("FINANCE_GLYPHS");

const CORES = {
  pineDeep: [0x14, 0x26, 0x1f],
  pine: [0x1c, 0x3a, 0x31],
  pine700: [0x27, 0x4b, 0x40],
  ivory: [0xf4, 0xef, 0xe4],
  cream: [0xfb, 0xf8, 0xf1],
  honeySoft: [0xe7, 0xb7, 0x5a],
  honeyDeep: [0xa9, 0x71, 0x1c],
};

// ---------- escrita de PNG ----------

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const corpo = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(corpo), 0);
  return Buffer.concat([len, corpo, crc]);
}

function png(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8 bits por canal
  ihdr[9] = 6; // RGBA

  const bruto = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const destino = y * (1 + width * 4);
    bruto[destino] = 0; // filtro 0 em cada linha
    rgba.copy(bruto, destino + 1, y * width * 4, (y + 1) * width * 4);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(bruto, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------- rasterizacao dos caminhos ----------

// Achata um caminho SVG (M/L/H/V/Q/Z, que e o que a fonte gera) em poligonos,
// ja transformado para coordenadas do canvas: [a,b,c,d,e,f] com
// x' = a*x + c*y + e, y' = b*x + d*y + f.
function poligonos(d, m) {
  const tokens = d.match(/[MLHVQZ]|-?\d*\.?\d+/g) || [];
  const contornos = [];
  let atual = null;
  let x = 0, y = 0, inicioX = 0, inicioY = 0, i = 0, comando = "";
  const ponto = (px, py) => [m[0] * px + m[2] * py + m[4], m[1] * px + m[3] * py + m[5]];
  const numero = () => Number(tokens[i++]);

  while (i < tokens.length) {
    if (/[MLHVQZ]/.test(tokens[i])) comando = tokens[i++];
    if (comando === "M") {
      x = numero(); y = numero(); inicioX = x; inicioY = y;
      atual = [ponto(x, y)];
      contornos.push(atual);
      comando = "L";
    } else if (comando === "L") {
      x = numero(); y = numero();
      atual.push(ponto(x, y));
    } else if (comando === "H") {
      x = numero();
      atual.push(ponto(x, y));
    } else if (comando === "V") {
      y = numero();
      atual.push(ponto(x, y));
    } else if (comando === "Q") {
      const cx = numero(), cy = numero(), px = numero(), py = numero();
      const passos = 24;
      for (let s = 1; s <= passos; s++) {
        const t = s / passos, u = 1 - t;
        atual.push(ponto(
          u * u * x + 2 * u * t * cx + t * t * px,
          u * u * y + 2 * u * t * cy + t * t * py,
        ));
      }
      x = px; y = py;
    } else if (comando === "Z") {
      x = inicioX; y = inicioY;
      atual = null;
    } else {
      throw new Error(`Comando de caminho nao suportado: ${comando}`);
    }
  }
  return contornos;
}

// Mascara de cobertura (0..1) dos glyphs numa grade SS vezes maior,
// preenchida por scanline par-impar (os contrafuros das letras vazam).
function mascaraGlyphs(largura, altura, SS, grupos) {
  const L = largura * SS, A = altura * SS;
  const mascara = new Float32Array(largura * altura);
  const contornos = [];
  for (const grupo of grupos) {
    for (const glyph of grupo.glyphs) {
      const m = grupo.matriz(glyph.x);
      for (const contorno of poligonos(glyph.d, m)) {
        contornos.push(contorno.map(([px, py]) => [px * SS, py * SS]));
      }
    }
  }

  const cruzamentos = [];
  for (let y = 0; y < A; y++) {
    const cy = y + 0.5;
    cruzamentos.length = 0;
    for (const contorno of contornos) {
      for (let i = 0; i < contorno.length; i++) {
        const [x1, y1] = contorno[i];
        const [x2, y2] = contorno[(i + 1) % contorno.length];
        if ((y1 <= cy && y2 > cy) || (y2 <= cy && y1 > cy)) {
          cruzamentos.push(x1 + ((cy - y1) / (y2 - y1)) * (x2 - x1));
        }
      }
    }
    cruzamentos.sort((a, b) => a - b);
    const linha = Math.floor(y / SS) * largura;
    for (let i = 0; i + 1 < cruzamentos.length; i += 2) {
      const de = Math.max(0, Math.ceil(cruzamentos[i] - 0.5));
      const ate = Math.min(L - 1, Math.floor(cruzamentos[i + 1] - 0.5));
      for (let x = de; x <= ate; x++) mascara[linha + Math.floor(x / SS)] += 1 / (SS * SS);
    }
  }
  return mascara;
}

function misturar(corA, corB, t) {
  return corA.map((v, i) => Math.round(v + (corB[i] - v) * t));
}

// Canvas RGBA: fundo (funcao x,y -> [r,g,b,a] ou null) + camadas de glyphs.
function desenhar(largura, altura, { fundo, camadas, SS = 3 }) {
  const rgba = Buffer.alloc(largura * altura * 4);
  for (let y = 0; y < altura; y++) {
    for (let x = 0; x < largura; x++) {
      const cor = fundo ? fundo(x / largura, y / altura, x, y) : null;
      const i = (y * largura + x) * 4;
      if (cor) {
        rgba[i] = cor[0]; rgba[i + 1] = cor[1]; rgba[i + 2] = cor[2]; rgba[i + 3] = cor[3] ?? 255;
      }
    }
  }
  for (const camada of camadas) {
    const mascara = mascaraGlyphs(largura, altura, SS, camada.grupos);
    const [r, g, b] = camada.cor;
    for (let p = 0; p < largura * altura; p++) {
      const cobertura = Math.min(1, mascara[p]);
      if (cobertura <= 0) continue;
      const i = p * 4;
      const alfaFundo = rgba[i + 3] / 255;
      const alfaFinal = cobertura + alfaFundo * (1 - cobertura);
      if (alfaFinal <= 0) continue;
      rgba[i] = Math.round((r * cobertura + rgba[i] * alfaFundo * (1 - cobertura)) / alfaFinal);
      rgba[i + 1] = Math.round((g * cobertura + rgba[i + 1] * alfaFundo * (1 - cobertura)) / alfaFinal);
      rgba[i + 2] = Math.round((b * cobertura + rgba[i + 2] * alfaFundo * (1 - cobertura)) / alfaFinal);
      rgba[i + 3] = Math.round(alfaFinal * 255);
    }
  }
  return png(largura, altura, rgba);
}

// Matriz de um grupo de glyphs: escala s, origem (ox, linhaBase) no canvas.
function grupo(glyphs, ox, linhaBase, s) {
  return {
    glyphs,
    matriz: (gx) => [s, 0, 0, -s, ox + gx * s, linhaBase],
  };
}

// Lockup horizontal inteiro ("We" + "Finance") cabendo em `larguraAlvo`,
// centrado em (centroX, centroY). Metricas de src/lib/logoWe.ts.
function camadasLockup(centroX, centroY, larguraAlvo, corWe, corFinance) {
  const s = larguraAlvo / 3800;
  const ox = centroX - larguraAlvo / 2;
  const linhaBase = centroY + (760 - 410) * s;
  return [
    { cor: corWe, grupos: [grupo(WE, ox - 48 * s, linhaBase, s)] },
    { cor: corFinance, grupos: [grupo(FINANCE, ox + 1120 * s, linhaBase, s)] },
  ];
}

// So o "We", com largura visual `larguraAlvo` (o desenho vai de 88 a 1010
// nas unidades da fonte), centrado em (centroX, centroY).
function camadaSimbolo(centroX, centroY, larguraAlvo, cor) {
  const s = larguraAlvo / 922;
  const ox = centroX - (88 + 922 / 2) * s;
  const linhaBase = centroY + 355 * s; // desenho de -10 (base) a 720 (topo)
  return { cor, grupos: [grupo(WE, ox, linhaBase, s)] };
}

function fundoDegrade(corA, corB, raioRelativo = 0) {
  return (fx, fy, x, y) => {
    if (raioRelativo > 0) {
      // canto arredondado com antialias simples pela distancia a borda
      const r = raioRelativo;
      const qx = Math.max(Math.abs(fx - 0.5) - (0.5 - r), 0);
      const qy = Math.max(Math.abs(fy - 0.5) - (0.5 - r), 0);
      const dist = Math.hypot(qx, qy) - r;
      if (dist > 0.004) return null;
      const alfa = dist <= -0.004 ? 255 : Math.round(255 * (0.5 - dist / 0.008));
      return [...misturar(corA, corB, (fx + fy) / 2), alfa];
    }
    return [...misturar(corA, corB, (fx + fy) / 2), 255];
  };
}

// ---------- pecas ----------

function icone(tamanho, { arredondado, fracaoWe }) {
  return desenhar(tamanho, tamanho, {
    fundo: fundoDegrade(CORES.pine700, CORES.pineDeep, arredondado ? 0.22 : 0),
    camadas: [camadaSimbolo(tamanho / 2, tamanho / 2, tamanho * fracaoWe, CORES.honeySoft)],
    SS: tamanho <= 64 ? 6 : 4,
  });
}

function simboloPng(escuro) {
  const tamanho = 1024;
  return desenhar(tamanho, tamanho, {
    fundo: fundoDegrade(
      escuro ? CORES.pine700 : CORES.cream,
      escuro ? CORES.pineDeep : CORES.ivory,
      0.22,
    ),
    camadas: [
      camadaSimbolo(tamanho / 2, tamanho / 2, tamanho * 0.72, escuro ? CORES.honeySoft : CORES.honeyDeep),
    ],
    SS: 3,
  });
}

function logoPng(escuro) {
  const largura = 1600, altura = Math.round((1600 * 820) / 3800);
  return desenhar(largura, altura, {
    fundo: null,
    camadas: camadasLockup(
      largura / 2,
      altura / 2,
      largura,
      escuro ? CORES.honeySoft : CORES.honeyDeep,
      escuro ? CORES.cream : CORES.pine,
    ),
    SS: 3,
  });
}

function splash(largura, altura) {
  const retrato = altura >= largura;
  return desenhar(largura, altura, {
    fundo: fundoDegrade(CORES.pine700, CORES.pineDeep),
    camadas: camadasLockup(
      largura / 2,
      altura * (retrato ? 0.46 : 0.5),
      largura * (retrato ? 0.74 : 0.52),
      CORES.honeySoft,
      CORES.cream,
    ),
    SS: 2,
  });
}

// favicon.ico com PNGs embutidos (16/32/48).
function ico(tamanhos) {
  const imagens = tamanhos.map((t) => icone(t, { arredondado: true, fracaoWe: 0.78 }));
  const cabecalho = Buffer.alloc(6 + tamanhos.length * 16);
  cabecalho.writeUInt16LE(0, 0);
  cabecalho.writeUInt16LE(1, 2);
  cabecalho.writeUInt16LE(tamanhos.length, 4);
  let deslocamento = cabecalho.length;
  tamanhos.forEach((t, i) => {
    const base = 6 + i * 16;
    cabecalho[base] = t >= 256 ? 0 : t;
    cabecalho[base + 1] = t >= 256 ? 0 : t;
    cabecalho.writeUInt16LE(1, base + 4);
    cabecalho.writeUInt16LE(32, base + 6);
    cabecalho.writeUInt32LE(imagens[i].length, base + 8);
    cabecalho.writeUInt32LE(deslocamento, base + 12);
    deslocamento += imagens[i].length;
  });
  return Buffer.concat([cabecalho, ...imagens]);
}

// ---------- geracao ----------

const destino = path.join(process.cwd(), "public");
mkdirSync(path.join(destino, "splash"), { recursive: true });

const arquivos = [
  ["icone-192.png", icone(192, { arredondado: true, fracaoWe: 0.72 })],
  ["icone-512.png", icone(512, { arredondado: true, fracaoWe: 0.72 })],
  // maskable: o Android recorta as bordas, entao o "We" fica na zona segura
  ["icone-maskable-512.png", icone(512, { arredondado: false, fracaoWe: 0.56 })],
  // iPhone: o proprio iOS arredonda, entao mandamos quadrado cheio
  ["apple-touch-icon.png", icone(180, { arredondado: false, fracaoWe: 0.68 })],
  ["favicon-16.png", icone(16, { arredondado: true, fracaoWe: 0.78 })],
  ["favicon-32.png", icone(32, { arredondado: true, fracaoWe: 0.78 })],
  ["favicon.ico", ico([16, 32, 48])],
  // Nomes versionados (cache bust): o iOS guarda o icone da tela inicial
  // pelo caminho; trocar o nome forca buscar a arte nova ao reinstalar.
  ["icone-we-v2-192.png", icone(192, { arredondado: true, fracaoWe: 0.72 })],
  ["icone-we-v2-512.png", icone(512, { arredondado: true, fracaoWe: 0.72 })],
  ["icone-we-v2-maskable-512.png", icone(512, { arredondado: false, fracaoWe: 0.56 })],
  ["apple-touch-icon-we-v2.png", icone(180, { arredondado: false, fracaoWe: 0.68 })],
  ["favicon-we-v2-16.png", icone(16, { arredondado: true, fracaoWe: 0.78 })],
  ["favicon-we-v2-32.png", icone(32, { arredondado: true, fracaoWe: 0.78 })],
  ["favicon-we-v2.ico", ico([16, 32, 48])],
  ["logo-we-fundo-escuro.png", logoPng(true)],
  ["logo-we-fundo-claro.png", logoPng(false)],
  ["logo-we-simbolo-escuro.png", simboloPng(true)],
  ["logo-we-simbolo-claro.png", simboloPng(false)],
];

// Splash do iPhone/iPad instalado (apple-touch-startup-image no layout).
const SPLASHES = [
  [1290, 2796], [1179, 2556], [1284, 2778], [1170, 2532],
  [1242, 2688], [1125, 2436], [828, 1792], [750, 1334],
  [640, 1136], [1536, 2048], [1668, 2388], [2048, 2732],
];
for (const [largura, altura] of SPLASHES) {
  arquivos.push([`splash/splash-${largura}x${altura}.png`, splash(largura, altura)]);
}

for (const [nome, buf] of arquivos) {
  writeFileSync(path.join(destino, nome), buf);
  console.log(`public/${nome}  ${(buf.length / 1024).toFixed(1)} KB`);
}

console.log("Logo, icones, favicon e splash gerados a partir do We atual.");
