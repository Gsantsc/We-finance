// Interpretador de frase do "+ Lançar" (1.3.0) — regras puras, sem I/O.
//
// A pessoa escreve ou fala como fala no dia a dia ("pastel 13,50 ontem no
// cartão dividido com Ana") e daqui sai uma PREVIA estruturada. Nada e'
// gravado a partir daqui: a tela mostra o cartão "Entendi ✓" com tudo
// editável e só grava depois da confirmação. Se a interpretação errar,
// corrigir na prévia tem que ser mais fácil do que preencher do zero — por
// isso o parser prefere NÃO chutar: campo sem evidência na frase volta
// vazio e entra em `faltando`, em vez de virar um palpite silencioso.

import { lerValorBR, addMonths } from "./rules";

export type TipoCaptura = "gasto" | "receita" | "transferencia" | "conta_fixa";

export type ContaRef = { id: string; name: string; type?: string | null };
export type CategoriaRef = { id: string; name: string; isIncome?: boolean };

export type ParticipanteFrase = { nome: string; valorCents: number | null };

export type FraseInterpretada = {
  tipo: TipoCaptura;
  /** Valor em centavos. Em parcelado "split" é o TOTAL; em "fixed", o de cada parcela. */
  valorCents: number | null;
  descricao: string;
  /** "YYYY-MM-DD" */
  data: string;
  accountId: string | null;
  /** Só transferência: conta de destino. */
  toAccountId: string | null;
  categoryId: string | null;
  categoriaSugerida: string | null;
  parcelas: number;
  modoParcelas: "split" | "fixed";
  participantes: ParticipanteFrase[];
  /** Só conta fixa: dia do vencimento (1-31). */
  diaVencimento: number | null;
  /** O que a frase não disse e a prévia precisa pedir. */
  faltando: string[];
  /** Avisos amigáveis (ex.: "não achei a conta; escolha na prévia"). */
  avisos: string[];
};

export type ContextoFrase = {
  hoje: string; // "YYYY-MM-DD"
  contas: ContaRef[];
  categorias: CategoriaRef[];
};

// ---------- normalização ----------

export function normalizarTexto(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

function somarDias(dataIso: string, dias: number): string {
  const [y, m, d] = dataIso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + dias));
  return dt.toISOString().slice(0, 10);
}

function dataValida(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

// ---------- valores por extenso (PT-BR, básico) ----------

const UNIDADES: Record<string, number> = {
  um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6,
  sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, treze: 13,
  quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17,
  dezoito: 18, dezenove: 19,
};
const DEZENAS: Record<string, number> = {
  vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60,
  setenta: 70, oitenta: 80, noventa: 90,
};
const CENTENAS: Record<string, number> = {
  cem: 100, cento: 100, duzentos: 200, trezentos: 300, quatrocentos: 400,
  quinhentos: 500, seiscentos: 600, setecentos: 700, oitocentos: 800,
  novecentos: 900,
};

// Lê um número por extenso em português ("treze", "mil e duzentos").
// Retorna null quando a sequência não é um número reconhecível.
export function numeroPorExtenso(texto: string): number | null {
  const palavras = normalizarTexto(texto).split(/\s+/).filter((p) => p && p !== "e");
  if (palavras.length === 0) return null;
  let total = 0;
  let atual = 0;
  let viuAlgo = false;
  for (const p of palavras) {
    if (p === "mil") {
      atual = (atual === 0 ? 1 : atual) * 1000;
      total += atual;
      atual = 0;
      viuAlgo = true;
    } else if (CENTENAS[p] != null) {
      atual += CENTENAS[p];
      viuAlgo = true;
    } else if (DEZENAS[p] != null) {
      atual += DEZENAS[p];
      viuAlgo = true;
    } else if (UNIDADES[p] != null) {
      atual += UNIDADES[p];
      viuAlgo = true;
    } else {
      return null;
    }
  }
  return viuAlgo ? total + atual : null;
}

// ---------- peças da frase ----------

const MESES: Record<string, number> = {
  janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6,
  julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
};

type Achado = { inicio: number; fim: number; texto: string };

// Remove trechos já interpretados para sobrar a descrição.
function removerTrechos(original: string, trechos: Achado[]): string {
  let s = original;
  const ordenados = [...trechos].sort((a, b) => b.inicio - a.inicio);
  for (const t of ordenados) {
    s = s.slice(0, t.inicio) + " " + s.slice(t.fim);
  }
  return s.replace(/\s+/g, " ").trim();
}

function acharValor(
  norm: string,
  original: string
): { cents: number; achado: Achado } | null {
  // "3x de 100" é tratado nas parcelas; aqui o valor solto.
  const padroes: RegExp[] = [
    /r\$\s*([\d.,]+)/,
    /([\d]{1,3}(?:\.\d{3})*,\d{1,2})/,
    /([\d]+,\d{1,2})/,
    /([\d]+\.\d{2})\b/,
    /([\d]+)\s*(?:reais|real|conto|contos|pila|pilas)\b/,
    /\b([\d]+)\b/,
  ];
  for (const re of padroes) {
    const m = norm.match(re);
    if (!m || m.index == null) continue;
    const bruto = m[1];
    // Evita confundir "3x" (parcelas) ou dia de data com valor.
    const depois = norm.slice(m.index + m[0].length, m.index + m[0].length + 3);
    if (/^\s*x\b/.test(depois)) continue;
    const v = lerValorBR(bruto);
    if (v == null || v <= 0) continue;
    return {
      cents: Math.round(v * 100),
      achado: { inicio: m.index, fim: m.index + m[0].length, texto: m[0] },
    };
  }
  // Por extenso: "... treze reais e cinquenta centavos". As palavras antes
  // de "reais" incluem a descrição ("lanche treze"), então tentamos os
  // sufixos até um deles ser um número reconhecível.
  const extenso = norm.match(
    /([a-z\s]+?)\s+reais(?:\s+e\s+([a-z\s]+?)\s+centavos)?/
  );
  if (extenso && extenso.index != null) {
    const palavras = extenso[1].trim().split(/\s+/);
    let reais: number | null = null;
    let inicioNumero = extenso.index;
    for (let i = 0; i < palavras.length; i++) {
      const tentativa = numeroPorExtenso(palavras.slice(i).join(" "));
      if (tentativa != null) {
        reais = tentativa;
        inicioNumero = extenso.index + extenso[1].indexOf(palavras[i]);
        break;
      }
    }
    const centavos = extenso[2] ? numeroPorExtenso(extenso[2]) : 0;
    if (reais != null && centavos != null) {
      return {
        cents: reais * 100 + centavos,
        achado: {
          inicio: inicioNumero,
          fim: extenso.index + extenso[0].length,
          texto: extenso[0],
        },
      };
    }
  }
  void original;
  return null;
}

function acharData(norm: string, hoje: string): { data: string; achado: Achado } | null {
  const regras: { re: RegExp; f: (m: RegExpMatchArray) => string | null }[] = [
    { re: /\banteontem\b/, f: () => somarDias(hoje, -2) },
    { re: /\bontem\b/, f: () => somarDias(hoje, -1) },
    { re: /\bamanha\b/, f: () => somarDias(hoje, 1) },
    { re: /\bhoje\b/, f: () => hoje },
    {
      re: /\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/,
      f: (m) => {
        const ano = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : Number(hoje.slice(0, 4));
        return dataValida(ano, Number(m[2]), Number(m[1]));
      },
    },
    {
      re: /\bdia\s+(\d{1,2})\s+de\s+([a-z]+)\b/,
      f: (m) => (MESES[m[2]] ? dataValida(Number(hoje.slice(0, 4)), MESES[m[2]], Number(m[1])) : null),
    },
    {
      re: /\b(\d{1,2})\s+de\s+([a-z]+)\b/,
      f: (m) => (MESES[m[2]] ? dataValida(Number(hoje.slice(0, 4)), MESES[m[2]], Number(m[1])) : null),
    },
    {
      re: /\bdia\s+(\d{1,2})\b/,
      f: (m) => dataValida(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)), Number(m[1])),
    },
  ];
  for (const r of regras) {
    const m = norm.match(r.re);
    if (!m || m.index == null) continue;
    const data = r.f(m);
    if (!data) continue;
    return { data, achado: { inicio: m.index, fim: m.index + m[0].length, texto: m[0] } };
  }
  return null;
}

function acharParcelas(
  norm: string
): { n: number; modo: "split" | "fixed"; valorParcelaCents: number | null; achado: Achado } | null {
  // "3x de 100" / "3 parcelas de 100" -> cada parcela vale 100 (fixed)
  let m = norm.match(/\b(\d{1,3})\s*(?:x|parcelas?|vezes)\s+de\s+(?:r\$\s*)?([\d.,]+)/);
  if (m && m.index != null) {
    const n = Number(m[1]);
    const v = lerValorBR(m[2]);
    if (n >= 2 && n <= 360 && v != null && v > 0) {
      return {
        n,
        modo: "fixed",
        valorParcelaCents: Math.round(v * 100),
        achado: { inicio: m.index, fim: m.index + m[0].length, texto: m[0] },
      };
    }
  }
  // "em 3x" / "parcelado em 3" / "3 parcelas" -> o valor da frase é o total (split)
  m = norm.match(/\b(?:em\s+)?(\d{1,3})\s*(?:x|parcelas?|vezes)\b/);
  if (m && m.index != null) {
    const n = Number(m[1]);
    if (n >= 2 && n <= 360) {
      return {
        n,
        modo: "split",
        valorParcelaCents: null,
        achado: { inicio: m.index, fim: m.index + m[0].length, texto: m[0] },
      };
    }
  }
  return null;
}

function capitalizarNome(nome: string): string {
  return nome
    .trim()
    .split(/\s+/)
    .map((p) => (p ? p[0].toUpperCase() + p.slice(1) : p))
    .join(" ");
}

function acharDivisao(
  norm: string,
  original: string
): { participantes: ParticipanteFrase[]; achado: Achado } | null {
  const m = norm.match(
    /\b(?:dividid[oa]|dividir|rachad[oa]|rachar|metade)\s+(?:com|entre)\s+([^.,;]+)/
  );
  if (!m || m.index == null) return null;
  const trechoOriginal = original.slice(m.index, m.index + m[0].length);
  const nomesBrutos = m[1]
    .split(/\s+e\s+|\s*,\s*/)
    .map((n) => n.trim())
    .filter(Boolean)
    .slice(0, 3);
  if (nomesBrutos.length === 0) return null;

  const participantes: ParticipanteFrase[] = nomesBrutos.map((nomeNorm) => {
    // Recupera o nome com acentos/capitalização do texto original.
    const idx = normalizarTexto(trechoOriginal).indexOf(nomeNorm);
    const nome =
      idx >= 0
        ? capitalizarNome(trechoOriginal.slice(idx, idx + nomeNorm.length))
        : capitalizarNome(nomeNorm);
    // Parte fixa: "ana paga 20" / "parte da ana 20" na frase inteira.
    let valorCents: number | null = null;
    const padraoParte = new RegExp(
      `${nomeNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+(?:paga|fica com|deve)\\s+(?:r\\$\\s*)?([\\d.,]+)`
    );
    const mp = norm.match(padraoParte);
    if (mp) {
      const v = lerValorBR(mp[1]);
      if (v != null && v > 0) valorCents = Math.round(v * 100);
    }
    return { nome, valorCents };
  });

  return {
    participantes,
    achado: { inicio: m.index, fim: m.index + m[0].length, texto: m[0] },
  };
}

function contaPorNome(norm: string, contas: ContaRef[]): ContaRef | null {
  // Nome da conta citado na frase vence qualquer palpite ("no PagBank").
  const ordenadas = [...contas].sort((a, b) => b.name.length - a.name.length);
  for (const c of ordenadas) {
    const nome = normalizarTexto(c.name).trim();
    if (nome.length >= 3 && norm.includes(nome)) return c;
  }
  return null;
}

const PALAVRAS_CATEGORIA: { palavras: string[]; categorias: string[] }[] = [
  { palavras: ["mercado", "supermercado", "feira", "acougue", "padaria"], categorias: ["mercado", "alimentacao", "supermercado"] },
  { palavras: ["pastel", "lanche", "restaurante", "pizza", "hamburguer", "ifood", "almoco", "janta", "cafe", "sorvete"], categorias: ["alimentacao", "restaurante", "lanche"] },
  { palavras: ["uber", "taxi", "onibus", "metro", "gasolina", "combustivel", "estacionamento", "pedagio"], categorias: ["transporte", "carro"] },
  { palavras: ["farmacia", "remedio", "medico", "dentista", "exame"], categorias: ["saude"] },
  { palavras: ["cinema", "show", "jogo", "ingresso", "festa"], categorias: ["lazer", "entretenimento"] },
  { palavras: ["aluguel", "condominio", "luz", "agua", "internet", "energia"], categorias: ["moradia", "casa", "contas"] },
  { palavras: ["roupa", "sapato", "tenis", "camisa"], categorias: ["vestuario", "roupas", "compras"] },
  { palavras: ["salario", "pagamento", "holerite"], categorias: ["salario", "renda"] },
  { palavras: ["pix recebido", "transferencia recebida"], categorias: ["outras receitas", "receita"] },
];

function sugerirCategoria(
  norm: string,
  tipo: TipoCaptura,
  categorias: CategoriaRef[]
): { id: string | null; nome: string | null } {
  const candidatas = categorias.filter((c) => (tipo === "receita" ? c.isIncome : !c.isIncome));
  for (const grupo of PALAVRAS_CATEGORIA) {
    if (!grupo.palavras.some((p) => norm.includes(p))) continue;
    for (const alvo of grupo.categorias) {
      const achada = candidatas.find((c) => normalizarTexto(c.name).includes(alvo));
      if (achada) return { id: achada.id, nome: achada.name };
    }
  }
  // Nome da categoria citado literalmente na frase.
  for (const c of candidatas) {
    const nome = normalizarTexto(c.name).trim();
    if (nome.length >= 4 && norm.includes(nome)) return { id: c.id, nome: c.name };
  }
  return { id: null, nome: null };
}

// ---------- interpretação principal ----------

export function interpretarFrase(frase: string, ctx: ContextoFrase): FraseInterpretada {
  const original = frase.trim();
  const norm = normalizarTexto(original);
  const trechos: Achado[] = [];
  const avisos: string[] = [];
  const faltando: string[] = [];

  // Tipo: transferência e conta fixa têm vocabulário próprio; receita depois;
  // gasto é o padrão (é o lançamento mais comum).
  const ehTransferencia =
    /\b(transferi|transferir|transferencia|movi|mover|passei|passar)\b/.test(norm) &&
    /\bpara\b/.test(norm);
  const ehFixa =
    /\b(todo mes|mensal|mensalmente|conta fixa|assinatura|recorrente)\b/.test(norm) ||
    /\bvence\s+dia\s+\d{1,2}\b/.test(norm);
  const ehReceita =
    /\b(recebi|receber|recebido|caiu|ganhei|salario|entrou|vendi|venda)\b/.test(norm);

  const tipo: TipoCaptura = ehTransferencia
    ? "transferencia"
    : ehFixa
      ? "conta_fixa"
      : ehReceita
        ? "receita"
        : "gasto";

  // Parcelas antes do valor: "3x de 100" já traz o valor da parcela.
  const parcelasAchadas = tipo === "gasto" ? acharParcelas(norm) : null;
  let parcelas = 1;
  let modoParcelas: "split" | "fixed" = "split";
  let valorCents: number | null = null;
  if (parcelasAchadas) {
    parcelas = parcelasAchadas.n;
    modoParcelas = parcelasAchadas.modo;
    trechos.push(parcelasAchadas.achado);
    if (parcelasAchadas.valorParcelaCents != null) {
      valorCents = parcelasAchadas.valorParcelaCents;
    }
  }
  if (valorCents == null) {
    const valor = acharValor(norm, original);
    if (valor) {
      valorCents = valor.cents;
      trechos.push(valor.achado);
    }
  }
  if (valorCents == null) faltando.push("valor");

  // Data: conta fixa usa o dia do vencimento; o resto usa a data achada/hoje.
  let data = ctx.hoje;
  let diaVencimento: number | null = null;
  const venc = norm.match(/\bvence\s+dia\s+(\d{1,2})\b/);
  if (tipo === "conta_fixa") {
    if (venc && venc.index != null) {
      diaVencimento = Math.min(31, Math.max(1, Number(venc[1])));
      trechos.push({ inicio: venc.index, fim: venc.index + venc[0].length, texto: venc[0] });
    } else {
      const d = acharData(norm, ctx.hoje);
      if (d) {
        diaVencimento = Number(d.data.slice(8, 10));
        trechos.push(d.achado);
      } else {
        faltando.push("dia do vencimento");
      }
    }
    if (diaVencimento != null) {
      const mesBase = ctx.hoje.slice(0, 7);
      data = `${mesBase}-${String(Math.min(diaVencimento, 28)).padStart(2, "0")}`;
    }
  } else {
    const d = acharData(norm, ctx.hoje);
    if (d) {
      data = d.data;
      trechos.push(d.achado);
    }
  }

  // Contas.
  let accountId: string | null = null;
  let toAccountId: string | null = null;
  if (tipo === "transferencia") {
    const destino = norm.match(/\bpara\s+(?:a\s+|o\s+)?([^.,;]+)/);
    const origem = norm.match(/\b(?:de|do|da)\s+([^.,;]+?)\s+para\b/);
    if (destino) {
      const c = contaPorNome(normalizarTexto(destino[1]), ctx.contas) ??
        contaPorNome(norm.slice(destino.index ?? 0), ctx.contas);
      if (c) toAccountId = c.id;
    }
    if (origem) {
      const c = contaPorNome(normalizarTexto(origem[1]), ctx.contas);
      if (c) accountId = c.id;
    }
    if (!accountId) {
      const primeira = contaPorNome(norm, ctx.contas);
      if (primeira && primeira.id !== toAccountId) accountId = primeira.id;
    }
    if (!accountId) faltando.push("conta de origem");
    if (!toAccountId) faltando.push("conta de destino");
  } else {
    const citada = contaPorNome(norm, ctx.contas);
    if (citada) {
      accountId = citada.id;
    } else if (/\b(cartao|credito)\b/.test(norm)) {
      accountId = ctx.contas.find((c) => c.type === "CARTAO")?.id ?? null;
      if (!accountId) avisos.push("Você citou cartão, mas não há cartão cadastrado. Escolha a conta na prévia.");
    } else if (/\b(debito|conta corrente|pix)\b/.test(norm)) {
      accountId = ctx.contas.find((c) => c.type !== "CARTAO")?.id ?? null;
    } else if (ctx.contas.length === 1) {
      accountId = ctx.contas[0].id;
    }
    if (!accountId && tipo !== "conta_fixa") faltando.push("conta");
  }

  // Divisão (só faz sentido em gasto/receita).
  let participantes: ParticipanteFrase[] = [];
  if (tipo === "gasto" || tipo === "receita") {
    const div = acharDivisao(norm, original);
    if (div) {
      participantes = div.participantes;
      trechos.push(div.achado);
    }
  }

  // Categoria sugerida (nunca obrigatória: sem categoria também salva).
  const categoria = sugerirCategoria(norm, tipo, ctx.categorias);

  // Descrição: o que sobrou da frase, limpo de conectores soltos.
  let descricao = removerTrechos(original, trechos)
    .replace(/\b(no|na|em|de|do|da|para|com|ontem|hoje|amanha|cartao|credito|debito|reais|real|dividido|dividida|dividir|rachado|todo mes|mensal|assinatura|conta fixa|vence|dia)\b/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s,.;-]+|[\s,.;-]+$/g, "")
    .trim();
  if (descricao.length < 2) {
    descricao =
      tipo === "transferencia"
        ? "Transferência"
        : tipo === "conta_fixa"
          ? "Conta fixa"
          : tipo === "receita"
            ? "Receita"
            : "Gasto";
    if (tipo === "gasto" || tipo === "receita") faltando.push("descrição");
  } else {
    descricao = descricao[0].toUpperCase() + descricao.slice(1);
  }

  if (parcelas > 1 && valorCents != null && modoParcelas === "split") {
    avisos.push(`Parcelado em ${parcelas}x: o valor da frase é o total da compra.`);
  }
  if (parcelas > 1 && modoParcelas === "fixed") {
    avisos.push(`Parcelado em ${parcelas}x: o valor da frase é o de cada parcela.`);
  }

  return {
    tipo,
    valorCents,
    descricao,
    data,
    accountId,
    toAccountId,
    categoryId: categoria.id,
    categoriaSugerida: categoria.nome,
    parcelas,
    modoParcelas,
    participantes,
    diaVencimento,
    faltando,
    avisos,
  };
}

// Prévia das parcelas para a tela (mesma conta do servidor via rules.ts).
export function previaParcelasFrase(f: FraseInterpretada): number[] {
  if (f.valorCents == null || f.parcelas <= 1) return f.valorCents != null ? [f.valorCents] : [];
  if (f.modoParcelas === "fixed") return new Array(f.parcelas).fill(f.valorCents);
  const base = Math.floor(f.valorCents / f.parcelas);
  const partes = new Array(f.parcelas).fill(base);
  partes[f.parcelas - 1] += f.valorCents - base * f.parcelas;
  return partes;
}

export { addMonths };
