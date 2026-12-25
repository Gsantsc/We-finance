// Cofrinho rendendo % do CDI (paridade Meu Controle, validado 21/12/2026).
// Rendimento diário entra líquido só de IR regressivo por lote de aporte.
// IOF NÃO abate o rendimento diário: é simulação de retirada antes de 30 dias.
export function aliquotaIR(dias: number): number {
  if (dias <= 180) return 0.225;
  if (dias <= 360) return 0.2;
  if (dias <= 720) return 0.175;
  return 0.15;
}
// Tabela regressiva do IOF sobre o rendimento, por dias corridos do aporte.
const IOF = [96,93,90,86,83,80,76,73,70,66,63,60,56,53,50,46,43,40,36,33,30,26,23,20,16,13,10,6,3,0];
export function aliquotaIOF(dias: number): number {
  if (dias >= 30) return 0;
  if (dias <= 0) return 0.96;
  return (IOF[dias - 1] ?? 0) / 100;
}
export type Lote = { valorCents: number; dataAporte: string };
function diasEntre(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
}
export const DIAS_UTEIS_ANO = 252;

/**
 * Taxa diária efetiva de um % do CDI — convenção de CDB/cofrinho:
 * o % incide sobre a taxa ANUAL do CDI e o dia útil é a raiz 252ª.
 *   CDI anual      = (1 + taxaDiaCDI)^252 − 1
 *   taxa do produto = %CDI × CDI anual          (ao ano)
 *   taxa do dia     = (1 + taxa do produto)^(1/252) − 1
 * Multiplicar %CDI direto pela taxa diária (130% × 0,050788%) infla
 * o rendimento: R$ 5.000 a 130% daria R$ 2,56 líquido/dia, quando o
 * Mercado Pago credita ~R$ 2,52 — pela fórmula anual/252 dá R$ 2,51
 * sobre R$ 5.000 exatos (R$ 2,52 com o saldo de R$ 5.015,13 e teto
 * de R$ 5.000), que é o número real do banco.
 */
export function taxaDiaEfetiva(pctCDI: number, taxaDiaCDI: number): number {
  if (pctCDI <= 0 || taxaDiaCDI <= 0) return 0;
  const cdiAnual = Math.pow(1 + taxaDiaCDI, DIAS_UTEIS_ANO) - 1;
  return Math.pow(1 + (pctCDI / 100) * cdiAnual, 1 / DIAS_UTEIS_ANO) - 1;
}

/**
 * Teto opcional da taxa promocional (ex.: "até R$ 5.000 rendem 130%
 * do CDI"): até `tetoCents` rende `pctCDI`; o que passar rende
 * `pctAcimaTeto` (padrão 100% do CDI, o rendimento comum fora da
 * campanha). Sem teto, tudo rende `pctCDI`.
 * `basePromocionalCents` fixa quanto da base está dentro do teto —
 * usado quando o teto é da CONTA e vários lotes dividem o teto
 * (planejarCreditos aloca FIFO) e na reconciliação do crédito.
 */
export type TetoCofrinho = {
  tetoCents?: number | null;
  pctAcimaTeto?: number | null;
  basePromocionalCents?: number | null;
};

/** Rendimento de 1 dia útil, líquido de IR, em centavos. */
export function rendimentoDiaCents(
  saldoCents: number,
  pctCDI: number,
  taxaDiaCDI: number,
  idadeDias: number,
  teto?: TetoCofrinho
): number {
  if (saldoCents <= 0) return 0;
  const promocional = Math.max(
    0,
    Math.min(
      saldoCents,
      teto?.basePromocionalCents ?? teto?.tetoCents ?? saldoCents
    )
  );
  const acima = saldoCents - promocional;
  const bruto =
    promocional * taxaDiaEfetiva(pctCDI, taxaDiaCDI) +
    (acima > 0 ? acima * taxaDiaEfetiva(teto?.pctAcimaTeto ?? 100, taxaDiaCDI) : 0);
  return Math.round(bruto * (1 - aliquotaIR(idadeDias)));
}
/** Projeção líquida de IR (sem IOF, supondo retirada após 30 dias de cada lote). */
export function projetarCofrinhoCents(
  saldoCents: number,
  pctCDI: number,
  taxaDiaCDI: number,
  diasUteis: number,
  idadeDias = 0,
  teto?: TetoCofrinho
): number {
  if (saldoCents <= 0 || pctCDI <= 0 || taxaDiaCDI <= 0 || diasUteis <= 0) return 0;
  let saldo = saldoCents;
  for (let i = 0; i < diasUteis; i++)
    saldo += rendimentoDiaCents(saldo, pctCDI, taxaDiaCDI, idadeDias + Math.round(i * 1.4), teto);
  return saldo - saldoCents;
}

/**
 * Projeção por lote: cada aporte projeta com a SUA idade (a alíquota de
 * IR muda por lote; uma idade média ponderada erra quando um lote novo
 * convive com um antigo já na faixa de 15%). `residualCents` cobre a
 * diferença entre o saldo da conta e a soma dos lotes conhecidos
 * (ex.: ajuste manual) usando a idade média informada.
 */
export function projetarLotesCents(args: {
  lotes: { valorCents: number; dataAporte: string }[];
  residualCents?: number;
  idadeResidualDias?: number;
  pctCDI: number;
  taxaDiaCDI: number;
  diasUteis: number;
  hoje: string;
  tetoCents?: number | null;
  pctAcimaTeto?: number | null;
}): number {
  if (args.pctCDI <= 0 || args.taxaDiaCDI <= 0 || args.diasUteis <= 0) return 0;
  // Lotes simulados JUNTOS dia a dia: o teto é da conta, então quem
  // entra primeiro (FIFO) ocupa a taxa promocional e o resto rende o
  // % acima do teto. Residual entra por último na fila do teto.
  const saldos = [...args.lotes]
    .sort((a, b) => a.dataAporte.localeCompare(b.dataAporte))
    .map((l) => ({
      saldo: Math.max(0, l.valorCents),
      idade: Math.max(0, diasEntre(l.dataAporte, args.hoje)),
    }));
  if ((args.residualCents ?? 0) > 0) {
    saldos.push({
      saldo: args.residualCents!,
      idade: Math.max(0, args.idadeResidualDias ?? 0),
    });
  }
  const inicial = saldos.reduce((s, l) => s + l.saldo, 0);
  for (let i = 0; i < args.diasUteis; i++) {
    let tetoRestante = args.tetoCents ?? Number.POSITIVE_INFINITY;
    for (const lote of saldos) {
      if (lote.saldo <= 0) continue;
      const promocional = Math.min(lote.saldo, Math.max(0, tetoRestante));
      tetoRestante -= promocional;
      lote.saldo += rendimentoDiaCents(
        lote.saldo, args.pctCDI, args.taxaDiaCDI,
        lote.idade + Math.round(i * 1.4),
        { basePromocionalCents: promocional, pctAcimaTeto: args.pctAcimaTeto }
      );
    }
  }
  return saldos.reduce((s, l) => s + l.saldo, 0) - inicial;
}

export type SerieCDI = {
  porData: Map<string, number>;
  ultimaData: string;
  ultimaTaxa: number;
  /** Primeiro dia da janela pedida ao BCB (reconciliação só dentro dela). */
  desde: string;
};

/**
 * Valida a resposta crua do BCB (SGS 12: [{data:"DD/MM/AAAA", valor:
 * "0.050788"}] em % ao dia). Linha fora da janela, data inexistente
 * (31/02), futura ou taxa absurda (>= 1% ao dia, o mesmo teto da taxa
 * manual) é descartada — uma linha podre não pode virar "última taxa
 * oficial" e travar o crédito provisório nem inflar a projeção.
 * Devolve null se não sobrar nenhuma taxa válida.
 */
export function parseSerieCDI(dados: unknown, desde: string, hoje: string): SerieCDI | null {
  if (!Array.isArray(dados)) return null;
  const porData = new Map<string, number>();
  for (const item of dados as { data?: unknown; valor?: unknown }[]) {
    const m = typeof item?.data === "string" ? /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(item.data) : null;
    if (!m) continue;
    const iso = `${m[3]}-${m[2]}-${m[1]}`;
    // Data real de calendário (rejeita 31/02, 00/13 etc.).
    const d = new Date(`${iso}T12:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) continue;
    if (iso < desde || iso > hoje) continue;
    const taxa = Number(String(item.valor).replace(",", ".")) / 100; // % ao dia -> fração
    if (!Number.isFinite(taxa) || taxa <= 0 || taxa >= 0.01) continue;
    porData.set(iso, taxa);
  }
  if (porData.size === 0) return null;
  const datas = [...porData.keys()].sort();
  const ultimaData = datas[datas.length - 1];
  return { porData, ultimaData, ultimaTaxa: porData.get(ultimaData)!, desde };
}
/** IOF estimado se retirar `retiradaCents` hoje, por lote (FIFO). */
export function iofRetiradaCents(lotes: Lote[], rendimentoAcumuladoCents: number, retiradaCents: number, hoje: string): number {
  const total = lotes.reduce((s, l) => s + l.valorCents, 0);
  if (total <= 0 || retiradaCents <= 0 || rendimentoAcumuladoCents <= 0) return 0;
  let restante = Math.min(retiradaCents, total + rendimentoAcumuladoCents);
  let iof = 0;
  for (const lote of [...lotes].sort((a, b) => a.dataAporte.localeCompare(b.dataAporte))) {
    if (restante <= 0) break;
    const parte = Math.min(restante, lote.valorCents);
    const rendParte = rendimentoAcumuladoCents * (parte / total);
    iof += rendParte * aliquotaIOF(diasEntre(lote.dataAporte, hoje));
    restante -= parte;
  }
  return Math.round(iof);
}

// ------------------------------------------------------------------
// Persistencia (0033): lotes derivados do ledger + plano de credito
// diario idempotente. Funcoes puras: quem grava e' cofrinhoRepo.ts.
// ------------------------------------------------------------------

export type LoteCofrinho = { chave: string; valorCents: number; dataAporte: string };
export type MovimentoCofrinho = { chave: string; data: string; deltaCents: number };

/**
 * Monta os lotes atuais a partir dos movimentos da conta (aporte +,
 * retirada -) e dos rendimentos ja creditados por lote. Retirada
 * consome o lote mais antigo primeiro (FIFO), incluindo o rendimento
 * dele - e' a ordem que o IR/IOF enxergam. Deterministico: rodar de
 * novo com os mesmos dados devolve os mesmos lotes (idempotente).
 */
export function montarLotes(
  movimentos: MovimentoCofrinho[],
  creditosPorChave: ReadonlyMap<string, number> = new Map()
): LoteCofrinho[] {
  const lotes: LoteCofrinho[] = [];
  let retiradas = 0;
  for (const m of [...movimentos].sort((a, b) => a.data.localeCompare(b.data))) {
    if (m.deltaCents > 0) {
      lotes.push({
        chave: m.chave,
        valorCents: m.deltaCents + (creditosPorChave.get(m.chave) ?? 0),
        dataAporte: m.data,
      });
    } else if (m.deltaCents < 0) {
      retiradas += -m.deltaCents;
    }
  }
  for (const lote of lotes) {
    if (retiradas <= 0) break;
    const consome = Math.min(retiradas, lote.valorCents);
    lote.valorCents -= consome;
    retiradas -= consome;
  }
  return lotes;
}

// Feriados nacionais (dia sem CDI). A serie oficial do BCB ja define os
// dias uteis passados; esta lista serve para o credito PROVISORIO de
// dia decorrido ainda sem taxa publicada. Se errar (feriado estadual,
// ponto facultativo), a reconciliacao estorna quando a serie oficial
// mostra que o dia nao existiu.
function pascoa(ano: number): string {
  // Computus gregoriano.
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}
function somarDiasIso(data: string, dias: number): string {
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}
const feriadosCache = new Map<number, Set<string>>();
export function feriadosNacionais(ano: number): Set<string> {
  const pronto = feriadosCache.get(ano);
  if (pronto) return pronto;
  const p = pascoa(ano);
  const fixos = ["01-01", "04-21", "05-01", "09-07", "10-12", "11-02", "11-15", "11-20", "12-25"];
  const set = new Set(fixos.map((md) => `${ano}-${md}`));
  // Carnaval (seg/ter), Sexta-feira Santa e Corpus Christi.
  for (const delta of [-48, -47, -2, 60]) set.add(somarDiasIso(p, delta));
  feriadosCache.set(ano, set);
  return set;
}
export function ehDiaUtil(data: string): boolean {
  const dow = new Date(`${data}T12:00:00Z`).getUTCDay();
  if (dow === 0 || dow === 6) return false;
  return !feriadosNacionais(Number(data.slice(0, 4))).has(data);
}

export type CreditoPlanejado = {
  chave: string;
  data: string;
  baseCents: number;
  /** Quanto da base rendeu o %CDI promocional (o resto, o % acima do teto). */
  basePromocionalCents: number;
  pctAcimaTeto: number;
  valorCents: number;
  taxaDia: number;
  status: "oficial" | "provisorio" | "manual";
};

export type PlanoCreditos = { creditos: CreditoPlanejado[]; semTaxa: boolean };

/**
 * Quais creditos diarios faltam, sem duplicar os ja feitos.
 *
 * Regras (paridade Meu Controle):
 * - rende dia util JA DECORRIDO (data < hoje), a partir do inicio da
 *   configuracao e do dia seguinte ao aporte (aporte hoje rende
 *   amanha); nada retroativo a configuracao;
 * - taxa oficial do BCB por data quando publicada ('oficial'); dia
 *   util decorrido alem da ultima taxa publicada entra 'provisorio'
 *   pela ultima taxa e reconcilia depois; dia <= ultima publicada e
 *   fora da serie era fim de semana/feriado: nao rende;
 * - taxa manual informada substitui a oficial ('manual', nao
 *   reconcilia) e usa o calendario de dias uteis;
 * - sem taxa manual e sem serie oficial acessivel: nao inventa taxa,
 *   devolve semTaxa=true e nenhum credito;
 * - liquido de IR pela idade de cada lote; IOF nunca abate aqui;
 * - %CDI pela formula anual/252 (taxaDiaEfetiva), nunca % x taxa do
 *   dia direto; com teto, o teto e' da CONTA: a cada dia os lotes
 *   mais antigos (FIFO) ocupam a taxa promocional ate o teto e o
 *   excedente rende pctAcimaTeto (padrao 100% do CDI).
 *
 * Invariante do chamador: os creditos ja feitos formam um prefixo
 * (o plano sempre preenche em ordem), entao a base de cada dia novo e'
 * o valor atual do lote + creditos planejados anteriores (juros
 * compostos). Janela limitada a 800 dias para tras.
 */
export function planejarCreditos(args: {
  lotes: LoteCofrinho[];
  pctCDI: number;
  inicio: string;
  hoje: string;
  jaCreditados: ReadonlySet<string>; // `${chave}|${data}`
  taxaOficialPorData?: ReadonlyMap<string, number>;
  ultimaDataOficial?: string | null;
  ultimaTaxaOficial?: number | null;
  taxaManual?: number | null;
  tetoCents?: number | null;
  pctAcimaTeto?: number | null;
}): PlanoCreditos {
  const { lotes, pctCDI, hoje, jaCreditados } = args;
  const taxaManual = args.taxaManual ?? null;
  const oficial = args.taxaOficialPorData ?? new Map<string, number>();
  const ultimaData = args.ultimaDataOficial ?? null;
  const ultimaTaxa = args.ultimaTaxaOficial ?? null;
  if (taxaManual == null && (ultimaData == null || ultimaTaxa == null)) {
    return { creditos: [], semTaxa: true };
  }
  const piso = somarDiasIso(hoje, -800);
  const inicio = args.inicio < piso ? piso : args.inicio;
  const pctAcimaTeto = args.pctAcimaTeto ?? 100;
  // Dia a dia, lotes juntos: o teto e' da conta e e' alocado FIFO a
  // cada dia. A base de cada lote anda com os creditos planejados
  // (juros compostos); dia ja creditado consome teto mas nao entra
  // de novo nem soma na base (o valor atual do lote ja o inclui).
  const estados = lotes
    .filter((l) => l.valorCents > 0)
    .sort((a, b) => a.dataAporte.localeCompare(b.dataAporte) || a.chave.localeCompare(b.chave))
    .map((lote) => {
      // Primeiro dia rendido: max(inicio, dia seguinte ao aporte).
      let primeiroDia = somarDiasIso(lote.dataAporte, 1);
      if (primeiroDia < inicio) primeiroDia = inicio;
      return { lote, base: lote.valorCents, primeiroDia };
    });
  const creditos: CreditoPlanejado[] = [];
  for (let dia = inicio; dia < hoje; dia = somarDiasIso(dia, 1)) {
    let taxaDia: number;
    let status: CreditoPlanejado["status"];
    if (taxaManual != null) {
      if (!ehDiaUtil(dia)) continue;
      taxaDia = taxaManual;
      status = "manual";
    } else if (oficial.has(dia)) {
      taxaDia = oficial.get(dia)!;
      status = "oficial";
    } else if (ultimaData != null && dia > ultimaData) {
      if (!ehDiaUtil(dia)) continue;
      taxaDia = ultimaTaxa!;
      status = "provisorio";
    } else {
      continue; // fim de semana/feriado segundo a serie oficial
    }
    let tetoRestante = args.tetoCents ?? Number.POSITIVE_INFINITY;
    for (const estado of estados) {
      if (dia < estado.primeiroDia) continue;
      const basePromocionalCents = Math.min(estado.base, Math.max(0, tetoRestante));
      tetoRestante -= basePromocionalCents;
      if (jaCreditados.has(`${estado.lote.chave}|${dia}`)) continue;
      const valorCents = rendimentoDiaCents(
        estado.base, pctCDI, taxaDia, diasEntre(estado.lote.dataAporte, dia),
        { basePromocionalCents, pctAcimaTeto }
      );
      if (valorCents <= 0) continue;
      creditos.push({
        chave: estado.lote.chave, data: dia, baseCents: estado.base,
        basePromocionalCents, pctAcimaTeto, valorCents, taxaDia, status,
      });
      estado.base += valorCents;
    }
  }
  creditos.sort((a, b) => a.data.localeCompare(b.data) || a.chave.localeCompare(b.chave));
  return { creditos, semTaxa: false };
}

/**
 * Reconciliacao de um credito provisorio quando a taxa oficial do dia
 * sai: recomputa sobre a MESMA base guardada. taxaOficial=null significa
 * que o dia nao existe na serie (feriado): estorna tudo. A cadeia de
 * juros compostos dos dias seguintes nao e' recalculada (diferenca de
 * centavos sobre centavos) - documentado, nao escondido.
 */
export function reconciliarCredito(args: {
  baseCents: number;
  pctCDI: number;
  idadeDias: number;
  valorAtualCents: number;
  taxaOficial: number | null;
  /** Quanto da base estava dentro do teto (credito antigo sem o dado = base inteira). */
  basePromocionalCents?: number | null;
  pctAcimaTeto?: number | null;
}): { novoValorCents: number; deltaCents: number } {
  const novoValorCents =
    args.taxaOficial == null
      ? 0
      : rendimentoDiaCents(args.baseCents, args.pctCDI, args.taxaOficial, args.idadeDias, {
          basePromocionalCents: args.basePromocionalCents ?? args.baseCents,
          pctAcimaTeto: args.pctAcimaTeto,
        });
  return { novoValorCents, deltaCents: novoValorCents - args.valorAtualCents };
}

/**
 * Distribui o total real de um dia entre os lotes, proporcionalmente
 * ao rendimento calculado de cada um (resto no maior lote). Assim o
 * ajuste pelo valor do banco preserva calculado, real e diferenca
 * por lote, e a soma fecha exatamente no total informado.
 */
export function distribuirRendimentoRealCents(
  calculadosCents: number[],
  totalRealCents: number
): number[] {
  if (calculadosCents.length === 0) return [];
  const totalCalculado = calculadosCents.reduce((s, v) => s + Math.max(0, v), 0);
  if (totalCalculado <= 0) {
    return calculadosCents.map((_, i) => (i === 0 ? Math.max(0, totalRealCents) : 0));
  }
  const distribuidos = calculadosCents.map((v) =>
    Math.floor((Math.max(0, totalRealCents) * Math.max(0, v)) / totalCalculado)
  );
  let resto = Math.max(0, totalRealCents) - distribuidos.reduce((s, v) => s + v, 0);
  const ordem = calculadosCents
    .map((v, i) => ({ v, i }))
    .sort((a, b) => b.v - a.v || a.i - b.i);
  for (const { i } of ordem) {
    if (resto <= 0) break;
    distribuidos[i] += 1;
    resto -= 1;
  }
  return distribuidos;
}
