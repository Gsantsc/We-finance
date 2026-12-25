// Cofrinho CDI persistido (migration 0033): configuracao por
// conta-cofrinho (type='INVESTIMENTO'), lotes derivados do ledger e
// credito diario automatico de rendimento ao abrir/sincronizar
// (GET /api/cofrinho sincroniza antes de responder).
//
// Como o dinheiro anda: cada dia rendido vira lancamento
// type='ajuste'/'entrada'/source='cofrinho' na conta + delta em
// accounts.balance, na mesma transacao que grava as linhas de
// cofrinho_creditos. 'ajuste' move o saldo (fora do disponivel,
// dentro do patrimonio, como todo INVESTIMENTO) sem entrar em
// receita/investido/resultado do mes: rendimento nao e' aporte.
// A trava anti-duplicacao e' a chave unica
// (account_id, lote_chave, data_credito) + ON CONFLICT DO NOTHING, e
// o saldo so anda pelas linhas efetivamente inseridas; a linha de
// config e' travada FOR UPDATE para serializar sincronizacoes da
// mesma conta (duas telas abertas nao creditam em dobro).
//
// Taxa: CDI diario oficial do BCB (SGS serie 12, % ao dia), buscado
// no servidor com timeout e cache de 6h em memoria. Dia util ja
// decorrido ainda sem taxa publicada entra PROVISORIO pela ultima
// taxa oficial e reconcilia quando a serie alcanca o dia (diferenca
// vira lancamento de ajuste; feriado estorna tudo). Se a pessoa
// informar taxa manual, ela manda e nao ha reconciliacao. Sem taxa
// manual e sem BCB acessivel, NADA e' creditado e o estado volta com
// fonteTaxa='indisponivel' - taxa nunca e' inventada.

import { sql, newId, nowIso } from "./db";
import { ApiError } from "./errors";
import { dataDeHojeSP } from "./rules";
import {
  iofRetiradaCents,
  montarLotes,
  parseSerieCDI,
  planejarCreditos,
  projetarLotesCents,
  reconciliarCredito,
  distribuirRendimentoRealCents,
  type MovimentoCofrinho,
  type SerieCDI,
} from "./cofrinho";

type Row = Record<string, any>;

function toReais(cents: number | bigint | string | null | undefined): number {
  return Number(cents ?? 0) / 100;
}

// ---------- Taxa oficial do CDI (BCB SGS 12) ----------

let cacheCDI: { desde: string; ate: string; buscadoEm: number; serie: SerieCDI } | null = null;
const CACHE_CDI_MS = 6 * 60 * 60 * 1000;

function isoParaBr(iso: string): string {
  const [a, m, d] = iso.split("-");
  return `${d}/${m}/${a}`;
}
function somarDiasIso(data: string, dias: number): string {
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/**
 * Serie oficial do CDI diario; null se indisponivel. A janela pedida
 * e' limitada a 800 dias (o mesmo piso do plano de creditos): pedir
 * desde um inicio muito antigo so' infla a resposta do BCB e pode
 * estourar o limite da serie, derrubando a taxa para sempre.
 * O cache so' vale se cobrir a janela inteira pedida (desde E ate):
 * sem o `ate`, a serie buscada ontem era reusada hoje como se fosse
 * atual e dia ja publicado entrava provisorio pela taxa velha.
 */
export async function buscarSerieCDI(desdePedido: string, hoje: string): Promise<SerieCDI | null> {
  const piso = somarDiasIso(hoje, -800);
  const desde = desdePedido < piso ? piso : desdePedido;
  if (desde > hoje) return null;
  if (
    cacheCDI && cacheCDI.desde <= desde && cacheCDI.ate >= hoje &&
    Date.now() - cacheCDI.buscadoEm < CACHE_CDI_MS
  ) {
    return cacheCDI.serie;
  }
  try {
    const url =
      `https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados` +
      `?formato=json&dataInicial=${isoParaBr(desde)}&dataFinal=${isoParaBr(hoje)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const serie = parseSerieCDI(await res.json(), desde, hoje);
    if (!serie) return null;
    cacheCDI = { desde, ate: hoje, buscadoEm: Date.now(), serie };
    return serie;
  } catch {
    return null; // rede fora/timeout: quem chama decide (manual ou nada)
  }
}

// ---------- Sincronizacao de uma conta ----------

async function movimentosDaConta(
  tx: typeof sql,
  accountId: string,
  config: Row
): Promise<MovimentoCofrinho[]> {
  // Aporte = transferencia de entrada, receita paga ou ajuste manual
  // de entrada; retirada = transferencia de saida, despesa paga ou
  // ajuste manual de saida. O rendimento (source='cofrinho') nunca e'
  // movimento: ele ja entra pelos creditos de cada lote.
  const rows = await tx`
    SELECT id, type, amount_cents, date, transfer_direction
    FROM transactions
    WHERE account_id = ${accountId}
      AND paid_at IS NOT NULL
      AND source <> 'cofrinho'
      AND (date > ${config.inicio}
           OR (date = ${config.inicio} AND created_at > ${config.created_at}))
    ORDER BY date ASC, created_at ASC
  `;
  const movimentos: MovimentoCofrinho[] = [
    { chave: "inicial", data: config.inicio, deltaCents: Number(config.saldo_inicial_cents) },
  ];
  for (const r of rows) {
    const cents = Number(r.amount_cents);
    let delta = 0;
    if (r.type === "income" || (r.type === "transfer" && r.transfer_direction === "entrada")) delta = cents;
    else if (r.type === "expense" || (r.type === "transfer" && r.transfer_direction === "saida")) delta = -cents;
    else if (r.type === "ajuste") delta = r.transfer_direction === "entrada" ? cents : -cents;
    else if (r.type === "estorno") delta = cents;
    if (delta !== 0) movimentos.push({ chave: r.id, data: r.date, deltaCents: delta });
  }
  return movimentos;
}

async function lancarAjusteCofrinho(
  tx: typeof sql,
  accountId: string,
  deltaCents: number,
  data: string,
  descricao: string,
  userId: string | null
): Promise<string> {
  const id = newId();
  await tx`INSERT INTO transactions
    (id, account_id, category_id, description, type, amount_cents, date, due_date, paid_at, source, is_manual, notes, created_by_id, created_at, transfer_direction)
    VALUES (${id}, ${accountId}, null, ${descricao}, 'ajuste', ${Math.abs(deltaCents)}, ${data}, null, ${data},
            'cofrinho', false, null, ${userId}, ${nowIso()}, ${deltaCents >= 0 ? "entrada" : "saida"})`;
  await tx`UPDATE accounts SET balance = balance + ${deltaCents}, updated_at = ${nowIso()} WHERE id = ${accountId}`;
  return id;
}

type ResultadoSync = { creditados: number; valorCreditadoCents: number; semTaxa: boolean };

async function sincronizarConta(
  householdId: string,
  config: Row,
  userId: string | null,
  hoje: string
): Promise<ResultadoSync> {
  const accountId = config.account_id as string;
  const taxaManual = config.taxa_dia_manual == null ? null : Number(config.taxa_dia_manual);
  // Serie oficial so e' necessaria sem taxa manual; busca fora da
  // transacao para nao segurar a trava durante o fetch.
  const serie = taxaManual == null ? await buscarSerieCDI(config.inicio, hoje) : null;

  return sql.begin(async (tx) => {
    const [cfg] = await tx`
      SELECT * FROM cofrinho_config WHERE id = ${config.id} AND household_id = ${householdId} FOR UPDATE
    `;
    if (!cfg || !cfg.ativo) return { creditados: 0, valorCreditadoCents: 0, semTaxa: false };
    const [conta] = await tx`
      SELECT id, balance, is_manual, archived, type FROM accounts WHERE id = ${accountId}
    `;
    // Conta conectada (Pluggy): o saldo vem do banco, nao creditamos.
    if (!conta || conta.archived || !conta.is_manual || conta.type !== "INVESTIMENTO") {
      return { creditados: 0, valorCreditadoCents: 0, semTaxa: false };
    }
    const pctCDI = Number(cfg.pct_cdi);

    // Reconcilia provisorios que a serie oficial ja alcancou.
    if (serie && taxaManual == null) {
      const provisorios = await tx`
        SELECT c.*, l.data_aporte FROM cofrinho_creditos c
        LEFT JOIN cofrinho_lotes l ON l.account_id = c.account_id AND l.chave = c.lote_chave
        WHERE c.account_id = ${accountId} AND c.status = 'provisorio'
          AND c.data_credito >= ${serie.desde}
          AND c.data_credito <= ${serie.ultimaData}
        ORDER BY c.data_credito ASC
      `;
      for (const p of provisorios) {
        const idade = p.data_aporte
          ? Math.round((Date.parse(`${p.data_credito}T12:00:00Z`) - Date.parse(`${p.data_aporte}T12:00:00Z`)) / 86400000)
          : 0;
        const { novoValorCents, deltaCents } = reconciliarCredito({
          baseCents: Number(p.base_cents),
          pctCDI: Number(p.pct_cdi),
          idadeDias: idade,
          valorAtualCents: Number(p.valor_cents),
          taxaOficial: serie.porData.get(p.data_credito) ?? null,
          basePromocionalCents:
            p.base_promocional_cents == null ? null : Number(p.base_promocional_cents),
          pctAcimaTeto: p.pct_cdi_acima_teto == null ? null : Number(p.pct_cdi_acima_teto),
        });
        if (deltaCents !== 0) {
          await lancarAjusteCofrinho(
            tx as unknown as typeof sql, accountId, deltaCents, hoje,
            "Reconciliação do rendimento do cofrinho (taxa oficial do CDI)", userId
          );
        }
        await tx`UPDATE cofrinho_creditos
          SET valor_cents = ${novoValorCents}, status = 'oficial',
              taxa_dia = ${serie.porData.get(p.data_credito) ?? p.taxa_dia},
              reconciliado_em = ${nowIso()}
          WHERE id = ${p.id}`;
      }
    }

    // Lotes atuais = ledger + creditos ja feitos (pos-reconciliacao).
    const creditos = await tx`
      SELECT lote_chave, data_credito, valor_cents FROM cofrinho_creditos WHERE account_id = ${accountId}
    `;
    const creditosPorChave = new Map<string, number>();
    const jaCreditados = new Set<string>();
    for (const c of creditos) {
      creditosPorChave.set(c.lote_chave, (creditosPorChave.get(c.lote_chave) ?? 0) + Number(c.valor_cents));
      jaCreditados.add(`${c.lote_chave}|${c.data_credito}`);
    }
    const movimentos = await movimentosDaConta(tx as unknown as typeof sql, accountId, cfg);
    const lotes = montarLotes(movimentos, creditosPorChave);
    for (const lote of lotes) {
      await tx`INSERT INTO cofrinho_lotes (id, household_id, account_id, chave, valor_cents, data_aporte, updated_at)
        VALUES (${newId()}, ${householdId}, ${accountId}, ${lote.chave}, ${lote.valorCents}, ${lote.dataAporte}, ${nowIso()})
        ON CONFLICT (account_id, chave) DO UPDATE
          SET valor_cents = EXCLUDED.valor_cents, data_aporte = EXCLUDED.data_aporte, updated_at = EXCLUDED.updated_at`;
    }

    const plano = planejarCreditos({
      lotes,
      pctCDI,
      inicio: cfg.inicio,
      hoje,
      jaCreditados,
      taxaOficialPorData: serie?.porData,
      ultimaDataOficial: serie?.ultimaData ?? null,
      ultimaTaxaOficial: serie?.ultimaTaxa ?? null,
      taxaManual,
      tetoCents: cfg.teto_cents == null ? null : Number(cfg.teto_cents),
      pctAcimaTeto: cfg.pct_cdi_acima_teto == null ? null : Number(cfg.pct_cdi_acima_teto),
    });
    if (plano.semTaxa || plano.creditos.length === 0) {
      return { creditados: 0, valorCreditadoCents: 0, semTaxa: plano.semTaxa };
    }

    // Grava os creditos primeiro (ON CONFLICT = ja creditado, ignora);
    // so o que entrou de fato vira lancamento + saldo, agrupado por dia.
    const inseridosPorDia = new Map<string, { ids: string[]; totalCents: number; provisorio: boolean }>();
    for (const c of plano.creditos) {
      const id = newId();
      const [inserido] = await tx`INSERT INTO cofrinho_creditos
        (id, household_id, account_id, lote_chave, data_credito, base_cents, base_promocional_cents, valor_cents, taxa_dia, pct_cdi, pct_cdi_acima_teto, status, transaction_id, created_at)
        VALUES (${id}, ${householdId}, ${accountId}, ${c.chave}, ${c.data}, ${c.baseCents}, ${c.basePromocionalCents}, ${c.valorCents},
                ${c.taxaDia}, ${pctCDI}, ${c.pctAcimaTeto}, ${c.status}, null, ${nowIso()})
        ON CONFLICT (account_id, lote_chave, data_credito) DO NOTHING
        RETURNING id`;
      if (!inserido) continue;
      const dia = inseridosPorDia.get(c.data) ?? { ids: [], totalCents: 0, provisorio: false };
      dia.ids.push(id);
      dia.totalCents += c.valorCents;
      dia.provisorio = dia.provisorio || c.status === "provisorio";
      inseridosPorDia.set(c.data, dia);
    }
    let creditados = 0;
    let valorCreditadoCents = 0;
    for (const [data, dia] of [...inseridosPorDia.entries()].sort()) {
      if (dia.totalCents <= 0) continue;
      const txId = await lancarAjusteCofrinho(
        tx as unknown as typeof sql, accountId, dia.totalCents, data,
        dia.provisorio
          ? "Rendimento do cofrinho (CDI, líquido de IR) — provisório"
          : "Rendimento do cofrinho (CDI, líquido de IR)",
        userId
      );
      await tx`UPDATE cofrinho_creditos SET transaction_id = ${txId} WHERE id = ANY(${dia.ids})`;
      creditados += dia.ids.length;
      valorCreditadoCents += dia.totalCents;
    }
    return { creditados, valorCreditadoCents, semTaxa: false };
  }) as Promise<ResultadoSync>;
}

// Sincroniza todos os cofrinhos ativos da casa (credita dias uteis
// decorridos). Chamado ao abrir o Inicio e Contas; idempotente.
export async function sincronizarCofrinhos(
  householdId: string,
  userId: string | null = null
): Promise<void> {
  const hoje = dataDeHojeSP();
  const configs = await sql`
    SELECT * FROM cofrinho_config WHERE household_id = ${householdId} AND ativo = true
  `;
  for (const config of configs) {
    await sincronizarConta(householdId, config, userId, hoje);
  }
}

// ---------- Estado para a tela (sincroniza antes) ----------

export async function estadoCofrinhos(householdId: string, userId: string | null = null): Promise<Row> {
  const hoje = dataDeHojeSP();
  const contas = await sql`
    SELECT a.id, a.name, a.balance, a.is_manual, c.id AS config_id, c.pct_cdi,
           c.taxa_dia_manual, c.teto_cents, c.pct_cdi_acima_teto, c.ativo, c.inicio
    FROM accounts a
    LEFT JOIN cofrinho_config c ON c.account_id = a.id AND c.household_id = ${householdId}
    WHERE a.household_id = ${householdId} AND a.archived = false AND a.type = 'INVESTIMENTO'
    ORDER BY a.created_at ASC
  `;
  const configs = await sql`
    SELECT * FROM cofrinho_config WHERE household_id = ${householdId} AND ativo = true
  `;
  const syncPorConta = new Map<string, ResultadoSync>();
  for (const config of configs) {
    syncPorConta.set(config.account_id, await sincronizarConta(householdId, config, userId, hoje));
  }

  const resultado: Row[] = [];
  for (const conta of contas) {
    const configurado = conta.config_id != null;
    const base: Row = {
      accountId: conta.id,
      nome: conta.name,
      saldo: toReais(conta.balance),
      isManual: conta.is_manual,
      configurado,
      pctCdi: configurado ? Number(conta.pct_cdi) : 100,
      taxaDiaManualPct: conta.taxa_dia_manual == null ? null : Number(conta.taxa_dia_manual) * 100,
      teto: conta.teto_cents == null ? null : toReais(conta.teto_cents),
      pctCdiAcimaTeto: conta.pct_cdi_acima_teto == null ? 100 : Number(conta.pct_cdi_acima_teto),
      ativo: configurado ? !!conta.ativo : false,
      inicio: conta.inicio ?? null,
    };
    if (!configurado) {
      resultado.push({ ...base, fonteTaxa: null, rendimentoTotal: 0, rendimentoMes: 0 });
      continue;
    }
    const [totais] = await sql`
      SELECT coalesce(sum(valor_cents), 0)::bigint AS total,
             coalesce(sum(valor_cents) FILTER (WHERE substr(data_credito, 1, 7) = ${hoje.slice(0, 7)}), 0)::bigint AS mes,
             count(*) FILTER (WHERE status = 'provisorio')::int AS provisorios
      FROM cofrinho_creditos WHERE account_id = ${conta.id}
    `;
    const lotesRows = await sql`
      SELECT l.chave, l.valor_cents, l.data_aporte,
             coalesce((SELECT sum(c.valor_cents) FROM cofrinho_creditos c
                       WHERE c.account_id = l.account_id AND c.lote_chave = l.chave), 0)::bigint AS creditos_cents
      FROM cofrinho_lotes l
      WHERE l.account_id = ${conta.id} AND l.valor_cents > 0 ORDER BY l.data_aporte ASC
    `;
    const ultimos = await sql`
      SELECT data_credito, sum(valor_cents)::bigint AS valor,
             bool_or(status = 'provisorio') AS provisorio,
             bool_or(status = 'ajustado') AS ajustado,
             sum(coalesce(valor_calculado_cents, valor_cents))::bigint AS calculado,
             sum(valor_real_cents)::bigint AS real
      FROM cofrinho_creditos WHERE account_id = ${conta.id}
      GROUP BY data_credito ORDER BY data_credito DESC LIMIT 7
    `;
    const taxaManual = conta.taxa_dia_manual == null ? null : Number(conta.taxa_dia_manual);
    const serie = taxaManual == null ? await buscarSerieCDI(conta.inicio, hoje) : null;
    const taxaAtual = taxaManual ?? serie?.ultimaTaxa ?? null;
    // Saldo relido pos-sincronizacao: projecao e IOF usam a MESMA base
    // do saldo exibido (o credito que acabou de entrar ja rende).
    const saldoCents = Number(
      (await sql`SELECT balance FROM accounts WHERE id = ${conta.id}`)[0]?.balance ?? conta.balance
    );
    const pctCDI = Number(conta.pct_cdi);
    const ativo = !!conta.ativo;
    // Projecao por lote (IR pela idade de cada aporte); o residual
    // saldo-lotes usa a idade media ponderada.
    const totalLotes = lotesRows.reduce((s, l) => s + Number(l.valor_cents), 0);
    const idadeMedia = totalLotes > 0
      ? Math.round(lotesRows.reduce((s, l) =>
          s + Number(l.valor_cents) * Math.max(0, (Date.parse(`${hoje}T12:00:00Z`) - Date.parse(`${l.data_aporte}T12:00:00Z`)) / 86400000), 0) / totalLotes)
      : 0;
    const projetar = (diasUteis: number) =>
      !ativo || taxaAtual == null
        ? null
        : toReais(projetarLotesCents({
            lotes: lotesRows.map((l) => ({ valorCents: Number(l.valor_cents), dataAporte: l.data_aporte })),
            residualCents: Math.max(0, saldoCents - totalLotes),
            idadeResidualDias: idadeMedia,
            pctCDI, taxaDiaCDI: taxaAtual, diasUteis, hoje,
            tetoCents: conta.teto_cents == null ? null : Number(conta.teto_cents),
            pctAcimaTeto: conta.pct_cdi_acima_teto == null ? null : Number(conta.pct_cdi_acima_teto),
          }));
    const rendimentoTotalCents = Number(totais?.total ?? 0);
    resultado.push({
      ...base,
      saldo: toReais(saldoCents),
      fonteTaxa: taxaManual != null ? "manual" : serie ? "bcb" : "indisponivel",
      taxaDiaAtualPct: taxaAtual == null ? null : taxaAtual * 100,
      ultimaDataOficial: serie?.ultimaData ?? null,
      // Pausado nao esta sem taxa: so' nao credita nem projeta.
      semTaxa: ativo && (syncPorConta.get(conta.id)?.semTaxa ?? taxaAtual == null),
      rendimentoTotal: toReais(rendimentoTotalCents),
      rendimentoMes: toReais(totais?.mes),
      creditosProvisorios: Number(totais?.provisorios ?? 0),
      projecao6Meses: projetar(126),
      projecao12Meses: projetar(252),
      // Estimativa: principal de cada lote ~= valor atual - creditos
      // dele (apos retirada FIFO nao e' exato ao centavo); rotular
      // estimado na tela.
      iofRetiradaTotal: toReais(iofRetiradaCents(
        lotesRows.map((l) => ({
          valorCents: Math.max(0, Number(l.valor_cents) - Number(l.creditos_cents)),
          dataAporte: l.data_aporte,
        })),
        rendimentoTotalCents, saldoCents, hoje
      )),
      lotes: lotesRows.map((l) => ({ dataAporte: l.data_aporte, valor: toReais(l.valor_cents) })),
      ultimosCreditos: ultimos.map((u) => ({
        data: u.data_credito, valor: toReais(u.valor), provisorio: !!u.provisorio,
        ajustado: !!u.ajustado,
        valorCalculado: toReais(u.calculado),
        valorReal: u.real == null ? null : toReais(u.real),
        diferenca: u.real == null ? null : toReais(Number(u.real) - Number(u.calculado)),
      })),
    });
  }
  return { contas: resultado, hoje };
}

// ---------- Configuracao ----------

export async function salvarConfigCofrinho(
  householdId: string,
  userId: string | null,
  input: {
    accountId: string;
    pctCdi: number;
    taxaDiaManualPct?: number | null;
    tetoCents?: number | null;
    pctCdiAcimaTeto?: number | null;
    ativo?: boolean;
  }
): Promise<Row> {
  const [conta] = await sql`
    SELECT * FROM accounts
    WHERE id = ${input.accountId} AND household_id = ${householdId} AND archived = false
  `;
  if (!conta) throw new ApiError("Conta não encontrada", 404);
  if (conta.type !== "INVESTIMENTO") {
    throw new ApiError("O cofrinho rende numa conta do tipo Investimento.", 400, "VALIDACAO");
  }
  if (!conta.is_manual) {
    throw new ApiError("Conta conectada ao banco: o saldo e o rendimento vêm do banco.", 400, "VALIDACAO");
  }
  const taxaManual = input.taxaDiaManualPct == null ? null : input.taxaDiaManualPct / 100;
  const hoje = dataDeHojeSP();
  const [existente] = await sql`
    SELECT * FROM cofrinho_config WHERE account_id = ${input.accountId} AND household_id = ${householdId}
  `;
  if (existente) {
    // Editar %CDI/taxa nao reescreve o passado: vale dos proximos
    // creditos em diante; inicio e lote inicial ficam como estavam.
    await sql`UPDATE cofrinho_config
      SET pct_cdi = ${input.pctCdi}, taxa_dia_manual = ${taxaManual},
          teto_cents = ${input.tetoCents ?? null},
          pct_cdi_acima_teto = ${input.pctCdiAcimaTeto ?? 100},
          ativo = ${input.ativo ?? true}, updated_at = ${nowIso()}
      WHERE id = ${existente.id}`;
  } else {
    await sql`INSERT INTO cofrinho_config
      (id, household_id, account_id, pct_cdi, taxa_dia_manual, teto_cents, pct_cdi_acima_teto, ativo, inicio, saldo_inicial_cents, created_at, updated_at)
      VALUES (${newId()}, ${householdId}, ${input.accountId}, ${input.pctCdi}, ${taxaManual},
              ${input.tetoCents ?? null}, ${input.pctCdiAcimaTeto ?? 100},
              ${input.ativo ?? true}, ${hoje}, ${Number(conta.balance)}, ${nowIso()}, ${nowIso()})`;
  }
  return estadoCofrinhos(householdId, userId);
}


// ---------- Ajuste pelo valor real do banco ----------

/**
 * Ajusta (ou desfaz) o rendimento de um dia pelo valor que o banco
 * realmente creditou. O calculado original fica preservado; a
 * diferenca anda no saldo como ajuste source='cofrinho' na data do
 * credito. Desfazer volta exatamente ao calculado e restaura o
 * status anterior (oficial/provisorio/manual).
 */
export async function ajustarRendimentoCofrinho(
  householdId: string,
  userId: string | null,
  input: { accountId: string; data: string; valorRealCents?: number | null; desfazer?: boolean }
): Promise<Row> {
  const hoje = dataDeHojeSP();
  const [config] = await sql`
    SELECT * FROM cofrinho_config
    WHERE account_id = ${input.accountId} AND household_id = ${householdId}
  `;
  if (!config) throw new ApiError("Cofrinho não configurado nesta conta.", 404);
  // Reconcilia/credita antes: o calculado preservado e' o vigente.
  await sincronizarConta(householdId, config, userId, hoje);

  await sql.begin(async (tx) => {
    const [cfg] = await tx`
      SELECT * FROM cofrinho_config WHERE id = ${config.id} AND household_id = ${householdId} FOR UPDATE
    `;
    if (!cfg) throw new ApiError("Cofrinho não configurado nesta conta.", 404);
    const [conta] = await tx`
      SELECT id, balance, is_manual, archived, type FROM accounts
      WHERE id = ${input.accountId} AND household_id = ${householdId} FOR UPDATE
    `;
    if (!conta || conta.archived || conta.type !== "INVESTIMENTO") {
      throw new ApiError("Conta de investimento não encontrada.", 404);
    }
    if (!conta.is_manual) {
      throw new ApiError("Conta conectada ao banco: o saldo e o rendimento vêm do banco.", 400, "VALIDACAO");
    }
    const creditos = await tx`
      SELECT * FROM cofrinho_creditos
      WHERE account_id = ${input.accountId} AND household_id = ${householdId}
        AND data_credito = ${input.data}
      ORDER BY lote_chave ASC
      FOR UPDATE
    `;
    if (creditos.length === 0) {
      throw new ApiError("Não há rendimento creditado neste dia para ajustar.", 404);
    }
    const calculados = creditos.map((c) =>
      Number(c.valor_calculado_cents ?? c.valor_cents)
    );
    const totalCalculado = calculados.reduce((s, v) => s + v, 0);
    const totalAtual = creditos.reduce((s, c) => s + Number(c.valor_cents), 0);

    if (input.desfazer) {
      if (!creditos.some((c) => c.status === "ajustado")) {
        throw new ApiError("Este rendimento não está ajustado.", 400, "VALIDACAO");
      }
      const delta = totalCalculado - totalAtual;
      for (let i = 0; i < creditos.length; i++) {
        await tx`UPDATE cofrinho_creditos
          SET valor_cents = ${calculados[i]},
              valor_calculado_cents = null,
              valor_real_cents = null,
              status = ${creditos[i].status_antes_ajuste ?? "oficial"},
              status_antes_ajuste = null,
              ajustado_em = null
          WHERE id = ${creditos[i].id}`;
      }
      if (delta !== 0) {
        await lancarAjusteCofrinho(
          tx as unknown as typeof sql, input.accountId, delta, input.data,
          "Desfazer ajuste do rendimento do cofrinho (volta ao calculado)", userId
        );
      }
      return;
    }

    const totalReal = input.valorRealCents;
    if (totalReal == null || !Number.isInteger(totalReal) || totalReal < 0) {
      throw new ApiError("Informe o valor real creditado pelo banco.", 400, "VALIDACAO");
    }
    const reais = distribuirRendimentoRealCents(calculados, totalReal);
    const delta = totalReal - totalAtual;
    for (let i = 0; i < creditos.length; i++) {
      await tx`UPDATE cofrinho_creditos
        SET valor_cents = ${reais[i]},
            valor_calculado_cents = ${calculados[i]},
            valor_real_cents = ${reais[i]},
            status_antes_ajuste = ${creditos[i].status === "ajustado"
              ? creditos[i].status_antes_ajuste
              : creditos[i].status},
            status = 'ajustado',
            ajustado_em = ${nowIso()}
        WHERE id = ${creditos[i].id}`;
    }
    if (delta !== 0) {
      await lancarAjusteCofrinho(
        tx as unknown as typeof sql, input.accountId, delta, input.data,
        "Ajuste do rendimento do cofrinho pelo valor real do banco", userId
      );
    }
  });
  return estadoCofrinhos(householdId, userId);
}
