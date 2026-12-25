// Camada de banco da restauracao de backup (o plano puro vive em
// backupRestore.ts). Previa e restauracao montam o MESMO plano a partir
// do estado real da casa; a restauracao executa o plano numa transacao
// so (comCasa: GUCs de RLS setados, tudo ou nada) e ressincroniza os
// espelhos de saldo/meta das linhas afetadas.
//
// Isolamento: toda leitura de "ja existe na casa" e' escopada pelo
// household da sessao e todo INSERT nasce com esse household_id. A unica
// leitura sem escopo e' "id ocupado em alguma casa" (so o id, nenhum
// dado), para nao colidir com a PK ao preservar id de backup da propria
// casa. Quando a app promover para a role com RLS (ver db.ts), essa
// leitura passa a enxergar so a propria casa; nesse cenario uma colisao
// invisivel aborta a transacao inteira com 409 e nada e' gravado -
// backup de outra casa nao sofre disso porque os ids sao remapeados.

import type postgres from "postgres";
import { comCasa, nowIso } from "./db";
import { ApiError } from "./errors";
import {
  SECOES_BACKUP,
  idRemapeado,
  planejarRestauracao,
  resumirPlano,
  type BackupValidado,
  type EstadoExistente,
  type PlanoRestauracao,
  type SecaoBackup,
} from "./backupRestore";

type Tx = postgres.TransactionSql;

// FKs que podem apontar para linha fora do arquivo (backup parcial):
// esses ids tambem entram na consulta de "ja existe na casa".
const REFERENCIAS: { secao: SecaoBackup; coluna: string; destino: SecaoBackup }[] = [
  { secao: "contas", coluna: "entity_id", destino: "entidades" },
  { secao: "lotesDeImportacao", coluna: "account_id", destino: "contas" },
  { secao: "contasAPagar", coluna: "entity_id", destino: "entidades" },
  { secao: "contasAPagar", coluna: "account_id", destino: "contas" },
  { secao: "metas", coluna: "entity_id", destino: "entidades" },
  { secao: "transacoes", coluna: "account_id", destino: "contas" },
  { secao: "transacoes", coluna: "bill_id", destino: "contasAPagar" },
  { secao: "transacoes", coluna: "import_batch_id", destino: "lotesDeImportacao" },
  { secao: "transacoes", coluna: "estorno_of_id", destino: "transacoes" },
  { secao: "aportesDeMetas", coluna: "goal_id", destino: "metas" },
  { secao: "aportesDeMetas", coluna: "transaction_id", destino: "transacoes" },
  { secao: "orcamentos", coluna: "entity_id", destino: "entidades" },
  { secao: "divisoesDeGastos", coluna: "transaction_id", destino: "transacoes" },
  { secao: "transferenciasProgramadas", coluna: "from_account_id", destino: "contas" },
  { secao: "transferenciasProgramadas", coluna: "to_account_id", destino: "contas" },
  { secao: "transferenciasProgramadas", coluna: "bill_id", destino: "contasAPagar" },
  { secao: "pagamentosDeFatura", coluna: "account_id", destino: "contas" },
  { secao: "pagamentosDeFatura", coluna: "from_account_id", destino: "contas" },
  { secao: "cofrinhoConfig", coluna: "account_id", destino: "contas" },
  { secao: "cofrinhoLotes", coluna: "account_id", destino: "contas" },
  { secao: "cofrinhoCreditos", coluna: "account_id", destino: "contas" },
  { secao: "cofrinhoCreditos", coluna: "transaction_id", destino: "transacoes" },
];

function idsRelevantes(
  backup: BackupValidado,
  householdId: string
): Map<SecaoBackup, string[]> {
  const porSecao = new Map<SecaoBackup, Set<string>>();
  for (const { secao } of SECOES_BACKUP) porSecao.set(secao, new Set());
  const adicionar = (secao: SecaoBackup, id: unknown) => {
    if (typeof id !== "string" || id === "") return;
    porSecao.get(secao)!.add(id);
    // A restauracao anterior de backup de outra casa gravou o id
    // deterministico; ele precisa ser reconhecido como "ja existe".
    porSecao.get(secao)!.add(idRemapeado(householdId, secao, id));
  };
  for (const { secao } of SECOES_BACKUP) {
    for (const linha of backup.secoes[secao]) adicionar(secao, linha.id);
  }
  for (const ref of REFERENCIAS) {
    for (const linha of backup.secoes[ref.secao]) {
      adicionar(ref.destino, linha[ref.coluna]);
    }
  }
  return new Map([...porSecao].map(([secao, ids]) => [secao, [...ids]]));
}

async function carregarEstado(
  tx: Tx,
  householdId: string,
  userIdAtual: string,
  backup: BackupValidado
): Promise<EstadoExistente> {
  const relevantes = idsRelevantes(backup, householdId);
  const idsNaCasa: EstadoExistente["idsNaCasa"] = {};
  const idsOcupados: EstadoExistente["idsOcupados"] = {};

  // Uma consulta so para todas as secoes (antes: 2 round-trips por
  // secao no pooler = dezenas de idas ao banco e timeout 504 no
  // reimport). Tabela/secao vem da constante interna, ids parametrizados.
  const consultas = SECOES_BACKUP
    .filter(({ secao }) => relevantes.get(secao)!.length > 0)
    .map(({ secao, tabela }) => {
      const ids = relevantes.get(secao)!;
      if (secao === "categorias") {
        return tx`
          SELECT ${secao}::text AS secao, id,
            (household_id IS NULL OR household_id = ${householdId}) AS na_casa
          FROM categories WHERE id = ANY(${ids})`;
      }
      if (secao === "transacoes") {
        return tx`
          SELECT ${secao}::text AS secao, t.id,
            (a.household_id = ${householdId}) AS na_casa
          FROM transactions t JOIN accounts a ON a.id = t.account_id
          WHERE t.id = ANY(${ids})`;
      }
      return tx`
        SELECT ${secao}::text AS secao, id,
          (household_id = ${householdId}) AS na_casa
        FROM ${tx(tabela)} WHERE id = ANY(${ids})`;
    });
  for (const { secao } of SECOES_BACKUP) {
    idsNaCasa[secao] = [];
    idsOcupados[secao] = [];
  }
  if (consultas.length > 0) {
    const uniao = consultas.reduce((acc, q) => tx`${acc} UNION ALL ${q}`);
    for (const r of await uniao) {
      const secao = r.secao as SecaoBackup;
      (idsOcupados[secao] as string[]).push(r.id as string);
      if (r.na_casa) (idsNaCasa[secao] as string[]).push(r.id as string);
    }
  }

  const membros = await tx`
    SELECT u.id, u.email FROM users u
    JOIN household_members hm ON hm.user_id = u.id
    WHERE hm.household_id = ${householdId}
  `;
  const categorias = await tx`
    SELECT id, name FROM categories
    WHERE household_id IS NULL OR household_id = ${householdId}
  `;

  const fingerprints = backup.secoes.transacoes
    .filter((t) => t.source === "import" && typeof t.fingerprint === "string")
    .map((t) => t.fingerprint as string);
  const fingerprintsExistentes = new Map<string, string>();
  if (fingerprints.length > 0) {
    const linhas = await tx`
      SELECT t.id, t.account_id, t.fingerprint FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      WHERE a.household_id = ${householdId}
        AND t.source = 'import'
        AND t.fingerprint = ANY(${fingerprints})
    `;
    for (const l of linhas) {
      fingerprintsExistentes.set(`${l.account_id}|${l.fingerprint}`, l.id as string);
    }
  }

  const billIds = relevantes.get("contasAPagar")!;
  const fixasMesesExistentes = new Map<string, string>();
  const fixasMesesGeradas = new Set<string>();
  if (billIds.length > 0) {
    const linhas = await tx`
      SELECT t.id, t.bill_id, t.fingerprint,
             coalesce(t.occurrence_month, substr(t.date, 1, 7)) AS mes FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      WHERE a.household_id = ${householdId} AND t.bill_id = ANY(${billIds})
    `;
    for (const l of linhas) {
      const chave = `${l.bill_id}|${l.mes}`;
      fixasMesesExistentes.set(chave, l.id as string);
      // Gerada/manual (sem fingerprint mc-*): a ocorrencia importada
      // da mesma competencia vence essa duplicada no plano.
      if (!String(l.fingerprint ?? "").startsWith("mc-")) fixasMesesGeradas.add(chave);
    }
  }

  const orcamentos = await tx`
    SELECT entity_id, category_id, month, year FROM budgets
    WHERE household_id = ${householdId}
  `;
  const chavesBackup = backup.secoes.reparosRecusados.map((r) => r.chave as string);
  const recusadas =
    chavesBackup.length > 0
      ? await tx`
          SELECT chave FROM reparo_recusados
          WHERE household_id = ${householdId} AND chave = ANY(${chavesBackup})
        `
      : [];

  const [contatos, cofrinhoConfigs, cofrinhoLotes, cofrinhoCreditos] =
    await Promise.all([
      tx`SELECT nome_normalizado FROM pessoas_divisao_contatos
         WHERE household_id = ${householdId}`,
      tx`SELECT account_id FROM cofrinho_config WHERE household_id = ${householdId}`,
      tx`SELECT account_id, chave FROM cofrinho_lotes WHERE household_id = ${householdId}`,
      tx`SELECT account_id, lote_chave, data_credito FROM cofrinho_creditos
         WHERE household_id = ${householdId}`,
    ]);

  return {
    householdId,
    userIdAtual,
    membrosAtuais: membros.map((m) => ({
      id: m.id as string,
      email: (m.email as string | null) ?? null,
    })),
    idsNaCasa,
    idsOcupados,
    categoriasUtilizaveis: categorias.map((c) => ({
      id: c.id as string,
      name: c.name as string,
    })),
    fingerprintsExistentes,
    fixasMesesExistentes,
    fixasMesesGeradas,
    orcamentosExistentes: orcamentos.map(
      (o) => `${o.entity_id}|${o.category_id}|${o.month}|${o.year}`
    ),
    chavesRecusadasExistentes: recusadas.map((r) => r.chave as string),
    contatosExistentes: contatos.map((r) => r.nome_normalizado as string),
    cofrinhoContasConfiguradas: cofrinhoConfigs.map((r) => r.account_id as string),
    cofrinhoLotesExistentes: cofrinhoLotes.map(
      (r) => `${r.account_id}|${r.chave}`
    ),
    cofrinhoCreditosExistentes: cofrinhoCreditos.map(
      (r) => `${r.account_id}|${r.lote_chave}|${r.data_credito}`
    ),
  };
}

// Log de diagnostico SEM segredo/dado do backup: so codigo SQLSTATE,
// constraint e tabela. Nunca message/detail/query/parametros - o
// detail do Postgres pode citar valores de linha do arquivo.
function logarErroBackup(operacao: string, err: unknown) {
  const e = err as { code?: string; constraint?: string; table?: string };
  console.error(
    `[backup-${operacao}] falhou: code=${e?.code ?? "?"} constraint=${e?.constraint ?? "-"} table=${e?.table ?? "-"}`
  );
}

export async function previaRestauracaoBackup(
  householdId: string,
  userId: string,
  backup: BackupValidado
) {
  try {
    return await comCasa(householdId, userId, async (tx) => {
      const estado = await carregarEstado(tx, householdId, userId, backup);
      const plano = planejarRestauracao(backup, estado, nowIso());
      return resumirPlano(backup, plano);
    });
  } catch (err) {
    logarErroBackup("preview", err);
    throw err;
  }
}

const LOTE_INSERT = 500;

async function executarPlano(
  tx: Tx,
  householdId: string,
  plano: PlanoRestauracao
): Promise<void> {
  // Insere por secao (ordem do plano ja respeita as FKs), em lotes.
  // Lancamentos vao em dois tempos: estorno referencia a compra, que
  // precisa estar gravada antes (FK imediata dentro do mesmo INSERT
  // multi-linha nao e' garantia).
  const grupos: { tabela: string; linhas: Record<string, unknown>[] }[] = [];
  for (const ins of plano.insercoes) {
    const chave =
      ins.secao === "transacoes" && ins.linha.type === "estorno"
        ? "transactions-estorno"
        : ins.tabela;
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && ultimo.tabela === chave) ultimo.linhas.push(ins.linha);
    else grupos.push({ tabela: chave, linhas: [ins.linha] });
  }
  for (const grupo of grupos) {
    const tabela = grupo.tabela.replace("-estorno", "");
    const colunas = Object.keys(grupo.linhas[0]);
    for (let i = 0; i < grupo.linhas.length; i += LOTE_INSERT) {
      const lote = grupo.linhas.slice(i, i + LOTE_INSERT);
      await tx`INSERT INTO ${tx(tabela)} ${tx(lote as any, ...colunas)}`;
    }
  }

  // Espelhos: saldo da conta manual = inicial + movimentos (semantica
  // da 0031). Conta conectada ao banco (is_manual=false) nao entra: o
  // saldo dela vem do banco. Sem isto, restaurar lancamento apagado
  // numa conta que ja existia deixaria o saldo sem o lancamento.
  if (plano.contasAfetadas.length > 0) {
    await tx`
      UPDATE accounts a SET
        balance = coalesce(a.initial_balance_cents, 0) + coalesce((
          SELECT sum(case
            when t.type = 'income' and t.paid_at is not null then t.amount_cents
            when t.type = 'expense' and (t.paid_at is not null or a.type = 'CARTAO') then -t.amount_cents
            when t.type = 'estorno' then t.amount_cents
            when t.type = 'transfer' and t.transfer_direction = 'entrada' then t.amount_cents
            when t.type = 'transfer' and t.transfer_direction = 'saida' then -t.amount_cents
            when t.type = 'ajuste' and t.transfer_direction = 'entrada' then t.amount_cents
            when t.type = 'ajuste' and t.transfer_direction = 'saida' then -t.amount_cents
            else 0 end)
          FROM transactions t
          JOIN households h ON h.id = a.household_id
          WHERE t.account_id = a.id
            AND (h.inicio_controle IS NULL
                 OR substr(t.date, 1, 7) >= h.inicio_controle)
        ), 0),
        updated_at = ${nowIso()}
      WHERE a.id = ANY(${plano.contasAfetadas})
        AND a.household_id = ${householdId}
        AND a.is_manual = true
    `;
  }
  // current_amount e' espelho da soma dos aportes - mas so ressincroniza
  // meta que TEM aporte: meta antiga sem aporte nenhum guarda o total
  // so no current_amount e zerar seria apagar dado.
  if (plano.metasAfetadas.length > 0) {
    await tx`
      UPDATE goals g SET current_amount = coalesce((
        SELECT sum(amount_cents) FROM goal_contributions WHERE goal_id = g.id
      ), 0)
      WHERE g.id = ANY(${plano.metasAfetadas})
        AND g.household_id = ${householdId}
        AND EXISTS (SELECT 1 FROM goal_contributions c WHERE c.goal_id = g.id)
    `;
  }
}

// Gerada duplicando ocorrencia importada da mesma competencia
// (Meli+ de dezembro datada 28/11 e paga; a geracao criou 12/12 nao
// paga: despesas +9,90 e fixa paga vencida no sino). Apaga a gerada
// ANTES do plano/insercao/atualizacao da importada: depois, o update
// de occurrence_month da importada colidia com o unique
// (bill_id, competencia) da gerada e a transacao inteira caia em 409,
// mantendo a duplicada. So linha nao-importada (fingerprint sem mc-*)
// de fixa mc-* cuja competencia veio neste backup; manual de outra
// fixa/competencia fica. Mesma transacao: se o restore falhar, volta.
async function apagarGeradasDuplicadasMc(tx: Tx, householdId: string, backup: BackupValidado) {
  const pares = backup.secoes.transacoes
    .filter(
      (t) =>
        String(t.id).startsWith("mc-lanc-") &&
        String(t.bill_id ?? "").startsWith("mc-fixa-") &&
        typeof (t.occurrence_month ?? t.date) === "string"
    )
    .map((t) => ({
      billId: idRemapeado(householdId, "contasAPagar", String(t.bill_id)),
      mes: String(t.occurrence_month ?? t.date).slice(0, 7),
      id: idRemapeado(householdId, "transacoes", String(t.id)),
    }))
    .filter((p) => /^\d{4}-\d{2}$/.test(p.mes));
  if (pares.length === 0) return;
  await tx`
    DELETE FROM transactions t
    USING accounts a,
          unnest(${pares.map((p) => p.billId)}::text[],
                 ${pares.map((p) => p.mes)}::text[]) AS v(bill_id, mes)
    WHERE a.id = t.account_id AND a.household_id = ${householdId}
      AND t.bill_id = v.bill_id
      AND coalesce(t.occurrence_month, substr(t.date, 1, 7)) = v.mes
      AND coalesce(t.fingerprint, '') NOT LIKE 'mc-%'
      AND t.id <> ALL(${pares.map((p) => p.id)})`;
}

export async function restaurarBackup(
  householdId: string,
  userId: string,
  backup: BackupValidado
) {
  try {
    return await comCasa(householdId, userId, async (tx) => {
      // O plano e' remontado DENTRO da transacao, com o estado do
      // momento da confirmacao - previa velha nao grava numero errado
      // nem duplica se alguem restaurou no meio do caminho.
      // D0 do backup vira a trava da casa: saldo/resultado/pendente/
      // fatura cortam nele. Backup sem D0 nao apaga a trava existente.
      if (backup.inicioControle) {
        await tx`UPDATE households SET inicio_controle = ${backup.inicioControle}
                 WHERE id = ${householdId}`;
      }
      await apagarGeradasDuplicadasMc(tx, householdId, backup);
      const estado = await carregarEstado(tx, householdId, userId, backup);
      const plano = planejarRestauracao(backup, estado, nowIso());
      await executarPlano(tx, householdId, plano);
      await reconciliarImportacaoMeuControle(tx, householdId, backup);
      return resumirPlano(backup, plano);
    });
  } catch (err) {
    logarErroBackup("restaurar", err);
    const codigo = (err as { code?: string })?.code;
    if (codigo === "23505" || codigo === "23503") {
      // Conflito que a previa nao enxergou (corrida ou id ocupado em
      // outra casa sob RLS): a transacao inteira caiu, nada gravou.
      throw new ApiError(
        "A restauração esbarrou num registro que já existe e nada foi gravado. Gere a prévia de novo e tente outra vez.",
        409
      );
    }
    throw err;
  }
}

// Reimportacao do Meu Controle e' sincronizacao: ids mc-* sao
// REMAPEADOS para UUID deterministico na restauracao (casa de origem !=
// casa de destino), entao toda reconciliacao precisa mapear os ids -
// procurar prefixo mc-* no banco nunca encontra nada (causa da
// divergencia da primeira importacao: futuros/pre-D0 permaneceram).
// Limpeza so de linha de fixa/parcela importada; manual fica intacto.
async function reconciliarImportacaoMeuControle(tx: Tx, householdId: string, backup: BackupValidado) {
  const txs = backup.secoes.transacoes.filter((t) => String(t.id).startsWith("mc-"));
  if (txs.length === 0) return;
  const idFinal = (secao: SecaoBackup, id: string) => idRemapeado(householdId, secao, id);
  const ids = txs.map((t) => idFinal("transacoes", String(t.id)));
  const contas = backup.secoes.contas.filter((x) => String(x.id).startsWith("mc-conta-"));
  const contaIds = contas.map((c) => idFinal("contas", String(c.id)));
  const fixas = backup.secoes.contasAPagar.filter((x) => String(x.id).startsWith("mc-fixa-"));
  const fixaIds = fixas.map((b) => idFinal("contasAPagar", String(b.id)));
  const hoje = new Date(new Date(backup.exportadoEm ?? nowIso()).getTime() - 3 * 3600_000).toISOString().slice(0, 10);
  // D0 explicito do backup; o menor gerar_a_partir_de e' so fallback
  // de backup antigo (inferir dele apagava ocorrencia legitima entre
  // o D0 real e a primeira fixa).
  const d0 =
    backup.inicioControle ??
    fixas.map((b) => b.gerar_a_partir_de as string).filter(Boolean).sort()[0] ??
    null;

  // Updates em lote via unnest: antes era 1 UPDATE por linha (~400
  // round-trips no pooler), estourando o timeout da funcao e revertendo
  // a transacao inteira (legados futuros permaneciam). Agora sao no
  // maximo 3 consultas por lote de 500.
  // ATENCAO postgres.js: array JS de booleanos passado puro e' tipado
  // como boolean escalar e o cast ::boolean[] morre com 42846
  // ("cannot cast type boolean to boolean[]"), revertendo o restore
  // inteiro. Booleanos vao sempre via tx.array(...); text/int/bigint
  // puros funcionam.
  const LOTE = 500;
  for (let i = 0; i < contas.length; i += LOTE) {
    const lote = contas.slice(i, i + LOTE);
    await tx`
      UPDATE accounts a SET type = v.type,
        initial_balance_cents = v.inicial,
        card_limit_cents = coalesce(v.limite, a.card_limit_cents),
        closing_day = coalesce(v.fechamento, a.closing_day),
        due_day = coalesce(v.vencimento, a.due_day)
      FROM unnest(${lote.map((c) => idFinal("contas", String(c.id)))}::text[],
                  ${lote.map((c) => String(c.type))}::text[],
                  ${lote.map((c) => String(c.initial_balance_cents ?? c.balance ?? "0"))}::bigint[],
                  ${lote.map((c) => (c.card_limit_cents as string | null) ?? null)}::bigint[],
                  ${lote.map((c) => (c.closing_day as number | null) ?? null)}::int[],
                  ${lote.map((c) => (c.due_day as number | null) ?? null)}::int[])
        AS v(id, type, inicial, limite, fechamento, vencimento)
      WHERE a.id = v.id AND a.household_id = ${householdId}`;
  }
  for (let i = 0; i < fixas.length; i += LOTE) {
    const lote = fixas.slice(i, i + LOTE);
    // Tipo/valor tambem: fixa salario importada antes como despesa ou
    // negativa corrige na reimportacao (sinal pelo tipo, magnitude +).
    await tx`
      UPDATE bills b SET fim = v.fim, gerar_a_partir_de = v.gerar,
        consumir_limite = v.consumir, amount = abs(v.amount),
        tipo = v.tipo, inicio = v.inicio, due_day = v.due_day,
        ativa = v.ativa,
        parcelas_pagas_antes = greatest(b.parcelas_pagas_antes, v.pagas_antes)
      FROM unnest(${lote.map((b) => idFinal("contasAPagar", String(b.id)))}::text[],
                  ${lote.map((b) => (b.fim as string | null) ?? null)}::text[],
                  ${lote.map((b) => (b.gerar_a_partir_de as string | null) ?? null)}::text[],
                  ${tx.array(lote.map((b) => b.consumir_limite !== false))}::boolean[],
                  ${lote.map((b) => String(b.amount))}::bigint[],
                  ${lote.map((b) => String(b.tipo ?? "despesa"))}::text[],
                  ${lote.map((b) => (b.inicio as string | null) ?? null)}::text[],
                  ${lote.map((b) => Number(b.due_day))}::int[],
                  ${tx.array(lote.map((b) => b.ativa !== false))}::boolean[],
                  ${lote.map((b) => Number(b.parcelas_pagas_antes ?? 0))}::int[])
        AS v(id, fim, gerar, consumir, amount, tipo, inicio, due_day, ativa, pagas_antes)
      WHERE b.id = v.id AND b.household_id = ${householdId}`;
  }
  for (let i = 0; i < txs.length; i += LOTE) {
    const lote = txs.slice(i, i + LOTE);
    // Tipo/valor/conta tambem: salario que entrou como despesa na
    // primeira importacao vira income positivo na reimportacao.
    await tx`
      UPDATE transactions t SET paid_at = v.paid_at,
        consumir_limite = v.consumir, occurrence_month = v.mes,
        fingerprint = v.fingerprint, type = v.type,
        amount_cents = abs(v.amount_cents), date = v.date,
        due_date = v.due_date,
        account_id = CASE WHEN EXISTS (SELECT 1 FROM accounts ac WHERE ac.id = v.account_id)
                          THEN v.account_id ELSE t.account_id END,
        bill_id = CASE WHEN v.bill_id IS NULL THEN NULL
                       WHEN EXISTS (SELECT 1 FROM bills bl WHERE bl.id = v.bill_id)
                       THEN v.bill_id ELSE t.bill_id END,
        estorno_of_id = CASE WHEN v.estorno_of_id IS NULL THEN NULL
                             WHEN EXISTS (SELECT 1 FROM transactions eo WHERE eo.id = v.estorno_of_id)
                             THEN v.estorno_of_id ELSE t.estorno_of_id END,
        transfer_direction = v.transfer_direction
      FROM unnest(${lote.map((t) => idFinal("transacoes", String(t.id)))}::text[],
                  ${lote.map((t) => (t.paid_at as string | null) ?? null)}::text[],
                  ${tx.array(lote.map((t) => t.consumir_limite !== false))}::boolean[],
                  ${lote.map((t) => (t.occurrence_month as string | null) ?? null)}::text[],
                  ${lote.map((t) => String(t.id))}::text[],
                  ${lote.map((t) => String(t.type))}::text[],
                  ${lote.map((t) => String(t.amount_cents))}::bigint[],
                  ${lote.map((t) => String(t.date))}::text[],
                  ${lote.map((t) => (t.due_date as string | null) ?? null)}::text[],
                  ${lote.map((t) => idFinal("contas", String(t.account_id)))}::text[],
                  ${lote.map((t) => t.bill_id ? idFinal("contasAPagar", String(t.bill_id)) : null)}::text[],
                  ${lote.map((t) => t.estorno_of_id ? idFinal("transacoes", String(t.estorno_of_id)) : null)}::text[],
                  ${lote.map((t) => (t.transfer_direction as string | null) ?? null)}::text[])
        AS v(id, paid_at, consumir, mes, fingerprint, type, amount_cents,
             date, due_date, account_id, bill_id, estorno_of_id,
             transfer_direction)
      WHERE t.id = v.id`;
  }
  // Categoria salario/vale: fatia + is_income na reimportacao tambem
  // (so atualiza se a linha remapeada existe; dedup por nome pode ter
  // reaproveitado a categoria padrao, que ja tem a fatia da 0038).
  const categoriasMc = backup.secoes.categorias.filter((c) =>
    String(c.id).startsWith("mc-cat-")
  );
  for (let i = 0; i < categoriasMc.length; i += LOTE) {
    const lote = categoriasMc.slice(i, i + LOTE);
    await tx`
      UPDATE categories c SET is_income = c.is_income OR v.is_income,
        painel_fatia = coalesce(v.painel_fatia, c.painel_fatia)
      FROM unnest(${lote.map((c) => idFinal("categorias", String(c.id)))}::text[],
                  ${tx.array(lote.map((c) => c.is_income === true))}::boolean[],
                  ${lote.map((c) => (c.painel_fatia as string | null) ?? null)}::text[])
        AS v(id, is_income, painel_fatia)
      WHERE c.id = v.id`;
  }
  // Legados determinísticos: ids que a conversão atual exclui
  // (futuro/pré-D0) mas a primeira importação gravou. Apaga só esses
  // ids remapeados, nas contas importadas, numa consulta.
  const removerIds = (backup.removerTransacoesMc ?? []).map((id) =>
    idFinal("transacoes", id)
  );
  if (removerIds.length > 0 && contaIds.length > 0) {
    await tx`
      DELETE FROM transactions
      WHERE id = ANY(${removerIds}) AND account_id = ANY(${contaIds})`;
  }
  // Pagamento de fatura obsoleto da primeira importacao: conversoes
  // antigas criavam card_payments tambem para pagamento TOTAL, mas os
  // itens pagos ja quitam a fatura - somados, viravam credito que
  // abatia as faturas seguintes e zerava a aberta (simulacao da
  // conversao batia, banco real nao). A conversao atual so emite
  // parcial; apaga card_payment importado (grupo mc-pagfat-*) que nao
  // esta no backup atual. Manual/parcial legitimo fica.
  const gruposPagFat = [
    ...new Set(
      [
        ...txs.map((t) => String(t.transfer_group_id ?? "")),
        ...(backup.removerTransacoesMc ?? [])
          .filter((id) => id.startsWith("mc-pagfat-"))
          .map((id) => id.replace(/-(saida|entrada)$/, "")),
      ]
        .filter((g) => g.startsWith("mc-pagfat-"))
        .map((g) => idRemapeado(householdId, "grupo", g))
    ),
  ];
  const pagamentosAtuais = backup.secoes.pagamentosDeFatura
    .filter((p) => String(p.id).startsWith("mc-"))
    .map((p) => idFinal("pagamentosDeFatura", String(p.id)));
  if (gruposPagFat.length > 0 && contaIds.length > 0) {
    await tx`
      DELETE FROM card_payments
      WHERE household_id = ${householdId}
        AND account_id = ANY(${contaIds})
        AND transfer_group_id = ANY(${gruposPagFat})
        AND id <> ALL(${pagamentosAtuais})`;
  }
  if (d0 && contaIds.length > 0) {
    await tx`
      DELETE FROM transactions
      WHERE account_id = ANY(${contaIds})
        AND fingerprint LIKE 'mc-lanc-%'
        AND substr(date, 1, 7) < ${d0}
        AND id <> ALL(${ids})`;
  }
  // Futuros/pre-D0 da primeira importacao e ocorrencias geradas alem do
  // mes seguinte: so linha de fixa importada (bill_id) ou parcela
  // pre-D0; lancamento manual e parcela de cartao futura ficam.
  // O corte futuro e' por COMPETENCIA alem do mes seguinte, nao
  // "data > hoje": item da fatura aberta pode ter data futura (fixa de
  // janeiro na fatura que fecha em janeiro) e a ocorrencia ja gerada
  // dela era apagada aqui - fatura aberta zerada na reimportacao.
  // Importado alem da fatura aberta continua saindo pela lista
  // deterministica removerTransacoesMc, acima.
  const [anoHoje, mesHoje] = hoje.slice(0, 7).split("-").map(Number);
  const mesSeguinte = `${anoHoje + Math.floor(mesHoje / 12)}-${String((mesHoje % 12) + 1).padStart(2, "0")}`;
  await tx`
    DELETE FROM transactions t
    WHERE t.account_id = ANY(${contaIds})
      AND t.id <> ALL(${ids})
      AND (
        (t.bill_id = ANY(${fixaIds}) AND (
          (${d0}::text IS NOT NULL AND coalesce(t.occurrence_month, substr(t.date,1,7)) < ${d0})
          OR coalesce(t.occurrence_month, substr(t.date,1,7)) > ${mesSeguinte}
        ))
        OR (${d0}::text IS NOT NULL AND t.installment_group_id IS NOT NULL AND t.date < ${d0 + "-01"})
      )
  `;
  // Fixa gerada duplicando ocorrencia importada antecipada (Meli+):
  // mesma fixa+competencia, mantem a importada (fingerprint mc-*).
  await tx`
    DELETE FROM transactions t
    WHERE t.bill_id = ANY(${fixaIds})
      AND coalesce(t.fingerprint, '') NOT LIKE 'mc-%'
      AND EXISTS (
        SELECT 1 FROM transactions i
        WHERE i.bill_id = t.bill_id
          AND coalesce(i.occurrence_month, substr(i.date,1,7)) = coalesce(t.occurrence_month, substr(t.date,1,7))
          AND i.fingerprint LIKE 'mc-%'
      )
  `;
  // Ocorrencia gerada depois do fim do modelo (IPTU 10x em dezembro).
  await tx`
    DELETE FROM transactions t USING bills b
    WHERE t.bill_id = b.id AND b.id = ANY(${fixaIds})
      AND b.fim IS NOT NULL
      AND coalesce(t.occurrence_month, substr(t.date,1,7)) > b.fim
      AND coalesce(t.fingerprint, '') NOT LIKE 'mc-%'
  `;
  await tx`
    UPDATE accounts a SET
      balance = coalesce(a.initial_balance_cents, 0) + coalesce((
        SELECT sum(case
          when t.type = 'income' and t.paid_at is not null then t.amount_cents
          when t.type = 'expense' and (t.paid_at is not null or a.type = 'CARTAO') then -t.amount_cents
          when t.type = 'estorno' then t.amount_cents
          when t.type = 'transfer' and t.transfer_direction = 'entrada' then t.amount_cents
          when t.type = 'transfer' and t.transfer_direction = 'saida' then -t.amount_cents
          when t.type = 'ajuste' and t.transfer_direction = 'entrada' then t.amount_cents
          when t.type = 'ajuste' and t.transfer_direction = 'saida' then -t.amount_cents
          else 0 end)
        FROM transactions t
        JOIN households h ON h.id = a.household_id
        WHERE t.account_id = a.id
          AND (h.inicio_controle IS NULL
               OR substr(t.date, 1, 7) >= h.inicio_controle)
      ), 0),
      updated_at = ${nowIso()}
    WHERE a.household_id = ${householdId} AND a.id = ANY(${contaIds}) AND a.is_manual = true
  `;
}
