// Funcoes de acesso ao banco (Postgres/Supabase). Retornam objetos ja no
// formato que as telas esperam (camelCase, com entity/category/owner
// aninhados quando faz sentido) - as colunas no banco sao snake_case, entao
// as funcoes "shape*" fazem essa ponte.
//
// Isolamento multi-tenant: entities/accounts/budgets/goals/bills pertencem a
// um household (household_id). Toda leitura/escrita dessas tabelas exige o
// householdId de quem esta autenticado e as funcoes de update/delete conferem
// que o registro pertence aquele household antes de mexer.
//
// DINHEIRO: guardado em CENTAVOS (bigint) no banco - somar float acumula erro.
// A API/UI continua falando em REAIS (number); toCents/toReais fazem a ponte
// na borda deste modulo, entao as telas nao precisam saber de centavos.

import { randomBytes, createHash } from "node:crypto";
import bcrypt from "bcryptjs";
import { sql, newId, nowIso, comAuth, comCasa, comUsuario } from "./db";
import {
  MENSAGEM_CONFIRMACAO_INVALIDA,
  backupValido,
  dentroDaGraca,
  expiraEmGraca,
} from "./apagarDados";
import {
  rateLimitExcedido,
  rateLimitLimpar,
  rateLimitRegistrarFalha,
} from "./ratelimit";
import type postgres from "postgres";
import type { InstallmentMode } from "./rules";
import {
  addMonthKey,
  addMonths,
  billStatus,
  dataDeHojeSP,
  fixaVigenteNoMes,
  goalPercent,
  installmentPlanCents,
  mesDeHojeSP,
  nextGoalAmount,
  percentUsado,
  resumoDoMes,
} from "./rules";
import { calculatePatrimony, type PatrimonyBreakdown } from "./patrimonio";
import { podeApagarConta, podeApagarDivisao } from "./exclusao";
import {
  oQueFaltaDivisoesPadrao,
  pessoalPresente,
  type DivisaoResumo,
} from "./divisoes";
import {
  deltaAoMarcarPagamento,
  lancamentoMoveuSaldo,
  recorrenciaValeNoMes,
  resumirContas,
  sinalDoLancamento,
  statusDaConta,
  vencimentoNoMes,
} from "./contasAPagar";
import { ApiError } from "./errors";
import {
  TIPO_BANCO_DO_FILTRO,
  normalizarTextoBusca,
  type StatusFiltroExtrato,
  type TipoFiltroExtrato,
} from "./filtrosExtrato";
import { currency } from "./formato";
import {
  detectarCandidatosReparo,
  simularReparo,
  type CandidatoReparo,
  type FaturaReparo,
  type LancamentoReparo,
} from "./reparo";
import {
  acertoDoDashboard,
  dividirValorCents,
  partesPorParcela,
  reduzirSplitsPorEstorno,
  type ParticipanteDivisao,
} from "./divisao";
import {
  ehLegadoImportado,
  estornoMaximoCents,
  faturaDoLancamento,
  montarFaturas,
  resumirCartao,
  type ConfigCartao,
  type LancamentoCartao,
  type PagamentoFatura,
} from "./cartao";
import { iconeCategoria, iconeGenerico, nomeCategoriaPt } from "./categorias";
import {
  ehParcelaDeCompra,
  montarEstornoAutomatico,
  parcelasParaEstornarCompra,
  podeEstornar,
  retratoDaLinha,
} from "./estorno";
import {
  baldeDaFatura,
  calcularSaldoComprometido,
  liquidoProjecaoCents,
  projetarSaldo,
  somarSaldoNoDisponivelCents,
} from "./saldo";
import {
  aplicarFiltrosExtrato,
  totalizarExtrato,
  type FiltrosExtrato,
  type ItemExtrato,
} from "./extrato";
import { executarRegexSegura, validarPadraoRegex } from "./regexSegura";
import {
  normalizarNomePessoa,
  normalizarTelefoneWhatsApp,
} from "./pessoasContato";
import {
  antesDoInicioControle,
  clampMesD0,
  valorComSinalDoTipo,
} from "./inicioControle";
import { contadorRecorrencia } from "./contadorRecorrencia";
import { agruparProjecaoPorMes, mesDaFixaNoMes } from "./projecao";
import { prazoDeMetaValido } from "./metas";
import {
  detectarParesNoArquivo,
  normalizarNome,
  resolverConta,
  resolverTipo,
  type ContaResolvivel,
  type LinhaResolvida,
  type TipoImportacao,
} from "./importacao";

export type EntityType = "CASA" | "PESSOAL" | "PJ";
export type AccountType =
  | "CORRENTE"
  | "POUPANCA"
  | "CARTAO"
  | "INVESTIMENTO"
  | "DINHEIRO"
  | "VALE_ALIMENTACAO"
  | "VALE_REFEICAO"
  | "OUTRO";

type Row = Record<string, any>;

// Reais (com casas) -> centavos inteiros. postgres.js devolve bigint como
// string, por isso toReais normaliza com Number antes de dividir.
function toCents(reais: number): number {
  return Math.round(reais * 100);
}
function toReais(cents: number | bigint | string | null | undefined): number {
  return Number(cents ?? 0) / 100;
}

// D0 da casa (inicio do controle, 'YYYY-MM' ou null sem corte).
// Passado anterior ao D0 nao move saldo nem entra em
// resultado/pendente/fatura: as views cortam no SQL (0038) e as
// consultas diretas daqui cortam com este valor.
async function inicioControleDaCasa(
  householdId: string,
  executor: typeof sql | postgres.TransactionSql = sql
): Promise<string | null> {
  const [row] = await executor`
    SELECT inicio_controle FROM households WHERE id = ${householdId}`;
  return (row?.inicio_controle as string | null) ?? null;
}
// Descricao normalizada para o fingerprint de dedup do import.
function normalizeDesc(s: string): string {
  return (s || "").trim().toLowerCase().replace(/\s+/g, " ");
}

// Data de competencia guardada como "YYYY-MM-DD" (dia, sem hora/fuso). Guardar
// o instante ISO fazia a data aparecer um dia antes em fuso atras do UTC.
function toDateOnly(s: string): string {
  const iso = String(s).slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? iso : d.toISOString().slice(0, 10);
}

// Agrupa varias escritas numa transacao so: ou tudo grava, ou nada grava.
//
// SEG-01: com contexto, a transacao roda como wefinance_app (SET LOCAL
// ROLE + GUCs) via comCasa/comAuth/comUsuario de db.ts - e' o ponto
// central onde o RLS passa a valer. Sem contexto (legado interno de
// manutencao/seed), roda como sempre.
type ContextoTx =
  | { householdId: string; userId: string }
  | { auth: true; userId?: string }
  | { userId: string };
function inTransaction<T>(
  fn: (tx: postgres.TransactionSql) => Promise<T>,
  ctx?: ContextoTx
): Promise<T> {
  if (ctx && "householdId" in ctx) return comCasa(ctx.householdId, ctx.userId, fn);
  if (ctx && "auth" in ctx) return comAuth(fn, ctx.userId);
  if (ctx) return comUsuario(ctx.userId, null, fn);
  return sql.begin(fn) as Promise<T>;
}

// ---------- Users ----------

function shapeUser(row: Row): Row {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    passwordHash: row.password_hash,
    createdAt: row.created_at,
    emailVerifiedAt: row.email_verified_at,
    mustChangePassword: row.must_change_password,
    // Versao da sessao (0024): o JWT carrega este numero e o callback
    // do NextAuth recusa token com versao diferente.
    sessionVersion: Number(row.session_version ?? 1),
  };
}

export async function getUserByEmail(email: string): Promise<Row | undefined> {
  // SEG-01: login/cadastro rodam sem casa - contexto auth, role da app.
  return comAuth(async (tx) => {
    const [row] = await tx`SELECT * FROM users WHERE email = ${email}`;
    return row ? shapeUser(row) : undefined;
  });
}

export async function getUserById(
  id: string,
  // Dentro de uma transacao, quem chama passa o tx: ler pelo pool global
  // de dentro da transacao trava com pool de 1 conexao (a transacao ja
  // reservou a unica) e enxerga estado anterior ao commit.
  client?: postgres.Sql | postgres.TransactionSql
): Promise<Row | undefined> {
  if (client) {
    const [row] = await client`SELECT * FROM users WHERE id = ${id}`;
    return row ? shapeUser(row) : undefined;
  }
  // SEG-01: leitura avulsa roda na role da app, contexto do proprio usuario.
  return comUsuario(id, null, async (tx) => {
    const [row] = await tx`SELECT * FROM users WHERE id = ${id}`;
    return row ? shapeUser(row) : undefined;
  });
}

// Cria/atualiza um usuario ja confiavel (usado pelo "npm run seed", rodado
// por quem administra o deploy) - verificado desde a criacao.
export async function upsertUser(u: {
  name: string;
  email: string;
  passwordHash: string;
}): Promise<Row> {
  const existing = await getUserByEmail(u.email);
  if (existing) {
    // Senha nova pelo seed tambem derruba as sessoes antigas.
    await sql`UPDATE users SET name = ${u.name}, password_hash = ${u.passwordHash}, session_version = session_version + 1 WHERE id = ${existing.id}`;
    return (await getUserById(existing.id))!;
  }
  const id = newId();
  const ts = nowIso();
  await sql`INSERT INTO users (id, name, email, password_hash, created_at, email_verified_at)
    VALUES (${id}, ${u.name}, ${u.email}, ${u.passwordHash}, ${ts}, ${ts})`;
  return (await getUserById(id))!;
}

// Cadastro pela tela /registrar: nasce SEM senha conhecida (hash de um
// segredo aleatorio por pessoa) e sem email verificado. A entrada e' pelo
// link unico de definir senha enviado ao email da pessoa (hash no banco,
// expiracao, uso unico - mesmo padrao do convite da migration 0041).
export async function createPendingUser(u: {
  name: string;
  email: string;
  passwordHash: string;
  // Cadastro por convite define a senha na tela: nao ha troca forcada.
  // Sem convite, nasce true (a senha so nasce pelo link do email).
  mustChangePassword?: boolean;
}): Promise<Row> {
  const existing = await getUserByEmail(u.email);
  if (existing) throw new ApiError("Email ja cadastrado", 409);
  const id = newId();
  await comAuth((tx) => tx`INSERT INTO users (id, name, email, password_hash, created_at, must_change_password)
    VALUES (${id}, ${u.name}, ${u.email}, ${u.passwordHash}, ${nowIso()}, ${u.mustChangePassword ?? true})`);
  return (await getUserById(id))!;
}

export async function setUserPassword(userId: string, passwordHash: string): Promise<void> {
  // session_version sobe junto: toda sessao emitida antes da troca
  // (inclusive a atual) deixa de valer e a pessoa entra de novo com a
  // senha nova. E o comportamento esperado de "troquei a senha porque
  // alguem pode ter a antiga".
  await comAuth(
    (tx) => tx`UPDATE users SET password_hash = ${passwordHash}, must_change_password = false, session_version = session_version + 1 WHERE id = ${userId}`,
    userId
  );
}

// ---------- LGPD: portabilidade e exclusao ----------

// Tudo que a casa tem, num objeto so, para o usuario baixar. Portabilidade
// (art. 18, V) pede formato legivel por maquina - JSON resolve.
//
// Escopo e' a CASA, nao a pessoa: as duas compartilham o mesmo ledger e separar
// "meus" lancamentos dos "dela" nao faria sentido num app feito para casal.
export async function exportarDadosDaCasa(
  householdId: string,
  // Dentro de uma transacao, quem chama passa o tx (o snapshot do
  // apagar casa nasce na mesma transacao que marca deleted_at).
  client: postgres.Sql | postgres.TransactionSql = sql
): Promise<Row> {
  const [casa, membros, entidades, contas, transacoes, metas, aportes, contasAPagar, orcamentos, regras, lotes, divisoes, programadas, pagamentosFatura, reparos, reparosRecusados, contatosPessoas, categorias, cofrinhoConfig, cofrinhoLotes, cofrinhoCreditos, bens] =
    await Promise.all([
      client`SELECT id, name, created_at, pix_key, inicio_controle FROM households WHERE id = ${householdId}`,
      client`SELECT u.id, u.name, u.email, u.created_at, hm.role, hm.joined_at
          FROM users u JOIN household_members hm ON hm.user_id = u.id
          WHERE hm.household_id = ${householdId}`,
      client`SELECT * FROM entities WHERE household_id = ${householdId}`,
      client`SELECT * FROM accounts WHERE household_id = ${householdId}`,
      client`SELECT t.* FROM transactions t
          JOIN accounts a ON a.id = t.account_id
          WHERE a.household_id = ${householdId} ORDER BY t.date`,
      client`SELECT * FROM goals WHERE household_id = ${householdId}`,
      client`SELECT * FROM goal_contributions WHERE household_id = ${householdId} ORDER BY date`,
      client`SELECT * FROM bills WHERE household_id = ${householdId}`,
      client`SELECT * FROM budgets WHERE household_id = ${householdId}`,
      client`SELECT * FROM categorization_rules WHERE household_id = ${householdId}`,
      client`SELECT * FROM import_batches WHERE household_id = ${householdId}`,
      client`SELECT * FROM transaction_splits WHERE household_id = ${householdId} ORDER BY month, person_name`,
      client`SELECT * FROM scheduled_transfers WHERE household_id = ${householdId} ORDER BY scheduled_date`,
      client`SELECT * FROM card_payments WHERE household_id = ${householdId} ORDER BY date`,
      client`SELECT * FROM reparo_conversoes WHERE household_id = ${householdId} ORDER BY created_at`,
      client`SELECT * FROM reparo_recusados WHERE household_id = ${householdId} ORDER BY created_at`,
      client`SELECT * FROM pessoas_divisao_contatos WHERE household_id = ${householdId} ORDER BY nome`,
      // So as categorias DA CASA: as padrao (household_id NULL) existem
      // em toda casa e nao precisam viajar no backup.
      client`SELECT * FROM categories WHERE household_id = ${householdId} ORDER BY name`,
      client`SELECT * FROM cofrinho_config WHERE household_id = ${householdId}`,
      client`SELECT * FROM cofrinho_lotes WHERE household_id = ${householdId} ORDER BY data_aporte`,
      client`SELECT * FROM cofrinho_creditos WHERE household_id = ${householdId} ORDER BY data_credito`,
      client`SELECT * FROM assets WHERE household_id = ${householdId} ORDER BY created_at`,
    ]);

  return {
    exportadoEm: new Date().toISOString(),
    formato: "we-finance/v1",
    inicioControle: casa[0]?.inicio_controle ?? null,
    // password_hash NUNCA entra: e' segredo de autenticacao, nao dado do titular.
    casa: casa[0] ?? null,
    membros,
    entidades,
    contas,
    transacoes,
    metas,
    aportesDeMetas: aportes,
    contasAPagar,
    orcamentos,
    regrasDeCategorizacao: regras,
    lotesDeImportacao: lotes,
    divisoesDeGastos: divisoes,
    transferenciasProgramadas: programadas,
    pagamentosDeFatura: pagamentosFatura,
    reparosDeImportacao: reparos,
    reparosRecusados,
    contatosPessoas,
    categorias,
    cofrinhoConfig,
    cofrinhoLotes,
    cofrinhoCreditos,
    bens,
  };
}

// Apaga a casa inteira e quem so pertence a ela.
//
// Nao e' "marcar como inativo": o titular pediu exclusao (art. 18, VI) e o dado
// sai do banco. A ordem respeita as FKs; users vai por ultimo, e so os membros
// desta casa - alguem que por algum motivo esteja em outra casa fica de pe.
export async function excluirCasaEDados(householdId: string): Promise<Row> {
  return inTransaction(async (tx) => {
    const membros = await tx`
      SELECT user_id FROM household_members WHERE household_id = ${householdId}
    `;
    const ids = membros.map((m) => m.user_id as string);

    const contagem: Record<string, number> = {};
    const apagar = async (rotulo: string, q: Promise<any>) => {
      const r = await q;
      contagem[rotulo] = r.count ?? 0;
    };

    await apagar("divisoes", tx`DELETE FROM transaction_splits WHERE household_id = ${householdId}`);
    await apagar("transferenciasProgramadas", tx`DELETE FROM scheduled_transfers WHERE household_id = ${householdId}`);
    await apagar("transacoes", tx`
      DELETE FROM transactions WHERE account_id IN (
        SELECT id FROM accounts WHERE household_id = ${householdId}
      )`);
    await apagar("aportes", tx`DELETE FROM goal_contributions WHERE household_id = ${householdId}`);
    await apagar("lotes", tx`DELETE FROM import_batches WHERE household_id = ${householdId}`);
    await apagar("orcamentos", tx`DELETE FROM budgets WHERE household_id = ${householdId}`);
    await apagar("contasAPagar", tx`DELETE FROM bills WHERE household_id = ${householdId}`);
    await apagar("metas", tx`DELETE FROM goals WHERE household_id = ${householdId}`);
    await apagar("regras", tx`DELETE FROM categorization_rules WHERE household_id = ${householdId}`);
    await apagar("contas", tx`DELETE FROM accounts WHERE household_id = ${householdId}`);
    await apagar("bens", tx`DELETE FROM assets WHERE household_id = ${householdId}`);
    await apagar("entidades", tx`DELETE FROM entities WHERE household_id = ${householdId}`);
    await apagar("vinculos", tx`DELETE FROM household_members WHERE household_id = ${householdId}`);
    await apagar("casa", tx`DELETE FROM households WHERE id = ${householdId}`);

    if (ids.length > 0) {
      // So remove quem nao sobrou em nenhuma outra casa.
      await tx`DELETE FROM password_reset_tokens WHERE user_id = ANY(${ids})`;
      await tx`DELETE FROM email_verification_tokens WHERE user_id = ANY(${ids})`;
      const r = await tx`
        DELETE FROM users WHERE id = ANY(${ids})
          AND id NOT IN (SELECT user_id FROM household_members)
      `;
      contagem.usuarios = r.count ?? 0;
    }

    return contagem;
  });
}

// ---------- Trava do "apagar dados" (2.2.0 Fatia 3a) ----------
//
// Apagar a casa deixou de ser DELETE fisico em 3 toques. O fluxo novo:
// preview com contagens reais -> backup baixado (registrado, vale 60
// min) -> nome da casa + senha conferidos no servidor -> snapshot em
// casas_apagadas + households.deleted_at + sessoes revogadas. Durante
// 30 dias a casa some do app mas os dados continuam no banco:
// restaurar e limpar deleted_at (o snapshot e a rede de seguranca e a
// prova do que existia, nao a fonte da restauracao). Expirada a graca,
// purgarCasasExpiradas executa o excluirCasaEDados acima - a
// eliminacao definitiva (LGPD art. 18, VI) acontece, 30 dias depois.

const JANELA_RATE_LIMIT_MS = 15 * 60 * 1000;
const MAX_FALHAS_CONFIRMACAO = 5;

// Contagens reais da casa, com as MESMAS tabelas que o apagar alcanca:
// o numero mostrado no modal e o numero que some (conferido em teste
// contra o banco). Somente leitura.
export async function previewExclusaoCasa(
  householdId: string,
  userId: string,
  agoraMs: number = Date.now()
): Promise<Row> {
  const [casa] = await sql`
    SELECT name, backup_baixado_em FROM households WHERE id = ${householdId}
  `;
  if (!casa) throw new ApiError("Casa não encontrada", 404);
  const [vinculo] = await sql`
    SELECT role FROM household_members
    WHERE household_id = ${householdId} AND user_id = ${userId}
  `;
  const [c] = await sql`
    SELECT
      (SELECT count(*)::int FROM transactions t JOIN accounts a ON a.id = t.account_id
        WHERE a.household_id = ${householdId}) AS lancamentos,
      (SELECT count(*)::int FROM accounts WHERE household_id = ${householdId}) AS contas,
      (SELECT count(*)::int FROM accounts WHERE household_id = ${householdId} AND type = 'CARTAO') AS cartoes,
      (SELECT count(*)::int FROM entities WHERE household_id = ${householdId}) AS divisoes,
      (SELECT count(*)::int FROM goals WHERE household_id = ${householdId}) AS metas,
      (SELECT count(*)::int FROM goal_contributions WHERE household_id = ${householdId}) AS aportes,
      (SELECT count(*)::int FROM bills WHERE household_id = ${householdId}) AS contas_fixas,
      (SELECT count(*)::int FROM household_members WHERE household_id = ${householdId}) AS membros,
      (SELECT count(*)::int FROM import_batches WHERE household_id = ${householdId}) AS lotes,
      (SELECT count(*)::int FROM transaction_splits WHERE household_id = ${householdId}) AS acertos,
      (SELECT count(*)::int FROM budgets WHERE household_id = ${householdId}) AS orcamentos,
      (SELECT count(*)::int FROM categorization_rules WHERE household_id = ${householdId}) AS regras,
      (SELECT count(*)::int FROM scheduled_transfers WHERE household_id = ${householdId}) AS programadas,
      (SELECT count(*)::int FROM card_payments WHERE household_id = ${householdId}) AS pagamentos_fatura
  `;
  return {
    casa: { nome: casa.name },
    contagens: {
      lancamentos: Number(c.lancamentos),
      contasECartoes: Number(c.contas),
      cartoes: Number(c.cartoes),
      divisoes: Number(c.divisoes),
      metas: Number(c.metas),
      aportes: Number(c.aportes),
      contasFixas: Number(c.contas_fixas),
      membros: Number(c.membros),
      lotes: Number(c.lotes),
      acertos: Number(c.acertos),
      orcamentos: Number(c.orcamentos),
      regras: Number(c.regras),
      programadas: Number(c.programadas),
      pagamentosFatura: Number(c.pagamentos_fatura),
    },
    backupBaixadoEm: casa.backup_baixado_em ?? null,
    backupValido: backupValido(casa.backup_baixado_em, agoraMs),
    podeApagar: vinculo?.role === "owner",
  };
}

// O GET /api/casa/dados (download do backup) registra aqui: e este
// carimbo que destrava o passo final do modal e o DELETE.
export async function registrarBackupBaixado(householdId: string): Promise<void> {
  await sql`
    UPDATE households SET backup_baixado_em = ${nowIso()} WHERE id = ${householdId}
  `;
}

export async function casaEstaApagada(householdId: string): Promise<boolean> {
  const [row] = await sql`
    SELECT deleted_at FROM households WHERE id = ${householdId}
  `;
  return Boolean(row?.deleted_at);
}

// O apagar novo. Nenhuma falha parcial apaga nada: ou todas as travas
// passam e a casa entra na graca, ou a resposta e o erro e o banco
// fica como estava.
export async function apagarCasaComTrava(
  householdId: string,
  userId: string,
  confirmacao: { nomeCasa: string; senha: string },
  agoraMs: number = Date.now()
): Promise<Row> {
  const [casa] = await sql`
    SELECT name, deleted_at, backup_baixado_em FROM households WHERE id = ${householdId}
  `;
  const [vinculo] = await sql`
    SELECT role FROM household_members
    WHERE household_id = ${householdId} AND user_id = ${userId}
  `;
  // Sem vinculo (ou casa ja apagada): 404, sem confirmar existencia.
  if (!casa || !vinculo || casa.deleted_at) {
    throw new ApiError("Casa não encontrada", 404);
  }
  // D-F3-4: so quem criou a casa apaga a casa. Membro comum tem
  // "Sair da casa".
  if (vinculo.role !== "owner") {
    throw new ApiError("Só quem criou a casa pode apagar a casa.", 403);
  }
  // D-F3-3: sem backup recente nao apaga - nem pela tela, nem pela API.
  if (!backupValido(casa.backup_baixado_em, agoraMs)) {
    throw new ApiError(
      "Baixe o backup da casa antes de apagar. Ele é a sua cópia dos dados.",
      400,
      "VALIDACAO"
    );
  }

  const chaveLimite = `apagar-casa:${userId}`;
  if (await rateLimitExcedido(chaveLimite, MAX_FALHAS_CONFIRMACAO)) {
    throw new ApiError("Muitas tentativas. Aguarde 15 minutos e tente de novo.", 429);
  }

  const usuario = await getUserById(userId);
  // A senha e conferida SEMPRE (mesmo com o nome errado) e a resposta
  // e a mesma nos dois casos: nada vaza sobre qual errou.
  const senhaOk = usuario
    ? await bcrypt.compare(confirmacao.senha, usuario.passwordHash)
    : false;
  const nomeOk = confirmacao.nomeCasa.trim() === String(casa.name).trim();
  if (!nomeOk || !senhaOk) {
    await rateLimitRegistrarFalha(chaveLimite, MAX_FALHAS_CONFIRMACAO, JANELA_RATE_LIMIT_MS);
    throw new ApiError(MENSAGEM_CONFIRMACAO_INVALIDA, 400, "VALIDACAO");
  }
  await rateLimitLimpar(chaveLimite);

  const apagadoEm = new Date(agoraMs).toISOString();
  const expiraEm = expiraEmGraca(agoraMs);
  const preview = await previewExclusaoCasa(householdId, userId, agoraMs);

  await inTransaction(async (tx) => {
    // Snapshot completo gerado no servidor, na mesma transacao que
    // marca a casa apagada: nao existe casa apagada sem snapshot.
    const snapshot = await exportarDadosDaCasa(householdId, tx);
    await tx`
      INSERT INTO casas_apagadas (id, household_id, snapshot, apagado_por, apagado_em, expira_em)
      VALUES (${newId()}, ${householdId}, ${tx.json(snapshot as any)}, ${userId}, ${apagadoEm}, ${expiraEm})
    `;
    await tx`
      UPDATE households SET deleted_at = ${apagadoEm} WHERE id = ${householdId}
    `;
    // Sessoes de todos os membros caem na hora (session_version sobe,
    // o callback do NextAuth recusa o token antigo).
    await tx`
      UPDATE users SET session_version = session_version + 1
      WHERE id IN (SELECT user_id FROM household_members WHERE household_id = ${householdId})
    `;
  });

  return { ok: true, apagadoEm, expiraEm, contagens: preview.contagens };
}

// Estado da casa apagada para a tela de entrada. Nao usa
// requireHousehold (a casa apagada nao entra no app): resolve pelo
// vinculo do usuario logado.
export async function estadoCasaApagada(
  userId: string,
  agoraMs: number = Date.now()
): Promise<Row> {
  const [linha] = await sql`
    SELECT h.id AS household_id, h.name, h.deleted_at,
           ca.apagado_por, ca.apagado_em, ca.expira_em
    FROM household_members hm
    JOIN households h ON h.id = hm.household_id
    LEFT JOIN casas_apagadas ca
      ON ca.household_id = h.id AND ca.restaurado_em IS NULL
    WHERE hm.user_id = ${userId} AND h.deleted_at IS NOT NULL
    ORDER BY ca.apagado_em DESC
    LIMIT 1
  `;
  if (!linha) return { apagada: false };
  // Graca expirada: a casa nao volta mais. O purge oportunista
  // elimina de vez; aqui a tela so nao oferece restaurar.
  if (!dentroDaGraca(linha.expira_em, agoraMs)) return { apagada: false };
  return {
    apagada: true,
    nomeCasa: linha.name,
    apagadoEm: linha.apagado_em,
    expiraEm: linha.expira_em,
    podeRestaurar: linha.apagado_por === userId,
  };
}

// Restaurar dentro da graca: os dados nunca sairam do banco, entao
// restaurar e limpar deleted_at - casa, membros, saldos e lancamentos
// voltam identicos por construcao. O snapshot fica registrado como
// restaurado (historico), nao e reimportado.
export async function restaurarCasa(
  userId: string,
  senha: string,
  agoraMs: number = Date.now()
): Promise<Row> {
  const [linha] = await sql`
    SELECT h.id AS household_id, ca.id AS registro_id, ca.apagado_por, ca.expira_em
    FROM household_members hm
    JOIN households h ON h.id = hm.household_id
    JOIN casas_apagadas ca
      ON ca.household_id = h.id AND ca.restaurado_em IS NULL
    WHERE hm.user_id = ${userId} AND h.deleted_at IS NOT NULL
    ORDER BY ca.apagado_em DESC
    LIMIT 1
  `;
  // Fora da graca, sem registro ou nao foi quem apagou: 404 generico.
  if (!linha || linha.apagado_por !== userId || !dentroDaGraca(linha.expira_em, agoraMs)) {
    throw new ApiError("Casa não encontrada", 404);
  }

  const chaveLimite = `restaurar-casa:${userId}`;
  if (await rateLimitExcedido(chaveLimite, MAX_FALHAS_CONFIRMACAO)) {
    throw new ApiError("Muitas tentativas. Aguarde 15 minutos e tente de novo.", 429);
  }
  const usuario = await getUserById(userId);
  const senhaOk = usuario ? await bcrypt.compare(senha, usuario.passwordHash) : false;
  if (!senhaOk) {
    await rateLimitRegistrarFalha(chaveLimite, MAX_FALHAS_CONFIRMACAO, JANELA_RATE_LIMIT_MS);
    throw new ApiError(MENSAGEM_CONFIRMACAO_INVALIDA, 400, "VALIDACAO");
  }
  await rateLimitLimpar(chaveLimite);

  const agora = new Date(agoraMs).toISOString();
  await inTransaction(async (tx) => {
    await tx`
      UPDATE households SET deleted_at = NULL WHERE id = ${linha.household_id}
    `;
    await tx`
      UPDATE casas_apagadas SET restaurado_em = ${agora} WHERE id = ${linha.registro_id}
    `;
  });
  return { ok: true, restauradoEm: agora };
}

// Purge pos-graca: executa a exclusao fisica das casas cuja graca
// venceu (o snapshot sai pelo cascade) e remove retratos de exclusoes
// vencidos. Gatilho: purgeOportunista (throttle de 1h) a partir do
// getHouseholdIdForUser, que roda a cada leitura de sessao - sem cron
// externo novo; o mesmo caminho roda na prova descartavel e pode ser
// chamado por script de manutencao.
export async function purgarCasasExpiradas(
  agoraMs: number = Date.now()
): Promise<{ casas: number; retratos: number }> {
  const agora = new Date(agoraMs).toISOString();
  const vencidas = await sql`
    SELECT household_id FROM casas_apagadas
    WHERE restaurado_em IS NULL AND expira_em <= ${agora}
  `;
  let casas = 0;
  for (const v of vencidas) {
    await excluirCasaEDados(v.household_id);
    casas++;
  }
  const retratos = await sql`
    DELETE FROM exclusoes_restauraveis
    WHERE restaurado_em IS NULL AND expira_em <= ${agora}
    RETURNING id
  `;
  return { casas, retratos: retratos.length };
}

// ---------- Exclusoes do dia a dia restauraveis (Desfazer) ----------
//
// Toda exclusao comum grava um retrato ANTES do DELETE, na mesma
// transacao: as linhas exatas (com os ids originais) e os deltas de
// saldo que a exclusao reverteu. Restaurar reinsere as linhas e
// reaplica os deltas - o mesmo padrao do snapshotPerna do reparo
// (0029). Janela de 30 dias; o purge remove retratos vencidos.
//
// Fora do Desfazer, documentado: APAGAR um estorno pelo Extrato
// (apagar estorno reverte ajustes de acerto em varias linhas - o
// caminho continua existindo, sem retrato) e as transferencias
// programadas canceladas ao apagar uma conta (a conta volta; as
// programadas nao). O ESTORNO EM 1 TOQUE, ao contrario, nasce com
// retrato proprio (tipo "estorno" abaixo): o Desfazer dele apaga o
// estorno criado e restaura o lancamento original pelo retrato
// COMPLETO guardado antes de estornar.

export type RetratoExclusao = {
  tabelas: Record<string, Row[]>;
  saldos: { accountId: string; deltaCents: number }[];
  metaId?: string;
  /** Estorno em 1 toque: o estorno criado e o retrato do original. */
  estorno?: {
    estornoId: string;
    original: Row;
    splits: Row[];
  };
  /**
   * NOVO-07: estorno da COMPRA INTEIRA - um item por parcela estornada,
   * cada um com seu estorno criado e o retrato completo da parcela.
   * O Desfazer desfaz todos (e restaura todas as parcelas inteiras).
   */
  estornos?: {
    estornoId: string;
    original: Row;
    splits: Row[];
  }[];
};

async function gravarRetrato(
  tx: postgres.TransactionSql,
  householdId: string,
  userId: string | null | undefined,
  tipo: string,
  retrato: RetratoExclusao
): Promise<string> {
  const id = newId();
  const agora = Date.now();
  await tx`
    INSERT INTO exclusoes_restauraveis
      (id, household_id, tipo, retrato, apagado_por, apagado_em, expira_em)
    VALUES (${id}, ${householdId}, ${tipo}, ${tx.json(retrato as any)},
            ${userId ?? null}, ${new Date(agora).toISOString()}, ${expiraEmGraca(agora)})
  `;
  return id;
}

// Desfazer do estorno em 1 toque: apaga o estorno criado (revertendo
// o saldo que ele moveu e os ajustes de acerto, como o deleteEstorno)
// e restaura o lancamento original pelo retrato COMPLETO - UPDATE
// com todas as colunas do retrato, inclusive a data original, mesmo
// que a linha tenha sido alterada no meio do caminho (o bug do app
// de origem era desfazer so desmarcando, mantendo a alteracao).
async function desfazerEstornoAutomatico(
  tx: postgres.TransactionSql,
  householdId: string,
  dados: { estornoId: string; original: Row; splits: Row[] }
): Promise<void> {
  const [est] = await tx`SELECT * FROM transactions WHERE id = ${dados.estornoId}`;
  if (est) {
    const ajustes = await tx`
      SELECT split_id, delta_cents FROM estorno_split_adjustments
      WHERE household_id = ${householdId} AND estorno_id = ${dados.estornoId}
    `;
    for (const ajuste of ajustes) {
      await tx`UPDATE transaction_splits
               SET share_cents = share_cents - ${Number(ajuste.delta_cents)}
               WHERE id = ${ajuste.split_id}`;
    }
    await tx`DELETE FROM estorno_split_adjustments
             WHERE household_id = ${householdId} AND estorno_id = ${dados.estornoId}`;
    // O estorno moveu o saldo como o original (despesa) moveria:
    // cartao sem parcela creditou, conta paga creditou.
    const [conta] = await tx`SELECT type FROM accounts WHERE id = ${est.account_id}`;
    if (
      lancamentoMoveuSaldo({
        type: "expense",
        paidAt: est.paid_at,
        installmentGroupId: est.installment_group_id,
        contaTipo: conta?.type,
      })
    ) {
      await applyBalanceDelta(tx, est.account_id, -Number(est.amount_cents));
    }
    await tx`DELETE FROM transactions WHERE id = ${dados.estornoId}`;
  }
  // Divisoes do original voltam ao retrato (o combinado de antes do
  // estorno), por cima de qualquer ajuste intermediario.
  for (const s of dados.splits) {
    const colunas = Object.keys(s).filter((k) => k !== "id");
    await tx`UPDATE transaction_splits SET ${tx(s as any, ...(colunas as any))} WHERE id = ${s.id}`;
  }
  // O original volta a ser EXATAMENTE o retrato.
  const original = dados.original;
  const [atual] = await tx`SELECT id FROM transactions WHERE id = ${original.id}`;
  if (atual) {
    const colunas = Object.keys(original).filter((k) => k !== "id");
    await tx`UPDATE transactions SET ${tx(original as any, ...(colunas as any))} WHERE id = ${original.id}`;
  } else {
    await tx`INSERT INTO transactions ${tx(original as any)}`;
  }
}

// Ordem de reinsercao que respeita as FKs (pai antes do filho).
const ORDEM_RESTAURACAO = [
  "entities",
  "accounts",
  "assets",
  "goals",
  "bills",
  "budgets",
  "categorization_rules",
  "transactions",
  "goal_contributions",
  "transaction_splits",
  "card_payments",
] as const;

export async function restaurarExclusao(
  householdId: string,
  exclusaoId: string,
  agoraMs: number = Date.now()
): Promise<Row> {
  const [registro] = await sql`
    SELECT * FROM exclusoes_restauraveis
    WHERE id = ${exclusaoId} AND household_id = ${householdId}
      AND restaurado_em IS NULL
  `;
  // Outra casa, ja restaurado ou fora da janela: 404 sem distinguir.
  if (!registro || !dentroDaGraca(registro.expira_em, agoraMs)) {
    throw new ApiError("Exclusão não encontrada", 404);
  }
  const retrato = registro.retrato as RetratoExclusao;
  try {
    await inTransaction(async (tx) => {
      if (registro.tipo === "estorno" && (retrato.estorno || retrato.estornos?.length)) {
        // NOVO-07: compra inteira guarda um retrato por parcela - o
        // Desfazer desfaz cada estorno e restaura cada original.
        if (retrato.estornos?.length) {
          for (const item of retrato.estornos) {
            await desfazerEstornoAutomatico(tx, householdId, item);
          }
        } else if (retrato.estorno) {
          await desfazerEstornoAutomatico(tx, householdId, retrato.estorno);
        }
      } else {
        for (const tabela of ORDEM_RESTAURACAO) {
          for (const linha of retrato.tabelas?.[tabela] ?? []) {
            await tx`INSERT INTO ${tx(tabela)} ${tx(linha as any)}`;
          }
        }
        for (const s of retrato.saldos ?? []) {
          await applyBalanceDelta(tx, s.accountId, s.deltaCents);
        }
        if (retrato.metaId) await ressincronizarMeta(tx, retrato.metaId);
      }
      await tx`
        UPDATE exclusoes_restauraveis
        SET restaurado_em = ${new Date(agoraMs).toISOString()}
        WHERE id = ${exclusaoId}
      `;
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    // Conflito de id/FK: algo voltou por outro caminho. Nada foi
    // gravado (transacao), o retrato continua disponivel.
    throw new ApiError("Não consegui restaurar: o item já voltou ou depende de algo apagado.", 409);
  }
  return { ok: true, tipo: registro.tipo };
}

// ---------- Recuperacao de senha ----------

// Janela curta de proposito: o link chega por email e da acesso total a conta.
const RESET_VALIDO_MS = 60 * 60 * 1000; // 1 hora

// Cria o token e INVALIDA os anteriores do mesmo usuario. Sem isso, pedir o
// link tres vezes deixa tres chaves validas circulando em tres emails.
export async function createPasswordResetToken(
  userId: string,
  ip?: string | null,
  validadeMs: number = RESET_VALIDO_MS
): Promise<string> {
  const rawToken = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  const ts = nowIso();
  await inTransaction(async (tx) => {
    await tx`UPDATE password_reset_tokens SET used_at = ${ts}
             WHERE user_id = ${userId} AND used_at IS NULL`;
    await tx`INSERT INTO password_reset_tokens
             (id, user_id, token_hash, expires_at, created_at, requested_ip)
             VALUES (${newId()}, ${userId}, ${tokenHash},
                     ${new Date(Date.now() + validadeMs).toISOString()}, ${ts}, ${ip ?? null})`;
  }, { auth: true, userId });
  return rawToken;
}

// Troca a senha e queima o token. Devolve null para token inexistente, expirado
// ou ja usado - a rota nao distingue os casos para nao virar oraculo.
export async function consumePasswordResetToken(
  rawToken: string,
  passwordHash: string
): Promise<Row | null> {
  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  return inTransaction(async (tx) => {
    const [row] = await tx`
      SELECT * FROM password_reset_tokens WHERE token_hash = ${tokenHash}
    `;
    if (!row || row.used_at) return null;
    if (new Date(row.expires_at).getTime() < Date.now()) return null;

    const ts = nowIso();
    await tx`UPDATE password_reset_tokens SET used_at = ${ts} WHERE id = ${row.id}`;
    // must_change_password sai junto: quem acabou de escolher a senha nao pode
    // cair na tela de troca obrigatoria logo depois.
    await tx`UPDATE users
             SET password_hash = ${passwordHash}, must_change_password = false,
                 email_verified_at = COALESCE(email_verified_at, ${ts}),
                 session_version = session_version + 1
             WHERE id = ${row.user_id}`;
    const [user] = await tx`SELECT * FROM users WHERE id = ${row.user_id}`;
    return user ? shapeUser(user) : null;
  }, { auth: true });
}

// ---------- Verificacao de email ----------

export async function createEmailVerificationToken(userId: string): Promise<string> {
  const rawToken = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  await comAuth(
    (tx) => tx`INSERT INTO email_verification_tokens (id, user_id, token_hash, expires_at, created_at)
    VALUES (${newId()}, ${userId}, ${tokenHash}, ${expiresAt}, ${nowIso()})`,
    userId
  );
  return rawToken;
}

// Reenvio de confirmacao: os tokens antigos morrem para so o link mais
// novo valer (link vazado nao continua servindo depois do reenvio).
export async function invalidarTokensVerificacao(userId: string): Promise<void> {
  await comAuth((tx) => tx`DELETE FROM email_verification_tokens WHERE user_id = ${userId}`, userId);
}

export async function consumeEmailVerificationToken(
  rawToken: string,
  opts: { cascata: boolean }
): Promise<Row[] | null> {
  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  return inTransaction(async (tx) => {
    const [row] = await tx`SELECT * FROM email_verification_tokens WHERE token_hash = ${tokenHash}`;
    if (!row) return null;

    await tx`DELETE FROM email_verification_tokens WHERE id = ${row.id}`;
    if (new Date(row.expires_at).getTime() < Date.now()) return null;

    const ts = nowIso();
    // Leituras com o tx, nao com o pool global: a transacao precisa ser
    // autocontida em qualquer tamanho de pool.
    const householdId = opts.cascata ? await getHouseholdIdForUser(row.user_id, tx) : null;
    if (!householdId) {
      await tx`UPDATE users SET email_verified_at = ${ts} WHERE id = ${row.user_id} AND email_verified_at IS NULL`;
      const user = await getUserById(row.user_id, tx);
      return user ? [user] : null;
    }

    const membros = await tx`
      SELECT u.* FROM users u
      JOIN household_members hm ON hm.user_id = u.id
      WHERE hm.household_id = ${householdId}
    `;
    const pendentes = membros.filter((m) => !m.email_verified_at);
    for (const m of pendentes) {
      await tx`UPDATE users SET email_verified_at = ${ts} WHERE id = ${m.id}`;
    }
    if (pendentes.length > 0) return pendentes.map(shapeUser);

    const user = await getUserById(row.user_id, tx);
    return user ? [user] : null;
  }, { auth: true });
}

// ---------- Households ----------

function shapeHousehold(row: Row): Row {
  return {
    id: row.id,
    name: row.name,
    inviteCode: row.invite_code,
    inviteExpiresAt: row.invite_expires_at
      ? new Date(row.invite_expires_at).toISOString()
      : null,
    createdAt: row.created_at,
    pixKey: row.pix_key ?? null,
    setupCompletedAt: row.setup_completed_at ?? null,
    setupDismissedAt: row.setup_dismissed_at ?? null,
    // Interruptor real do contador anonimo (Minha casa > Privacidade).
    // Coluna nova (0047): banco antigo sem a coluna = ligado, como antes.
    contadorAnonimoAtivo: row.contador_anonimo_ativo !== false,
  };
}

// Chave Pix da casa, usada na mensagem de acerto (1.1.0). Fica na casa
// porque a mensagem sai em nome de quem lancou, nao de um usuario so.
// Liga/desliga o contador anonimo agregado DESTA casa (persistido, vale
// para os dois membros e qualquer aparelho). O cliente espelha no
// localStorage e o POST /api/contador confere aqui antes de contar.
export async function updateHouseholdContadorAnonimo(
  householdId: string,
  ativo: boolean
): Promise<Row> {
  await sql`UPDATE households SET contador_anonimo_ativo = ${ativo} WHERE id = ${householdId}`;
  return (await getHousehold(householdId))!;
}

export async function updateHouseholdPixKey(
  householdId: string,
  pixKey: string | null
): Promise<Row> {
  const limpa = pixKey?.trim() ? pixKey.trim() : null;
  await sql`UPDATE households SET pix_key = ${limpa} WHERE id = ${householdId}`;
  return (await getHousehold(householdId))!;
}

// 8 bytes = 64 bits. Os 4 bytes originais davam 32 bits, e quem adivinha um
// codigo entra numa casa e ve o dinheiro inteiro dela - nao e' um identificador
// qualquer, e' credencial de acesso.
function generateInviteCode(): string {
  return randomBytes(8).toString("hex");
}

// Validade do link de convite: 7 dias. Tempo de sobra para a outra
// pessoa abrir o link, curto o bastante para um link vazado nao virar
// porta aberta permanente.
export const CONVITE_VALIDADE_MS = 7 * 24 * 60 * 60 * 1000;

function conviteExpiraEm(): string {
  return new Date(Date.now() + CONVITE_VALIDADE_MS).toISOString();
}

// Troca o codigo da casa. Existe para o caso de o link ter sido compartilhado
// no grupo errado: o antigo para de valer na hora. O novo nasce com o
// prazo de 7 dias renovado.
export async function regenerateInviteCode(
  householdId: string,
  client: postgres.Sql | postgres.TransactionSql = sql
): Promise<string> {
  let code = generateInviteCode();
  while ((await client`SELECT 1 FROM households WHERE invite_code = ${code}`).length > 0) {
    code = generateInviteCode();
  }
  await client`UPDATE households SET invite_code = ${code}, invite_expires_at = ${conviteExpiraEm()} WHERE id = ${householdId}`;
  return code;
}

// SEG-05: registra que alguem entrou pelo convite e esta ESPERANDO o
// dono aprovar. O vinculo (household_members) ja existe - sem ele a
// pessoa nem sessao teria - mas nasce com aprovado_em NULL, e o
// requireHousehold barra dado da casa ate a aprovacao (ver api.ts).
export async function registrarEntradaPendente(
  householdId: string,
  userId: string
): Promise<void> {
  await comAuth((tx) => tx`
    UPDATE households SET convite_pendente_user_id = ${userId},
      convite_pendente_em = ${nowIso()}
    WHERE id = ${householdId}
  `);
  await comAuth((tx) => tx`
    UPDATE household_members SET aprovado_em = NULL
    WHERE household_id = ${householdId} AND user_id = ${userId}
  `);
}

// Quem esta esperando aprovacao nesta casa (para o dono ver e decidir).
export async function entradaPendenteDaCasa(householdId: string): Promise<Row | null> {
  const [row] = await sql`
    SELECT u.id, u.name, u.email, h.convite_pendente_em AS desde
    FROM households h
    JOIN users u ON u.id = h.convite_pendente_user_id
    WHERE h.id = ${householdId} AND h.convite_pendente_user_id IS NOT NULL
  `;
  return row ? { userId: row.id, name: row.name, email: row.email, desde: row.desde } : null;
}

// O usuario ja foi aprovado na casa dele? (membros antigos e o dono:
// aprovado_em preenchido na 0048/migracao ou na criacao do vinculo.)
export async function membroAprovadoNaCasa(
  householdId: string,
  userId: string
): Promise<boolean> {
  const [row] = await sql`
    SELECT aprovado_em FROM household_members
    WHERE household_id = ${householdId} AND user_id = ${userId}
  `;
  if (!row) return false;
  // NULL = esperando o dono aprovar; data = aprovado. (Banco pre-0048
  // nem tem a coluna: a consulta estoura e quem chama trata o erro
  // como aprovado, para a migration nao travar ninguem no deploy.)
  return row.aprovado_em !== null;
}

// Dono aprova: o vinculo ganha aprovado_em e o aviso sai da casa.
// Recusa: o vinculo sai, a sessao da pessoa cai (session_version) e o
// aviso tambem sai - ela pode ser convidada de novo no futuro.
export async function decidirEntradaPendente(
  householdId: string,
  aprovar: boolean,
  donoUserId: string
): Promise<{ userId: string } | null> {
  const pendente = await entradaPendenteDaCasa(householdId);
  if (!pendente) return null;
  const alvo = pendente.userId as string;
  // A linha em users e' de OUTRA pessoa: a policy users_proprio so deixa
  // mexer no proprio registro ou em contexto auth. Dentro da transacao da
  // casa (sessao do dono) o UPDATE afetava 0 linhas em silencio - a
  // recusa nunca derrubou sessao nenhuma. Por isso a parte em users roda
  // em comAuth, ANTES da transacao da casa: se ela falhar, a entrada
  // continua pendente e o dono pode tentar de novo; se a da casa falhar
  // depois, o pior caso e' conta ativa mas ainda pendente (requireHousehold
  // segue barrando os dados) ou sessao derrubada de quem ja estava fora.
  if (aprovar) {
    // Quem entrou por convite definiu a senha na tela, sem email: a
    // aprovacao do dono e' o ato que ativa a conta, entao e' ela que
    // marca email_verified_at (o login exige a marca). Nao e' prova de
    // posse da caixa de email - e' o dono atestando a pessoa, que e'
    // exatamente a garantia que o convite+aprovacao oferecem. Quem veio
    // pelo fluxo antigo (link do email) ja tem a marca ou a ganha ao
    // definir a senha pelo token; COALESCE nao sobrescreve.
    await comAuth((tx) => tx`
      UPDATE users SET email_verified_at = COALESCE(email_verified_at, ${nowIso()})
      WHERE id = ${alvo}
    `, alvo);
  } else {
    await comAuth((tx) => tx`
      UPDATE users SET session_version = session_version + 1 WHERE id = ${alvo}
    `, alvo);
  }
  await inTransaction(async (tx) => {
    await tx`
      UPDATE households SET convite_pendente_user_id = NULL, convite_pendente_em = NULL
      WHERE id = ${householdId}
    `;
    if (aprovar) {
      await tx`
        UPDATE household_members SET aprovado_em = ${nowIso()}
        WHERE household_id = ${householdId} AND user_id = ${alvo}
      `;
    } else {
      await tx`
        DELETE FROM household_members
        WHERE household_id = ${householdId} AND user_id = ${alvo}
      `;
    }
  }, { householdId, userId: donoUserId });
  return { userId: alvo };
}

export async function countHouseholdMembers(householdId: string): Promise<number> {
  const [r] = await comAuth((tx) => tx`
    SELECT count(*)::int n FROM household_members WHERE household_id = ${householdId}
  `);
  return Number(r.n);
}

export async function getHouseholdIdForUser(
  userId: string,
  client: postgres.Sql | postgres.TransactionSql = sql
): Promise<string | null> {
  // Casa apagada (2.2.0 Fatia 3a) nao resolve como casa da sessao: o
  // callback JWT grava householdId null + casaApagada, e o
  // requireHousehold responde 404. O vinculo continua existindo -
  // e ele que permite restaurar.
  const [row] = await client`
    SELECT hm.household_id
    FROM household_members hm
    JOIN households h ON h.id = hm.household_id
    WHERE hm.user_id = ${userId} AND h.deleted_at IS NULL
    LIMIT 1
  `;
  purgeOportunista();
  return row?.household_id ?? null;
}

// O usuario e membro de uma casa apagada (na graca ou nao)? Usado pelo
// callback JWT para distinguir "casa apagada" (404 + restaurar) de
// "sem casa" (403).
export async function usuarioTemCasaApagada(userId: string): Promise<boolean> {
  const [row] = await sql`
    SELECT 1 AS ok
    FROM household_members hm
    JOIN households h ON h.id = hm.household_id
    WHERE hm.user_id = ${userId} AND h.deleted_at IS NOT NULL
    LIMIT 1
  `;
  return Boolean(row);
}

// Purge pos-graca oportunista: getHouseholdIdForUser roda a cada
// leitura de sessao, entao a primeira leitura de cada hora dispara a
// eliminacao definitiva das casas cuja graca venceu - sem cron
// externo novo. Fire-and-forget: falha aqui nao derruba a sessao.
let ultimoPurgeMs = 0;
function purgeOportunista() {
  const agora = Date.now();
  if (agora - ultimoPurgeMs < 60 * 60 * 1000) return;
  ultimoPurgeMs = agora;
  void purgarCasasExpiradas(agora).catch((err) =>
    console.error("[purge] falhou:", err)
  );
}

// Sessao em UMA consulta: usuario (versao + senha temporaria) + casa
// ativa + casa apagada. O callback JWT roda em TODA leitura de sessao
// (cada rota de API + /api/auth/session) e fazia 2-3 consultas
// SEQUENCIAIS (getUserById -> getHouseholdIdForUser ->
// usuarioTemCasaApagada): com o banco em outra regiao, cada uma era um
// RTT inteiro segurando a tela. A semantica e a mesma: versao
// conferida a cada leitura, casa resolvida de novo, apagada marcada.
// LIMIT 1 na casa ativa espelha getHouseholdIdForUser (sem ORDER BY).
export async function sessaoDoUsuario(userId: string): Promise<{
  sessionVersion: number;
  mustChangePassword: boolean;
  householdId: string | null;
  casaApagada: boolean;
} | null> {
  // SEG-01: a resolucao da sessao roda na role da app. O contexto e' o
  // de identidade (auth + o proprio usuario): as politicas de users,
  // household_members e households liberam exatamente essas tabelas
  // nesse contexto - nenhuma tabela financeira abre aqui.
  const [row] = await comAuth(async (tx) => tx`
    SELECT u.session_version, u.must_change_password,
      (SELECT hm.household_id
         FROM household_members hm
         JOIN households h ON h.id = hm.household_id
        WHERE hm.user_id = u.id AND h.deleted_at IS NULL
        LIMIT 1) AS household_id,
      EXISTS (SELECT 1
                FROM household_members hm
                JOIN households h ON h.id = hm.household_id
               WHERE hm.user_id = u.id AND h.deleted_at IS NOT NULL
              ) AS casa_apagada
    FROM users u
    WHERE u.id = ${userId}
  `, userId);
  purgeOportunista();
  if (!row) return null;
  const householdId = (row.household_id as string | null) ?? null;
  return {
    sessionVersion: Number(row.session_version ?? 1),
    mustChangePassword: !!row.must_change_password,
    householdId,
    // Igual ao callback antigo: casaApagada so marca sem casa ativa.
    casaApagada: !householdId && Boolean(row.casa_apagada),
  };
}

export async function getHousehold(id: string): Promise<Row | undefined> {
  const [row] = await sql`SELECT * FROM households WHERE id = ${id}`;
  return row ? shapeHousehold(row) : undefined;
}

// Convite expirado (ou sem prazo gravado) nao encontra casa: a rota de
// cadastro responde "Convite invalido ou expirado" sem distinguir os
// casos, para o link nao virar oraculo de quais codigos existem.
export async function findHouseholdByInviteCode(code: string): Promise<Row | undefined> {
  const [row] = await comAuth((tx) => tx`SELECT * FROM households WHERE invite_code = ${code}`);
  if (!row) return undefined;
  const expira = row.invite_expires_at ? new Date(row.invite_expires_at).getTime() : 0;
  if (expira <= Date.now()) return undefined;
  return shapeHousehold(row);
}

export async function createHousehold(name: string): Promise<Row> {
  const id = newId();
  // SEG-05: a casa NASCE SEM convite. O codigo so e' gerado quando o
  // dono pede (gerarConviteDaCasa, em Minha casa) - antes, toda casa
  // ja nascia com um link de entrada valido por 7 dias, mesmo que
  // ninguem tivesse convidado ninguem.
  await comAuth((tx) => tx`INSERT INTO households (id, name, created_at) VALUES (${id}, ${name}, ${nowIso()})`);
  return (await getHousehold(id))!;
}

// SEG-05: gera (ou regenera) o convite DESTA casa, a pedido do dono.
// Um convite por vez: gerar de novo invalida o anterior na hora.
export async function gerarConviteDaCasa(householdId: string): Promise<string> {
  return regenerateInviteCode(householdId);
}

// SEG-05: consome o convite no primeiro uso - quem entrou, entrou; o
// codigo morre na mesma transacao que cria o vinculo e nao serve para
// uma segunda pessoa. Devolve a casa dona do convite.
export async function consumirConviteDaCasa(code: string): Promise<Row | undefined> {
  const casa = await findHouseholdByInviteCode(code);
  if (!casa) return undefined;
  await comAuth((tx) => tx`
    UPDATE households SET invite_code = NULL, invite_expires_at = NULL,
      convite_pendente_user_id = NULL, convite_pendente_em = NULL
    WHERE id = ${casa.id}
  `);
  return casa;
}

// Quem mora na casa. Usado para escolher o dono de uma entidade (entities.owner_id
// e' o que separa "meu dinheiro" de "nosso dinheiro" no dashboard).
export async function listHouseholdMembers(householdId: string): Promise<Row[]> {
  const rows = await sql`
    SELECT u.id, u.name, hm.role, hm.income_share_bps
    FROM users u
    JOIN household_members hm ON hm.user_id = u.id
    WHERE hm.household_id = ${householdId}
    ORDER BY hm.joined_at ASC
  `;
  // Sem email: o unico consumidor (seletor de dono em /entidades) usa id e nome,
  // e endpoint de listagem nao precisa devolver dado pessoal que ninguem le.
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    role: r.role,
    incomeShareBps: r.income_share_bps,
  }));
}

// Divisoes padrao (2.2.0 Fatia 6): Casa (compartilhada, sem dono) e a
// Pessoal de cada pessoa. Casa nova nasce com as duas na mesma
// transacao do primeiro membro (D-F6a); quem entra depois ganha so a
// sua Pessoal (D-F6b) - a Casa de uma casa antiga so nasce pelo botao
// do setup (D-F6c, criarDivisoesPadrao), nunca em silencio.
type SqlTx = postgres.TransactionSql;

async function divisoesDaCasa(
  tx: SqlTx | typeof sql,
  householdId: string
): Promise<DivisaoResumo[]> {
  const rows = await tx`
    SELECT id, name, type, owner_id FROM entities
    WHERE household_id = ${householdId} AND archived = false
    ORDER BY created_at ASC
  `;
  return rows.map((r) => ({
    id: r.id as string,
    name: r.name as string,
    type: r.type as string,
    ownerId: (r.owner_id as string | null) ?? null,
  }));
}

async function inserirDivisaoPadrao(
  tx: SqlTx | typeof sql,
  householdId: string,
  nome: "Casa" | "Pessoal",
  tipo: "CASA" | "PESSOAL",
  ownerId: string | null
): Promise<DivisaoResumo> {
  const id = newId();
  await tx`INSERT INTO entities (id, household_id, name, type, owner_id, color, archived, created_at)
    VALUES (${id}, ${householdId}, ${nome}, ${tipo}, ${ownerId}, ${"#6366f1"}, false, ${nowIso()})`;
  return { id, name: nome, type: tipo, ownerId };
}

// Cria so o que falta (idempotente): Casa se nao houver uma, Pessoal
// da pessoa se ela nao tiver a dela. Devolve o que foi criado e a
// lista final, para a tela mostrar o resultado sem outra chamada.
export async function criarDivisoesPadrao(
  householdId: string,
  userId: string
): Promise<{ criadas: DivisaoResumo[]; divisoes: DivisaoResumo[] }> {
  return inTransaction(async (tx) => {
    const antes = await divisoesDaCasa(tx, householdId);
    const falta = oQueFaltaDivisoesPadrao(antes, userId);
    const criadas: DivisaoResumo[] = [];
    if (falta.casa) {
      criadas.push(await inserirDivisaoPadrao(tx, householdId, "Casa", "CASA", null));
    }
    if (falta.pessoal) {
      criadas.push(await inserirDivisaoPadrao(tx, householdId, "Pessoal", "PESSOAL", userId));
    }
    return { criadas, divisoes: [...antes, ...criadas] };
  });
}

async function garantirPessoalDoMembro(
  tx: SqlTx,
  householdId: string,
  userId: string
): Promise<void> {
  const divisoes = await divisoesDaCasa(tx, householdId);
  if (!pessoalPresente(divisoes, userId)) {
    await inserirDivisaoPadrao(tx, householdId, "Pessoal", "PESSOAL", userId);
  }
}

export async function addHouseholdMember(householdId: string, userId: string): Promise<void> {
  // A primeira pessoa da casa e a dona (role owner): e ela quem pode
  // remover a outra pessoa. Sem isto, casas criadas depois da 0004
  // nasciam sem owner e a remocao de membro nunca era permitida.
  // Na mesma transacao nascem as divisoes padrao: primeiro membro
  // ganha Casa + a sua Pessoal; quem entra depois, so a sua Pessoal.
  await inTransaction(async (tx) => {
    const [contagem] = await tx`
      SELECT count(*)::int AS n FROM household_members WHERE household_id = ${householdId}
    `;
    const primeiro = Number(contagem?.n ?? 0) === 0;
    const inserido = await tx`
      INSERT INTO household_members (household_id, user_id, joined_at, role, aprovado_em)
      VALUES (${householdId}, ${userId}, ${nowIso()}, ${primeiro ? "owner" : "member"}, ${nowIso()})
      ON CONFLICT DO NOTHING
    `;
    if (inserido.count === 0) return; // ja era membro: nada muda
    if (primeiro) {
      const falta = oQueFaltaDivisoesPadrao(await divisoesDaCasa(tx, householdId), userId);
      if (falta.casa) await inserirDivisaoPadrao(tx, householdId, "Casa", "CASA", null);
      if (falta.pessoal) await inserirDivisaoPadrao(tx, householdId, "Pessoal", "PESSOAL", userId);
    } else {
      await garantirPessoalDoMembro(tx, householdId, userId);
    }
  });
}

// Remove uma pessoa da casa (ou a pessoa sai, removendo a si mesma).
//
// Regras:
//   * quem criou a casa (role owner) pode remover a outra pessoa;
//   * qualquer membro pode sair removendo a si mesmo;
//   * o ultimo membro nao sai por aqui (a casa ficaria orfa - o caminho
//     e apagar a casa em Minha casa > Seus dados);
//   * quem criou a casa nao sai deixando outra pessoa dentro (remova a
//     outra pessoa primeiro, ou apague a casa).
//
// Efeitos de seguranca, na mesma transacao: a sessao da pessoa removida
// e derrubada (session_version sobe) e o convite da casa e regenerado,
// para o link antigo nao servir de volta. As outras casas da pessoa
// nao sao tocadas.
export async function removeHouseholdMember(
  householdId: string,
  targetUserId: string,
  requesterUserId: string
): Promise<void> {
  await inTransaction(async (tx) => {
    const membros = await tx`
      SELECT user_id, role FROM household_members WHERE household_id = ${householdId}
    `;
    const alvo = membros.find((m) => m.user_id === targetUserId);
    if (!alvo) throw new ApiError("Pessoa não encontrada nesta casa", 404);
    const solicitante = membros.find((m) => m.user_id === requesterUserId);
    if (!solicitante) throw new ApiError("Pessoa não encontrada nesta casa", 404);

    const saindo = targetUserId === requesterUserId;
    if (!saindo && solicitante.role !== "owner") {
      throw new ApiError("Só quem criou a casa pode remover outra pessoa.", 403);
    }
    if (membros.length <= 1) {
      throw new ApiError(
        "Esta é a única pessoa da casa. Para encerrar, apague a casa em Minha casa > Seus dados.",
        409
      );
    }
    if (saindo && solicitante.role === "owner") {
      throw new ApiError(
        "Quem criou a casa não sai deixando outra pessoa dentro. Remova a outra pessoa primeiro ou apague a casa.",
        409
      );
    }

    await tx`DELETE FROM household_members
             WHERE household_id = ${householdId} AND user_id = ${targetUserId}`;
    await tx`UPDATE users SET session_version = session_version + 1 WHERE id = ${targetUserId}`;
    await regenerateInviteCode(householdId, tx);
  });
}

// ---------- Entities ----------

async function shapeEntity(row: Row): Promise<Row> {
  const owner = row.owner_id ? await getUserById(row.owner_id) : null;
  const accountRows = await sql`SELECT * FROM accounts WHERE entity_id = ${row.id} AND archived = false`;
  const resumo = { id: row.id, name: row.name, type: row.type, color: row.color };
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    ownerId: row.owner_id,
    color: row.color,
    archived: row.archived,
    createdAt: row.created_at,
    owner: owner ? { id: owner.id, name: owner.name } : null,
    accounts: await Promise.all(accountRows.map((a) => shapeAccount(a, resumo))),
  };
}

export async function listEntities(householdId: string): Promise<Row[]> {
  const rows = await sql`SELECT * FROM entities WHERE household_id = ${householdId} AND archived = false ORDER BY created_at ASC`;
  return Promise.all(rows.map(shapeEntity));
}

export async function findEntityByName(householdId: string, name: string): Promise<Row | undefined> {
  const [row] = await sql`SELECT * FROM entities WHERE household_id = ${householdId} AND name = ${name}`;
  return row;
}

async function assertUserInHousehold(householdId: string, userId: string): Promise<void> {
  const [row] = await sql`SELECT 1 FROM household_members WHERE household_id = ${householdId} AND user_id = ${userId}`;
  if (!row) throw new ApiError("Usuário não encontrado nesta casa", 404);
}

export async function createEntity(householdId: string, e: {
  name: string;
  type: EntityType;
  ownerId?: string | null;
  color?: string;
}): Promise<Row> {
  if (e.ownerId) await assertUserInHousehold(householdId, e.ownerId);
  const id = newId();
  await sql`INSERT INTO entities (id, household_id, name, type, owner_id, color, archived, created_at)
    VALUES (${id}, ${householdId}, ${e.name}, ${e.type}, ${e.ownerId ?? null}, ${e.color ?? "#6366f1"}, false, ${nowIso()})`;
  const [row] = await sql`SELECT * FROM entities WHERE id = ${id}`;
  return shapeEntity(row);
}

// Divisao so se apaga vazia: com conta dentro, as contas ficariam orfas e o
// painel perderia a coluna da pessoa sem avisar.
export async function deleteEntity(
  householdId: string,
  id: string,
  userId?: string | null
): Promise<{ exclusaoId: string }> {
  const [ent] = await sql`
    SELECT * FROM entities WHERE id = ${id} AND household_id = ${householdId}
  `;
  if (!ent) throw new ApiError("Divisão não encontrada", 404);

  const [uso] = await sql`
    SELECT
      (SELECT count(*)::int FROM accounts WHERE entity_id = ${id}) AS contas,
      (SELECT count(*)::int FROM bills    WHERE entity_id = ${id}) AS contas_fixas,
      (SELECT count(*)::int FROM goals    WHERE entity_id = ${id}) AS metas,
      (SELECT count(*)::int FROM budgets  WHERE entity_id = ${id}) AS orcamentos
  `;

  const veredicto = podeApagarDivisao({
    contas: Number(uso.contas),
    contasFixas: Number(uso.contas_fixas),
    metas: Number(uso.metas),
    orcamentos: Number(uso.orcamentos),
  });
  if (!veredicto.podeApagar) {
    throw new ApiError(`${veredicto.motivo} ${veredicto.saida}`, 409);
  }
  let exclusaoId = "";
  await inTransaction(async (tx) => {
    exclusaoId = await gravarRetrato(tx, householdId, userId, "divisao", {
      tabelas: { entities: [ent] },
      saldos: [],
    });
    await tx`DELETE FROM entities WHERE id = ${id}`;
  });
  return { exclusaoId };
}

export async function updateEntity(householdId: string, id: string, patch: Row): Promise<Row> {
  const [cur] = await sql`SELECT * FROM entities WHERE id = ${id} AND household_id = ${householdId}`;
  if (!cur) throw new ApiError("Entidade não encontrada", 404);
  if (patch.ownerId) await assertUserInHousehold(householdId, patch.ownerId);
  const next = {
    name: patch.name ?? cur.name,
    type: patch.type ?? cur.type,
    ownerId: patch.ownerId === undefined ? cur.owner_id : patch.ownerId,
    color: patch.color ?? cur.color,
    archived: patch.archived === undefined ? cur.archived : !!patch.archived,
  };
  await sql`UPDATE entities SET name = ${next.name}, type = ${next.type}, owner_id = ${next.ownerId}, color = ${next.color}, archived = ${next.archived} WHERE id = ${id}`;
  const [row] = await sql`SELECT * FROM entities WHERE id = ${id}`;
  return shapeEntity(row);
}

// ---------- Accounts ----------

function montarShapeAccount(row: Row, entity: Row | null, comp: Row | undefined): Row {
  const inicialCents = Number(row.initial_balance_cents ?? 0);
  return {
    id: row.id,
    entityId: row.entity_id,
    name: row.name,
    type: row.type,
    institution: row.institution,
    balance: toReais(row.balance),
    composicao: {
      inicial: toReais(inicialCents),
      entrou: toReais(Number(comp?.entrou ?? 0)),
      saiu: toReais(Number(comp?.saiu ?? 0)),
      ajustes: toReais(Number(comp?.ajustes ?? 0)),
      atual: toReais(row.balance),
    },
    currency: row.currency,
    pluggyItemId: row.pluggy_item_id,
    pluggyAccountId: row.pluggy_account_id,
    isManual: row.is_manual,
    archived: row.archived,
    // Identidade de fatura (1.2.0): so cartao tem; null = nao configurado.
    cardLimit: row.card_limit_cents == null ? null : toReais(row.card_limit_cents),
    closingDay: row.closing_day ?? null,
    dueDay: row.due_day ?? null,
    // NOVO-12: a conta entra no saldo disponivel? Coluna da 0050 nasce
    // true; linha sem a coluna (backup antigo) tambem conta como true -
    // o padrao preserva o comportamento que sempre existiu.
    entraNoDisponivel: row.entra_no_disponivel !== false,
    entity: entity || null,
  };
}

// Composicao do saldo (Fase B): inicial + entrou - saiu + ajustes
// = atual, por construcao (mesma semantica do backfill da 0031).
const COMP_SALDO_SQL = `
      coalesce(sum(case
        when t.type = 'income' and t.paid_at is not null then t.amount_cents
        when t.type = 'estorno' then t.amount_cents
        when t.type = 'transfer' and t.transfer_direction = 'entrada' then t.amount_cents
        else 0 end), 0)::bigint AS entrou,
      coalesce(sum(case
        when t.type = 'expense' and (t.paid_at is not null or a.type = 'CARTAO') then t.amount_cents
        when t.type = 'transfer' and t.transfer_direction = 'saida' then t.amount_cents
        else 0 end), 0)::bigint AS saiu,
      coalesce(sum(case
        when t.type = 'ajuste' and t.transfer_direction = 'entrada' then t.amount_cents
        when t.type = 'ajuste' and t.transfer_direction = 'saida' then -t.amount_cents
        else 0 end), 0)::bigint AS ajustes`;

async function shapeAccount(row: Row, knownEntity?: Row | null): Promise<Row> {
  let entity = knownEntity;
  if (entity === undefined) {
    if (row.entity_id) {
      const [e] = await sql`SELECT id, name, type, color FROM entities WHERE id = ${row.entity_id}`;
      entity = e ?? null;
    } else {
      entity = null;
    }
  }
  const [comp] = await sql`
    SELECT ${sql.unsafe(COMP_SALDO_SQL)}
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    JOIN households h ON h.id = a.household_id
    WHERE t.account_id = ${row.id}
      AND (h.inicio_controle IS NULL
           OR substr(t.date, 1, 7) >= h.inicio_controle)
  `;
  return montarShapeAccount(row, entity, comp);
}

// Lista de contas em 2 consultas (entidades + composicao agrupada),
// nao 2 POR conta: Contas e o sino (cartoes completos) disparavam
// 2N consultas concorrentes disputando o pool com a tela.
async function shapeAccounts(rows: Row[]): Promise<Row[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id as string);
  const entityIds = [...new Set(rows.map((r) => r.entity_id).filter(Boolean))] as string[];
  const [entidades, comps] = await Promise.all([
    entityIds.length
      ? sql`SELECT id, name, type, color FROM entities WHERE id = ANY(${entityIds})`
      : Promise.resolve([] as Row[]),
    sql`
      SELECT t.account_id, ${sql.unsafe(COMP_SALDO_SQL)}
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      JOIN households h ON h.id = a.household_id
      WHERE t.account_id = ANY(${ids})
        AND (h.inicio_controle IS NULL
             OR substr(t.date, 1, 7) >= h.inicio_controle)
      GROUP BY t.account_id
    `,
  ]);
  const entidadePorId = new Map(entidades.map((e) => [e.id as string, e as Row]));
  const compPorConta = new Map(comps.map((c) => [c.account_id as string, c as Row]));
  return rows.map((row) =>
    montarShapeAccount(
      row,
      row.entity_id ? entidadePorId.get(row.entity_id) ?? null : null,
      compPorConta.get(row.id)
    )
  );
}

async function assertEntityInHousehold(householdId: string, entityId: string): Promise<void> {
  const [row] = await sql`SELECT id FROM entities WHERE id = ${entityId} AND household_id = ${householdId}`;
  if (!row) throw new ApiError("Entidade não encontrada", 404);
}

export async function listAccounts(householdId: string): Promise<Row[]> {
  const rows = await sql`SELECT * FROM accounts WHERE household_id = ${householdId} AND archived = false ORDER BY created_at ASC`;
  return shapeAccounts(rows);
}

export async function createAccount(householdId: string, a: {
  name: string;
  type: AccountType;
  entityId?: string | null;
  balance?: number;
  institution?: string | null;
  cardLimit?: number | null;
  closingDay?: number | null;
  dueDay?: number | null;
  entraNoDisponivel?: boolean;
}): Promise<Row> {
  if (a.entityId) await assertEntityInHousehold(householdId, a.entityId);
  const id = newId();
  const ts = nowIso();
  // Fechamento/vencimento/limite so existem para cartao; nas outras
  // contas ficam NULL mesmo se vierem no corpo.
  const ehCartao = a.type === "CARTAO";
  await sql`INSERT INTO accounts (id, household_id, entity_id, name, type, institution, balance, initial_balance_cents, currency, is_manual, archived, created_at, updated_at, card_limit_cents, closing_day, due_day, entra_no_disponivel)
    VALUES (${id}, ${householdId}, ${a.entityId ?? null}, ${a.name}, ${a.type}, ${a.institution ?? null}, ${toCents(a.balance ?? 0)}, ${toCents(a.balance ?? 0)}, 'BRL', true, false, ${ts}, ${ts},
            ${ehCartao && a.cardLimit != null ? toCents(Math.abs(a.cardLimit)) : null},
            ${ehCartao ? (a.closingDay ?? null) : null},
            ${ehCartao ? (a.dueDay ?? null) : null},
            ${a.entraNoDisponivel ?? true})`;
  const [row] = await sql`SELECT * FROM accounts WHERE id = ${id}`;
  return shapeAccount(row);
}

// Ajustar saldo (Fase B): a diferenca vira lancamento 'ajuste'
// identificado - move o saldo sem ser receita/despesa e sem reescrever
// o passado. Nada muda sem lancamento visivel (regua 1.1-10).
export async function ajustarSaldo(
  householdId: string,
  accountId: string,
  novoSaldo: number,
  userId?: string | null
): Promise<Row> {
  const [conta] = await sql`
    SELECT * FROM accounts WHERE id = ${accountId} AND household_id = ${householdId} AND archived = false
  `;
  if (!conta) throw new ApiError("Conta não encontrada", 404);
  if (!conta.is_manual) throw new ApiError("Conta conectada ao banco: o saldo vem do banco", 400);
  const alvoCents = toCents(novoSaldo);
  const delta = alvoCents - Number(conta.balance);
  if (delta === 0) return shapeAccount(conta);
  const id = newId();
  const hoje = dataDeHojeSP();
  await inTransaction(async (tx) => {
    await tx`INSERT INTO transactions (id, account_id, category_id, description, type, amount_cents, date, due_date, paid_at, source, is_manual, notes, created_by_id, created_at, transfer_direction)
      VALUES (${id}, ${accountId}, null, 'Ajuste de saldo', 'ajuste', ${Math.abs(delta)}, ${hoje}, null, ${hoje}, 'manual', true, null, ${userId ?? null}, ${nowIso()}, ${delta > 0 ? "entrada" : "saida"})`;
    await applyBalanceDelta(tx, accountId, delta);
  });
  const [row] = await sql`SELECT * FROM accounts WHERE id = ${accountId}`;
  return shapeAccount(row);
}

// Apagar conta so quando nada aponta para ela. Com lancamento, a saida certa e'
// ARQUIVAR: tira da frente e preserva o extrato. Ver src/lib/exclusao.ts.
export async function deleteAccount(
  householdId: string,
  id: string,
  userId?: string | null
): Promise<{ exclusaoId: string }> {
  const [conta] = await sql`
    SELECT * FROM accounts WHERE id = ${id} AND household_id = ${householdId}
  `;
  if (!conta) throw new ApiError("Conta não encontrada", 404);

  const [uso] = await sql`
    SELECT
      (SELECT count(*)::int FROM transactions WHERE account_id = ${id})       AS lancamentos,
      (SELECT count(*)::int FROM bills WHERE account_id = ${id})              AS contas_fixas,
      (SELECT count(*)::int FROM installment_plans WHERE account_id = ${id})  AS parcelamentos
  `;

  const veredicto = podeApagarConta({
    lancamentos: Number(uso.lancamentos),
    contasFixas: Number(uso.contas_fixas),
    parcelamentos: Number(uso.parcelamentos),
  });
  if (!veredicto.podeApagar) {
    throw new ApiError(`${veredicto.motivo} ${veredicto.saida}`, 409);
  }
  let exclusaoId = "";
  await inTransaction(async (tx) => {
    exclusaoId = await gravarRetrato(tx, householdId, userId, "conta", {
      tabelas: { accounts: [conta] },
      saldos: [],
    });
    // Programadas pendentes envolvendo a conta somem com ela (cascade), mas
    // cancelar explicitamente deixa o historico coerente. O Desfazer
    // devolve a conta; as programadas canceladas nao voltam (documentado).
    await tx`
      UPDATE scheduled_transfers SET status = 'cancelada'
      WHERE household_id = ${householdId} AND status = 'pendente'
        AND (from_account_id = ${id} OR to_account_id = ${id})
    `;
    await tx`DELETE FROM accounts WHERE id = ${id}`;
  });
  return { exclusaoId };
}

export async function updateAccount(householdId: string, id: string, patch: Row): Promise<Row> {
  const [cur] = await sql`SELECT * FROM accounts WHERE id = ${id} AND household_id = ${householdId}`;
  if (!cur) throw new ApiError("Conta não encontrada", 404);
  if (patch.entityId) await assertEntityInHousehold(householdId, patch.entityId);
  const next = {
    name: patch.name ?? cur.name,
    type: patch.type ?? cur.type,
    entityId: patch.entityId === undefined ? cur.entity_id : patch.entityId,
    balance: patch.balance === undefined ? Number(cur.balance) : toCents(patch.balance),
    archived: patch.archived === undefined ? cur.archived : !!patch.archived,
  };
  // Identidade de fatura: so cartao guarda limite/fechamento/vencimento.
  // Virar outro tipo limpa os campos (fatura de conta corrente nao existe).
  const ehCartao = next.type === "CARTAO";
  const cardLimitCents = !ehCartao
    ? null
    : patch.cardLimit === undefined
      ? (cur.card_limit_cents ?? null)
      : patch.cardLimit == null
        ? null
        : toCents(Math.abs(patch.cardLimit));
  const closingDay = !ehCartao ? null : patch.closingDay === undefined ? (cur.closing_day ?? null) : patch.closingDay;
  const dueDay = !ehCartao ? null : patch.dueDay === undefined ? (cur.due_day ?? null) : patch.dueDay;
  // NOVO-12: escolha por conta de entrar no saldo disponivel. Sem o
  // campo no patch, fica o que ja estava salvo (coluna da 0050 nasce
  // true; linha antiga sem valor conta como true).
  const entraNoDisponivel =
    patch.entraNoDisponivel === undefined ? cur.entra_no_disponivel !== false : !!patch.entraNoDisponivel;
  await sql`UPDATE accounts SET name = ${next.name}, type = ${next.type}, entity_id = ${next.entityId}, balance = ${next.balance}, archived = ${next.archived}, card_limit_cents = ${cardLimitCents}, closing_day = ${closingDay}, due_day = ${dueDay}, entra_no_disponivel = ${entraNoDisponivel}, updated_at = ${nowIso()} WHERE id = ${id}`;
  const [row] = await sql`SELECT * FROM accounts WHERE id = ${id}`;
  return shapeAccount(row);
}

// Usado no sync: cria/atualiza conta pela pluggyAccountId.
//
// pluggy_account_id e unico no banco inteiro. Se a conta Pluggy ja
// estiver vinculada a OUTRA casa, o sync para com erro claro em vez de
// importar o extrato alheio para esta casa (ou estourar a unicidade
// com um 500 sem explicacao).
export async function upsertPluggyAccount(householdId: string, a: {
  name: string;
  type: AccountType;
  balance: number;
  currency: string;
  institution?: string | null;
  pluggyItemId: string;
  pluggyAccountId: string;
}): Promise<Row> {
  const [existing] = await sql`SELECT * FROM accounts WHERE pluggy_account_id = ${a.pluggyAccountId} AND household_id = ${householdId}`;
  if (!existing) {
    const [deOutraCasa] = await sql`SELECT household_id FROM accounts WHERE pluggy_account_id = ${a.pluggyAccountId}`;
    if (deOutraCasa) {
      throw new ApiError(
        "Esta conta do banco já está vinculada a outra casa no WeFinance. A sincronização foi interrompida para não misturar extratos.",
        409
      );
    }
  }
  const ts = nowIso();
  if (existing) {
    await sql`UPDATE accounts SET name = ${a.name}, balance = ${toCents(a.balance)}, currency = ${a.currency}, institution = ${a.institution ?? null}, pluggy_item_id = ${a.pluggyItemId}, updated_at = ${ts} WHERE id = ${existing.id}`;
    const [row] = await sql`SELECT * FROM accounts WHERE id = ${existing.id}`;
    return shapeAccount(row);
  }
  const id = newId();
  await sql`INSERT INTO accounts (id, household_id, entity_id, name, type, institution, balance, currency, pluggy_item_id, pluggy_account_id, is_manual, archived, created_at, updated_at)
    VALUES (${id}, ${householdId}, NULL, ${a.name}, ${a.type}, ${a.institution ?? null}, ${toCents(a.balance)}, ${a.currency}, ${a.pluggyItemId}, ${a.pluggyAccountId}, false, false, ${ts}, ${ts})`;
  const [row] = await sql`SELECT * FROM accounts WHERE id = ${id}`;
  return shapeAccount(row);
}

// ---------- Categorias (padrao global + por casa, 2.1.0 Fatia 2) ----------
//
// household_id NULL = categoria padrao (seed): todas as casas veem,
// nenhuma casa altera. household_id preenchido = categoria daquela
// casa: so ela ve e renomeia. painel_fatia diz em qual fatia da
// entrada a categoria conta (SALARIO/VA/VR/INVESTIMENTO) - e a coluna,
// nao o nome, que decide o numero do painel.

export type PainelFatia = "SALARIO" | "VA" | "VR" | "INVESTIMENTO";

function shapeCategory(row: Row): Row {
  return {
    id: row.id,
    name: row.name,
    icon: row.icon,
    isIncome: row.is_income,
    householdId: row.household_id ?? null,
    padrao: row.household_id == null,
    painelFatia: row.painel_fatia ?? null,
  };
}

export async function listCategories(householdId?: string | null): Promise<Row[]> {
  const rows = householdId
    ? await sql`SELECT * FROM categories
                WHERE household_id IS NULL OR household_id = ${householdId}
                ORDER BY (household_id IS NOT NULL) ASC, name ASC`
    : await sql`SELECT * FROM categories WHERE household_id IS NULL ORDER BY name ASC`;
  return rows.map(shapeCategory);
}

// Categoria visivel para a casa (padrao ou dela). Categoria de OUTRA
// casa responde 404, igual a qualquer recurso de outra casa: a
// existencia dela nao vaza.
export async function assertCategoryVisible(
  householdId: string,
  categoryId: string,
  client: postgres.Sql | postgres.TransactionSql = sql
): Promise<Row> {
  const [row] = await client`
    SELECT * FROM categories
    WHERE id = ${categoryId} AND (household_id IS NULL OR household_id = ${householdId})
  `;
  if (!row) throw new ApiError("Categoria não encontrada", 404);
  return shapeCategory(row);
}

export async function findCategoryByName(
  name: string,
  householdId?: string | null
): Promise<Row | undefined> {
  // Categoria importada em ingles (Health) casa com a equivalente em
  // portugues (Saude): mescla, nao duplica.
  const nomePt = nomeCategoriaPt(name);
  // A da casa ganha da padrao quando os nomes colidem (sem acento).
  const rows = await sql`
    SELECT * FROM categories
    WHERE public.sem_acento(name) = public.sem_acento(${nomePt})
      AND (household_id IS NULL ${householdId ? sql`OR household_id = ${householdId}` : sql``})
    ORDER BY (household_id IS NOT NULL) DESC
    LIMIT 1
  `;
  return rows[0] ? shapeCategory(rows[0]) : undefined;
}

// Casa SEM ACENTO de proposito. Com comparacao exata, "Salario" e "Salário"
// viram duas categorias: o seed recriaria as versoes sem acento que a migracao
// 0007 acabou de corrigir, e o sync da Pluggy (que passa o nome vindo da API
// deles) multiplicaria variante a cada grafia diferente.
//
// Com householdId (sync/importacao de uma casa): reusa a padrao ou a da
// casa se existirem; se nao, cria NA CASA - uma casa nunca mais cria
// categoria na lista das outras. Sem householdId (seed): cria padrao.
// Fatia sugerida pelo nome, so na CRIACAO via upsert (seed/Pluggy):
// reproduz a regra antiga para a categoria nascer contando certo no
// painel. Depois de criada, quem manda e a coluna - renomear nao
// recalcula nada.
export function fatiaSugeridaPorNome(name: string): PainelFatia | null {
  const n = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
  if (n.startsWith("vale alimenta")) return "VA";
  if (n.startsWith("vale refei")) return "VR";
  if (n.startsWith("investimento")) return "INVESTIMENTO";
  if (n.startsWith("salario")) return "SALARIO";
  return null;
}

export async function upsertCategoryByName(
  name: string,
  icon = "💸",
  isIncome = false,
  householdId?: string | null
): Promise<Row> {
  const existing = await findCategoryByName(name, householdId);
  if (existing) return existing;
  const nomePt = nomeCategoriaPt(name);
  const id = newId();
  await sql`INSERT INTO categories (id, name, icon, is_income, household_id, painel_fatia)
            VALUES (${id}, ${nomePt}, ${iconeGenerico(icon) ? iconeCategoria(nomePt) : icon}, ${isIncome}, ${householdId ?? null}, ${fatiaSugeridaPorNome(nomePt)})`;
  const [row] = await sql`SELECT * FROM categories WHERE id = ${id}`;
  return shapeCategory(row);
}

export async function createCategory(
  householdId: string,
  c: { name: string; icon?: string; isIncome?: boolean; painelFatia?: PainelFatia | null }
): Promise<Row> {
  const nomePt = nomeCategoriaPt(c.name);
  const existente = await findCategoryByName(nomePt, householdId);
  if (existente) {
    // Mescla: "Health" digitado/importado e' a "Saúde" que ja existe.
    if (nomePt !== c.name.trim()) return existente;
    throw new ApiError(
      existente.padrao
        ? "Já existe uma categoria padrão com esse nome. Use a padrão ou escolha outro nome."
        : "Sua casa já tem uma categoria com esse nome.",
      409
    );
  }
  const id = newId();
  await sql`INSERT INTO categories (id, name, icon, is_income, household_id, painel_fatia)
            VALUES (${id}, ${nomePt}, ${iconeGenerico(c.icon) ? iconeCategoria(nomePt) : c.icon!}, ${c.isIncome ?? false}, ${householdId}, ${c.painelFatia ?? fatiaSugeridaPorNome(nomePt)})`;
  const [row] = await sql`SELECT * FROM categories WHERE id = ${id}`;
  return shapeCategory(row);
}

// Renomear/editar so vale para categoria DA CASA. Padrao nao muda (a
// mudanca afetaria todas as casas) e categoria de outra casa e 404.
// Renomear nao mexe em painel_fatia: os numeros do painel nao mudam
// em silencio; trocar a fatia e uma escolha explicita no formulario.
export async function updateCategory(
  householdId: string,
  id: string,
  patch: { name?: string; icon?: string; isIncome?: boolean; painelFatia?: PainelFatia | null }
): Promise<Row> {
  const [cur] = await sql`SELECT * FROM categories WHERE id = ${id}`;
  if (!cur || (cur.household_id !== null && cur.household_id !== householdId)) {
    throw new ApiError("Categoria não encontrada", 404);
  }
  if (cur.household_id === null) {
    throw new ApiError(
      "Categorias padrão não podem ser alteradas. Crie uma categoria da sua casa com o nome que quiser.",
      403
    );
  }
  if (patch.name && patch.name.trim().toLowerCase() !== String(cur.name).toLowerCase()) {
    const colide = await findCategoryByName(patch.name, householdId);
    if (colide && colide.id !== id) {
      throw new ApiError("Já existe uma categoria com esse nome.", 409);
    }
  }
  await sql`UPDATE categories SET
      name = ${patch.name ?? cur.name},
      icon = ${patch.icon ?? cur.icon},
      is_income = ${patch.isIncome === undefined ? cur.is_income : patch.isIncome},
      painel_fatia = ${patch.painelFatia === undefined ? cur.painel_fatia : patch.painelFatia}
    WHERE id = ${id} AND household_id = ${householdId}`;
  const [row] = await sql`SELECT * FROM categories WHERE id = ${id}`;
  return shapeCategory(row);
}

// ---------- Transactions ----------
// No banco: type ('income'|'expense') + amount_cents (positivo). Para a UI
// expomos "amount" em REAIS com SINAL (despesa negativa) - contrato antigo.

// amount (reais, com sinal) a partir de type + amount_cents (positivo, centavos).
// Transferencia nao e' receita nem despesa: o sinal de EXIBICAO sai da
// direcao (saida negativa, entrada positiva) para o extrato da conta
// mostrar o dinheiro indo e vindo sem entrar nos totais do mes.
function amountReaisSigned(type: string, amountCents: number | string, direction?: string | null): number {
  const cents = Number(amountCents);
  if (type === "transfer") return toReais(direction === "saida" ? -cents : cents);
  // Estorno e' credito no cartao: no extrato ele aparece positivo
  // (dinheiro voltando), mas o tipo proprio o mantem fora da receita.
  if (type === "estorno") return toReais(cents);
  if (type === "ajuste") return toReais(direction === "saida" ? -cents : cents);
  return toReais(type === "expense" ? -cents : cents);
}

async function shapeTransaction(row: Row): Promise<Row> {
  const [account] = await sql`SELECT * FROM accounts WHERE id = ${row.account_id}`;
  const [category] = row.category_id
    ? await sql`SELECT * FROM categories WHERE id = ${row.category_id}`
    : [null];
  const [createdBy] = row.created_by_id
    ? await sql`SELECT id, name FROM users WHERE id = ${row.created_by_id}`
    : [null];
  return {
    id: row.id,
    accountId: row.account_id,
    categoryId: row.category_id,
    description: row.description,
    amount: amountReaisSigned(row.type, row.amount_cents, row.transfer_direction),
    type: row.type,
    transferGroupId: row.transfer_group_id ?? null,
    transferDirection: row.transfer_direction ?? null,
    estornoOfId: row.estorno_of_id ?? null,
    temEstorno: row.tem_estorno === true,
    paidAt: row.paid_at ?? null,
    date: row.date,
    isManual: row.is_manual,
    source: row.source,
    installmentNumber: row.installment_number,
    installmentTotal: row.installment_total,
    installmentGroupId: row.installment_group_id ?? null,
    notes: row.notes,
    account: account ? await shapeAccount(account) : null,
    category: category
      ? { id: category.id, name: category.name, icon: category.icon, isIncome: category.is_income }
      : null,
    createdBy: createdBy ? { id: createdBy.id, name: createdBy.name } : null,
  };
}

// Listagem com conta, entidade, categoria e autor num JOIN so.
function shapeJoinedTransaction(r: Row): Row {
  return {
    id: r.id,
    accountId: r.account_id,
    categoryId: r.category_id,
    description: r.description,
    amount: amountReaisSigned(r.type, r.amount_cents, r.transfer_direction),
    type: r.type,
    transferGroupId: r.transfer_group_id ?? null,
    transferDirection: r.transfer_direction ?? null,
    estornoOfId: r.estorno_of_id ?? null,
    temEstorno: r.tem_estorno === true,
    paidAt: r.paid_at ?? null,
    date: r.date,
    isManual: r.is_manual,
    source: r.source,
    installmentNumber: r.installment_number,
    installmentTotal: r.installment_total,
    installmentGroupId: r.installment_group_id ?? null,
    // NOVO-06: os "Ultimos lancamentos" ordenam por hora de criacao.
    createdAt: r.created_at ?? null,
    notes: r.notes,
    divisoes: r.divisoes ?? [],
    account: {
      id: r.account_id,
      entityId: r.a_entity_id,
      name: r.a_name,
      type: r.a_type,
      institution: r.a_institution,
      balance: toReais(r.a_balance),
      currency: r.a_currency,
      pluggyItemId: r.a_pluggy_item_id,
      pluggyAccountId: r.a_pluggy_account_id,
      isManual: r.a_is_manual,
      archived: r.a_archived,
      entity: r.e_id
        ? { id: r.e_id, name: r.e_name, type: r.e_type, color: r.e_color }
        : null,
    },
    category: r.c_id
      ? { id: r.c_id, name: r.c_name, icon: r.c_icon, isIncome: r.c_is_income }
      : null,
    createdBy: r.u_id ? { id: r.u_id, name: r.u_name } : null,
  };
}

export type FiltrosListagemTransacoes = {
  entityId?: string | null;
  accountId?: string | null;
  categoryId?: string | null;
  month?: string | null;
  limit?: number;
  offset?: number;
  // Inicio nao mostra divisao nos ultimos lancamentos: pula a segunda
  // consulta (splits da pagina) nessa tela.
  semDivisoes?: boolean;
  // Busca/filtros do Extrato (Pacote 2): o recorte acontece AQUI, antes
  // da paginacao, para a busca achar lancamento antigo e o total do
  // recorte bater com todas as linhas que casam, nao so com a pagina.
  busca?: string | null;
  tipo?: TipoFiltroExtrato | null;
  status?: StatusFiltroExtrato | null;
  valorMinCents?: number | null;
  valorMaxCents?: number | null;
};

// Condicoes do recorte, compartilhadas pela lista e pelo resumo
// agregado: total e linhas falam exatamente do mesmo conjunto.
// Busca sem acento via translate() (sem depender da extensao unaccent):
// descricao, conta, divisao (entidade), categoria e pessoa da divisao.
function condicoesTransacoes(householdId: string, filters: FiltrosListagemTransacoes) {
  const palavras = normalizarTextoBusca(filters.busca ?? "")
    .split(" ")
    .filter(Boolean)
    .map((w) => `%${w.replace(/[%_\\]/g, "\\$&")}%`);
  const semAcento = (coluna: string) =>
    `translate(lower(coalesce(${coluna}, '')), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn')`;
  const alvoBusca = sql.unsafe(
    `(${semAcento("t.description")} || ' ' || ${semAcento("a.name")} || ' ' || ${semAcento("e.name")} || ' ' || ${semAcento("c.name")} || ' ' || coalesce((SELECT string_agg(${semAcento("ts.person_name")}, ' ') FROM transaction_splits ts WHERE ts.transaction_id = t.id), ''))`
  );
  // Pendente = despesa/receita em conta comum sem paid_at (ver
  // lancamentoPendente em filtrosExtrato.ts; compra no cartao nao e'
  // pendente aqui, pendente e' a fatura).
  const pendente = sql`(t.type IN ('expense', 'income') AND a.type <> 'CARTAO' AND t.paid_at IS NULL)`;
  return sql`
    a.household_id = ${householdId}
    ${filters.accountId ? sql`AND t.account_id = ${filters.accountId}` : sql``}
    ${filters.categoryId ? sql`AND t.category_id = ${filters.categoryId}` : sql``}
    ${filters.entityId ? sql`AND a.entity_id = ${filters.entityId}` : sql``}
    ${filters.month ? sql`AND substr(t.date, 1, 7) = ${filters.month}` : sql``}
    ${filters.tipo ? sql`AND t.type = ${TIPO_BANCO_DO_FILTRO[filters.tipo]}` : sql``}
    ${filters.status === "pendente" ? sql`AND ${pendente}` : sql``}
    ${filters.status === "pago" ? sql`AND NOT ${pendente}` : sql``}
    ${filters.valorMinCents != null ? sql`AND abs(t.amount_cents) >= ${filters.valorMinCents}` : sql``}
    ${filters.valorMaxCents != null ? sql`AND abs(t.amount_cents) <= ${filters.valorMaxCents}` : sql``}
    ${palavras.map((w) => sql`AND ${alvoBusca} LIKE ${w} ESCAPE '\\'`).reduce((acc, c) => sql`${acc} ${c}`, sql``)}
  `;
}

const JOINS_TRANSACOES = `
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    LEFT JOIN entities e ON e.id = a.entity_id
    LEFT JOIN categories c ON c.id = t.category_id
    LEFT JOIN users u ON u.id = t.created_by_id
`;

/**
 * Totais do recorte inteiro (nao so da pagina carregada), em centavos:
 * mesma regra de totaisDoRecorte (filtrosExtrato.ts). E' o numero que a
 * tela mostra como "total do recorte" conferindo com a lista filtrada.
 */
export async function resumirTransacoes(
  householdId: string,
  filters: FiltrosListagemTransacoes
): Promise<{
  quantidade: number;
  entrouCents: number;
  saiuCents: number;
  resultadoCents: number;
  somaCents: number;
}> {
  const [r] = await sql`
    SELECT
      count(*)::int AS quantidade,
      coalesce(sum(t.amount_cents) FILTER (WHERE t.type = 'income'), 0)::bigint AS entrou,
      (coalesce(sum(t.amount_cents) FILTER (WHERE t.type = 'expense'), 0)
        - coalesce(sum(t.amount_cents) FILTER (WHERE t.type = 'estorno'), 0))::bigint AS saiu,
      coalesce(sum(CASE
        WHEN t.type = 'transfer' THEN (CASE WHEN t.transfer_direction = 'saida' THEN -t.amount_cents ELSE t.amount_cents END)
        WHEN t.type = 'ajuste' THEN (CASE WHEN t.transfer_direction = 'saida' THEN -t.amount_cents ELSE t.amount_cents END)
        WHEN t.type = 'expense' THEN -t.amount_cents
        ELSE t.amount_cents
      END), 0)::bigint AS soma
    ${sql.unsafe(JOINS_TRANSACOES)}
    WHERE ${condicoesTransacoes(householdId, filters)}
  `;
  const entrouCents = Number(r?.entrou ?? 0);
  const saiuCents = Number(r?.saiu ?? 0);
  return {
    quantidade: Number(r?.quantidade ?? 0),
    entrouCents,
    saiuCents,
    resultadoCents: entrouCents - saiuCents,
    somaCents: Number(r?.soma ?? 0),
  };
}

export async function listTransactions(
  householdId: string,
  filters: FiltrosListagemTransacoes
): Promise<Row[]> {
  const pedido = Number(filters.limit);
  const limit = Number.isFinite(pedido) ? Math.min(Math.max(Math.trunc(pedido), 1), 2000) : 300;
  const pulo = Number(filters.offset);
  const offset = Number.isFinite(pulo) && pulo > 0 ? Math.trunc(pulo) : 0;

  const rows = await sql`
    SELECT t.*,
           EXISTS (SELECT 1 FROM transactions e
                   WHERE e.estorno_of_id = t.id AND e.type = 'estorno') AS tem_estorno,
           a.entity_id AS a_entity_id, a.name AS a_name, a.type AS a_type,
           a.institution AS a_institution, a.balance AS a_balance,
           a.currency AS a_currency, a.pluggy_item_id AS a_pluggy_item_id,
           a.pluggy_account_id AS a_pluggy_account_id, a.is_manual AS a_is_manual,
           a.archived AS a_archived,
           e.id AS e_id, e.name AS e_name, e.type AS e_type, e.color AS e_color,
           c.id AS c_id, c.name AS c_name, c.icon AS c_icon, c.is_income AS c_is_income,
           u.id AS u_id, u.name AS u_name
    ${sql.unsafe(JOINS_TRANSACOES)}
    WHERE ${condicoesTransacoes(householdId, filters)}
    -- Ordena pelos mais recentes, mas mantem as parcelas de uma mesma compra
    -- JUNTAS (na data da 1a parcela) e em ordem CRESCENTE (1/N, 2/N, ...).
    ORDER BY
      COALESCE(
        (SELECT MIN(t2.date) FROM transactions t2 WHERE t2.installment_group_id = t.installment_group_id),
        t.date
      ) DESC,
      t.installment_group_id NULLS FIRST,
      t.installment_number ASC NULLS FIRST,
      -- Desempate final e' obrigatorio com LIMIT/OFFSET: sem ele, linhas
      -- empatadas nos criterios acima podem sair em ordem diferente entre a
      -- pagina 1 e a 2, duplicando uma e sumindo com outra.
      t.id ASC
    LIMIT ${limit} OFFSET ${offset}
  `;
  const shaped = rows.map(shapeJoinedTransaction);
  // Divisoes da pagina inteira numa query so (o extrato mostra "dividido
  // com Ana" sem N+1).
  if (shaped.length > 0 && !filters.semDivisoes) {
    const ids = shaped.map((t) => t.id as string);
    const splits = await sql`
      SELECT id, transaction_id, person_name, person_user_id, share_cents, status
      FROM transaction_splits
      WHERE household_id = ${householdId} AND transaction_id = ANY(${ids})
      ORDER BY created_at ASC
    `;
    const porTx = new Map<string, Row[]>();
    for (const s of splits) {
      const lista = porTx.get(s.transaction_id) ?? [];
      lista.push({
        id: s.id,
        pessoa: s.person_name,
        userId: s.person_user_id,
        parte: toReais(s.share_cents),
        status: s.status,
      });
      porTx.set(s.transaction_id, lista);
    }
    for (const t of shaped) t.divisoes = porTx.get(t.id as string) ?? [];
  }
  return shaped;
}

async function assertAccountInHousehold(householdId: string, accountId: string): Promise<void> {
  const [row] = await sql`SELECT id FROM accounts WHERE id = ${accountId} AND household_id = ${householdId}`;
  if (!row) throw new ApiError("Conta não encontrada", 404);
}

// Em conta manual o saldo muda a cada lancamento; delta em CENTAVOS (com sinal).
// Conta da Pluggy nao entra aqui - o saldo dela vem do proprio banco.
async function applyBalanceDelta(tx: postgres.TransactionSql, accountId: string, deltaCents: number) {
  if (!deltaCents) return;
  const [account] = await tx`SELECT is_manual FROM accounts WHERE id = ${accountId}`;
  if (!account) throw new ApiError("Conta não encontrada", 404);
  if (!account.is_manual) return;
  await tx`UPDATE accounts SET balance = balance + ${deltaCents}, updated_at = ${nowIso()} WHERE id = ${accountId}`;
}

// Primeira regra ativa (maior prioridade) que casa com a descricao -> categoryId.
async function ruleCategoryFor(householdId: string, description: string, executor: typeof sql | postgres.TransactionSql = sql): Promise<string | null> {
  const rules = await executor`
    SELECT * FROM categorization_rules
    WHERE household_id = ${householdId} AND active = true
    ORDER BY priority DESC, created_at ASC
  `;
  for (const r of rules) if (matchRule(r, description)) return r.category_id;
  return null;
}

// ---------- Divisao de gastos (1.1.0) ----------

export type DivisaoInput = {
  participantes: { nome: string; valor?: number | null; userId?: string | null }[];
};

function participantesEmCentavos(divisao?: DivisaoInput | null): ParticipanteDivisao[] {
  if (!divisao?.participantes?.length) return [];
  return divisao.participantes.map((p) => ({
    nome: p.nome.trim(),
    valorCents: p.valor == null ? null : toCents(Math.abs(p.valor)),
  }));
}

// As regras puras de divisao lancam Error generico quando as partes fixas
// passam do total; na borda do repo isso vira erro de validacao (400),
// nao 500.
function partesDaDivisao<T>(calcular: () => T): T {
  try {
    return calcular();
  } catch (e) {
    throw new ApiError(e instanceof Error ? e.message : "Divisão inválida.", 400, "VALIDACAO");
  }
}

async function assertParticipantesValidos(
  householdId: string,
  divisao?: DivisaoInput | null
): Promise<void> {
  if (!divisao?.participantes?.length) return;
  // 2 a 4 pessoas no total, contando quem lancou.
  if (divisao.participantes.length > 3) {
    throw new ApiError("A divisão aceita no máximo 4 pessoas (você + 3).", 400, "VALIDACAO");
  }
  const nomes = new Set<string>();
  for (const p of divisao.participantes) {
    const chave = p.nome.trim().toLowerCase();
    if (!chave) throw new ApiError("Informe o nome de quem participa da divisão.", 400, "VALIDACAO");
    if (nomes.has(chave)) throw new ApiError(`"${p.nome}" aparece duas vezes na divisão.`, 400, "VALIDACAO");
    nomes.add(chave);
    if (p.userId) {
      const [membro] = await sql`
        SELECT 1 FROM household_members
        WHERE household_id = ${householdId} AND user_id = ${p.userId}
      `;
      if (!membro) throw new ApiError("Pessoa da divisão não é membro desta casa.", 404);
    }
  }
}

async function inserirSplits(
  tx: postgres.TransactionSql,
  householdId: string,
  transactionId: string,
  month: string,
  divisao: DivisaoInput,
  partes: { nome: string; shareCents: number }[]
): Promise<void> {
  for (const parte of partes) {
    const original = divisao.participantes.find(
      (p) => p.nome.trim().toLowerCase() === parte.nome.trim().toLowerCase()
    );
    await tx`INSERT INTO transaction_splits
      (id, household_id, transaction_id, person_name, person_user_id, share_cents, status, month, created_at)
      VALUES (${newId()}, ${householdId}, ${transactionId}, ${parte.nome},
              ${original?.userId ?? null}, ${parte.shareCents}, 'pendente', ${month}, ${nowIso()})`;
  }
}

export async function createTransaction(householdId: string, t: {
  accountId: string;
  description: string;
  amount: number; // reais, com sinal (negativo = despesa)
  date: string;
  categoryId?: string | null;
  notes?: string | null;
  createdById?: string | null;
  divisao?: DivisaoInput | null;
  // Avulsa nasce paga (o dinheiro ja moveu): paid_at = data e o saldo
  // debita na criacao. pago=false e' o boleto ainda nao pago: nasce
  // pendente, sem debitar, e debita ao marcar pago no A pagar.
  pago?: boolean;
  dueDate?: string | null;
}): Promise<Row> {
  await assertAccountInHousehold(householdId, t.accountId);
  await assertParticipantesValidos(householdId, t.divisao);
  const [conta] = await sql`SELECT type FROM accounts WHERE id = ${t.accountId}`;
  const ehCartao = conta?.type === "CARTAO";
  const id = newId();
  const type = t.amount < 0 ? "expense" : "income";
  const cents = toCents(Math.abs(t.amount));
  // Categoria informada precisa ser padrao ou desta casa (404 se for
  // de outra casa). Sem categoria, uma regra pre-preenche.
  if (t.categoryId) await assertCategoryVisible(householdId, t.categoryId);
  const categoryId = t.categoryId ?? (await ruleCategoryFor(householdId, t.description));
  const data = toDateOnly(t.date);
  // Cartao: a compra debita o saldo do cartao na criacao, mas paid_at
  // fica vazio - quem "paga" a compra e o pagamento da fatura.
  // Regua 1.1-7: nada nasce pago no futuro - avulsa com data futura
  // nasce pendente e nao debita o saldo.
  const dataFutura = data > dataDeHojeSP();
  const pago = !ehCartao && !dataFutura && (t.pago ?? true);
  await inTransaction(async (tx) => {
    await tx`INSERT INTO transactions (id, account_id, category_id, description, type, amount_cents, date, due_date, paid_at, source, is_manual, notes, created_by_id, created_at)
      VALUES (${id}, ${t.accountId}, ${categoryId}, ${t.description}, ${type}, ${cents}, ${data}, ${t.dueDate ? toDateOnly(t.dueDate) : null}, ${pago ? data : null}, 'manual', true, ${t.notes ?? null}, ${t.createdById ?? null}, ${nowIso()})`;
    if (pago || ehCartao) {
      await applyBalanceDelta(tx, t.accountId, toCents(t.amount));
    }
    if (t.divisao?.participantes?.length) {
      const partes = partesDaDivisao(() =>
        dividirValorCents(cents, participantesEmCentavos(t.divisao!)).partes
      );
      await inserirSplits(tx, householdId, id, data.slice(0, 7), t.divisao, partes);
    }
  });
  // SEG-07: releitura pos-salvar filtrada pela casa - id sozinho
  // devolvia lancamento de outra casa se o id fosse de la.
  const [row] = await sql`
    SELECT t.* FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE t.id = ${id} AND a.household_id = ${householdId}
  `;
  return shapeTransaction(row);
}

// Compra/divida parcelada: uma linha por mes (mesma installment_group_id).
// Como o "amount" vira parcela depende do mode (ver InstallmentMode):
//   "split" = amount e' o TOTAL da compra; "fixed" = amount e' cada parcela.
// Parcelas sao competencias futuras, entao NAO mexem no saldo atual da conta.
export async function createInstallmentPurchase(householdId: string, t: {
  accountId: string;
  description: string;
  amount: number; // reais: total da compra (split) ou valor da parcela (fixed)
  installments: number;
  mode: InstallmentMode;
  date: string;
  categoryId?: string | null;
  createdById?: string | null;
  interestRateBps?: number | null;
  creditor?: string | null;
  divisao?: DivisaoInput | null;
  // BUG-02: "Ja pago" no lancamento parcelado em CONTA (emprestimo etc.)
  // marca a PRIMEIRA parcela como paga na data do lancamento e debita o
  // saldo - antes o flag era descartado e a parcela 1 nascia "Em aberto".
  // Em cartao o flag nao existe na tela (quem paga e' a fatura).
  pago?: boolean;
}): Promise<{ groupId: string; count: number; installmentCents: number[]; totalCents: number; primeiroId: string }> {
  await assertAccountInHousehold(householdId, t.accountId);
  await assertParticipantesValidos(householdId, t.divisao);
  const n = Math.max(2, Math.min(420, Math.trunc(t.installments)));
  const groupId = newId();
  const parts = installmentPlanCents(toCents(Math.abs(t.amount)), n, t.mode);
  const baseDate = toDateOnly(t.date);
  if (t.categoryId) await assertCategoryVisible(householdId, t.categoryId);
  const categoryId = t.categoryId ?? (await ruleCategoryFor(householdId, t.description));
  const totalCents = parts.reduce((s, x) => s + x, 0);
  const primeiroMes = baseDate.slice(0, 7);
  // Divisao por parcela: cada parcela gera seus splits com o mes dela.
  const divisaoPorParcela = t.divisao?.participantes?.length
    ? partesDaDivisao(() => partesPorParcela(parts, participantesEmCentavos(t.divisao!)))
    : null;

  const [contaParc] = await sql`SELECT type FROM accounts WHERE id = ${t.accountId}`;
  // Regua igual a da avulsa: nada nasce pago no futuro.
  const primeiraPaga =
    Boolean(t.pago) && contaParc?.type !== "CARTAO" && baseDate <= dataDeHojeSP();

  // UX-06: id da parcela 1 - e' por ele que o Desfazer da confirmacao
  // apaga a compra inteira (escopo "todas" no caminho de exclusao).
  let primeiroId = "";
  await inTransaction(async (tx) => {
    for (let i = 0; i < n; i++) {
      const txId = newId();
      if (i === 0) primeiroId = txId;
      const dataParcela = addMonths(baseDate, i);
      const paidAt = primeiraPaga && i === 0 ? baseDate : null;
      await tx`INSERT INTO transactions
        (id, account_id, category_id, description, type, amount_cents, date, paid_at, source, installment_group_id, installment_number, installment_total, is_manual, created_by_id, created_at)
        VALUES (${txId}, ${t.accountId}, ${categoryId}, ${t.description}, 'expense', ${parts[i]}, ${dataParcela}, ${paidAt}, 'manual', ${groupId}, ${i + 1}, ${n}, true, ${t.createdById ?? null}, ${nowIso()})`;
      if (paidAt) {
        // O dinheiro da 1a parcela ja saiu: debita igual a avulsa paga.
        await applyBalanceDelta(tx, t.accountId, -parts[i]);
      }
      if (divisaoPorParcela && t.divisao) {
        await inserirSplits(
          tx, householdId, txId, dataParcela.slice(0, 7), t.divisao, divisaoPorParcela[i].partes
        );
      }
    }
    // O plano descreve o ACORDO; as parcelas continuam sendo lancamentos comuns.
    // Sem ele, juros e credor teriam que ser repetidos nas N linhas e "quanto
    // ainda devo" exigiria varrer todas elas (ver v_installment_debt).
    await tx`INSERT INTO installment_plans
      (id, household_id, group_id, descricao, modo, installment_cents, total_cents,
       installments_total, first_month, last_month, interest_rate_bps, creditor,
       category_id, account_id, created_by_id)
      VALUES (${newId()}, ${householdId}, ${groupId}, ${t.description}, ${t.mode},
              ${parts[0]}, ${totalCents}, ${n}, ${primeiroMes}, ${addMonthKey(primeiroMes, n - 1)},
              ${t.interestRateBps ?? null}, ${t.creditor ?? null},
              ${categoryId}, ${t.accountId}, ${t.createdById ?? null})`;
  });

  return { groupId, count: n, installmentCents: parts, totalCents, primeiroId };
}

export async function updateTransaction(householdId: string, id: string, patch: Row): Promise<Row> {
  const [cur] = await sql`
    SELECT t.*, a.type AS conta_tipo
    FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE t.id = ${id} AND a.household_id = ${householdId}
  `;
  if (!cur) throw new ApiError("Transação não encontrada", 404);
  // Transferencia tem DOIS lados: editar um lado so quebraria o par.
  // A edicao dela mora em updateTransfer.
  if (cur.type === "transfer") {
    throw new ApiError("Transferência se edita em Contas e cartões, nos dois lados juntos.", 400, "VALIDACAO");
  }
  // Estorno e' registro de um fato (o banco devolveu): corrigir e'
  // apagar e lancar de novo, para o acerto recalculado nao ficar orfao.
  if (cur.type === "estorno") {
    throw new ApiError("Estorno não se edita: apague e registre de novo se o valor estiver errado.", 400, "VALIDACAO");
  }
  // Compra com estorno: mexer no valor/conta/data desfaria a conta do
  // estorno (fatura e acerto). Primeiro apague o estorno.
  const [temEstorno] = await sql`SELECT id FROM transactions WHERE estorno_of_id = ${id} LIMIT 1`;
  if (temEstorno && (patch.amount !== undefined || patch.accountId || patch.date)) {
    throw new ApiError("Esta compra tem estorno. Apague o estorno antes de alterar valor, conta ou data.", 400, "VALIDACAO");
  }
  if (patch.accountId) await assertAccountInHousehold(householdId, patch.accountId);
  if (patch.categoryId) await assertCategoryVisible(householdId, patch.categoryId);

  const oldSignedCents = cur.type === "expense" ? -Number(cur.amount_cents) : Number(cur.amount_cents);
  const newSignedCents = patch.amount === undefined ? oldSignedCents : toCents(patch.amount);
  const next = {
    accountId: patch.accountId ?? cur.account_id,
    description: patch.description ?? cur.description,
    type: newSignedCents < 0 ? "expense" : "income",
    amountCents: Math.abs(newSignedCents),
    date: patch.date ? toDateOnly(patch.date) : cur.date,
    categoryId: patch.categoryId === undefined ? cur.category_id : patch.categoryId,
    notes: patch.notes === undefined ? cur.notes : patch.notes,
  };
  await inTransaction(async (tx) => {
    await tx`UPDATE transactions SET account_id = ${next.accountId}, description = ${next.description}, type = ${next.type}, amount_cents = ${next.amountCents}, date = ${next.date}, category_id = ${next.categoryId}, notes = ${next.notes} WHERE id = ${id}`;
    // So ajusta saldo quem ja moveu dinheiro: pendente (boleto, parcela
    // nao paga) editado nao debita nem credita nada ainda.
    if (lancamentoMoveuSaldo({
      type: cur.type,
      paidAt: cur.paid_at,
      installmentGroupId: cur.installment_group_id,
      contaTipo: cur.conta_tipo,
    })) {
      if (next.accountId === cur.account_id) {
        await applyBalanceDelta(tx, cur.account_id, newSignedCents - oldSignedCents);
      } else {
        await applyBalanceDelta(tx, cur.account_id, -oldSignedCents);
        await applyBalanceDelta(tx, next.accountId, newSignedCents);
      }
    }
  });
  // SEG-07: releitura pos-salvar filtrada pela casa - id sozinho
  // devolvia lancamento de outra casa se o id fosse de la.
  const [row] = await sql`
    SELECT t.* FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE t.id = ${id} AND a.household_id = ${householdId}
  `;
  return shapeTransaction(row);
}

// Usado no sync (Pluggy): cria/atualiza pela pluggyTransactionId.
export type ResultadoPluggyTx = "criada" | "atualizada" | "ignorada-outra-casa";

// Upsert de lancamento Pluggy COM a casa resolvida (2.1.0, Fatia 2).
// Antes a busca era so pelo pluggy_transaction_id global: um sync
// apontando para a conta errada atualizava o lancamento de outra casa.
// Agora: a conta precisa ser da casa do sync, a categoria precisa ser
// visivel para ela, e um lancamento que ja existe em outra casa e
// IGNORADO (nunca atualizado, nunca duplicado - o id e unico).
export async function upsertPluggyTransaction(
  householdId: string,
  t: {
    accountId: string;
    description: string;
    amount: number; // reais, com sinal
    date: string;
    categoryId?: string | null;
    pluggyTransactionId: string;
  }
): Promise<ResultadoPluggyTx> {
  await assertAccountInHousehold(householdId, t.accountId);
  if (t.categoryId) await assertCategoryVisible(householdId, t.categoryId);

  const type = t.amount < 0 ? "expense" : "income";
  const cents = toCents(Math.abs(t.amount));
  const [existing] = await sql`
    SELECT t.id, a.household_id
    FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE t.pluggy_transaction_id = ${t.pluggyTransactionId}
  `;
  if (existing) {
    if (existing.household_id !== householdId) return "ignorada-outra-casa";
    await sql`UPDATE transactions SET description = ${t.description}, type = ${type}, amount_cents = ${cents}, date = ${toDateOnly(t.date)}, category_id = ${t.categoryId ?? null} WHERE id = ${existing.id}`;
    return "atualizada";
  }
  await sql`INSERT INTO transactions (id, account_id, category_id, description, type, amount_cents, date, pluggy_transaction_id, source, is_manual, created_at)
    VALUES (${newId()}, ${t.accountId}, ${t.categoryId ?? null}, ${t.description}, ${type}, ${cents}, ${toDateOnly(t.date)}, ${t.pluggyTransactionId}, 'pluggy', false, ${nowIso()})`;
  return "criada";
}

// ---------- Import (CSV) + regras de categorizacao ----------

function shapeRule(row: Row): Row {
  return {
    id: row.id,
    matchType: row.match_type,
    pattern: row.pattern,
    categoryId: row.category_id,
    priority: row.priority,
    active: row.active,
  };
}

export async function listRules(householdId: string): Promise<Row[]> {
  const rows = await sql`SELECT * FROM categorization_rules WHERE household_id = ${householdId} ORDER BY priority DESC, created_at ASC`;
  return rows.map(shapeRule);
}

// Regra regex so nasce se passar na validacao anti-ReDoS (analise
// estrutural + sondas com limite de tempo). A recusa acontece na
// criacao, com mensagem amigavel - nunca na hora de lancar.
function validarRegra(matchType: string, pattern: string): void {
  if (matchType !== "regex") return;
  const v = validarPadraoRegex(pattern);
  if (!v.ok) throw new ApiError(v.motivo, 400, "VALIDACAO");
}

export async function createRule(householdId: string, r: {
  matchType: "contains" | "starts_with" | "regex";
  pattern: string;
  categoryId: string;
  priority?: number;
}): Promise<Row> {
  validarRegra(r.matchType, r.pattern);
  await assertCategoryVisible(householdId, r.categoryId);
  const id = newId();
  await sql`INSERT INTO categorization_rules (id, household_id, match_type, pattern, category_id, priority, active, created_at)
    VALUES (${id}, ${householdId}, ${r.matchType}, ${r.pattern}, ${r.categoryId}, ${r.priority ?? 0}, true, ${nowIso()})`;
  const [row] = await sql`SELECT * FROM categorization_rules WHERE id = ${id}`;
  return shapeRule(row);
}

export async function setRuleActive(householdId: string, id: string, active: boolean): Promise<void> {
  await sql`UPDATE categorization_rules SET active = ${active} WHERE id = ${id} AND household_id = ${householdId}`;
}

export async function updateRule(householdId: string, id: string, patch: Row): Promise<Row> {
  const [cur] = await sql`
    SELECT * FROM categorization_rules WHERE id = ${id} AND household_id = ${householdId}
  `;
  if (!cur) throw new ApiError("Regra não encontrada", 404);

  // Valida o RESULTADO da edicao (tipo + padrao finais), nao so o que
  // mudou: trocar o tipo para regex com padrao antigo perigoso tambem
  // e recusado.
  validarRegra(patch.matchType ?? cur.match_type, patch.pattern ?? cur.pattern);
  if (patch.categoryId) await assertCategoryVisible(householdId, patch.categoryId);

  await sql`
    UPDATE categorization_rules SET
      match_type  = ${patch.matchType ?? cur.match_type},
      pattern     = ${patch.pattern ?? cur.pattern},
      category_id = ${patch.categoryId ?? cur.category_id},
      priority    = ${patch.priority === undefined ? cur.priority : patch.priority},
      active      = ${patch.active === undefined ? cur.active : patch.active}
    WHERE id = ${id}
  `;
  const [row] = await sql`SELECT * FROM categorization_rules WHERE id = ${id}`;
  return shapeRule(row);
}

export async function deleteRule(
  householdId: string,
  id: string,
  userId?: string | null
): Promise<{ exclusaoId: string | null }> {
  const [linha] = await sql`
    SELECT * FROM categorization_rules WHERE id = ${id} AND household_id = ${householdId}
  `;
  if (!linha) return { exclusaoId: null };
  let exclusaoId: string | null = null;
  await inTransaction(async (tx) => {
    exclusaoId = await gravarRetrato(tx, householdId, userId, "regra", {
      tabelas: { categorization_rules: [linha] },
      saldos: [],
    });
    await tx`DELETE FROM categorization_rules WHERE id = ${id} AND household_id = ${householdId}`;
  });
  return { exclusaoId };
}

// Primeira regra (maior prioridade) que casa com a descricao -> categoryId.
function matchRule(rule: Row, descricao: string): boolean {
  const d = descricao.toLowerCase();
  const p = String(rule.pattern).toLowerCase();
  if (rule.match_type === "contains") return d.includes(p);
  if (rule.match_type === "starts_with") return d.startsWith(p);
  if (rule.match_type === "regex") {
    // Execucao com limite real de tempo (node:vm): regra antiga ja
    // gravada antes da validacao anti-ReDoS nao trava a requisicao -
    // no pior caso ela simplesmente nao casa desta vez.
    const r = executarRegexSegura(String(rule.pattern), descricao);
    if (r.estourouTempo) {
      console.error(
        `[regras] regex estourou o limite de tempo e foi ignorada: ${JSON.stringify(String(rule.pattern).slice(0, 80))}`
      );
    }
    return r.casou;
  }
  return false;
}

// Fingerprint de dedup de uma linha importada. Com FITID (OFX), o
// identificador do banco manda: o mesmo lançamento reimportado colide
// mesmo se a descrição vier levemente diferente, e dois lançamentos
// distintos de mesmo valor/data não se confundem. Sem FITID (CSV), vale
// o conteúdo: data + valor + tipo + descrição normalizada.
export function fingerprintImportacao(r: {
  date: string;
  description: string;
  amount: number;
  fitid?: string | null;
  // Linhas do modelo (2.2.0): o fingerprint inclui tipo resolvido e
  // conta de destino, para a mesma linha reimportada colidir consigo
  // mesma e linhas iguais em contas diferentes nao se confundirem.
  tipo?: TipoImportacao | null;
  contaDestinoId?: string | null;
}): string {
  if (r.fitid) {
    return createHash("sha256").update(`ofx|${r.fitid}`).digest("hex");
  }
  const cents = toCents(Math.abs(r.amount));
  const dateIso = toDateOnly(r.date);
  if (r.tipo) {
    return createHash("sha256")
      .update(`modelo|${dateIso.slice(0, 10)}|${cents}|${r.tipo}|${r.contaDestinoId ?? ""}|${normalizeDesc(r.description)}`)
      .digest("hex");
  }
  const type = r.amount < 0 ? "expense" : "income";
  return createHash("sha256")
    .update(`${dateIso.slice(0, 10)}|${cents}|${type}|${normalizeDesc(r.description)}`)
    .digest("hex");
}

// Prévia da importação: quais linhas já existem na conta (mesmo
// fingerprint) — a tela marca os duplicados ANTES de confirmar, em vez
// de a pessoa descobrir só no resultado.
export async function verificarDuplicadosImportacao(
  householdId: string,
  accountId: string,
  rows: { date: string; description: string; amount: number; fitid?: string | null }[]
): Promise<{ duplicados: boolean[] }> {
  await assertAccountInHousehold(householdId, accountId);
  const fingerprints = rows.map((r) => fingerprintImportacao(r));
  const existentes = await sql`
    SELECT fingerprint FROM transactions
    WHERE account_id = ${accountId} AND source = 'import' AND fingerprint = ANY(${fingerprints})
  `;
  const conjunto = new Set(existentes.map((e) => String(e.fingerprint)));
  return { duplicados: fingerprints.map((f) => conjunto.has(f)) };
}

// ---------- Importação com modelo (2.2.0 Fatia 1) ----------

// Categoria pelo nome dentro da transação da importação (a da casa
// ganha da padrão, como em findCategoryByName).
async function categoryIdByNameTx(tx: postgres.TransactionSql, householdId: string, name: string): Promise<string | null> {
  const [row] = await tx`
    SELECT id FROM categories
    WHERE public.sem_acento(name) = public.sem_acento(${nomeCategoriaPt(name)})
      AND (household_id IS NULL OR household_id = ${householdId})
    ORDER BY (household_id IS NOT NULL) DESC
    LIMIT 1`;
  return (row?.id as string | undefined) ?? null;
}


export interface LinhaImportacao {
  date: string;
  description: string;
  amount: number;
  categoryName?: string | null;
  fitid?: string | null;
  tipo?: TipoImportacao | null;
  contaNome?: string | null;
  contaDestinoNome?: string | null;
  faturaMonth?: string | null;
  pago?: boolean;
  parcela?: { atual: number; total: number } | null;
  divisaoNome?: string | null;
}

interface ContaDaCasa extends ContaResolvivel {
  entityId: string | null;
}

async function contasResolviveis(householdId: string): Promise<ContaDaCasa[]> {
  const rows = await sql`
    SELECT a.id, a.name, a.type, a.entity_id, e.name AS entity_name
    FROM accounts a LEFT JOIN entities e ON e.id = a.entity_id
    WHERE a.household_id = ${householdId}
    ORDER BY a.name ASC`;
  return rows.map((r) => ({
    id: r.id as string,
    name: r.name as string,
    type: r.type as string,
    entityId: (r.entity_id as string | null) ?? null,
    entityName: (r.entity_name as string | null) ?? null,
  }));
}

interface LinhaPreparada {
  indice: number;
  date: string;
  description: string;
  amount: number;
  cents: number;
  tipo: TipoImportacao;
  conta: ContaDaCasa | null;
  contaDestino: ContaDaCasa | null;
  contaStatus: "ok" | "nao_reconhecida" | "ambigua";
  destinoStatus: "ok" | "nao_reconhecida" | "ambigua" | "nao_aplicavel";
  pago: boolean;
  parcela: { atual: number; total: number } | null;
  categoryName: string | null;
  faturaMonth: string | null;
  fingerprint: string;
  duplicado: boolean;
  faturaSugerida: { mesFatura: string; restanteCents: number } | null;
  erro: string | null;
}

async function prepararLinhasImportacao(
  householdId: string,
  accountIdPadrao: string | null,
  rows: LinhaImportacao[]
): Promise<{ preparadas: LinhaPreparada[]; contas: ContaDaCasa[] }> {
  const contas = await contasResolviveis(householdId);
  const porId = new Map(contas.map((c) => [c.id, c]));
  if (accountIdPadrao && !porId.has(accountIdPadrao)) {
    throw new ApiError("Conta não encontrada", 404);
  }

  const preparadas: LinhaPreparada[] = rows.map((r, indice) => {
    const { tipo } = resolverTipo(r.tipo ?? null, r.amount, r.categoryName);
    const cents = toCents(Math.abs(r.amount));
    let conta: ContaDaCasa | null = null;
    let contaStatus: LinhaPreparada["contaStatus"] = "ok";
    if (r.contaNome) {
      const res = resolverConta(r.contaNome, contas, r.divisaoNome);
      if (res.status === "ok") conta = porId.get(res.conta.id) ?? null;
      else contaStatus = res.status;
    } else if (accountIdPadrao) {
      conta = porId.get(accountIdPadrao) ?? null;
    } else {
      contaStatus = "nao_reconhecida";
    }

    let contaDestino: ContaDaCasa | null = null;
    let destinoStatus: LinhaPreparada["destinoStatus"] = "nao_aplicavel";
    if (tipo === "transferencia" || tipo === "pagamento_fatura") {
      if (r.contaDestinoNome) {
        const res = resolverConta(r.contaDestinoNome, contas, r.divisaoNome);
        if (res.status === "ok") { contaDestino = porId.get(res.conta.id) ?? null; destinoStatus = "ok"; }
        else destinoStatus = res.status;
      } else {
        destinoStatus = "nao_reconhecida";
      }
    }

    let erro: string | null = null;
    if (contaStatus === "nao_reconhecida") erro = `conta "${r.contaNome ?? ""}" não reconhecida`;
    else if (contaStatus === "ambigua") erro = `conta "${r.contaNome}" existe em mais de uma divisão — informe a Divisão`;
    else if ((tipo === "transferencia" || tipo === "pagamento_fatura") && destinoStatus !== "ok") {
      erro = destinoStatus === "ambigua"
        ? `conta destino "${r.contaDestinoNome}" existe em mais de uma divisão — informe a Divisão`
        : "informe a Conta destino";
    } else if (conta && contaDestino && conta.id === contaDestino.id) {
      erro = "conta de origem e destino são a mesma";
    } else if (tipo === "pagamento_fatura" && contaDestino && contaDestino.type !== "CARTAO") {
      erro = "a Conta destino do pagamento de fatura precisa ser um cartão";
    }

    return {
      indice,
      date: toDateOnly(r.date),
      description: r.description,
      // Sinal pelo tipo na previa: receita/salario positivo mesmo se
      // o arquivo trouxe negativo; despesa negativa idem.
      amount: valorComSinalDoTipo(tipo, r.amount),
      cents,
      tipo,
      conta,
      contaDestino,
      contaStatus,
      destinoStatus,
      pago: r.pago !== false,
      parcela: r.parcela ?? null,
      categoryName: r.categoryName ?? null,
      faturaMonth: r.faturaMonth ?? null,
      fingerprint: fingerprintImportacao({
        date: r.date,
        description: r.description,
        amount: valorComSinalDoTipo(tipo, r.amount),
        fitid: r.fitid ?? null,
        tipo: r.tipo ?? null,
        contaDestinoId: contaDestino?.id ?? null,
      }),
      duplicado: false,
      faturaSugerida: null,
      erro,
    };
  });

  // Duplicados: fingerprint já gravado na conta resolvida (linhas de
  // transferência olham a conta de saída, onde o par nasce).
  const comConta = preparadas.filter((l) => l.conta);
  if (comConta.length > 0) {
    const fps = comConta.map((l) => l.fingerprint);
    const existentes = await sql`
      SELECT account_id, fingerprint FROM transactions
      WHERE source = 'import' AND fingerprint = ANY(${fps})
        AND account_id = ANY(${[...new Set(comConta.map((l) => l.conta!.id))]})`;
    const conjunto = new Set(existentes.map((e) => `${e.account_id}|${e.fingerprint}`));
    for (const l of comConta) {
      l.duplicado = conjunto.has(`${l.conta!.id}|${l.fingerprint}`);
    }
  }

  // Fatura sugerida para pagamento de fatura: a fatura cujo restante
  // casa com o valor; sem casamento exato, a fechada mais recente até
  // a data do pagamento. Sem fatura correspondente, fica null e a
  // importação usa o caminho "aguardando fatura" (D-220-7).
  for (const l of preparadas) {
    if (l.tipo !== "pagamento_fatura" || !l.contaDestino || l.erro) continue;
    const [contaCartao] = await sql`SELECT * FROM accounts WHERE id = ${l.contaDestino.id} AND household_id = ${householdId}`;
    const dados = contaCartao ? await faturasDaConta(contaCartao) : null;
    if (!dados) continue;
    const exata = dados.faturas.find((f) => f.restanteCents === l.cents);
    if (exata) { l.faturaSugerida = { mesFatura: exata.mesFatura, restanteCents: exata.restanteCents }; continue; }
    const mesPagamento = l.date.slice(0, 7);
    const candidatas = dados.faturas.filter((f) => f.restanteCents > 0 && f.mesFatura <= mesPagamento);
    const ultima = candidatas[candidatas.length - 1];
    if (ultima) l.faturaSugerida = { mesFatura: ultima.mesFatura, restanteCents: ultima.restanteCents };
  }

  return { preparadas, contas };
}

// Prévia completa da importação com modelo: resolve contas e tipos,
// marca duplicados, detecta pares prováveis (no arquivo e contra
// lançamentos de outras contas) e sugere a fatura dos pagamentos.
// Nada é gravado aqui.
export async function previewImportacao(
  householdId: string,
  params: { accountId?: string | null; rows: LinhaImportacao[] }
) {
  const { preparadas, contas } = await prepararLinhasImportacao(householdId, params.accountId ?? null, params.rows);

  const resolvidas: LinhaResolvida[] = preparadas
    .filter((l) => !l.erro && !l.duplicado)
    .map((l) => ({
      indice: l.indice,
      date: l.date,
      description: l.description,
      cents: l.cents,
      tipo: l.tipo,
      contaId: l.conta?.id ?? null,
      contaDestinoId: l.contaDestino?.id ?? null,
      pago: l.pago,
    }));
  const pares = detectarParesNoArquivo(resolvidas);

  // Pares contra o que já está gravado: saída do arquivo que casa com
  // uma receita existente em outra conta (±2 dias, mesmo valor) — o
  // caso de importar o extrato de uma conta hoje e o da outra amanhã.
  const indicesComPar = new Set(pares.flatMap((p) => [p.saidaIndice, p.entradaIndice ?? -1]));
  const saidasSemPar = resolvidas.filter((l) => l.tipo === "despesa" && !indicesComPar.has(l.indice));
  if (saidasSemPar.length > 0) {
    const datas = saidasSemPar.map((l) => l.date).sort();
    const existentes = await sql`
      SELECT t.id, t.account_id, t.amount_cents, t.date, t.description
      FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE a.household_id = ${householdId} AND t.type = 'income'
        AND t.date >= ${datas[0]} AND t.date <= ${datas[datas.length - 1]}`;
    for (const s of saidasSemPar) {
      const achado = existentes.find((e) =>
        Number(e.amount_cents) === s.cents &&
        e.account_id !== s.contaId &&
        Math.abs(Math.round((Date.parse(s.date + "T00:00:00Z") - Date.parse(String(e.date).slice(0, 10) + "T00:00:00Z")) / 86400000)) <= 2
      );
      if (achado) {
        pares.push({
          tipo: "transferencia",
          saidaIndice: s.indice,
          entradaIndice: null,
          existenteId: achado.id as string,
          diasDiferenca: Math.abs(Math.round((Date.parse(s.date + "T00:00:00Z") - Date.parse(String(achado.date).slice(0, 10) + "T00:00:00Z")) / 86400000)),
          motivo: "mesmo valor que uma receita já lançada em outra conta — parece transferência",
        });
      }
    }
  }

  return {
    linhas: preparadas.map((l) => ({
      indice: l.indice,
      date: l.date,
      description: l.description,
      amount: l.amount,
      tipo: l.tipo,
      contaId: l.conta?.id ?? null,
      contaNome: l.conta?.name ?? null,
      contaDestinoId: l.contaDestino?.id ?? null,
      contaDestinoNome: l.contaDestino?.name ?? null,
      pago: l.pago,
      parcela: l.parcela,
      duplicado: l.duplicado,
      faturaSugerida: l.faturaSugerida,
      erro: l.erro,
    })),
    pares,
    contas: contas.map((c) => ({ id: c.id, name: c.name, type: c.type, entityName: c.entityName })),
  };
}


// Importa varias linhas numa conta. Cada linha inserida move o saldo,
// igual a um lancamento manual: o extrato do banco e' dinheiro que ja
// entrou/saiu, e sem o delta o "Saldo nas contas" ficava com o valor
// antigo ate a pessoa ajustar na mao. Dedup por fingerprint (indice
// unico parcial) - no OFX o fingerprint nasce do FITID; linha pulada
// nao move nada. Conta da Pluggy nao tem saldo ajustado aqui (o saldo
// dela vem do banco), via applyBalanceDelta. Categoria vem: (1) do nome
// mapeado na planilha, senao (2) de uma regra que case.
export async function importTransactions(
  householdId: string,
  params: {
    accountId?: string | null;
    filename?: string | null;
    format?: "csv" | "ofx" | "xlsx" | null;
    rows: LinhaImportacao[];
    createdById?: string | null;
  }
): Promise<{ batchId: string | null; created: number; skipped: number; transferencias: number; pagamentosFatura: number; pendentes: number }> {
  const format = params.format ?? "csv";
  const { preparadas } = await prepararLinhasImportacao(householdId, params.accountId ?? null, params.rows);
  const batchId = newId();
  let created = 0;
  let skipped = 0;
  let transferencias = 0;
  let pagamentosFatura = 0;
  let pendentes = 0;

  // Parcelas do mesmo arquivo: linhas com o mesmo total na mesma conta
  // e descrição parecida compartilham o grupo (e o plano, quando o
  // conjunto fecha o total).
  const gruposParcela = new Map<string, { groupId: string; linhas: LinhaPreparada[] }>();
  for (const l of preparadas) {
    if (!l.parcela || !l.conta || l.erro || l.duplicado) continue;
    const chave = `${l.conta.id}|${l.parcela.total}|${normalizeDesc(l.description)}`;
    if (!gruposParcela.has(chave)) gruposParcela.set(chave, { groupId: newId(), linhas: [] });
    gruposParcela.get(chave)!.linhas.push(l);
  }

  await inTransaction(async (tx) => {
    await tx`INSERT INTO import_batches (id, household_id, account_id, filename, format, row_count, created_by_id, imported_at)
      VALUES (${batchId}, ${householdId}, ${params.accountId ?? null}, ${params.filename ?? null}, ${format}, ${params.rows.length}, ${params.createdById ?? null}, ${nowIso()})`;

    for (const l of preparadas) {
      if (l.erro || !l.conta || l.duplicado) { skipped++; continue; }

      if (l.tipo === "transferencia" && l.contaDestino) {
        await criarParTransferencia(tx, householdId, {
          fromAccountId: l.conta.id,
          toAccountId: l.contaDestino.id,
          amountCents: l.cents,
          description: l.description,
          date: l.date,
          createdById: params.createdById,
          importBatchId: batchId,
          fingerprint: l.fingerprint,
        });
        transferencias++;
        created++;
        continue;
      }

      if (l.tipo === "pagamento_fatura" && l.contaDestino) {
        const mesFatura = l.faturaMonth ?? l.faturaSugerida?.mesFatura ?? null;
        let vinculado = false;
        if (mesFatura) {
          const [contaCartao] = await tx`SELECT * FROM accounts WHERE id = ${l.contaDestino.id}`;
          const dados = contaCartao ? await faturasDaConta(contaCartao, tx) : null;
          const fatura = dados?.faturas.find((f) => f.mesFatura === mesFatura);
          if (fatura && l.cents <= fatura.restanteCents) {
            const gid = await criarParTransferencia(tx, householdId, {
              fromAccountId: l.conta.id,
              toAccountId: l.contaDestino.id,
              amountCents: l.cents,
              description: `Pagamento da fatura ${l.contaDestino.name}`,
              date: l.date,
              createdById: params.createdById,
              importBatchId: batchId,
              fingerprint: l.fingerprint,
            });
            await tx`INSERT INTO card_payments
              (id, household_id, account_id, from_account_id, transfer_group_id, fatura_month, amount_cents, date, created_by_id, created_at)
              VALUES (${newId()}, ${householdId}, ${l.contaDestino.id}, ${l.conta.id}, ${gid},
                      ${mesFatura}, ${l.cents}, ${l.date}, ${params.createdById ?? null}, ${nowIso()})`;
            vinculado = true;
          }
        }
        if (!vinculado) {
          // D-220-7: sem fatura correspondente, vira transferência para
          // o cartão sinalizada — nunca despesa. O vínculo com a fatura
          // acontece depois, no reparo (Fatia 2).
          await criarParTransferencia(tx, householdId, {
            fromAccountId: l.conta.id,
            toAccountId: l.contaDestino.id,
            amountCents: l.cents,
            description: "Pagamento de fatura (aguardando fatura)",
            date: l.date,
            createdById: params.createdById,
            importBatchId: batchId,
            fingerprint: l.fingerprint,
          });
        }
        pagamentosFatura++;
        created++;
        continue;
      }

      const type = l.tipo === "receita" ? "income" : "expense";
      const categoryId = l.categoryName
        ? await categoryIdByNameTx(tx, householdId, l.categoryName)
        : await ruleCategoryFor(householdId, l.description, tx);
      const chaveParcela = l.parcela ? `${l.conta.id}|${l.parcela.total}|${normalizeDesc(l.description)}` : null;
      const grupo = chaveParcela ? gruposParcela.get(chaveParcela) : null;
      const inserida = await tx`INSERT INTO transactions
        (id, account_id, category_id, description, type, amount_cents, date, paid_at, source, import_batch_id, fingerprint, installment_group_id, installment_number, installment_total, is_manual, created_by_id, created_at)
        VALUES (${newId()}, ${l.conta.id}, ${categoryId}, ${l.description}, ${type}, ${l.cents}, ${l.date}, ${l.pago ? l.date : null}, 'import', ${batchId}, ${l.fingerprint}, ${grupo ? grupo.groupId : null}, ${l.parcela?.atual ?? null}, ${l.parcela?.total ?? null}, false, ${params.createdById ?? null}, ${nowIso()})
        ON CONFLICT (account_id, fingerprint) WHERE source = 'import' DO NOTHING
        RETURNING id`;
      if (inserida.length === 0) { skipped++; continue; }
      // Pendente não move saldo até ser marcado pago (o caminho de
      // "marcar pago" já aplica o delta).
      if (l.pago) await applyBalanceDelta(tx, l.conta.id, type === "income" ? l.cents : -l.cents);
      else pendentes++;
      created++;
    }

    // Plano de parcelamento quando o conjunto fecha o total.
    for (const { groupId, linhas } of gruposParcela.values()) {
      const total = linhas[0].parcela!.total;
      if (linhas.length !== total) continue;
      const ordenadas = [...linhas].sort((a, b) => a.parcela!.atual - b.parcela!.atual);
      const totalCents = ordenadas.reduce((soma, l) => soma + l.cents, 0);
      const primeiroMes = ordenadas[0].date.slice(0, 7);
      const categoryId = ordenadas[0].categoryName
        ? await categoryIdByNameTx(tx, householdId, ordenadas[0].categoryName)
        : null;
      await tx`INSERT INTO installment_plans
        (id, household_id, group_id, descricao, modo, installment_cents, total_cents,
         installments_total, first_month, last_month, category_id, account_id, created_by_id)
        VALUES (${newId()}, ${householdId}, ${groupId}, ${ordenadas[0].description}, 'fixed',
                ${ordenadas[0].cents}, ${totalCents}, ${total}, ${primeiroMes}, ${addMonthKey(primeiroMes, total - 1)},
                ${categoryId}, ${ordenadas[0].conta!.id}, ${params.createdById ?? null})`;
    }
    if (created === 0) {
      await tx`DELETE FROM import_batches WHERE id = ${batchId}`;
    } else {
      await tx`UPDATE import_batches SET row_count = ${created} WHERE id = ${batchId}`;
    }
  });

  return { batchId: created > 0 ? batchId : null, created, skipped, transferencias, pagamentosFatura, pendentes };
}

// ---------- helpers compartilhados das fases 2-4 ----------

function chaveMes(month: number, year: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

async function entidadeResumo(entityId: string | null): Promise<Row | null> {
  if (!entityId) return null;
  const [row] = await sql`SELECT id, name, type, color FROM entities WHERE id = ${entityId}`;
  return row || null;
}

// Todas as entidades da casa de uma vez.
//
// As listagens montavam o resumo da entidade linha a linha (um SELECT por meta,
// por conta a pagar, por orcamento). Alem de lento, isso dispara N queries
// CONCORRENTES no mesmo pool via Promise.all - e sob concorrencia o driver
// chegou a estourar o buffer ("offset out of range"), derrubando a rota com 500.
// Uma query so, resolvida em memoria, elimina os dois problemas.
async function mapaEntidades(householdId: string): Promise<Map<string, Row>> {
  const rows = await sql`
    SELECT id, name, type, color FROM entities WHERE household_id = ${householdId}
  `;
  return new Map(rows.map((r) => [r.id as string, r as Row]));
}

function daMapa(mapa: Map<string, Row>, entityId: string | null): Row | null {
  return entityId ? (mapa.get(entityId) ?? null) : null;
}

// ---------- Budgets (orcamento por categoria) ----------

export async function listBudgets(householdId: string, month: number, year: number): Promise<Row[]> {
  const chave = chaveMes(month, year);
  // O gasto de cada orcamento sai de uma agregacao unica por entidade+categoria,
  // em vez de uma query por linha (eram 2 por orcamento, todas concorrentes).
  const [rows, mapa, gastos] = await Promise.all([
    sql`
      SELECT b.*, c.name AS c_name, c.icon AS c_icon
      FROM budgets b
      JOIN categories c ON c.id = b.category_id
      WHERE b.household_id = ${householdId} AND b.month = ${month} AND b.year = ${year}
      ORDER BY c.name ASC
    `,
    mapaEntidades(householdId),
    sql`
      SELECT a.entity_id, t.category_id,
             SUM(CASE WHEN t.type = 'estorno' THEN -t.amount_cents ELSE t.amount_cents END)::bigint AS gasto
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      WHERE a.household_id = ${householdId}
        AND t.type IN ('expense', 'estorno')
        AND substr(t.date, 1, 7) = ${chave}
      GROUP BY a.entity_id, t.category_id
    `,
  ]);

  const gastoPor = new Map(gastos.map((g) => [`${g.entity_id}|${g.category_id}`, Number(g.gasto)]));

  return rows.map((b) => {
    const amount = toReais(b.amount);
    const gasto = toReais(gastoPor.get(`${b.entity_id}|${b.category_id}`) ?? 0);
    return {
      id: b.id,
      entityId: b.entity_id,
      categoryId: b.category_id,
      month: b.month,
      year: b.year,
      amount,
      gasto,
      restante: amount - gasto,
      percentUsado: percentUsado(gasto, amount),
      entity: daMapa(mapa, b.entity_id),
      category: { id: b.category_id, name: b.c_name, icon: b.c_icon },
    };
  });
}

export async function upsertBudget(householdId: string, b: {
  id?: string;
  entityId: string;
  categoryId: string;
  month: number;
  year: number;
  amount: number;
}): Promise<Row> {
  await assertEntityInHousehold(householdId, b.entityId);
  await assertCategoryVisible(householdId, b.categoryId);
  const cents = toCents(b.amount);
  // EDICAO (id veio): o limite MOVE para a divisao/categoria escolhida.
  // Antes era upsert pela chave nova: trocar a categoria criava um segundo
  // limite e o antigo continuava la (duplicado sem avisar).
  if (b.id) {
    const [atual] = await sql`
      SELECT id FROM budgets WHERE id = ${b.id} AND household_id = ${householdId}
    `;
    if (!atual) throw new ApiError("Limite não encontrado", 404);
    const [destino] = await sql`
      SELECT id FROM budgets
      WHERE household_id = ${householdId} AND entity_id = ${b.entityId}
        AND category_id = ${b.categoryId} AND month = ${b.month} AND year = ${b.year}
        AND id <> ${b.id}
    `;
    if (destino) {
      throw new ApiError(
        "Já existe um limite para essa divisão e categoria neste mês. Edite aquele limite ou escolha outra categoria/divisão — nada foi duplicado.",
        409
      );
    }
    await sql`
      UPDATE budgets SET entity_id = ${b.entityId}, category_id = ${b.categoryId},
        month = ${b.month}, year = ${b.year}, amount = ${cents}
      WHERE id = ${b.id} AND household_id = ${householdId}
    `;
    const [row] = await sql`SELECT * FROM budgets WHERE id = ${b.id}`;
    return { ...row, amount: toReais(row.amount) };
  }
  const [existente] = await sql`
    SELECT id FROM budgets WHERE household_id = ${householdId} AND entity_id = ${b.entityId} AND category_id = ${b.categoryId} AND month = ${b.month} AND year = ${b.year}
  `;

  if (existente) {
    await sql`UPDATE budgets SET amount = ${cents} WHERE id = ${existente.id}`;
    const [row] = await sql`SELECT * FROM budgets WHERE id = ${existente.id}`;
    return { ...row, amount: toReais(row.amount) };
  }
  const id = newId();
  await sql`INSERT INTO budgets (id, household_id, entity_id, category_id, month, year, amount, created_at)
    VALUES (${id}, ${householdId}, ${b.entityId}, ${b.categoryId}, ${b.month}, ${b.year}, ${cents}, ${nowIso()})`;
  const [row] = await sql`SELECT * FROM budgets WHERE id = ${id}`;
  return { ...row, amount: toReais(row.amount) };
}

export async function deleteBudget(
  householdId: string,
  id: string,
  userId?: string | null
): Promise<{ exclusaoId: string | null }> {
  const [linha] = await sql`
    SELECT * FROM budgets WHERE id = ${id} AND household_id = ${householdId}
  `;
  if (!linha) return { exclusaoId: null };
  let exclusaoId: string | null = null;
  await inTransaction(async (tx) => {
    exclusaoId = await gravarRetrato(tx, householdId, userId, "orcamento", {
      tabelas: { budgets: [linha] },
      saldos: [],
    });
    await tx`DELETE FROM budgets WHERE id = ${id} AND household_id = ${householdId}`;
  });
  return { exclusaoId };
}

// Limpa dados financeiros de uma casa preservando usuarios, entidades e
// categorias globais. Usado para zerar o app sem quebrar o cadastro do casal.
export async function clearHouseholdFinancialRecords(householdId: string): Promise<Row> {
  const counts: Row = {};
  await inTransaction(async (tx) => {
    counts.transactions = (await tx`
      DELETE FROM transactions
      WHERE account_id IN (SELECT id FROM accounts WHERE household_id = ${householdId})
      RETURNING id
    `).length;
    counts.importBatches = (await tx`
      DELETE FROM import_batches WHERE household_id = ${householdId} RETURNING id
    `).length;
    counts.bills = (await tx`DELETE FROM bills WHERE household_id = ${householdId} RETURNING id`).length;
    counts.goals = (await tx`DELETE FROM goals WHERE household_id = ${householdId} RETURNING id`).length;
    counts.budgets = (await tx`DELETE FROM budgets WHERE household_id = ${householdId} RETURNING id`).length;
    counts.rules = (await tx`
      DELETE FROM categorization_rules WHERE household_id = ${householdId} RETURNING id
    `).length;
    counts.assets = (await tx`DELETE FROM assets WHERE household_id = ${householdId} RETURNING id`).length;
    counts.accounts = (await tx`DELETE FROM accounts WHERE household_id = ${householdId} RETURNING id`).length;
  });
  return counts;
}

// ---------- Goals (metas de economia) ----------

async function shapeGoal(row: Row, mapa?: Map<string, Row>): Promise<Row> {
  const alvoCents = Number(row.target_amount);
  const atualCents = Number(row.current_amount);
  const mensalCents = Number(row.monthly_amount ?? 0);
  return {
    id: row.id,
    entityId: row.entity_id,
    name: row.name,
    targetAmount: toReais(alvoCents),
    currentAmount: toReais(atualCents),
    monthlyAmount: toReais(mensalCents),
    targetDate: row.target_date,
    percent: goalPercent(atualCents, alvoCents),
    restante: toReais(Math.max(0, alvoCents - atualCents)),
    concluida: atualCents >= alvoCents,
    entity: mapa ? daMapa(mapa, row.entity_id) : await entidadeResumo(row.entity_id),
  };
}

export async function listGoals(householdId: string): Promise<Row[]> {
  const [rows, mapa] = await Promise.all([
    sql`SELECT * FROM goals WHERE household_id = ${householdId} ORDER BY created_at ASC`,
    mapaEntidades(householdId),
  ]);
  return Promise.all(rows.map((r) => shapeGoal(r, mapa)));
}

export async function createGoal(householdId: string, g: {
  entityId: string;
  name: string;
  targetAmount: number;
  currentAmount?: number;
  monthlyAmount?: number;
  targetDate?: string | null;
}): Promise<Row> {
  await assertEntityInHousehold(householdId, g.entityId);
  // BUG-07: prazo no passado nao cria meta (a tela tambem avisa antes).
  if (!prazoDeMetaValido(g.targetDate, dataDeHojeSP())) {
    throw new ApiError("O prazo da meta precisa ser uma data futura.", 400, "VALIDACAO");
  }
  const id = newId();
  const inicial = toCents(g.currentAmount ?? 0);
  await inTransaction(async (tx) => {
    await tx`INSERT INTO goals (id, household_id, entity_id, name, target_amount, current_amount, monthly_amount, target_date, created_at)
      VALUES (${id}, ${householdId}, ${g.entityId}, ${g.name}, ${toCents(g.targetAmount)}, ${inicial}, ${toCents(g.monthlyAmount ?? 0)}, ${g.targetDate ?? null}, ${nowIso()})`;
    // O "ja guardado" do formulario precisa virar APORTE, senao a meta nasce
    // com current_amount preenchido e ZERO em v_goal_progress - que e' de onde
    // as telas leem o progresso. O usuario digitava 5.000 e via R$ 0,00 / 0%.
    if (inicial !== 0) {
      await tx`INSERT INTO goal_contributions (id, goal_id, household_id, amount_cents, date, note)
        VALUES (${newId()}, ${id}, ${householdId}, ${inicial}, ${dataDeHojeSP()}, 'Saldo informado na criação da meta')`;
    }
  });
  const [row] = await sql`SELECT * FROM goals WHERE id = ${id}`;
  return shapeGoal(row);
}

export async function updateGoal(householdId: string, id: string, patch: Row): Promise<Row> {
  const [cur] = await sql`SELECT * FROM goals WHERE id = ${id} AND household_id = ${householdId}`;
  if (!cur) throw new ApiError("Meta não encontrada", 404);
  // Trocar a divisao salva de verdade (antes o campo nem chegava aqui).
  const entityId = patch.entityId ?? cur.entity_id;
  if (entityId !== cur.entity_id) await assertEntityInHousehold(householdId, entityId);
  // deposito/currentAmount chegam em reais; tudo em centavos internamente.
  const patchCents = {
    deposito: patch.deposito === undefined ? undefined : toCents(patch.deposito),
    currentAmount: patch.currentAmount === undefined ? undefined : toCents(patch.currentAmount),
  };
  await inTransaction(async (tx) => {
    const [atual] = await tx`
      SELECT * FROM goals WHERE id = ${id} AND household_id = ${householdId} FOR UPDATE
    `;
    if (!atual) throw new ApiError("Meta não encontrada", 404);
    // "Ja guardado" editado vira AJUSTE datado nos aportes (delta), nunca
    // sobrescreve o historico: current_amount continua = soma dos aportes
    // e a tela de progresso (v_goal_progress) enxerga o valor novo.
    const [soma] = await tx`
      SELECT COALESCE(SUM(amount_cents), 0)::bigint AS total
      FROM goal_contributions WHERE goal_id = ${id}
    `;
    const guardadoCents = Number(soma.total);
    const desejadoCents = nextGoalAmount(guardadoCents, patchCents);
    const delta = desejadoCents - guardadoCents;
    if (delta !== 0) {
      await tx`INSERT INTO goal_contributions (id, goal_id, household_id, amount_cents, date, note)
        VALUES (${newId()}, ${id}, ${householdId}, ${delta}, ${dataDeHojeSP()}, 'Ajuste do já guardado na edição da meta')`;
    }
    await tx`UPDATE goals SET entity_id = ${entityId},
      name = ${patch.name ?? atual.name},
      target_amount = ${patch.targetAmount === undefined ? Number(atual.target_amount) : toCents(patch.targetAmount)},
      monthly_amount = ${patch.monthlyAmount === undefined ? Number(atual.monthly_amount ?? 0) : toCents(patch.monthlyAmount)},
      target_date = ${patch.targetDate === undefined ? atual.target_date : patch.targetDate}
      WHERE id = ${id} AND household_id = ${householdId}`;
    await ressincronizarMeta(tx, id);
  });
  const [row] = await sql`SELECT * FROM goals WHERE id = ${id}`;
  return shapeGoal(row);
}

export async function deleteGoal(
  householdId: string,
  id: string,
  userId?: string | null
): Promise<{ exclusaoId: string | null }> {
  const [linha] = await sql`
    SELECT * FROM goals WHERE id = ${id} AND household_id = ${householdId}
  `;
  if (!linha) return { exclusaoId: null };
  const aportes = await sql`
    SELECT * FROM goal_contributions WHERE goal_id = ${id} AND household_id = ${householdId}
  `;
  let exclusaoId: string | null = null;
  await inTransaction(async (tx) => {
    exclusaoId = await gravarRetrato(tx, householdId, userId, "meta", {
      tabelas: { goals: [linha], goal_contributions: aportes },
      saldos: [],
      metaId: id,
    });
    await tx`DELETE FROM goals WHERE id = ${id} AND household_id = ${householdId}`;
  });
  return { exclusaoId };
}

// ---------- Bens do patrimonio (assets) ----------

// Apartamento, carro e afins: valor atual entra como ativo e o saldo
// devedor do financiamento como passivo (calculatePatrimony). A
// parcela mensal continua despesa do mes (bill/lancamento) - nao
// entra de novo no patrimonio, senao a divida contaria duas vezes.

function shapeAsset(row: Row, mapa?: Map<string, Row>): Row {
  const valorCents = Number(row.value_cents);
  const dividaCents = row.debt_cents == null ? null : Number(row.debt_cents);
  return {
    id: row.id,
    entityId: row.entity_id,
    name: row.name,
    kind: row.kind,
    value: toReais(valorCents),
    // null = bem quitado (a tela mostra "sem dívida", nao R$ 0,00).
    debt: dividaCents == null ? null : toReais(dividaCents),
    // Quanto do bem ja e' da casa: valor - o que falta pagar.
    equity: toReais(valorCents - (dividaCents ?? 0)),
    entity: mapa ? daMapa(mapa, row.entity_id) : null,
  };
}

export async function listAssets(householdId: string): Promise<Row[]> {
  const [rows, mapa] = await Promise.all([
    sql`SELECT * FROM assets WHERE household_id = ${householdId} ORDER BY created_at ASC`,
    mapaEntidades(householdId),
  ]);
  return rows.map((r) => shapeAsset(r, mapa));
}

export async function createAsset(householdId: string, a: {
  entityId: string;
  name: string;
  kind: string;
  value: number;
  debt?: number | null;
}): Promise<Row> {
  await assertEntityInHousehold(householdId, a.entityId);
  const id = newId();
  const agora = nowIso();
  await sql`INSERT INTO assets (id, household_id, entity_id, name, kind, value_cents, debt_cents, created_at, updated_at)
    VALUES (${id}, ${householdId}, ${a.entityId}, ${a.name}, ${a.kind}, ${toCents(a.value)},
            ${a.debt == null ? null : toCents(a.debt)}, ${agora}, ${agora})`;
  const [row] = await sql`SELECT * FROM assets WHERE id = ${id}`;
  const mapa = await mapaEntidades(householdId);
  return shapeAsset(row, mapa);
}

export async function updateAsset(householdId: string, id: string, patch: Row): Promise<Row> {
  const [cur] = await sql`SELECT * FROM assets WHERE id = ${id} AND household_id = ${householdId}`;
  if (!cur) throw new ApiError("Bem não encontrado", 404);
  const entityId = patch.entityId ?? cur.entity_id;
  if (entityId !== cur.entity_id) await assertEntityInHousehold(householdId, entityId);
  await sql`UPDATE assets SET entity_id = ${entityId},
      name = ${patch.name ?? cur.name},
      kind = ${patch.kind ?? cur.kind},
      value_cents = ${patch.value === undefined ? Number(cur.value_cents) : toCents(patch.value)},
      debt_cents = ${patch.debt === undefined ? cur.debt_cents : patch.debt === null ? null : toCents(patch.debt)},
      updated_at = ${nowIso()}
    WHERE id = ${id} AND household_id = ${householdId}`;
  const [row] = await sql`SELECT * FROM assets WHERE id = ${id}`;
  const mapa = await mapaEntidades(householdId);
  return shapeAsset(row, mapa);
}

export async function deleteAsset(
  householdId: string,
  id: string,
  userId?: string | null
): Promise<{ exclusaoId: string | null }> {
  const [linha] = await sql`
    SELECT * FROM assets WHERE id = ${id} AND household_id = ${householdId}
  `;
  if (!linha) return { exclusaoId: null };
  let exclusaoId: string | null = null;
  await inTransaction(async (tx) => {
    exclusaoId = await gravarRetrato(tx, householdId, userId, "bem", {
      tabelas: { assets: [linha] },
      saldos: [],
    });
    await tx`DELETE FROM assets WHERE id = ${id} AND household_id = ${householdId}`;
  });
  return { exclusaoId };
}

// ---------- Aportes de meta (goal_contributions) ----------

// Progresso vem da view: total aportado, aporte do mes corrente e o que falta.
// Somar isso no cliente daria numero diferente por tela.
export async function listGoalProgress(householdId: string): Promise<Row[]> {
  const rows = await sql`
    SELECT * FROM v_goal_progress WHERE household_id = ${householdId} ORDER BY name ASC
  `;
  return rows.map((r) => ({
    goalId: r.goal_id,
    entityId: r.entity_id,
    ownerId: r.owner_id,
    name: r.name,
    targetAmount: toReais(Number(r.target_cents)),
    plannedMonthly: toReais(Number(r.planned_monthly_cents)),
    contributedTotal: toReais(Number(r.contributed_total_cents)),
    contributedThisMonth: toReais(Number(r.contributed_this_month_cents)),
    restante: toReais(Number(r.remaining_cents)),
    percent: goalPercent(Number(r.contributed_total_cents), Number(r.target_cents)),
    concluida: Number(r.contributed_total_cents) >= Number(r.target_cents),
    targetDate: r.target_date,
    lastContributionDate: r.last_contribution_date,
  }));
}

export async function listGoalContributions(householdId: string, goalId: string): Promise<Row[]> {
  const rows = await sql`
    SELECT * FROM goal_contributions
    WHERE household_id = ${householdId} AND goal_id = ${goalId}
    ORDER BY date DESC, created_at DESC
  `;
  return rows.map((r) => ({
    id: r.id,
    goalId: r.goal_id,
    amount: toReais(Number(r.amount_cents)),
    date: r.date,
    note: r.note,
    transactionId: r.transaction_id,
  }));
}

// goals.current_amount e' ESPELHO da soma dos aportes, nunca um contador
// proprio. Incrementar com GREATEST(0, atual + delta) parecia inofensivo, mas
// dessincroniza: uma retirada maior que o saldo era clampada em 0 enquanto
// v_goal_progress (que soma a tabela) ficava negativa, e apagar o aporte depois
// devolvia o valor clampado. Recalcular da fonte mantem a invariante
// current_amount == SUM(goal_contributions) em qualquer ordem de operacao.
async function ressincronizarMeta(tx: postgres.TransactionSql, goalId: string) {
  await tx`
    UPDATE goals SET current_amount = COALESCE((
      SELECT SUM(amount_cents) FROM goal_contributions WHERE goal_id = ${goalId}
    ), 0)
    WHERE id = ${goalId}
  `;
}

export async function createGoalContribution(householdId: string, c: {
  goalId: string;
  amount: number; // reais; negativo = retirada/correcao
  date: string;
  note?: string | null;
  createdById?: string | null;
}): Promise<Row> {
  const cents = toCents(c.amount);
  if (cents === 0) throw new ApiError("Informe um valor diferente de zero.");

  const id = newId();
  await inTransaction(async (tx) => {
    const [goal] = await tx`
      SELECT id FROM goals WHERE id = ${c.goalId} AND household_id = ${householdId} FOR UPDATE
    `;
    if (!goal) throw new ApiError("Meta não encontrada", 404);
    // Tirar nao passa do guardado: sem esta trava a meta ficava negativa
    // na view de progresso enquanto a tela mostrava zero.
    if (cents < 0) {
      const [soma] = await tx`
        SELECT COALESCE(SUM(amount_cents), 0)::bigint AS total
        FROM goal_contributions WHERE goal_id = ${c.goalId}
      `;
      const guardadoCents = Number(soma.total);
      if (-cents > guardadoCents) {
        throw new ApiError(
          `Você só tem ${currency.format(guardadoCents / 100)} guardado nesta meta — não dá para tirar ${currency.format(-cents / 100)}. Tire no máximo o que está guardado.`,
          400
        );
      }
    }
    await tx`INSERT INTO goal_contributions
      (id, goal_id, household_id, amount_cents, date, note, created_by_id)
      VALUES (${id}, ${c.goalId}, ${householdId}, ${cents}, ${toDateOnly(c.date)}, ${c.note ?? null}, ${c.createdById ?? null})`;
    await ressincronizarMeta(tx, c.goalId);
  });

  const [row] = await sql`SELECT * FROM goal_contributions WHERE id = ${id}`;
  return {
    id: row.id,
    goalId: row.goal_id,
    amount: toReais(Number(row.amount_cents)),
    date: row.date,
    note: row.note,
  };
}

// Ingredientes das projecoes (NOVO-09): lancamentos sem fixa ja'
// agrupados pelo MES DO COMPROMISSO (projecao.ts - cartao cai no mes
// do vencimento da fatura, igual a tela A pagar) e os moldes de fixa
// com a conta de destino, para a fixa de cartao tambem cair pela
// fatura. A janela de leitura comeca 2 meses antes do mes base
// porque compra/fixa de cartao datada antes pode vencer dentro da
// janela; quem corta no mes certo e' o agrupamento.
async function ingredientesProjecao(
  householdId: string,
  mesBase: string,
  n: number
): Promise<{
  porMes: Map<string, number>;
  fixasPorMes: Map<string, { despesaCents: number; receitaCents: number }>;
}> {
  const desde = addMonthKey(mesBase, -2);
  const ultimo = addMonthKey(mesBase, n);
  const [lancamentos, bills] = await Promise.all([
    sql`
      SELECT t.date,
             CASE WHEN t.type = 'estorno' THEN -t.amount_cents ELSE t.amount_cents END AS cents,
             a.type AS conta_tipo, a.closing_day, a.due_day
      FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE a.household_id = ${householdId} AND t.type IN ('expense', 'estorno')
        AND t.bill_id IS NULL
        AND substr(t.date, 1, 7) > ${desde} AND substr(t.date, 1, 7) <= ${ultimo}
    `,
    sql`
      SELECT b.amount, b.tipo, b.inicio, b.fim, b.gerar_a_partir_de, b.due_day,
             a.type AS conta_tipo, a.closing_day, a.due_day AS cartao_due_day
      FROM bills b LEFT JOIN accounts a ON a.id = b.account_id
      WHERE b.household_id = ${householdId} AND b.ativa = true
    `,
  ]);
  const cfgDe = (tipo: unknown, fechamento: unknown, vencimento: unknown): ConfigCartao | null =>
    tipo === "CARTAO" && fechamento != null && vencimento != null
      ? { limiteCents: null, diaFechamento: Number(fechamento), diaVencimento: Number(vencimento) }
      : null;

  const porMes = agruparProjecaoPorMes(
    lancamentos.map((r) => ({
      data: String(r.date).slice(0, 10),
      cents: Number(r.cents),
      cartao: cfgDe(r.conta_tipo, r.closing_day, r.due_day),
    })),
    mesBase,
    n
  );

  // Fixas por mes ALVO: a fixa vale no mes de ORIGEM (inicio/fim/
  // gerar a partir de), mas a de cartao so' e' paga no mes da fatura
  // da ocorrencia - por isso varre as origens da janela (comecando
  // um mes antes: a ocorrencia do mes base pode vencer no seguinte).
  const fixasPorMes = new Map<string, { despesaCents: number; receitaCents: number }>();
  const valeNaOrigem = (b: Row, m: string) =>
    (!b.inicio || b.inicio <= m) &&
    (!b.fim || b.fim >= m) &&
    (!b.gerar_a_partir_de || b.gerar_a_partir_de <= m);
  for (let i = -1; i <= n; i++) {
    const origem = addMonthKey(mesBase, i);
    for (const b of bills) {
      if (!valeNaOrigem(b, origem)) continue;
      const alvo = mesDaFixaNoMes(
        origem,
        Number(b.due_day) || 1,
        cfgDe(b.conta_tipo, b.closing_day, b.cartao_due_day)
      );
      if (alvo <= mesBase || alvo > ultimo) continue;
      const balde = fixasPorMes.get(alvo) ?? { despesaCents: 0, receitaCents: 0 };
      if (b.tipo === "receita") balde.receitaCents += Math.abs(Number(b.amount));
      else balde.despesaCents += Math.abs(Number(b.amount));
      fixasPorMes.set(alvo, balde);
    }
  }
  return { porMes, fixasPorMes };
}

// Projecao dos meses FUTUROS: so o que ja e' compromisso assumido.
//
// Nao ha chute de receita aqui. Projetar entrada exigiria supor que o salario se
// repete, e uma linha inventada num grafico de dinheiro e' pior que uma linha
// ausente. As parcelas ja existem como lancamentos com data futura (o
// parcelamento gera as N linhas de uma vez); as contas fixas recorrentes nao
// sao lancamento, entao sao somadas mes a mes.
export async function projecaoMeses(
  householdId: string,
  mesBase: string,
  quantos = 6
): Promise<Row[]> {
  const n = Math.min(Math.max(quantos, 0), 24);
  if (n === 0) return [];

  const { porMes, fixasPorMes } = await ingredientesProjecao(householdId, mesBase, n);

  const serie: Row[] = [];
  for (let i = 1; i <= n; i++) {
    const m = addMonthKey(mesBase, i);
    const fixasCents = fixasPorMes.get(m)?.despesaCents ?? 0;
    // Receita conhecida: so a recorrente cadastrada e ativa no mes.
    // A projecao continua sem chutar receita nao cadastrada.
    const receitasCents = fixasPorMes.get(m)?.receitaCents ?? 0;
    const saidas = (porMes.get(m) ?? 0) + fixasCents;
    serie.push({
      month: m,
      receitas: toReais(receitasCents),
      receitasFixas: toReais(receitasCents),
      despesas: toReais(saidas),
      // BUG-01: mesma funcao do liquido da projecao de A pagar.
      liquido: toReais(liquidoProjecaoCents(receitasCents, fixasCents, porMes.get(m) ?? 0)),
      projetado: true,
    });
  }
  return serie;
}

// ---------- Contas a pagar ----------

// Materializa as contas fixas do mes como lancamento.
//
// A recorrencia (bills) e' o MOLDE; o lancamento e' o FATO. Sem gerar a linha,
// "paguei o aluguel de agosto" nao existiria como fato - so um last_paid_at que
// guardava um pagamento e esquecia o historico.
//
// IDEMPOTENTE: o indice unico (bill_id, mes) segura a segunda tentativa, entao
// abrir o mesmo mes duas vezes nao duplica nada. E' por isso que da para chamar
// isto na leitura da tela sem medo.
export async function gerarContasFixasDoMes(
  householdId: string,
  month: string
): Promise<{ criadas: number; semConta: string[] }> {
  // UM statement so (era: D0 + bills + 1 transacao por fixa, cada uma
  // BEGIN+INSERT+COMMIT disputando o pool - com 15 fixas, ~47 idas ao
  // banco segurando o hero do Inicio em toda abertura). Insert em
  // lote + debito de cartao agregado sao atomicos por construcao:
  // ou nasce tudo, ou nada; ON CONFLICT mantem a idempotencia.
  //
  // D0: mes anterior ao inicio do controle nunca gera ocorrencia -
  // passado nao nasce pendente no presente (filtro no CTE casa).
  // A conta de destino define DE QUEM e' a despesa (dono via
  // transactions -> accounts -> entities.owner_id): fallback e a
  // primeira conta DA MESMA DIVISAO da fixa; so sem nenhuma e que cai
  // na primeira conta da casa. Fixa sem destino nao vira lancamento e
  // o nome volta em semConta para a tela avisar (nunca em silencio).
  // Magnitude pelo tipo (abs): salario receita positivo mesmo se o
  // molde legado guardou negativo; o sinal mora no tipo.
  // Fixa de despesa em cartao debita o saldo do cartao NA GERACAO
  // (paid_at vazio; quem paga e a fatura) - inclusive quando o cartao
  // veio pelo fallback (antes conta_tipo so olhava account_id e o
  // debito se perdia nesse caminho). Conta nao-manual (Pluggy) nao
  // recebe delta, igual ao applyBalanceDelta.
  const [ano, mes] = month.split("-").map(Number);
  const agora = nowIso();
  const [row] = await sql`
    WITH casa AS (
      SELECT inicio_controle FROM households WHERE id = ${householdId}
    ),
    elegiveis AS (
      SELECT b.id, b.name, b.amount, b.due_day, b.tipo, b.category_id,
             b.consumir_limite,
             coalesce(
               b.account_id,
               (SELECT a.id FROM accounts a
                 WHERE a.household_id = ${householdId} AND a.archived = false
                   AND a.entity_id = b.entity_id
                 ORDER BY a.created_at ASC LIMIT 1),
               (SELECT a.id FROM accounts a
                 WHERE a.household_id = ${householdId} AND a.archived = false
                 ORDER BY a.created_at ASC LIMIT 1)
             ) AS conta_destino
      FROM bills b, casa
      WHERE b.household_id = ${householdId}
        AND b.ativa = true
        AND (b.inicio IS NULL OR b.inicio <= ${month})
        AND (b.fim IS NULL OR b.fim >= ${month})
        AND (b.gerar_a_partir_de IS NULL OR b.gerar_a_partir_de <= ${month})
        AND (casa.inicio_controle IS NULL OR ${month} >= casa.inicio_controle)
    ),
    criadas AS (
      INSERT INTO transactions
        (id, account_id, category_id, description, type, amount_cents, date, due_date,
         source, bill_id, occurrence_month, is_manual, created_at, consumir_limite)
      SELECT gen_random_uuid()::text, e.conta_destino, e.category_id, e.name,
             CASE WHEN e.tipo = 'receita' THEN 'income' ELSE 'expense' END,
             abs(e.amount),
             to_char(
               make_date(${ano}, ${mes}, 1)
               + (least(greatest(coalesce(e.due_day, 1), 1),
                        extract(day FROM make_date(${ano}, ${mes}, 1)
                                + interval '1 month - 1 day')::int) - 1)
                 * interval '1 day',
               'YYYY-MM-DD'),
             to_char(
               make_date(${ano}, ${mes}, 1)
               + (least(greatest(coalesce(e.due_day, 1), 1),
                        extract(day FROM make_date(${ano}, ${mes}, 1)
                                + interval '1 month - 1 day')::int) - 1)
                 * interval '1 day',
               'YYYY-MM-DD'),
             'recurring', e.id, ${month}, true, ${agora},
             coalesce(e.consumir_limite, true)
      FROM elegiveis e
      WHERE e.conta_destino IS NOT NULL
        -- Dedup por competencia, nao so pelo indice unico: ocorrencia
        -- importada antecipada (Meli+ de dezembro datada 28/11, paga)
        -- ja e' a ocorrencia do mes - gerar outra somava +9,90 nas
        -- despesas e chamava a fixa paga de vencida no sino. O
        -- fingerprint importado carrega a competencia no sufixo
        -- (mc-lanc-...|2026-12) mesmo quando occurrence_month ainda
        -- nao foi reconciliado na linha antiga.
        AND NOT EXISTS (
          SELECT 1 FROM transactions t
          WHERE t.bill_id = e.id
            AND (coalesce(t.occurrence_month, substr(t.date, 1, 7)) = ${month}
                 OR t.fingerprint LIKE '%|' || ${month})
        )
      ON CONFLICT DO NOTHING
      RETURNING account_id, amount_cents, type
    ),
    debito_cartao AS (
      SELECT account_id, sum(amount_cents)::bigint AS cents
      FROM criadas WHERE type = 'expense'
      GROUP BY account_id
    ),
    saldo AS (
      UPDATE accounts a
      SET balance = a.balance - d.cents, updated_at = ${agora}
      FROM debito_cartao d
      WHERE a.id = d.account_id AND a.type = 'CARTAO' AND a.is_manual = true
      RETURNING a.id
    )
    SELECT
      (SELECT count(*)::int FROM criadas) AS criadas,
      (SELECT coalesce(array_agg(name ORDER BY name), '{}'::text[])
         FROM elegiveis WHERE conta_destino IS NULL) AS sem_conta,
      (SELECT count(*)::int FROM saldo) AS saldos_ajustados
  `;
  return {
    criadas: Number(row?.criadas ?? 0),
    semConta: (row?.sem_conta as string[] | null) ?? [],
  };
}

export type FiltroContas = {
  status?: string | null;
  categoriaId?: string | null;
  donoId?: string | null;
};

// SO LE. A materializacao das contas fixas e' explicita
// (gerarContasFixasDoMes), chamada pela rota de geracao - ler uma tela nao pode
// criar dado como efeito colateral.
export async function contasAPagarDoMes(
  householdId: string,
  month: string,
  filtros: FiltroContas = {}
): Promise<Row> {
  const hoje = dataDeHojeSP();
  const brutas = await sql`
    SELECT * FROM v_contas_a_pagar
    -- Filtra por VENCIMENTO, nao por competencia. A pergunta desta tela e' "o
    -- que eu tenho que PAGAR neste mes". Hoje os dois campos sao iguais em quase
    -- tudo, mas existem justamente para poder divergir: a fatura de agosto vence
    -- em 10/09. Filtrando por competencia, ela sumiria de setembro - o mes em que
    -- o dinheiro sai de verdade.
    WHERE household_id = ${householdId} AND substr(vencimento, 1, 7) = ${month}
    ORDER BY vencimento ASC, descricao ASC
  `;

  // O status vem de contasAPagar.ts, testado - nao do banco. Duas derivacoes
  // para a mesma resposta divergiriam sem ninguem notar.
  const linhas: Row[] = brutas.map((l) => ({
    ...l,
    status: statusDaConta(l.vencimento, l.paid_at, hoje),
  }));

  // Cartao com fatura configurada entra como FATURA (um item por fatura),
  // nao compra a compra: quem paga a fatura paga o total dela, e listar
  // as compras soltas dobraria o "a pagar" do mes. Cartao sem
  // fechamento/vencimento cadastrados continua no comportamento antigo.
  const faturasDoMes = await faturasAPagarDoMes(householdId, month);
  // Regua 1.3-8: compra de cartao CONFIGURADO nunca aparece solta no
  // A pagar, em nenhum mes - quem vence e' a fatura, uma vez so, no
  // mes do vencimento. (Antes so excluia cartoes com fatura vencendo
  // no mes consultado; a compra vazava como "atrasado" nos outros.)
  const cartoesConfigurados = await sql`
    SELECT id FROM accounts
    WHERE household_id = ${householdId} AND type = 'CARTAO'
  `;
  const contasComFatura = new Set([
    ...faturasDoMes.map((f) => f.accountId as string),
    ...cartoesConfigurados.map((c) => c.id as string),
  ]);
  const linhasSemCartao = linhas.filter((l) => !contasComFatura.has(l.account_id));

  const itensBase = linhasSemCartao
    .filter((l) => (filtros.status ? l.status === filtros.status : true))
    .filter((l) => (filtros.categoriaId ? l.category_id === filtros.categoriaId : true))
    .filter((l) =>
      filtros.donoId
        ? filtros.donoId === "compartilhado"
          ? l.owner_id === null
          : l.owner_id === filtros.donoId
        : true
    )
    .map((l) => ({
      id: l.id,
      descricao: l.descricao,
      valor: toReais(Number(l.amount_cents)),
      vencimento: l.vencimento,
      pagoEm: l.paid_at,
      status: l.status as "pago" | "atrasado" | "em_aberto",
      origem: l.origem as "recorrente" | "emprestimo" | "parcela" | "avulsa",
      categoria: l.categoria,
      categoriaIcone: l.categoria_icone,
      categoriaId: l.category_id,
      conta: l.conta,
      dono: l.dono,
      donoId: l.owner_id,
      parcela: l.installment_number,
      parcelaTotal: l.installment_total,
      groupId: l.installment_group_id,
      billId: l.bill_id,
      fatura: null as null | { accountId: string; mesFatura: string; total: number; pago: number; restante: number },
    }));

  const itensFatura = faturasDoMes
    .filter((f) => (filtros.status ? f.status === filtros.status : true))
    .filter((f) => (filtros.categoriaId ? false : true))
    .filter((f) =>
      filtros.donoId
        ? filtros.donoId === "compartilhado"
          ? f.donoId === null
          : f.donoId === filtros.donoId
        : true
    )
    .map((f) => ({
      id: f.id,
      descricao: f.descricao,
      valor: f.total,
      vencimento: f.vencimento,
      pagoEm: f.pagoEm,
      status: f.status,
      origem: "fatura" as const,
      categoria: null,
      categoriaIcone: null,
      categoriaId: null,
      conta: f.conta,
      dono: f.dono,
      donoId: f.donoId,
      parcela: null,
      parcelaTotal: null,
      groupId: null,
      billId: null,
      fatura: {
        accountId: f.accountId,
        mesFatura: f.mesFatura,
        total: f.total,
        pago: f.pago,
        restante: f.restante,
      },
    }));

  const itens = [...itensBase, ...itensFatura].sort((a, b) =>
    a.vencimento === b.vencimento
      ? a.descricao.localeCompare(b.descricao)
      : a.vencimento.localeCompare(b.vencimento)
  );

  // Os totais sao do MES INTEIRO, nao do filtro: quem filtra por "atrasado"
  // ainda precisa saber quanto e' o mes todo, senao o resumo mente.
  // Fatura parcial conta o pago em "pago" e o restante em aberto/atrasado.
  const todas = linhasSemCartao;
  const soma = (f: (l: Row) => boolean) =>
    toReais(todas.filter(f).reduce((s, l) => s + Number(l.amount_cents), 0));
  const faturaTotal = faturasDoMes.reduce((s, f) => s + f.total, 0);
  const faturaPago = faturasDoMes.reduce((s, f) => s + f.pago, 0);
  const faturaEmAberto = faturasDoMes
    .filter((f) => f.status === "em_aberto")
    .reduce((s, f) => s + f.restante, 0);
  const faturaAtrasado = faturasDoMes
    .filter((f) => f.status === "atrasado")
    .reduce((s, f) => s + f.restante, 0);

  // Receitas recorrentes do mes (F4b): nascem pendentes ("a receber")
  // e creditam ao marcar recebida. Nao entram nos totais de A pagar -
  // sao a outra margem do mes.
  const receitasBrutas = await sql`
    SELECT t.id, t.description, t.amount_cents, coalesce(t.due_date, t.date) AS vencimento,
           t.paid_at, t.bill_id, a.name AS conta, c.name AS categoria
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    LEFT JOIN categories c ON c.id = t.category_id
    JOIN households h ON h.id = a.household_id
    WHERE a.household_id = ${householdId} AND t.type = 'income'
      AND t.bill_id IS NOT NULL
      AND (h.inicio_controle IS NULL OR ${month} >= h.inicio_controle)
      AND substr(coalesce(t.due_date, t.date), 1, 7) = ${month}
    ORDER BY vencimento ASC, t.description ASC
  `;
  const receitas = receitasBrutas.map((r) => ({
    id: r.id,
    descricao: r.description,
    valor: toReais(Number(r.amount_cents)),
    vencimento: r.vencimento,
    recebidoEm: r.paid_at,
    status: r.paid_at ? "recebida" : r.vencimento < hoje ? "atrasada" : "a_receber",
    conta: r.conta,
    categoria: r.categoria,
    billId: r.bill_id,
  }));

  return {
    month,
    itens,
    receitas,
    resumoReceitas: {
      total: toReais(receitasBrutas.reduce((sum, r) => sum + Number(r.amount_cents), 0)),
      recebido: toReais(
        receitasBrutas.filter((r) => r.paid_at).reduce((sum, r) => sum + Number(r.amount_cents), 0)
      ),
      aReceber: toReais(
        receitasBrutas.filter((r) => !r.paid_at).reduce((sum, r) => sum + Number(r.amount_cents), 0)
      ),
    },
    resumo: {
      total: soma(() => true) + faturaTotal,
      pago: soma((l) => l.status === "pago") + faturaPago,
      emAberto: soma((l) => l.status === "em_aberto") + faturaEmAberto,
      atrasado: soma((l) => l.status === "atrasado") + faturaAtrasado,
      quantidade: todas.length + faturasDoMes.length,
    },
  };
}

// Receitas fixas (salario etc.) para o sininho: ocorrencias ainda nao
// recebidas, atrasadas ou recebendo nos proximos 7 dias - secao separada
// dos vencimentos a pagar. Materializa mes atual + seguinte (idempotente,
// igual ao Inicio/A pagar) para o salario do comeco do mes que vem ja
// aparecer na virada; atrasada do mes passado continua chamando. Pre-D0
// nunca alerta. Marcar "Recebi" e' o marcarPagamento da ocorrencia, que
// credita a conta - nao e' o last_paid_at do molde.
export async function receitasFixasParaSino(householdId: string): Promise<Row[]> {
  const hoje = dataDeHojeSP();
  const mes = hoje.slice(0, 7);
  await Promise.all([
    gerarContasFixasDoMes(householdId, mes),
    gerarContasFixasDoMes(householdId, addMonthKey(mes, 1)),
  ]);
  const limite = somarDias(hoje, 7);
  const desdeMes = addMonthKey(mes, -1);
  const rows = await sql`
    SELECT t.id, t.description, t.amount_cents,
           coalesce(t.due_date, t.date) AS vencimento,
           t.bill_id, a.name AS conta, c.name AS categoria
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    LEFT JOIN categories c ON c.id = t.category_id
    JOIN households h ON h.id = a.household_id
    WHERE a.household_id = ${householdId} AND t.type = 'income'
      AND t.bill_id IS NOT NULL AND t.paid_at IS NULL
      AND (h.inicio_controle IS NULL
           OR substr(coalesce(t.due_date, t.date), 1, 7) >= h.inicio_controle)
      AND substr(coalesce(t.due_date, t.date), 1, 7) >= ${desdeMes}
      AND coalesce(t.due_date, t.date) <= ${limite}
    ORDER BY vencimento ASC, t.description ASC
  `;
  return rows.map((r) => ({
    id: r.id,
    descricao: r.description,
    valor: toReais(Math.abs(Number(r.amount_cents))),
    vencimento: r.vencimento,
    status: r.vencimento < hoje ? "atrasada" : "a_receber",
    conta: r.conta,
    categoria: r.categoria,
    billId: r.bill_id,
  }));
}

// Parcelas nao pagas de CONTA para o sino (BUG-03): a MESMA populacao do
// card Pendentes do Inicio (transacoes parceladas nao pagas, vencidas
// desde o inicio do controle ou vencendo em ate 7 dias). Parcela de
// CARTAO nao entra: ela alerta pela fatura. Sem isto, o sino dizia
// "nada a pagar" com parcela de emprestimo vencendo hoje.
export async function parcelasParaSino(householdId: string): Promise<Row[]> {
  const hoje = dataDeHojeSP();
  const limite = somarDias(hoje, 7);
  const rows = await sql`
    SELECT t.id, t.description, t.amount_cents,
           coalesce(t.due_date, t.date) AS vencimento
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    JOIN households h ON h.id = a.household_id
    WHERE a.household_id = ${householdId} AND t.type = 'expense'
      AND t.installment_group_id IS NOT NULL AND t.bill_id IS NULL
      AND t.paid_at IS NULL AND a.type <> 'CARTAO'
      AND (h.inicio_controle IS NULL
           OR substr(coalesce(t.due_date, t.date), 1, 7) >= h.inicio_controle)
      AND coalesce(t.due_date, t.date) <= ${limite}
    ORDER BY vencimento ASC, t.description ASC
  `;
  return rows.map((r) => ({
    id: r.id,
    descricao: r.description,
    valor: toReais(Math.abs(Number(r.amount_cents))),
    vencimento: r.vencimento,
  }));
}

// Marca/desmarca pagamento. paid_at e' o fato "o dinheiro moveu": a
// transicao move o saldo junto (recorrente, parcela e boleto nascem sem
// debitar; avulsa nasce paga e desmarcar devolve o dinheiro). Linha de
// cartao nao move saldo aqui - quem paga a compra e o pagamento da
// fatura. Ver lancamentoMoveuSaldo/deltaAoMarcarPagamento.
export async function marcarPagamento(
  householdId: string,
  id: string,
  pago: boolean,
  data?: string | null,
  divisao?: DivisaoInput | null
): Promise<Row> {
  const [atual] = await sql`
    SELECT t.*, a.type AS conta_tipo
    FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE t.id = ${id} AND a.household_id = ${householdId}
  `;
  if (!atual) throw new ApiError("Lançamento não encontrado", 404);
  if (atual.type === "transfer" || atual.type === "estorno") {
    throw new ApiError("Transferência e estorno não têm marcar pago: o dinheiro deles move pelos caminhos próprios.", 400, "VALIDACAO");
  }

  const quando = pago ? toDateOnly(data ?? dataDeHojeSP()) : null;
  const delta = deltaAoMarcarPagamento(
    {
      type: atual.type,
      paidAt: atual.paid_at,
      installmentGroupId: atual.installment_group_id,
      contaTipo: atual.conta_tipo,
      amountCents: Number(atual.amount_cents),
    },
    pago
  );

  // Divisao da receita so no ato de marcar recebida (D-F4c): o acerto
  // nao nasce de dinheiro que ainda nao entrou. Vale para qualquer
  // receita pendente sem splits; despesa dividida continua nascendo
  // na criacao do lancamento.
  const aplicarDivisao =
    pago && divisao?.participantes?.length && atual.type === "income" && !atual.paid_at;
  if (aplicarDivisao) await assertParticipantesValidos(householdId, divisao);

  await inTransaction(async (tx) => {
    await tx`UPDATE transactions SET paid_at = ${quando} WHERE id = ${id}`;
    await applyBalanceDelta(tx, atual.account_id, delta);
    if (aplicarDivisao) {
      const cents = Number(atual.amount_cents);
      const partes = partesDaDivisao(() =>
        dividirValorCents(cents, participantesEmCentavos(divisao!)).partes
      );
      await inserirSplits(tx, householdId, id, String(atual.date).slice(0, 7), divisao!, partes);
    }

    // bills.last_paid_at continua alimentado para o sino de avisos, que ainda le
    // dali. E' espelho, nao fonte.
    if (atual.bill_id) {
      await tx`UPDATE bills SET last_paid_at = ${quando} WHERE id = ${atual.bill_id}`;
    }
  });
  return { id, pagoEm: quando };
}

// Editar uma parcela: "so esta" ou "esta e as futuras".
//
// A escolha existe porque as duas sao legitimas e opostas: corrigir o valor
// digitado errado num emprestimo de 48x deve valer para as 48; ja um mes em que
// a fatura veio diferente vale so para aquele. Sem a pergunta, uma das duas
// exigiria repetir a edicao dezenas de vezes.
//
// "Futuras" e' por DATA, nao por numero da parcela: parcela ja paga nao deve ser
// reescrita, e o que importa e' o que ainda esta por vir.
export async function editarLancamento(
  householdId: string,
  patch: {
    id: string;
    escopo?: "so_esta" | "esta_e_futuras" | "todas";
    description?: string;
    amount?: number;
    dueDate?: string;
    categoryId?: string | null;
  }
): Promise<{ alterados: number }> {
  const [atual] = await sql`
    SELECT t.*, a.type AS conta_tipo
    FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE t.id = ${patch.id} AND a.household_id = ${householdId}
  `;
  if (!atual) throw new ApiError("Lançamento não encontrado", 404);
  if (patch.categoryId) await assertCategoryVisible(householdId, patch.categoryId);
  // Mesmas travas do caminho do Extrato (updateTransaction): sem elas,
  // editar pelo A pagar desfazia a conta do estorno e do par da
  // transferencia sem ajustar saldo nem acerto.
  if (atual.type === "transfer") {
    throw new ApiError("Transferência se edita em Contas e cartões, nos dois lados juntos.", 400, "VALIDACAO");
  }
  if (atual.type === "estorno") {
    throw new ApiError("Estorno não se edita: apague e registre de novo se o valor estiver errado.", 400, "VALIDACAO");
  }

  const emGrupo = Boolean(atual.installment_group_id);
  const emFixa = Boolean(atual.bill_id);
  const escopo = patch.escopo ?? "so_esta";
  const futuras = escopo === "esta_e_futuras" && (emGrupo || emFixa);
  const todas = escopo === "todas" && (emGrupo || emFixa);

  const cents = patch.amount === undefined ? null : toCents(Math.abs(patch.amount));
  // Ocorrencias de fixa: "esta e futuras" alcanca da data desta em
  // diante; "todas" alcanca todas as NAO PAGAS do molde (pagas sao
  // fato e nao se reescrevem) e atualiza o molde para a geracao
  // futura. Parcela segue a regra antiga (grupo por data).
  const alvo = emFixa && (futuras || todas)
    ? await sql`SELECT t.*, a.type AS conta_tipo
                FROM transactions t JOIN accounts a ON a.id = t.account_id
                WHERE t.bill_id = ${atual.bill_id}
                  AND t.paid_at IS NULL
                  ${futuras ? sql`AND t.date >= ${atual.date}` : sql``}
                ORDER BY t.date ASC`
    : futuras
    ? await sql`SELECT t.*, a.type AS conta_tipo
                FROM transactions t JOIN accounts a ON a.id = t.account_id
                WHERE t.installment_group_id = ${atual.installment_group_id}
                  AND t.date >= ${atual.date}`
    : todas && emGrupo
    ? await sql`SELECT t.*, a.type AS conta_tipo
                FROM transactions t JOIN accounts a ON a.id = t.account_id
                WHERE t.installment_group_id = ${atual.installment_group_id}
                  AND t.paid_at IS NULL
                ORDER BY t.date ASC`
    : [atual];

  // Compra com estorno: mexer no valor/vencimento desfaria a conta do
  // estorno (fatura e acerto). Primeiro apague o estorno.
  if (patch.amount !== undefined || patch.dueDate) {
    const ids = alvo.map((l) => l.id as string);
    const [temEstorno] = await sql`SELECT id FROM transactions WHERE estorno_of_id = ANY(${ids}) LIMIT 1`;
    if (temEstorno) {
      throw new ApiError("Esta compra tem estorno. Apague o estorno antes de alterar valor, conta ou data.", 400, "VALIDACAO");
    }
  }

  await inTransaction(async (tx) => {
    for (const linha of alvo) {
      await tx`
        UPDATE transactions SET
          description = ${patch.description ?? linha.description},
          amount_cents = ${cents ?? Number(linha.amount_cents)},
          category_id  = ${patch.categoryId === undefined ? linha.category_id : patch.categoryId},
          due_date     = ${
            // O vencimento so se move na linha editada: aplicar a mesma data em
            // todas empilharia o parcelamento inteiro num mes so.
            linha.id === atual.id ? (patch.dueDate ? toDateOnly(patch.dueDate) : linha.due_date) : sql`due_date`
          }
        WHERE id = ${linha.id}
      `;
      // Linha que ja moveu o saldo (paga, ou compra avulsa de cartao)
      // ajusta a diferenca; pendente ainda nao debitou nada.
      if (cents !== null && lancamentoMoveuSaldo({
        type: linha.type,
        paidAt: linha.paid_at,
        installmentGroupId: linha.installment_group_id,
        contaTipo: linha.conta_tipo,
      })) {
        const diferenca =
          sinalDoLancamento(linha.type, cents) -
          sinalDoLancamento(linha.type, Number(linha.amount_cents));
        await applyBalanceDelta(tx, linha.account_id, diferenca);
      }
    }
    if (futuras && cents !== null && emGrupo) {
      await tx`UPDATE installment_plans SET installment_cents = ${cents}
               WHERE group_id = ${atual.installment_group_id}`;
    }
    if (todas && emGrupo && cents !== null) {
      await tx`UPDATE installment_plans SET installment_cents = ${cents}
               WHERE group_id = ${atual.installment_group_id}`;
    }
    // "Todas" numa fixa tambem atualiza o MOLDE: a geracao dos
    // proximos meses nasce com o valor/nome/categoria novos. O
    // passado pago nao muda (fato), e a idempotencia (bill_id, mes)
    // impede regeneracao duplicada.
    if (todas && emFixa) {
      await tx`
        UPDATE bills SET
          name = ${patch.description ?? sql`name`},
          amount = ${cents ?? sql`amount`},
          category_id = ${patch.categoryId === undefined ? sql`category_id` : patch.categoryId}
        WHERE id = ${atual.bill_id} AND household_id = ${householdId}
      `;
    }
  });

  return { alterados: alvo.length };
}

export async function excluirLancamento(
  householdId: string,
  id: string,
  escopo?: "so_esta" | "esta_e_futuras" | "todas",
  userId?: string | null
): Promise<{ removidos: number; exclusaoId: string | null }> {
  const [atual] = await sql`
    SELECT t.*, a.type AS conta_tipo
    FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE t.id = ${id} AND a.household_id = ${householdId}
  `;
  if (!atual) throw new ApiError("Lançamento não encontrado", 404);

  // Estorno apaga pelo caminho proprio: ele precisa devolver as partes
  // do acerto que reduziu, senao a pessoa continua devendo menos para
  // sempre sem o estorno existir.
  if (atual.type === "estorno") {
    // Estorno fica fora do Desfazer nesta fatia (documentado no bloco
    // das exclusoes restauraveis): apagar continua possivel.
    await deleteEstorno(householdId, id);
    return { removidos: 1, exclusaoId: null };
  }
  // Compra com estorno nao some por baixo dele: primeiro o estorno.
  const [estornoFilho] = await sql`SELECT id FROM transactions WHERE estorno_of_id = ${id} LIMIT 1`;
  if (estornoFilho) {
    throw new ApiError("Esta compra tem estorno. Apague o estorno antes de apagar a compra.", 400, "VALIDACAO");
  }

  // Transferencia apaga os DOIS lados e devolve os dois saldos - nunca
  // um lado so, senao o dinheiro some de uma conta sem voltar.
  if (atual.type === "transfer" && atual.transfer_group_id) {
    const lados = await sql`
      SELECT t.* FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE t.transfer_group_id = ${atual.transfer_group_id} AND a.household_id = ${householdId}
    `;
    const pagamentos = await sql`
      SELECT * FROM card_payments
      WHERE household_id = ${householdId} AND transfer_group_id = ${atual.transfer_group_id}
    `;
    let exclusaoId: string | null = null;
    await inTransaction(async (tx) => {
      exclusaoId = await gravarRetrato(tx, householdId, userId, "transferencia", {
        tabelas: { transactions: lados, card_payments: pagamentos },
        saldos: lados.map((lado) => ({
          accountId: lado.account_id,
          deltaCents:
            lado.transfer_direction === "saida"
              ? -Number(lado.amount_cents)
              : Number(lado.amount_cents),
        })),
      });
      // Se a transferencia era pagamento de fatura, o registro do
      // pagamento sai junto (a fatura volta a ficar em aberto).
      await tx`DELETE FROM card_payments
               WHERE household_id = ${householdId} AND transfer_group_id = ${atual.transfer_group_id}`;
      for (const lado of lados) {
        const delta = lado.transfer_direction === "saida"
          ? Number(lado.amount_cents)
          : -Number(lado.amount_cents);
        await applyBalanceDelta(tx, lado.account_id, delta);
        await tx`DELETE FROM transactions WHERE id = ${lado.id}`;
      }
    });
    return { removidos: lados.length, exclusaoId };
  }

  const grupo = atual.installment_group_id
    ? sql`t.installment_group_id = ${atual.installment_group_id}`
    : atual.bill_id ? sql`t.bill_id = ${atual.bill_id}` : null;
  const alvo = grupo && escopo === "todas"
    ? await sql`SELECT t.*, a.type AS conta_tipo FROM transactions t JOIN accounts a ON a.id=t.account_id WHERE ${grupo} AND a.household_id=${householdId}`
    : grupo && escopo === "esta_e_futuras"
    ? await sql`SELECT t.*, a.type AS conta_tipo FROM transactions t JOIN accounts a ON a.id=t.account_id WHERE ${grupo} AND a.household_id=${householdId} AND t.date >= ${atual.date}`
    : [atual];

  // Retrato antes do DELETE: as linhas exatas (sem a coluna do JOIN),
  // as divisoes delas e os deltas que a restauracao reaplica.
  const idsAlvo = alvo.map((l) => l.id as string);
  const linhasPuras = await sql`
    SELECT * FROM transactions WHERE id = ANY(${idsAlvo})
  `;
  const divisoes = await sql`
    SELECT * FROM transaction_splits
    WHERE household_id = ${householdId} AND transaction_id = ANY(${idsAlvo})
  `;
  const saldosRestauracao = alvo
    .filter((linha) =>
      lancamentoMoveuSaldo({
        type: linha.type,
        paidAt: linha.paid_at,
        installmentGroupId: linha.installment_group_id,
        contaTipo: linha.conta_tipo,
      })
    )
    .map((linha) => ({
      accountId: linha.account_id,
      deltaCents: sinalDoLancamento(linha.type, Number(linha.amount_cents)),
    }));

  let exclusaoId: string | null = null;
  await inTransaction(async (tx) => {
    exclusaoId = await gravarRetrato(tx, householdId, userId, "lancamento", {
      tabelas: { transactions: linhasPuras, transaction_splits: divisoes },
      saldos: saldosRestauracao,
    });
    for (const linha of alvo) {
      // Devolve ao saldo so o que o lancamento de fato moveu: pendente
      // (boleto/recorrente/parcela nao paga) nunca debitou, e creditar
      // de volta inflaria o saldo. Ver lancamentoMoveuSaldo.
      if (lancamentoMoveuSaldo({
        type: linha.type,
        paidAt: linha.paid_at,
        installmentGroupId: linha.installment_group_id,
        contaTipo: linha.conta_tipo,
      })) {
        await applyBalanceDelta(
          tx,
          linha.account_id,
          -sinalDoLancamento(linha.type, Number(linha.amount_cents))
        );
      }
      await tx`DELETE FROM transactions WHERE id = ${linha.id}`;
    }
  });

  return { removidos: alvo.length, exclusaoId };
}

// Projecao dos proximos meses: quando as parcelas acabam e quanto pesa ate la.
// NOVO-09: cartao entra pelo mes do VENCIMENTO da fatura (ingredientesProjecao),
// para o total do mes bater com Contas a pagar e com o Inicio.
export async function projecaoContasAPagar(
  householdId: string,
  mesBase: string,
  meses = 12
): Promise<Row[]> {
  const n = Math.min(Math.max(meses, 1), 24);
  const { porMes, fixasPorMes } = await ingredientesProjecao(householdId, mesBase, n);

  return Array.from({ length: n }, (_, i) => {
    const m = addMonthKey(mesBase, i + 1);
    const fixasCents = fixasPorMes.get(m)?.despesaCents ?? 0;
    const receitasCents = fixasPorMes.get(m)?.receitaCents ?? 0;
    const parcelasCents = porMes.get(m) ?? 0;
    return {
      month: m,
      fixas: toReais(fixasCents),
      parcelas: toReais(parcelasCents),
      total: toReais(fixasCents + parcelasCents),
      receitasFixas: toReais(receitasCents),
      // BUG-01: mesma funcao do liquido do Dashboard (liquidoProjecaoCents).
      liquido: toReais(liquidoProjecaoCents(receitasCents, fixasCents, parcelasCents)),
    };
  });
}

// O compromisso do mes separado em DUAS NATUREZAS.
//
// Somar tudo num "gastos do mes" esconde a pergunta que mais importa para quem
// esta endividado: quanto disto ACABA, e quando? Um aluguel de 2.200 e uma
// parcela de 715 pesam igual no mes, mas sao coisas opostas - um e' custo de
// vida permanente, o outro tem data de saida.
//
//   TODO MES  = conta fixa recorrente. Nao acaba sozinha.
//   PARCELADO = parcelamento e emprestimo. Tem ultima parcela e data de fim.
export async function compromissosDoMes(householdId: string, month: string): Promise<Row> {
  if (antesDoInicioControle(month, await inicioControleDaCasa(householdId))) {
    return {
      todoMes: { itens: [], total: 0 },
      parcelado: { itens: [], total: 0 },
    };
  }
  const [fixas, parcelamentos] = await Promise.all([
    sql`
      SELECT t.id, t.description, t.amount_cents, coalesce(t.due_date, t.date) AS vencimento,
             t.paid_at, c.name AS categoria, c.icon AS icone, u.name AS dono
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      LEFT JOIN entities e ON e.id = a.entity_id
      LEFT JOIN users u ON u.id = e.owner_id
      LEFT JOIN categories c ON c.id = t.category_id
      WHERE a.household_id = ${householdId} AND t.type = 'expense'
        AND t.bill_id IS NOT NULL AND substr(t.date, 1, 7) = ${month}
      ORDER BY t.amount_cents DESC
    `,
    sql`
      SELECT t.id, t.description, t.amount_cents, coalesce(t.due_date, t.date) AS vencimento,
             t.paid_at, t.installment_number, t.installment_total, t.installment_group_id,
             c.name AS categoria, c.icon AS icone, u.name AS dono,
             d.last_month, d.parcelas_restantes, d.saldo_devedor_cents
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      LEFT JOIN entities e ON e.id = a.entity_id
      LEFT JOIN users u ON u.id = e.owner_id
      LEFT JOIN categories c ON c.id = t.category_id
      LEFT JOIN v_installment_debt d ON d.group_id = t.installment_group_id
      WHERE a.household_id = ${householdId} AND t.type = 'expense'
        AND t.bill_id IS NULL AND t.installment_group_id IS NOT NULL
        AND substr(t.date, 1, 7) = ${month}
      ORDER BY t.amount_cents DESC
    `,
  ]);

  const mapa = (r: Row) => ({
    id: r.id,
    descricao: r.description,
    valor: toReais(Number(r.amount_cents)),
    vencimento: r.vencimento,
    pago: Boolean(r.paid_at),
    categoria: r.categoria,
    icone: r.icone,
    dono: r.dono,
  });

  return {
    todoMes: {
      itens: fixas.map(mapa),
      total: toReais(fixas.reduce((s, r) => s + Number(r.amount_cents), 0)),
    },
    parcelado: {
      itens: parcelamentos.map((r) => ({
        ...mapa(r),
        parcela: r.installment_number,
        parcelaTotal: r.installment_total,
        terminaEm: r.last_month,
        parcelasRestantes: Number(r.parcelas_restantes ?? 0),
        // O que ainda falta pagar deste parcelamento, somando as parcelas
        // futuras. E' a resposta de "quanto ainda devo disso".
        faltaPagar: toReais(Number(r.saldo_devedor_cents ?? 0)),
      })),
      total: toReais(parcelamentos.reduce((s, r) => s + Number(r.amount_cents), 0)),
    },
  };
}

// ---------- Patrimonio ----------

// Busca os tres lados do patrimonio e delega a CONTA para calculatePatrimony,
// que e' pura e testada. Aqui so tem I/O.
export async function patrimonioDaCasa(householdId: string, saldoPronto?: Row): Promise<PatrimonyBreakdown> {
  // BUG-04 (2026-12-27): o patrimonio ignorava a divida FUTURA - so
  // descontava a fatura atual, e um emprestimo de 48x aparecia como se
  // devesse so o mes. Agora TODAS as parcelas nao pagas entram como
  // passivo, uma linha por parcelamento no "Ver de onde vem".
  //
  // Sem dupla contagem: como a parcela entra INTEIRA aqui, ela sai dos
  // outros dois baldes - "Pendentes do mes" conta so o nao parcelado e
  // "Faturas" conta so a parte avulsa (a parcela do cartao que esta na
  // fatura atual nao soma duas vezes).
  //
  // Esperado no QA: ativos 6.785,50 - 47 parcelas x 715 (33.605,00)
  // - compra no cartao 1.250,90 = -28.070,40.
  const saldo = saldoPronto ?? await saldoComprometidoDaCasa(householdId);
  const hoje = dataDeHojeSP();
  const mes = hoje.slice(0, 7);
  const fimDoMes = vencimentoNoMes(mes, 31);
  // NOVO-12: conta tirada do saldo disponivel pela pessoa continua no
  // patrimonio - o dinheiro existe, so nao e' "livre para gastar".
  const contasCents =
    toCents(Number(saldo.saldoContas)) + toCents(Number(saldo.foraDoDisponivel ?? 0));
  const cofrinhoCents = toCents(Number(saldo.cofrinho));
  const faturasCents = toCents(Number(saldo.faturasFechadas) + Number(saldo.faturaAberta));

  const [parcelasRows, cartoes, pendentesRows, estornosCartaoRows, estornosRows, bensRows] = await Promise.all([
    sql`
      SELECT t.id, t.description, t.amount_cents, t.date, t.paid_at,
             t.installment_group_id, t.installment_number,
             a.id AS conta_id, a.type AS conta_tipo, a.closing_day, a.due_day
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      JOIN households h ON h.id = a.household_id
      WHERE a.household_id = ${householdId} AND t.type = 'expense'
        AND t.installment_group_id IS NOT NULL
        AND (h.inicio_controle IS NULL OR substr(t.date, 1, 7) >= h.inicio_controle)
      ORDER BY t.date ASC
    `,
    listCartoes(householdId, { leve: true }),
    // Pendentes do mes SEM parcelas (elas entram inteiras acima).
    sql`
      SELECT t.amount_cents, t.bill_id, t.due_date, t.account_id,
             a.type AS conta_tipo, a.closing_day, a.due_day
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      JOIN households h ON h.id = a.household_id
      WHERE a.household_id = ${householdId} AND t.type = 'expense'
        AND t.paid_at IS NULL AND t.installment_group_id IS NULL
        AND (h.inicio_controle IS NULL
             OR substr(coalesce(t.due_date, t.date), 1, 7) >= h.inicio_controle)
        AND coalesce(t.due_date, t.date) <= ${fimDoMes}
    `,
    sql`
      SELECT t.account_id, sum(t.amount_cents)::bigint AS cents
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      JOIN households h ON h.id = a.household_id
      WHERE a.household_id = ${householdId} AND t.type = 'estorno'
        AND a.type = 'CARTAO' AND (a.closing_day IS NULL OR a.due_day IS NULL)
        AND (h.inicio_controle IS NULL OR substr(t.date, 1, 7) >= h.inicio_controle)
        AND t.date <= ${fimDoMes}
      GROUP BY t.account_id
    `,
    sql`
      SELECT amount_cents, estorno_of_id FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      WHERE a.household_id = ${householdId} AND t.type = 'estorno' AND t.estorno_of_id IS NOT NULL
    `,
    // Bens (0052): valor atual vira ativo, saldo devedor vira passivo.
    // A parcela mensal do financiamento ja esta nos pendentes/faturas
    // como despesa do mes - nao soma de novo aqui.
    sql`
      SELECT id, name, kind, value_cents, debt_cents
      FROM assets WHERE household_id = ${householdId}
    `,
  ]);

  const cartaoPorId = new Map(cartoes.map((c) => [c.id as string, c]));
  const grupoDaTransacao = new Map<string, string>();
  type GrupoParc = { descricao: string; parcelaCents: number; restantes: number; saldoCents: number };
  const grupos = new Map<string, GrupoParc>();
  // Parcelas de cartao ja dentro das faturas fechada/aberta: saem do
  // balde "Faturas" porque ja entram inteiras no parcelamento.
  let parcelasEmFaturaAtualCents = 0;

  for (const r of parcelasRows) {
    const groupId = r.installment_group_id as string;
    grupoDaTransacao.set(r.id as string, groupId);
    let paga = Boolean(r.paid_at);
    if (!paga && r.conta_tipo === "CARTAO") {
      const cartao = cartaoPorId.get(r.conta_id as string);
      if (cartao?.configurado && r.closing_day != null && r.due_day != null) {
        const cfg: ConfigCartao = {
          limiteCents: null,
          diaFechamento: Number(r.closing_day),
          diaVencimento: Number(r.due_day),
        };
        const mesFatura = faturaDoLancamento(String(r.date).slice(0, 10), cfg).mesFatura;
        const fatura = (cartao.faturas as Row[]).find((f) => f.mesFatura === mesFatura);
        if (fatura) {
          // Fatura quitada = parcelas dela pagas (o dinheiro saiu pelo
          // pagamento da fatura, nao pelo paid_at da linha).
          if (Number(fatura.restante) <= 0 && Number(fatura.total) > 0) paga = true;
          else {
            const balde = baldeDaFatura(
              { fechamento: String(fatura.fechamento), restanteCents: toCents(Number(fatura.restante)), status: String(fatura.status) },
              hoje
            );
            if (balde) parcelasEmFaturaAtualCents += Number(r.amount_cents);
          }
        }
      }
    }
    if (paga) continue;
    const g = grupos.get(groupId) ?? {
      descricao: String(r.description),
      parcelaCents: Number(r.amount_cents),
      restantes: 0,
      saldoCents: 0,
    };
    g.restantes += 1;
    g.saldoCents += Number(r.amount_cents);
    grupos.set(groupId, g);
  }
  // Estorno de parcela abate a divida do grupo dela.
  for (const e of estornosRows) {
    const g = e.estorno_of_id ? grupos.get(grupoDaTransacao.get(e.estorno_of_id as string) ?? "") : undefined;
    if (g) g.saldoCents = Math.max(0, g.saldoCents - Number(e.amount_cents));
  }

  // Pendentes nao parcelados do mes, com a mesma regua do saldo
  // comprometido (compromisso de verdade, cartao configurado fora).
  const estornoPorConta = new Map<string, number>(
    estornosCartaoRows.map((r) => [r.account_id as string, Number(r.cents)])
  );
  const pendentePorConta = new Map<string, number>();
  for (const r of pendentesRows) {
    const cartaoConfigurado =
      r.conta_tipo === "CARTAO" && r.closing_day != null && r.due_day != null;
    if (cartaoConfigurado) continue;
    const compromisso = r.bill_id != null || r.conta_tipo === "CARTAO" || r.due_date != null;
    if (!compromisso) continue;
    pendentePorConta.set(
      r.account_id as string,
      (pendentePorConta.get(r.account_id as string) ?? 0) + Number(r.amount_cents)
    );
  }
  let pendentesNaoParceladosCents = 0;
  for (const [contaId, cents] of pendentePorConta) {
    pendentesNaoParceladosCents += Math.max(0, cents - (estornoPorConta.get(contaId) ?? 0));
  }

  const faturasAvulsasCents = Math.max(0, faturasCents - parcelasEmFaturaAtualCents);

  return calculatePatrimony({
    contas: [
      { id: "contas", nome: "Contas", tipo: "CORRENTE", saldoCents: contasCents },
      { id: "cofrinho", nome: "Cofrinho", tipo: "INVESTIMENTO", saldoCents: cofrinhoCents },
    ],
    parcelamentos: [...grupos.entries()].map(([groupId, g]) => ({
      groupId,
      descricao: g.descricao,
      parcelaCents: g.parcelaCents,
      parcelasRestantes: g.restantes,
      saldoDevedorCents: g.saldoCents,
    })),
    bens: bensRows.map((b) => ({
      id: b.id as string,
      nome: String(b.name),
      tipo: String(b.kind),
      valorCents: Number(b.value_cents),
      saldoDevedorCents: b.debt_cents == null ? null : Number(b.debt_cents),
    })),
    contasFixas: [
      ...(pendentesNaoParceladosCents > 0
        ? [{ id: "pendentes", nome: "Pendentes do mês", valorCents: pendentesNaoParceladosCents }]
        : []),
      ...(faturasAvulsasCents > 0
        ? [{ id: "faturas", nome: "Faturas fechada + aberta (sem parcelas)", valorCents: faturasAvulsasCents }]
        : []),
    ],
  });
}

// ---------- Dashboard mes a mes ----------
//
// Tudo aqui sai das VIEWS agregadas. O dashboard antigo puxava ate 2000
// transacoes e somava no cliente: lento e sujeito a divergir de tela para tela.

// Meses que tem lancamento, do mais recente para o mais antigo. Alimenta o
// seletor de mes - inclui meses futuros (parcelas ja lancadas).
export async function availableMonths(householdId: string): Promise<string[]> {
  const rows = await sql`
    SELECT DISTINCT month FROM v_transaction_scope
    WHERE household_id = ${householdId}
    ORDER BY month DESC
  `;
  return rows.map((r) => r.month as string);
}

// Os 12 meses que terminam no mes selecionado - serie do grafico de evolucao.
//
// A view so tem linha para mes COM lancamento. Como o grafico posiciona os
// pontos por indice, devolver so os meses existentes comprimia a linha do tempo:
// um mes parado entre dois movimentados simplesmente sumia e os vizinhos ficavam
// colados, como se fossem consecutivos. A serie e' preenchida com zero para o
// eixo x ser mesmo o tempo.
export async function monthlyEvolution(householdId: string, month: string, meses = 12): Promise<Row[]> {
  const janela = Math.min(Math.max(meses, 2), 36);
  const rows = await sql`
    SELECT month, income_cents, expense_cents, net_cents
    FROM v_household_monthly_summary
    WHERE household_id = ${householdId} AND month <= ${month}
    ORDER BY month DESC
    LIMIT ${janela}
  `;
  if (rows.length === 0) return [];

  const porMes = new Map(rows.map((r) => [r.month as string, r]));
  const primeiro = rows[rows.length - 1].month as string;

  // Do mes mais antigo que tem dado ate o selecionado, sem buraco.
  const serie: Row[] = [];
  for (let m = primeiro; m <= month; m = addMonthKey(m, 1)) {
    const r = porMes.get(m);
    serie.push({
      month: m,
      receitas: toReais(Number(r?.income_cents ?? 0)),
      despesas: toReais(Number(r?.expense_cents ?? 0)),
      liquido: toReais(Number(r?.net_cents ?? 0)),
      projetado: false,
    });
  }
  return serie;
}

// Payload unico do dashboard de um mes. Uma chamada, tudo ja agregado no banco.
export async function dashboardMonth(householdId: string, month: string, userId?: string): Promise<Row> {
  // Ocorrencias fixas do mes PEDIDO nascem do modelo (idempotente):
  // salario do dia 30 entra na receita do mes sem importar futuro.
  // Antes gerava mes corrente + seguinte em toda abertura do Inicio
  // (2x N transacoes bloqueando o hero); o mes seguinte nasce quando
  // ele e' pedido aqui ou em A pagar, que gera por conta propria.
  // Mes passado nao gera nada: o que aconteceu ja esta no ledger.
  const mesHoje = mesDeHojeSP();
  if (month >= mesHoje) {
    await gerarContasFixasDoMes(householdId, month);
    // Fixa de cartao do mes seguinte pode cair na fatura ABERTA atual
    // (fecha em janeiro): sem gerar, a fatura aberta zera/subestima e
    // o disponivel infla. Gera tambem o seguinte (idempotente).
    if (month === mesHoje) await gerarContasFixasDoMes(householdId, addMonthKey(month, 1));
  }
  // Uma onda paralela so, e so com o que a tela Inicio mostra.
  // Sairam daqui (Inicio espelho Meu Controle, sem grafico/tabela):
  // categorias, metas, bills, evolucao/projecao e compromissos
  // detalhados - cada um era consulta(s) + payload que a tela nem lia.
  // Cartoes e setup entram na MESMA onda (antes eram uma segunda onda
  // depois de tudo). O saldo tambem entra na onda no mes corrente: as
  // consultas dele nao dependem da onda, so o fechamento usa as
  // faturas - e a promise dos cartoes e a mesma, sem refazer. Fora do
  // mes corrente o saldo gera as fixas de hoje/amanha e continua
  // depois da onda, para nao gerar ocorrencia no meio da leitura do
  // mes pedido.
  const cartoesP = listCartoes(householdId, { leve: true });
  const saldoP =
    month === mesHoje
      ? saldoComprometidoDaCasa(householdId, {
          cartoes: cartoesP,
          jaGerouFixas: true,
          semProjecao: true,
        })
      : null;
  // Se a onda falhar primeiro, o erro do saldo nao vira unhandled.
  saldoP?.catch(() => undefined);
  const [overviewRows, aporteRows, contas, meses, ultimos, fixasRows, cartoes, setup, inicioControle, acertoRes] =
    await Promise.all([
      sql`
        SELECT o.*, u.name AS owner_name
        FROM v_monthly_overview o
        LEFT JOIN users u ON u.id = o.owner_id
        WHERE o.household_id = ${householdId} AND o.month = ${month}
      `,
      sql`
        SELECT e.owner_id, sum(c.amount_cents)::bigint AS cents
        FROM goal_contributions c
        JOIN goals g ON g.id = c.goal_id
        LEFT JOIN entities e ON e.id = g.entity_id
        WHERE c.household_id = ${householdId} AND substr(c.date, 1, 7) = ${month}
        GROUP BY e.owner_id
      `,
      sql`
        SELECT type, sum(balance)::bigint AS cents, count(*)::int AS n,
               count(*) FILTER (WHERE entity_id IS NULL)::int AS sem_entidade
        FROM accounts
        WHERE household_id = ${householdId} AND archived = false
        GROUP BY type
      `,
      availableMonths(householdId),
      // Do MES selecionado - a lista fica embaixo do seletor, ignorar o filtro
      // ali seria mostrar lancamento de outro mes sob o rotulo deste.
      listTransactions(householdId, { month, limit: 8, semDivisoes: true }),
      // Quanto das despesas do mes veio de CONTA FIXA, por dono. E' uma fatia de
      // `despesas`, nao um valor a somar - ver o comentario em resumoDoMes.
      sql`
        SELECT e.owner_id, sum(t.amount_cents)::bigint AS cents
        FROM transactions t
        JOIN accounts a ON a.id = t.account_id
        LEFT JOIN entities e ON e.id = a.entity_id
        WHERE a.household_id = ${householdId} AND t.type = 'expense'
          AND t.bill_id IS NOT NULL AND substr(t.date, 1, 7) = ${month}
        GROUP BY e.owner_id
      `,
      // Leve: sem composicao do saldo (varredura do historico por
      // cartao) e sem itens de fatura no payload - o Inicio so mostra
      // o resumo da fatura; itens moram em Contas e cartoes.
      cartoesP,
      estadoSetup(householdId, userId),
      // D0 na onda: era uma consulta sequencial no fim, depois de tudo.
      inicioControleDaCasa(householdId),
      // F5b (upstream #54): o acerto do mes viaja junto neste payload,
      // com falha isolada - se quebrar, acertoErro=true e os numeros
      // carregam com banner; some a segunda chamada a /api/dividir.
      acertoDoDashboard(async () => acertoDoMes(householdId, month) as Promise<{ pessoas: { aReceber: number; aPagar: number }[] }>),
    ]);

  const aportePorDono = new Map<string | null, number>(
    aporteRows.map((r) => [r.owner_id ?? null, Number(r.cents)])
  );

  // Quanto das DESPESAS DO LEDGER veio de conta fixa, por dono.
  //
  // Antes este numero saia da tabela bills e era SOMADO a despesas. Desde que a
  // conta fixa virou lancamento, ela ja esta dentro de despesas - somar por cima
  // cobrava a mesma conta duas vezes (setembro: 4.328,50 de despesa virava
  // 7.785,00 de "saiu", a diferenca sendo exatamente as contas fixas).
  //
  // Agora e' uma FATIA: sai do proprio ledger, filtrando bill_id.
  const fixasPorDono = new Map<string | null, number>();
  for (const f of fixasRows) {
    fixasPorDono.set(f.owner_id ?? null, Number(f.cents));
  }
  const fixasTotal = fixasRows.reduce((s, f) => s + Number(f.cents), 0);

  const colunas = overviewRows.map((r) => {
    const total = r.is_household_total === true;
    const ownerId = total ? null : r.owner_id;
    const contasFixas = toReais(total ? fixasTotal : (fixasPorDono.get(ownerId) ?? 0));
    const aportes = total
      ? Array.from(aportePorDono.values()).reduce((s, v) => s + v, 0)
      : (aportePorDono.get(ownerId) ?? 0);
    const receitas = toReais(Number(r.income_cents));
    const despesas = toReais(Number(r.expense_cents));
    const aportesReais = toReais(aportes);
    const salario = toReais(Number(r.salary_cents));
    const va = toReais(Number(r.va_cents));
    const vr = toReais(Number(r.vr_cents));
    const investido = toReais(Number(r.invested_cents));
    const parcelas = toReais(Number(r.installments_cents));

    // A algebra vive em rules.ts, testada: entrou - saiu - guardado tem que dar
    // o mesmo que receitas - despesas - contasFixas - aportes.
    const { outrasEntradas, outrosGastos, entrou, saiu, guardado, sobra } = resumoDoMes({
      receitas,
      despesas,
      salario,
      va,
      vr,
      investido,
      parcelas,
      contasFixas,
      aportes: aportesReais,
    });

    return {
      key: total ? "casal" : (ownerId ?? "compartilhado"),
      nome: total ? "Casal" : (r.owner_name ?? "Compartilhado"),
      isTotal: total,
      salario,
      va,
      vr,
      outrasEntradas,
      parcelas,
      contasFixas,
      outrosGastos,
      dividas: parcelas + contasFixas,
      investido,
      aportes: aportesReais,
      entrou,
      saiu,
      guardado,
      receitas,
      despesas,
      sobra,
    };
  });

  // "Compartilhado" (entidades sem dono) so faz sentido AO LADO de pelo menos
  // uma pessoa. Sem nenhum dono definido, ele fica identico ao total e a tela
  // mostra duas colunas com os mesmos numeros, sugerindo uma divisao que nao
  // existe. Nesse caso o total do casal ja conta a historia inteira.
  const temPessoa = colunas.some((c) => !c.isTotal && c.key !== "compartilhado");
  const visiveis = temPessoa ? colunas : colunas.filter((c) => c.isTotal);

  // Casal primeiro, depois as pessoas por nome, e o "Compartilhado" por ultimo.
  visiveis.sort((a, b) => {
    if (a.isTotal !== b.isTotal) return a.isTotal ? -1 : 1;
    if (a.key === "compartilhado") return 1;
    if (b.key === "compartilhado") return -1;
    return a.nome.localeCompare(b.nome, "pt-BR");
  });

  const saldo = saldoP
    ? await saldoP
    : await saldoComprometidoDaCasa(householdId, {
        cartoes,
        jaGerouFixas: false,
        // A projecao de meses nao aparece mais no Inicio: nao pagar as
        // 2 consultas dela em toda abertura.
        semProjecao: true,
      });
  const patrimonio = await patrimonioDaCasa(householdId, saldo);
  return {
    month,
    inicioControle,
    mesesDisponiveis: meses,
    colunas: visiveis,
    contas: {
      // Soma bruta dos saldos. O patrimonio LIQUIDO (com passivos) vem em
      // `patrimonio`, logo abaixo - este numero fica so como referencia do
      // quanto existe em conta.
      saldoEmContas: toReais(contas.reduce((s, c) => s + Number(c.cents), 0)),
      investimentos: toReais(
        contas.filter((c) => c.type === "INVESTIMENTO").reduce((s, c) => s + Number(c.cents), 0)
      ),
      total: contas.reduce((s, c) => s + c.n, 0),
      semEntidade: contas.reduce((s, c) => s + c.sem_entidade, 0),
    },
    // Patrimonio LIQUIDO com o detalhamento item a item, para o card poder ser
    // auditado sem sair da tela. Em reais na borda, como o resto da API.
    patrimonio: {
      ativos: toReais(patrimonio.ativosCents),
      passivos: toReais(patrimonio.passivosCents),
      liquido: toReais(patrimonio.liquidoCents),
      itensAtivos: patrimonio.ativos.map((i) => ({
        rotulo: i.rotulo,
        valor: toReais(i.valorCents),
        detalhe: i.detalhe ?? null,
      })),
      itensPassivos: patrimonio.passivos.map((i) => ({
        rotulo: i.rotulo,
        valor: toReais(i.valorCents),
        detalhe: i.detalhe ?? null,
      })),
    },
    ultimosLancamentos: ultimos,
    // F5b: resumo do acerto do mes (null sem pendencia) + flag de erro.
    acerto: acertoRes.acerto,
    acertoErro: acertoRes.acertoErro,
    // Resumo de fatura por cartao (leve, sem itens) para o card Faturas.
    cartoes,
    // Saldo comprometido e primeiros passos (1.4.0). O saldo e' uma
    // foto de HOJE - a tela so mostra no mes corrente.
    saldo,
    setup,
  };
}

export async function deleteGoalContribution(
  householdId: string,
  id: string,
  userId?: string | null
): Promise<{ exclusaoId: string }> {
  const [row] = await sql`
    SELECT * FROM goal_contributions
    WHERE id = ${id} AND household_id = ${householdId}
  `;
  if (!row) throw new ApiError("Aporte não encontrado", 404);
  let exclusaoId = "";
  await inTransaction(async (tx) => {
    exclusaoId = await gravarRetrato(tx, householdId, userId, "aporte", {
      tabelas: { goal_contributions: [row] },
      saldos: [],
      metaId: row.goal_id,
    });
    await tx`DELETE FROM goal_contributions WHERE id = ${id}`;
    await ressincronizarMeta(tx, row.goal_id);
  });
  return { exclusaoId };
}

// ---------- Bills (contas a pagar / lembretes) ----------

async function shapeBill(
  row: Row,
  hoje = new Date(),
  mapa?: Map<string, Row>,
  extras?: {
    contas?: Map<string, Row>;
    categorias?: Map<string, Row>;
    geradas?: Map<string, number>;
    pagasRegistradas?: Map<string, number>;
    fallback?: Map<string, Row>;
    /** Bills cuja ocorrencia do mes atual ja esta paga (importada ou nao). */
    ocorrenciaPagaMes?: Set<string>;
  }
): Promise<Row> {
  const conta = row.account_id ? extras?.contas?.get(row.account_id) ?? null : null;
  const categoria = row.category_id ? extras?.categorias?.get(row.category_id) ?? null : null;
  const geradas = extras?.geradas?.get(row.id) ?? 0;
  const mesAtual = dataDeHojeSP(hoje).slice(0, 7);
  const estado = !row.ativa
    ? "pausada"
    : row.fim && row.fim < mesAtual
    ? "encerrada"
    : "ativa";
  // Legado futuro/pre-D0, pausada ou encerrada nunca e' "vencida"; e
  // ocorrencia do mes ja paga (ex.: importada paga, last_paid_at vazio)
  // tambem nao alerta no sino.
  const vigente = fixaVigenteNoMes(
    {
      ativa: row.ativa !== false,
      inicio: row.inicio ?? null,
      fim: row.fim ?? null,
      gerarAPartirDe: row.gerar_a_partir_de ?? null,
    },
    mesAtual
  );
  const statusBase = billStatus(row.due_day, row.last_paid_at, hoje);
  const pagoEsteMes = statusBase.pagoEsteMes || (extras?.ocorrenciaPagaMes?.has(row.id) ?? false);
  // Contador de parcelas: meses decorridos desde o inicio (+ ja pagas
  // antes do cadastro), nao so as ocorrencias geradas aqui - quem
  // importou/cadastrou no meio do contrato ja pagou as anteriores.
  const contador = contadorRecorrencia({
    inicio: row.inicio ?? null,
    fim: row.fim ?? null,
    mesAtual,
    pagoEsteMes,
    parcelasPagasAntes: row.parcelas_pagas_antes ?? 0,
    ocorrenciasPagas: extras?.pagasRegistradas?.get(row.id) ?? 0,
  });
  // Fixa de cartao nao e' conta a pagar solta: entra na fatura, e quem
  // vence e' a fatura (fechada/vencendo). Nunca vencida item a item,
  // paga ou nao - senao o sino cobra Google Drive/Meli+ ja na fatura.
  const contaEfetiva = conta ?? (!row.account_id ? extras?.fallback?.get(row.id) ?? null : null);
  const ehCartao = contaEfetiva?.type === "CARTAO";
  const statusMes = !vigente || ehCartao
    ? { pagoEsteMes, vencido: false, diasAteVencer: null, vencimentoISO: statusBase.vencimentoISO }
    : pagoEsteMes
      ? { ...statusBase, pagoEsteMes: true, vencido: false, diasAteVencer: null }
      : statusBase;
  return {
    id: row.id,
    entityId: row.entity_id,
    name: row.name,
    amount: toReais(Math.abs(Number(row.amount))),
    dueDay: row.due_day,
    recurring: row.recurring,
    tipo: row.tipo ?? "despesa",
    accountId: row.account_id ?? null,
    conta: conta ? { id: conta.id, name: conta.name, type: conta.type } : null,
    // Molde legado sem origem: a tela mostra onde ele cai (fallback),
    // nunca em silencio (D-F4b).
    semOrigem: !row.account_id,
    contaFallback: !row.account_id
      ? (() => {
          const f = extras?.fallback?.get(row.id);
          return f ? { id: f.id, name: f.name, type: f.type } : null;
        })()
      : null,
    categoryId: row.category_id ?? null,
    categoria: categoria ? { id: categoria.id, name: categoria.name, icon: categoria.icon } : null,
    inicio: row.inicio ?? null,
    fim: row.fim ?? null,
    ativa: row.ativa !== false,
    estado,
    gerarAPartirDe: row.gerar_a_partir_de ?? null,
    parcelasGeradas: geradas,
    parcelasPagas: contador.pagas,
    parcelasPagasAntes: Number(row.parcelas_pagas_antes ?? 0),
    parcelasTotal: contador.total,
    parcelasFaltam: contador.faltam,
    lastPaidAt: row.last_paid_at,
    ...statusMes,
    entity: mapa ? daMapa(mapa, row.entity_id) : await entidadeResumo(row.entity_id),
  };
}

async function extrasBills(householdId: string, rows: Row[]) {
  const mesAtual = mesDeHojeSP();
  const [contasRows, categoriasRows, geradasRows, pagasRows, pagasRegistradasRows] = await Promise.all([
    sql`SELECT id, name, type, entity_id, created_at FROM accounts
        WHERE household_id = ${householdId} AND archived = false ORDER BY created_at ASC`,
    sql`SELECT id, name, icon FROM categories WHERE household_id = ${householdId} OR household_id IS NULL`,
    // So as fixas DESTA casa: sem o join, contava as ocorrencias de
    // todas as casas do banco em toda abertura do sino/A pagar.
    sql`SELECT t.bill_id, count(*)::int AS n FROM transactions t
        JOIN bills b ON b.id = t.bill_id
        WHERE b.household_id = ${householdId}
        GROUP BY t.bill_id`,
    // Ocorrencia do mes ja paga (inclusive importada antecipada, com
    // data no mes anterior): o sino nao pode chamar de vencida so
    // porque last_paid_at veio vazio da importacao. Competencia vale
    // occurrence_month ou o sufixo do fingerprint importado
    // (mc-lanc-...|2026-12) quando a linha antiga ainda nao reconciliou.
    sql`SELECT DISTINCT t.bill_id FROM transactions t
        JOIN bills b ON b.id = t.bill_id
        WHERE b.household_id = ${householdId} AND t.paid_at IS NOT NULL
          AND (coalesce(t.occurrence_month, substr(t.date, 1, 7)) = ${mesAtual}
               OR t.fingerprint LIKE '%|' || ${mesAtual})`,
    // Ocorrencias pagas registradas (meses distintos), para o contador
    // de parcelas nao ficar atras de um pre-pagamento.
    sql`SELECT t.bill_id,
               count(DISTINCT coalesce(t.occurrence_month, substr(t.date, 1, 7)))::int AS n
        FROM transactions t
        JOIN bills b ON b.id = t.bill_id
        WHERE b.household_id = ${householdId} AND t.paid_at IS NOT NULL
        GROUP BY t.bill_id`,
  ]);
  const contas = new Map(contasRows.map((c) => [c.id as string, c]));
  const categorias = new Map(categoriasRows.map((c) => [c.id as string, c]));
  const geradas = new Map(geradasRows.map((g) => [g.bill_id as string, Number(g.n)]));
  const ocorrenciaPagaMes = new Set(pagasRows.map((g) => g.bill_id as string));
  // Fallback espelhando gerarContasFixasDoMes: 1a conta da divisao,
  // senao 1a conta da casa.
  const fallback = new Map<string, Row>();
  for (const r of rows) {
    if (r.account_id) continue;
    const daDivisao = contasRows.find((c) => c.entity_id === r.entity_id);
    const alvo = daDivisao ?? contasRows[0];
    if (alvo) fallback.set(r.id, alvo);
  }
  const pagasRegistradas = new Map(pagasRegistradasRows.map((g) => [g.bill_id as string, Number(g.n)]));
  return { contas, categorias, geradas, pagasRegistradas, fallback, ocorrenciaPagaMes };
}

export async function listBills(householdId: string): Promise<Row[]> {
  const [rows, mapa] = await Promise.all([
    sql`SELECT * FROM bills WHERE household_id = ${householdId} ORDER BY due_day ASC`,
    mapaEntidades(householdId),
  ]);
  const hoje = new Date();
  const extras = await extrasBills(householdId, rows);
  return Promise.all(rows.map((r) => shapeBill(r, hoje, mapa, extras)));
}

// Origem valida para uma fixa: conta da casa; receita nao cai em
// cartao; cartao precisa de fechamento/vencimento configurados
// (sem fatura derivavel, a fixa sumiria do A pagar agrupado).
async function validarOrigemFixa(
  householdId: string,
  tipo: string,
  accountId: string | null | undefined
): Promise<void> {
  if (!accountId) return;
  await assertAccountInHousehold(householdId, accountId);
  const [conta] = await sql`
    SELECT type, closing_day, due_day FROM accounts WHERE id = ${accountId}
  `;
  if (conta?.type === "CARTAO") {
    if (tipo === "receita") {
      throw new ApiError("Receita fixa cai numa conta, não num cartão.", 400, "VALIDACAO");
    }
    if (conta.closing_day == null || conta.due_day == null) {
      throw new ApiError(
        "Configure o fechamento e o vencimento do cartão antes de usá-lo como origem de conta fixa.",
        400,
        "VALIDACAO"
      );
    }
  }
}

function validarParcelasPagasAntes(valor: unknown): number {
  const n = valor === undefined || valor === null ? 0 : Number(valor);
  if (!Number.isInteger(n) || n < 0 || n > 600) {
    throw new ApiError("Informe quantas parcelas já foram pagas antes do início (0 a 600).", 400, "VALIDACAO");
  }
  return n;
}

export async function createBill(householdId: string, b: {
  entityId: string;
  name: string;
  amount: number;
  dueDay: number;
  recurring?: boolean;
  tipo?: "despesa" | "receita";
  accountId?: string | null;
  categoryId?: string | null;
  inicio?: string | null;
  fim?: string | null;
  ativa?: boolean;
  parcelasPagasAntes?: number;
}): Promise<Row> {
  await assertEntityInHousehold(householdId, b.entityId);
  const tipo = b.tipo ?? "despesa";
  await validarOrigemFixa(householdId, tipo, b.accountId);
  if (b.categoryId) await assertCategoryVisible(householdId, b.categoryId);
  if (b.inicio && b.fim && b.fim < b.inicio) {
    throw new ApiError("O mês de fim é anterior ao de início.", 400, "VALIDACAO");
  }
  const parcelasPagasAntes = validarParcelasPagasAntes(b.parcelasPagasAntes);
  const id = newId();
  const inicio = b.inicio ?? mesDeHojeSP();
  // Gera a partir do D0 se o inicio e' anterior a trava.
  const gerarAPartirDe = clampMesD0(inicio, await inicioControleDaCasa(householdId));
  await sql`INSERT INTO bills (id, household_id, entity_id, name, amount, due_day, recurring, tipo, account_id, category_id, inicio, fim, ativa, gerar_a_partir_de, parcelas_pagas_antes, created_at)
    VALUES (${id}, ${householdId}, ${b.entityId}, ${b.name}, ${toCents(Math.abs(b.amount))}, ${b.dueDay}, ${b.recurring !== false}, ${tipo}, ${b.accountId ?? null}, ${b.categoryId ?? null}, ${inicio}, ${b.fim ?? null}, ${b.ativa !== false}, ${gerarAPartirDe}, ${parcelasPagasAntes}, ${nowIso()})`;
  const [row] = await sql`SELECT * FROM bills WHERE id = ${id}`;
  const extras = await extrasBills(householdId, [row]);
  return shapeBill(row, new Date(), undefined, extras);
}

export async function updateBill(householdId: string, id: string, patch: Row): Promise<Row> {
  const [cur] = await sql`SELECT * FROM bills WHERE id = ${id} AND household_id = ${householdId}`;
  if (!cur) throw new ApiError("Conta a pagar não encontrada", 404);
  const tipo = patch.tipo ?? cur.tipo ?? "despesa";
  const accountId = patch.accountId === undefined ? cur.account_id : patch.accountId;
  await validarOrigemFixa(householdId, tipo, accountId);
  if (patch.categoryId) await assertCategoryVisible(householdId, patch.categoryId);
  const inicio = patch.inicio === undefined ? cur.inicio : patch.inicio;
  const fim = patch.fim === undefined ? cur.fim : patch.fim;
  if (inicio && fim && fim < inicio) {
    throw new ApiError("O mês de fim é anterior ao de início.", 400, "VALIDACAO");
  }
  const ativa = patch.ativa === undefined ? cur.ativa : !!patch.ativa;
  // Retomar grava o guard anti-retroativo: meses pausados nao geram
  // depois (D-F4e). Pausar/encerrar nao apaga o que ja foi gerado.
  const retomando = patch.ativa === true && cur.ativa === false;
  const gerarAPartirDe = clampMesD0(
    retomando
      ? mesDeHojeSP()
      : patch.inicio !== undefined && patch.inicio
      ? patch.inicio
      : cur.gerar_a_partir_de,
    await inicioControleDaCasa(householdId)
  );
  const next = {
    name: patch.name ?? cur.name,
    amount: patch.amount === undefined ? Math.abs(Number(cur.amount)) : toCents(Math.abs(patch.amount)),
    dueDay: patch.dueDay === undefined ? cur.due_day : patch.dueDay,
    recurring: patch.recurring === undefined ? cur.recurring : !!patch.recurring,
    categoryId: patch.categoryId === undefined ? cur.category_id : patch.categoryId,
    lastPaidAt:
      patch.pagar === true
        ? nowIso()
        : patch.pagar === false
        ? null
        : patch.lastPaidAt === undefined
        ? cur.last_paid_at
        : patch.lastPaidAt,
  };
  const parcelasPagasAntes =
    patch.parcelasPagasAntes === undefined
      ? Number(cur.parcelas_pagas_antes ?? 0)
      : validarParcelasPagasAntes(patch.parcelasPagasAntes);
  await sql`UPDATE bills SET name = ${next.name}, amount = ${next.amount}, due_day = ${next.dueDay}, recurring = ${next.recurring}, tipo = ${tipo}, account_id = ${accountId ?? null}, category_id = ${next.categoryId ?? null}, inicio = ${inicio ?? null}, fim = ${fim ?? null}, ativa = ${ativa}, gerar_a_partir_de = ${gerarAPartirDe ?? null}, parcelas_pagas_antes = ${parcelasPagasAntes}, last_paid_at = ${next.lastPaidAt} WHERE id = ${id}`;
  const [row] = await sql`SELECT * FROM bills WHERE id = ${id}`;
  const extras = await extrasBills(householdId, [row]);
  return shapeBill(row, new Date(), undefined, extras);
}

export async function deleteBill(
  householdId: string,
  id: string,
  userId?: string | null
): Promise<{ exclusaoId: string | null }> {
  const [linha] = await sql`
    SELECT * FROM bills WHERE id = ${id} AND household_id = ${householdId}
  `;
  if (!linha) return { exclusaoId: null };
  let exclusaoId: string | null = null;
  await inTransaction(async (tx) => {
    exclusaoId = await gravarRetrato(tx, householdId, userId, "conta_fixa", {
      tabelas: { bills: [linha] },
      saldos: [],
    });
    await tx`DELETE FROM bills WHERE id = ${id} AND household_id = ${householdId}`;
  });
  return { exclusaoId };
}

// ---------- Relatorios ----------

// Receita x despesa dos ultimos N meses (valores em reais).
export async function monthlySummary(householdId: string, months = 6, entityId?: string | null): Promise<Row[]> {
  const limite = Math.min(Math.max(months, 1), 36);
  const rows = await sql`
    SELECT substr(t.date, 1, 7) AS mes,
           COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount_cents ELSE 0 END), 0) AS receita,
           COALESCE(SUM(CASE WHEN t.type = 'expense' THEN t.amount_cents ELSE 0 END), 0) AS despesa
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    WHERE a.household_id = ${householdId} ${entityId ? sql`AND a.entity_id = ${entityId}` : sql``}
    GROUP BY mes
    ORDER BY mes DESC
    LIMIT ${limite}
  `;

  return rows
    .slice()
    .reverse()
    .map((r) => {
      const receita = toReais(r.receita);
      const despesa = toReais(r.despesa);
      return { mes: r.mes, receita, despesa, saldo: receita - despesa };
    });
}

// Gasto por categoria num mes (valores em reais).
export async function spendingByCategory(householdId: string, month: number, year: number, entityId?: string | null): Promise<Row[]> {
  const chave = chaveMes(month, year);
  const rows = await sql`
    SELECT c.id AS id, c.name AS name, c.icon AS icon,
           COALESCE(SUM(t.amount_cents), 0) AS gasto
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    JOIN categories c ON c.id = t.category_id
    WHERE t.type = 'expense' AND a.household_id = ${householdId} AND substr(t.date, 1, 7) = ${chave} ${entityId ? sql`AND a.entity_id = ${entityId}` : sql``}
    GROUP BY c.id, c.name, c.icon
    HAVING COALESCE(SUM(t.amount_cents), 0) > 0
    ORDER BY gasto DESC
  `;
  return rows.map((r) => ({ id: r.id, name: r.name, icon: r.icon, gasto: toReais(r.gasto) }));
}

// ---------- Acerto do mes (1.1.0) ----------

// Contatos das pessoas da divisao (telefone/Pix por pessoa, 0035),
// indexados pelo nome normalizado.
export async function contatosPessoasDivisao(
  householdId: string
): Promise<Map<string, Row>> {
  const rows = await sql`
    SELECT nome, nome_normalizado, telefone, pix_key
    FROM pessoas_divisao_contatos WHERE household_id = ${householdId}
  `;
  return new Map(
    rows.map((r) => [
      r.nome_normalizado as string,
      { nome: r.nome, telefone: r.telefone ?? null, pixKey: r.pix_key ?? null },
    ])
  );
}

// Cadastra/atualiza telefone e Pix de uma pessoa da divisao. Telefone
// e' guardado ja normalizado (digitos com DDI) ou null; Pix vazio limpa.
export async function salvarContatoPessoa(
  householdId: string,
  contato: { nome: string; telefone?: string | null; pixKey?: string | null }
): Promise<Row> {
  const nomeLimpo = contato.nome.trim().replace(/\s+/g, " ");
  if (!nomeLimpo) throw new ApiError("Informe o nome da pessoa.", 400, "VALIDACAO");
  const telefoneBruto = contato.telefone?.trim() ? contato.telefone.trim() : null;
  const telefone = normalizarTelefoneWhatsApp(telefoneBruto);
  if (telefoneBruto && !telefone) {
    throw new ApiError(
      "Telefone inválido: informe DDD + número (ex.: 11 99999-0000).",
      400,
      "VALIDACAO"
    );
  }
  const pixKey = contato.pixKey?.trim() ? contato.pixKey.trim() : null;
  const ts = nowIso();
  await sql`
    INSERT INTO pessoas_divisao_contatos
      (id, household_id, nome, nome_normalizado, telefone, pix_key, created_at, updated_at)
    VALUES (${newId()}, ${householdId}, ${nomeLimpo},
            ${normalizarNomePessoa(nomeLimpo)}, ${telefone}, ${pixKey}, ${ts}, ${ts})
    ON CONFLICT (household_id, nome_normalizado)
    DO UPDATE SET nome = EXCLUDED.nome, telefone = EXCLUDED.telefone,
                  pix_key = EXCLUDED.pix_key, updated_at = EXCLUDED.updated_at
  `;
  return { nome: nomeLimpo, telefone, pixKey };
}

// Pessoas ja usadas em divisoes + membros da casa, para o campo de nome
// sugerir em vez de fazer digitar tudo de novo. Inclui o contato
// (telefone/Pix) quando cadastrado.
export async function listPessoasDivisao(householdId: string): Promise<Row[]> {
  const [usadas, membros, contatos] = await Promise.all([
    sql`SELECT DISTINCT person_name, person_user_id FROM transaction_splits
        WHERE household_id = ${householdId} ORDER BY person_name ASC`,
    listHouseholdMembers(householdId),
    contatosPessoasDivisao(householdId),
  ]);
  const porNome = new Map<string, Row>();
  for (const m of membros) {
    porNome.set(normalizarNomePessoa(m.name), { nome: m.name, userId: m.id, membro: true });
  }
  for (const u of usadas) {
    const chave = normalizarNomePessoa(u.person_name);
    if (!porNome.has(chave)) {
      porNome.set(chave, { nome: u.person_name, userId: u.person_user_id, membro: Boolean(u.person_user_id) });
    }
  }
  for (const [chave, pessoa] of porNome) {
    const contato = contatos.get(chave);
    pessoa.telefone = contato?.telefone ?? null;
    pessoa.pixKey = contato?.pixKey ?? null;
  }
  return [...porNome.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

function shapeItemAcerto(r: Row): Row {
  return {
    id: r.id,
    transactionId: r.transaction_id,
    pessoa: r.person_name,
    userId: r.person_user_id,
    descricao: r.description,
    data: r.date,
    total: toReais(r.amount_cents),
    totalCents: Number(r.amount_cents),
    parte: toReais(r.share_cents),
    parteCents: Number(r.share_cents),
    status: r.status,
    // Gasto dividido: a pessoa deve a parte. Receita dividida: a parte
    // e' dela, entao a casa deve para ela.
    direcao: r.type === "expense" ? "a_receber" : "a_pagar",
    parcela: r.installment_number,
    parcelaTotal: r.installment_total,
  };
}

// Itens do acerto de um mes, agrupados por pessoa com os saldos.
export async function acertoDoMes(householdId: string, month: string): Promise<Row> {
  // Acerto pre-D0 e' passado: nao cobra ninguem no presente.
  const antesD0 = antesDoInicioControle(
    month,
    await inicioControleDaCasa(householdId)
  );
  const rows = await sql`
    SELECT s.id, s.transaction_id, s.person_name, s.person_user_id, s.share_cents, s.status,
           t.description, t.date, t.amount_cents, t.type,
           t.installment_number, t.installment_total
    FROM transaction_splits s
    JOIN transactions t ON t.id = s.transaction_id
    WHERE s.household_id = ${householdId} AND s.month = ${month}
      AND ${!antesD0}
    ORDER BY s.person_name ASC, t.date ASC, t.id ASC
  `;
  const itens = rows.map(shapeItemAcerto);
  const porPessoa = new Map<string, Row>();
  for (const item of itens) {
    const chave = item.pessoa.toLowerCase();
    const atual = porPessoa.get(chave) ?? {
      pessoa: item.pessoa,
      userId: item.userId,
      aReceber: 0,
      aPagar: 0,
      saldo: 0,
      acertado: 0,
      itens: [] as Row[],
    };
    atual.itens.push(item);
    if (item.status === "acertado") atual.acertado += item.parte;
    else if (item.direcao === "a_receber") atual.aReceber += item.parte;
    else atual.aPagar += item.parte;
    atual.saldo = atual.aReceber - atual.aPagar;
    porPessoa.set(chave, atual);
  }
  const [casa, contatos] = await Promise.all([
    getHousehold(householdId),
    contatosPessoasDivisao(householdId),
  ]);
  const pessoas = [...porPessoa.values()].sort((a, b) =>
    a.pessoa.localeCompare(b.pessoa, "pt-BR")
  );
  for (const p of pessoas) {
    const contato = contatos.get(normalizarNomePessoa(p.pessoa));
    // Telefone abre o WhatsApp direto na pessoa; Pix dela entra na
    // mensagem quando eu devo (o da casa, quando ela me deve).
    p.telefone = contato?.telefone ?? null;
    p.pixKey = contato?.pixKey ?? null;
  }
  return {
    month,
    pixKey: casa?.pixKey ?? null,
    pessoas,
  };
}

// Marca/desmarca acerto: por ids de split ou por pessoa+mes inteiro.
export async function marcarAcertado(
  householdId: string,
  alvo: { ids?: string[]; pessoa?: string; month?: string },
  acertado: boolean
): Promise<{ alterados: number }> {
  const status = acertado ? "acertado" : "pendente";
  const quando = acertado ? nowIso() : null;
  let alterados = 0;
  if (alvo.ids?.length) {
    // Valida TODOS os ids antes de atualizar: se algum nao for da casa,
    // nada muda (sem update parcial).
    const encontrados = await sql`
      SELECT id FROM transaction_splits
      WHERE household_id = ${householdId} AND id = ANY(${alvo.ids})
    `;
    if (encontrados.length !== alvo.ids.length) {
      throw new ApiError("Algum item do acerto não foi encontrado.", 404);
    }
    const rows = await sql`
      UPDATE transaction_splits SET status = ${status}, settled_at = ${quando}
      WHERE household_id = ${householdId} AND id = ANY(${alvo.ids})
      RETURNING id
    `;
    alterados = rows.length;
  } else if (alvo.pessoa && alvo.month) {
    const rows = await sql`
      UPDATE transaction_splits SET status = ${status}, settled_at = ${quando}
      WHERE household_id = ${householdId} AND month = ${alvo.month}
        AND lower(person_name) = ${alvo.pessoa.toLowerCase()}
      RETURNING id
    `;
    alterados = rows.length;
    if (alterados === 0) throw new ApiError("Nenhum item de acerto para essa pessoa neste mês.", 404);
  } else {
    throw new ApiError("Informe os itens ou a pessoa e o mês do acerto.", 400, "VALIDACAO");
  }
  return { alterados };
}

// Remove uma divisao (a pessoa saiu do rateio). O lancamento continua
// inteiro - divisao nunca mexeu no total.
export async function removerSplit(
  householdId: string,
  id: string,
  userId?: string | null
): Promise<{ exclusaoId: string }> {
  const [linha] = await sql`
    SELECT * FROM transaction_splits
    WHERE household_id = ${householdId} AND id = ${id}
  `;
  if (!linha) throw new ApiError("Divisão não encontrada", 404);
  let exclusaoId = "";
  await inTransaction(async (tx) => {
    exclusaoId = await gravarRetrato(tx, householdId, userId, "divisao_gasto", {
      tabelas: { transaction_splits: [linha] },
      saldos: [],
    });
    await tx`DELETE FROM transaction_splits WHERE household_id = ${householdId} AND id = ${id}`;
  });
  return { exclusaoId };
}

// ---------- Cartoes: fatura, estorno e pagamento (1.2.0) ----------
//
// A fatura e' DERIVADA, nunca gravada: ela nasce dos lancamentos do
// cartao + pagamentos, pelas regras puras de cartao.ts. Gravar fatura
// criaria uma segunda fonte da verdade que divergiria do ledger no
// primeiro estorno ou edicao.

function configDoCartao(conta: Row): ConfigCartao | null {
  if (conta.type !== "CARTAO") return null;
  if (conta.closing_day == null || conta.due_day == null) return null;
  return {
    limiteCents: conta.card_limit_cents == null ? null : Number(conta.card_limit_cents),
    diaFechamento: Number(conta.closing_day),
    diaVencimento: Number(conta.due_day),
  };
}

// Lancamentos de TODOS os cartoes numa consulta (account_id = ANY):
// listCartoes fazia 2 consultas por cartao (lancamentos + pagamentos)
// em toda abertura do Inicio/sino. O mapeamento e o mesmo do singular.
async function lancamentosDosCartoes(accountIds: string[], executor: typeof sql | postgres.TransactionSql = sql): Promise<Map<string, LancamentoCartao[]>> {
  const porConta = new Map<string, LancamentoCartao[]>(accountIds.map((id) => [id, []]));
  if (accountIds.length === 0) return porConta;
  const rows = await executor`
    SELECT t.account_id, t.id, t.description, t.date, t.type, t.amount_cents, t.paid_at, t.consumir_limite,
           t.installment_number, t.installment_total, t.estorno_of_id,
           t.fingerprint, t.created_at, t.bill_id, t.occurrence_month,
           t.installment_group_id, b.gerar_a_partir_de AS bill_gerar,
           a.closing_day, a.due_day,
           h.inicio_controle AS d0,
           c.name AS categoria_nome, c.icon AS categoria_icone
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    JOIN households h ON h.id = a.household_id
    LEFT JOIN bills b ON b.id = t.bill_id
    LEFT JOIN categories c ON c.id = t.category_id
    WHERE t.account_id = ANY(${accountIds}) AND t.type IN ('expense', 'estorno')
      -- Fatura: item pre-D0 e' passado (ja esta no saldo inicial da
      -- data de corte); nao entra no total/restante do presente.
      AND (h.inicio_controle IS NULL
           OR substr(t.date, 1, 7) >= h.inicio_controle)
    ORDER BY t.date ASC, t.id ASC
  `;
  // Marca de "ja estornado" por varredura do vinculo em TODOS os
  // lancamentos do cartao (o estorno pode cair em outra fatura).
  const idsEstornados = new Set(
    rows.filter((r) => r.type === "estorno" && r.estorno_of_id).map((r) => r.estorno_of_id as string)
  );
  for (const r of rows) {
    porConta.get(r.account_id)?.push({
    id: r.id,
    descricao: r.description,
    data: r.date,
    estornado: idsEstornados.has(r.id),
    valorCents: r.type === "estorno" ? -Number(r.amount_cents) : Number(r.amount_cents),
    tipo: r.type === "estorno" ? ("estorno" as const) : ("compra" as const),
    parcela: r.installment_number,
    parcelaTotal: r.installment_total,
    estornoDeId: r.estorno_of_id ?? null,
    categoriaNome: r.categoria_nome ?? null,
    categoriaIcone: r.categoria_icone ?? null,
    pago: r.paid_at != null,
    consumirLimite: r.consumir_limite !== false,
    // Legado futuro/pre-D0 da primeira importacao: nao vira vencida
    // aqui nem no sino; quem apaga e' o restore ao reimportar.
    legado: ehLegadoImportado(
      {
        data: r.date,
        parcelaTotal: r.installment_total,
        fingerprint: r.fingerprint ?? null,
        // created_at e' ISO UTC; a data da importacao em Sao Paulo.
        criadoEm: r.created_at
          ? new Date(new Date(r.created_at).getTime() - 3 * 3600_000).toISOString().slice(0, 10)
          : null,
        billId: r.bill_id ?? null,
        occurrenceMonth: r.occurrence_month ?? null,
        gerarAPartirDe: r.bill_gerar ?? null,
        installmentGroupId: r.installment_group_id ?? null,
        diaFechamento: r.closing_day ?? null,
        diaVencimento: r.due_day ?? null,
      },
      r.d0 ?? null
    ),
    });
  }
  return porConta;
}

async function lancamentosDoCartao(accountId: string, executor: typeof sql | postgres.TransactionSql = sql): Promise<LancamentoCartao[]> {
  return (await lancamentosDosCartoes([accountId], executor)).get(accountId) ?? [];
}

async function pagamentosDosCartoes(accountIds: string[], executor: typeof sql | postgres.TransactionSql = sql): Promise<Map<string, PagamentoFatura[]>> {
  const porConta = new Map<string, PagamentoFatura[]>(accountIds.map((id) => [id, []]));
  if (accountIds.length === 0) return porConta;
  const rows = await executor`
    SELECT cp.account_id, cp.fatura_month, cp.amount_cents, cp.date
    FROM card_payments cp
    JOIN accounts a ON a.id = cp.account_id
    JOIN households h ON h.id = a.household_id
    WHERE cp.account_id = ANY(${accountIds})
      AND (h.inicio_controle IS NULL
           OR cp.fatura_month >= h.inicio_controle)
    ORDER BY cp.date ASC
  `;
  for (const r of rows) {
    porConta.get(r.account_id)?.push({
      mesFatura: r.fatura_month,
      valorCents: Number(r.amount_cents),
      data: r.date,
    });
  }
  return porConta;
}

async function pagamentosDoCartao(accountId: string, executor: typeof sql | postgres.TransactionSql = sql): Promise<PagamentoFatura[]> {
  const rows = await executor`
    SELECT cp.fatura_month, cp.amount_cents, cp.date
    FROM card_payments cp
    JOIN accounts a ON a.id = cp.account_id
    JOIN households h ON h.id = a.household_id
    WHERE cp.account_id = ${accountId}
      AND (h.inicio_controle IS NULL
           OR cp.fatura_month >= h.inicio_controle)
    ORDER BY cp.date ASC
  `;
  return rows.map((r) => ({
    mesFatura: r.fatura_month,
    valorCents: Number(r.amount_cents),
    data: r.date,
  }));
}

function shapeFatura(f: ReturnType<typeof montarFaturas>[number]): Row {
  return {
    mesFatura: f.mesFatura,
    fechamento: f.fechamento,
    vencimento: f.vencimento,
    total: toReais(f.totalCents),
    pago: toReais(f.pagoCents),
    restante: toReais(f.restanteCents),
    // Legado importado aguardando limpeza do restore + restante sem ele
    // (e' o restanteReal que decide vencida/alerta do sino).
    legado: toReais(f.legadoCents),
    restanteReal: toReais(f.restanteRealCents),
    status: f.status,
    itens: f.itens.map((i) => ({
      id: i.id,
      descricao: i.descricao,
      data: i.data,
      valor: toReais(i.valorCents),
      tipo: i.tipo,
      parcela: i.parcela ?? null,
      parcelaTotal: i.parcelaTotal ?? null,
      estornoDeId: i.estornoDeId ?? null,
      estornado: i.estornado === true,
      categoria: i.categoriaNome ?? null,
      categoriaIcone: i.categoriaIcone ?? null,
      legado: i.legado === true,
    })),
  };
}

async function faturasDaConta(conta: Row, executor: typeof sql | postgres.TransactionSql = sql): Promise<{ cfg: ConfigCartao; faturas: ReturnType<typeof montarFaturas> } | null> {
  const cfg = configDoCartao(conta);
  if (!cfg) return null;
  const [lancamentos, pagamentos] = await Promise.all([
    lancamentosDoCartao(conta.id, executor),
    pagamentosDoCartao(conta.id, executor),
  ]);
  return { cfg, faturas: montarFaturas(lancamentos, pagamentos, cfg, dataDeHojeSP()) };
}

// Cartoes da casa com o resumo da fatura - alimenta o cartao visual do
// Início e de Contas e cartões. Cartao sem fechamento/vencimento volta
// com configurado=false para a tela pedir a configuracao.
export async function listCartoes(
  householdId: string,
  opcoes: { leve?: boolean } = {}
): Promise<Row[]> {
  const contas = await sql`
    SELECT * FROM accounts
    WHERE household_id = ${householdId} AND type = 'CARTAO' AND archived = false
    ORDER BY created_at ASC
  `;
  if (contas.length === 0) return [];
  const leve = opcoes.leve === true;
  const ids = contas.map((c) => c.id as string);
  // Uma onda so, independente do numero de cartoes: lancamentos e
  // pagamentos de todos em 2 consultas (eram 2 POR cartao) e, no modo
  // completo, a composicao agrupada (eram 2 por cartao no shape).
  // Leve (Inicio/sino): sem composicao do saldo (varredura do
  // historico) e sem itens de fatura no payload; os numeros do
  // resumo sao os MESMOS (mesmo montarFaturas/resumirCartao).
  const [lancamentos, pagamentos, bases] = await Promise.all([
    lancamentosDosCartoes(ids),
    pagamentosDosCartoes(ids),
    leve
      ? Promise.resolve(
          contas.map((conta) => ({
            id: conta.id,
            name: conta.name,
            institution: conta.institution ?? null,
            type: conta.type,
            // Frente do card no Inicio: limite/fechamento/vencimento
            // sem pagar a composicao completa do modo leve.
            cardLimit:
              conta.card_limit_cents == null ? null : toReais(Number(conta.card_limit_cents)),
            closingDay: conta.closing_day == null ? null : Number(conta.closing_day),
            dueDay: conta.due_day == null ? null : Number(conta.due_day),
          }))
        )
      : shapeAccounts(contas),
  ]);
  const hoje = dataDeHojeSP();
  return contas.map((conta, i) => {
    const base = bases[i];
    const cfg = configDoCartao(conta);
    if (!cfg) return { ...base, configurado: false, resumo: null, faturas: [] };
    const faturas = montarFaturas(
      lancamentos.get(conta.id) ?? [],
      pagamentos.get(conta.id) ?? [],
      cfg,
      hoje
    );
    const resumo = resumirCartao(faturas, cfg, hoje);
    const fatura = (f: Parameters<typeof shapeFatura>[0]) => {
      const shaped = shapeFatura(f);
      if (leve) delete shaped.itens;
      return shaped;
    };
    return {
      ...base,
      configurado: true,
      resumo: {
        devido: toReais(resumo.devidoCents),
        limiteDisponivel: resumo.limiteDisponivelCents == null ? null : toReais(resumo.limiteDisponivelCents),
        usoLimitePct: resumo.usoLimitePct,
        faturaAberta: resumo.faturaAberta ? fatura(resumo.faturaAberta) : null,
        faturaAPagar: resumo.faturaAPagar ? fatura(resumo.faturaAPagar) : null,
        futuras: toReais(resumo.futurasCents),
      },
      faturas: faturas.map(fatura),
    };
  });
}

export async function getFaturasCartao(householdId: string, accountId: string): Promise<Row> {
  const [conta] = await sql`SELECT * FROM accounts WHERE id = ${accountId} AND household_id = ${householdId}`;
  if (!conta) throw new ApiError("Conta não encontrada", 404);
  if (conta.type !== "CARTAO") throw new ApiError("Esta conta não é um cartão de crédito.", 400, "VALIDACAO");
  const base = await shapeAccount(conta);
  const dados = await faturasDaConta(conta);
  if (!dados) return { ...base, configurado: false, resumo: null, faturas: [] };
  const resumo = resumirCartao(dados.faturas, dados.cfg, dataDeHojeSP());
  return {
    ...base,
    configurado: true,
    resumo: {
      devido: toReais(resumo.devidoCents),
      limiteDisponivel: resumo.limiteDisponivelCents == null ? null : toReais(resumo.limiteDisponivelCents),
      usoLimitePct: resumo.usoLimitePct,
      faturaAberta: resumo.faturaAberta ? shapeFatura(resumo.faturaAberta) : null,
      faturaAPagar: resumo.faturaAPagar ? shapeFatura(resumo.faturaAPagar) : null,
      futuras: toReais(resumo.futurasCents),
    },
    faturas: dados.faturas.map(shapeFatura),
  };
}

// Faturas que vencem num mes, no formato da tela A pagar. So cartao
// configurado entra; o resto continua compra a compra.
async function faturasAPagarDoMes(householdId: string, month: string): Promise<Row[]> {
  const contas = await sql`
    SELECT a.*, e.owner_id AS dono_id, u.name AS dono_nome
    FROM accounts a
    LEFT JOIN entities e ON e.id = a.entity_id
    LEFT JOIN users u ON u.id = e.owner_id
    WHERE a.household_id = ${householdId} AND a.type = 'CARTAO' AND a.archived = false
      AND a.closing_day IS NOT NULL AND a.due_day IS NOT NULL
  `;
  const hoje = dataDeHojeSP();
  const itens: Row[] = [];
  for (const conta of contas) {
    const dados = await faturasDaConta(conta);
    if (!dados) continue;
    for (const f of dados.faturas) {
      if (f.mesFatura !== month) continue;
      if (f.totalCents <= 0 && f.restanteCents === 0) continue;
      // Legado importado nao vira "atrasado": so o restante real atrasa.
      const status =
        f.restanteCents === 0
          ? "pago"
          : f.vencimento < hoje && f.restanteRealCents > 0
            ? "atrasado"
            : "em_aberto";
      const pagamentos = await pagamentosDoCartao(conta.id);
      const ultimoPagamento = pagamentos.filter((p) => p.mesFatura === month).at(-1);
      itens.push({
        id: `fatura:${conta.id}:${month}`,
        accountId: conta.id,
        mesFatura: month,
        descricao: `Fatura ${conta.name}`,
        total: toReais(f.totalCents),
        pago: toReais(f.pagoCents),
        restante: toReais(f.restanteCents),
        vencimento: f.vencimento,
        pagoEm: status === "pago" ? (ultimoPagamento?.data ?? f.vencimento) : null,
        status,
        conta: conta.name,
        dono: conta.dono_nome ?? null,
        donoId: conta.dono_id ?? null,
      });
    }
  }
  return itens;
}

// Alertas de fatura para o sino: vencida ou vencendo em ate 3 dias,
// ainda com valor a pagar.
export async function alertasDeFatura(householdId: string): Promise<Row[]> {
  const cartoes = await listCartoes(householdId);
  const hoje = dataDeHojeSP();
  const alertas: Row[] = [];
  for (const cartao of cartoes) {
    if (!cartao.configurado) continue;
    for (const f of cartao.faturas as Row[]) {
      // Sino so alerta o restante real: legado futuro/pre-D0 nao alerta
      // como vencida (quem limpa e' o restore ao reimportar).
      const restanteReal = f.restanteReal ?? f.restante;
      if (restanteReal <= 0) continue;
      // Sino so fatura fechada/vencendo, nunca aberta/futura.
      if (f.status && !["fechada", "vencida", "parcial"].includes(f.status)) continue;
      const dias = Math.round(
        (new Date(`${f.vencimento}T12:00:00Z`).getTime() - new Date(`${hoje}T12:00:00Z`).getTime()) / 86_400_000
      );
      if (dias <= 3) {
        alertas.push({
          accountId: cartao.id,
          cartao: cartao.name,
          mesFatura: f.mesFatura,
          valor: restanteReal,
          vencimento: f.vencimento,
          vencida: dias < 0,
          diasAteVencer: dias,
        });
      }
    }
  }
  return alertas.sort((a, b) => a.vencimento.localeCompare(b.vencimento));
}

// Estorno em 1 toque (botao ↩ na despesa): cria o estorno PRONTO -
// data de hoje, valor integral e mesma conta/cartao do original,
// categoria "Estorno", descricao "Estorno · <original>", vinculado
// pelo estorno_of_id. Vale para cartao E conta (o caminho antigo,
// createEstorno, era so cartao e com valor/data digitados; continua
// existindo para a API legada). Antes de criar, grava o retrato
// COMPLETO do original nas exclusoes restauraveis (tipo "estorno"):
// o Desfazer apaga o estorno e restaura o original inteiro pelo
// retrato - ver desfazerEstornoAutomatico.
export async function estornarLancamento(
  householdId: string,
  p: {
    transactionId: string;
    createdById?: string | null;
    // NOVO-07: "compra" (so faz sentido numa parcela) estorna todas as
    // parcelas ainda nao estornadas da compra, num retrato so.
    escopo?: "parcela" | "compra";
  }
): Promise<{ estorno: Row; exclusaoId: string; estornados: number }> {
  const [original] = await sql`
    SELECT t.*, a.type AS account_type, a.closing_day, a.due_day,
           b.gerar_a_partir_de AS bill_gerar, h.inicio_controle AS d0
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    JOIN households h ON h.id = a.household_id
    LEFT JOIN bills b ON b.id = t.bill_id
    WHERE t.id = ${p.transactionId} AND a.household_id = ${householdId}
  `;
  if (!original) throw new ApiError("Lançamento não encontrado", 404);
  if (original.type === "estorno") {
    throw new ApiError("Isso já é o estorno — o dinheiro já voltou. Para desfazer, apague o estorno.", 400, "VALIDACAO");
  }
  if (original.type !== "expense") {
    throw new ApiError("Estorno só cabe em despesa: receita, transferência, rendimento e pagamento de fatura não se estornam.", 400, "VALIDACAO");
  }
  const legadoDe = (linha: Row): boolean =>
    ehLegadoImportado(
      {
        data: linha.date,
        parcelaTotal: linha.installment_total,
        fingerprint: linha.fingerprint ?? null,
        criadoEm: linha.created_at
          ? new Date(new Date(linha.created_at).getTime() - 3 * 3600_000).toISOString().slice(0, 10)
          : null,
        billId: linha.bill_id ?? null,
        occurrenceMonth: linha.occurrence_month ?? null,
        gerarAPartirDe: linha.bill_gerar ?? null,
        installmentGroupId: linha.installment_group_id ?? null,
        diaFechamento: linha.closing_day ?? null,
        diaVencimento: linha.due_day ?? null,
      },
      linha.d0 ?? null
    );
  const legado = legadoDe(original);
  // Duplicar e' bloqueado pela VARREDURA do vinculo (nao por flag).
  const [filho] = await sql`
    SELECT id FROM transactions
    WHERE estorno_of_id = ${p.transactionId} AND type = 'estorno' LIMIT 1
  `;
  if (!podeEstornar({ type: original.type, legado, temEstorno: Boolean(filho) })) {
    throw new ApiError(
      filho
        ? "Esta despesa já foi estornada — o dinheiro já voltou. Para refazer, apague o estorno dela."
        : "Este item é de importação antiga (antes do início do controle) e não entra nos números de verdade — por isso não dá para estornar.",
      409,
      "VALIDACAO"
    );
  }

  // Categoria "Estorno" (a da casa ou a padrao; cria na casa se nao ha).
  const categoria = await upsertCategoryByName("Estorno", "↩️", false, householdId);
  const categoriaEstornoId = (categoria.id as string) ?? null;

  // Alvos do estorno: normalmente so o lancamento tocado. NOVO-07:
  // com escopo "compra" numa parcela, os alvos sao TODAS as parcelas
  // ainda nao estornadas (e nao legadas) da compra - cada uma ganha
  // seu proprio estorno, mas todos dividem o MESMO retrato de
  // Desfazer, que restaura a compra inteira de uma vez.
  type AlvoEstorno = { original: Row; linhaOriginal: Row; splits: Row[] };
  const [linhaOriginal] = await sql`SELECT * FROM transactions WHERE id = ${p.transactionId}`;
  const splits = await sql`
    SELECT * FROM transaction_splits
    WHERE household_id = ${householdId} AND transaction_id = ${p.transactionId}
  `;
  const alvos: AlvoEstorno[] = [{ original, linhaOriginal, splits }];
  if (p.escopo === "compra" && ehParcelaDeCompra(original)) {
    const parcelas = await sql`
      SELECT t.*, a.type AS account_type, a.closing_day, a.due_day,
             b.gerar_a_partir_de AS bill_gerar, h.inicio_controle AS d0,
             EXISTS (SELECT 1 FROM transactions e
                     WHERE e.estorno_of_id = t.id AND e.type = 'estorno') AS tem_estorno
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      JOIN households h ON h.id = a.household_id
      LEFT JOIN bills b ON b.id = t.bill_id
      WHERE t.installment_group_id = ${original.installment_group_id}
        AND t.type = 'expense' AND a.household_id = ${householdId}
      ORDER BY t.installment_number ASC NULLS LAST, t.date ASC, t.id ASC
    `;
    const elegiveis = parcelasParaEstornarCompra(
      parcelas.map((parc) => ({
        linha: parc,
        id: parc.id as string,
        temEstorno: parc.tem_estorno === true,
        legado: legadoDe(parc),
      }))
    );
    alvos.length = 0;
    for (const { linha } of elegiveis) {
      if (linha.id === p.transactionId) {
        alvos.push({ original: linha, linhaOriginal, splits });
      } else {
        const [linhaPura] = await sql`SELECT * FROM transactions WHERE id = ${linha.id}`;
        const splitsParcela = await sql`
          SELECT * FROM transaction_splits
          WHERE household_id = ${householdId} AND transaction_id = ${linha.id}
        `;
        alvos.push({ original: linha, linhaOriginal: linhaPura, splits: splitsParcela });
      }
    }
    // A parcela tocada ja passou nas validacoes acima (nao legada,
    // sem estorno): ela esta garantida entre as elegiveis.
    if (alvos.length === 0) alvos.push({ original, linhaOriginal, splits });
  }

  const hoje = dataDeHojeSP();
  const itens = alvos.map((alvo) => ({
    estornoId: newId(),
    alvo,
    campos: montarEstornoAutomatico(
      {
        id: alvo.original.id,
        description: alvo.original.description,
        amountCents: Number(alvo.original.amount_cents),
        accountId: alvo.original.account_id,
        contaTipo: alvo.original.account_type,
        paidAt: alvo.original.paid_at ?? null,
        installmentGroupId: alvo.original.installment_group_id ?? null,
        installmentNumber: alvo.original.installment_number ?? null,
        installmentTotal: alvo.original.installment_total ?? null,
      },
      categoriaEstornoId,
      hoje
    ),
  }));
  let exclusaoId = "";
  await inTransaction(async (tx) => {
    // Retrato ANTES de mexer em qualquer coisa - e' ele que o
    // Desfazer restaura inteiro (data original inclusa). Compra
    // inteira: um retrato por parcela, todos no mesmo registro.
    const retratos = itens.map((item) => ({
      estornoId: item.estornoId,
      original: retratoDaLinha(item.alvo.linhaOriginal as Record<string, unknown>) as Row,
      splits: item.alvo.splits.map((s) => retratoDaLinha(s as Record<string, unknown>) as Row),
    }));
    exclusaoId = await gravarRetrato(tx, householdId, p.createdById, "estorno", {
      tabelas: {},
      saldos: [],
      ...(retratos.length === 1
        ? { estorno: retratos[0] }
        : { estorno: retratos[0], estornos: retratos }),
    });
    for (const item of itens) {
      const { campos } = item;
      const alvoOriginal = item.alvo.original;
      await tx`INSERT INTO transactions
        (id, account_id, category_id, description, type, amount_cents, date, source,
         installment_group_id, installment_number, installment_total,
         estorno_of_id, paid_at, is_manual, created_by_id, created_at)
        VALUES (${item.estornoId}, ${campos.accountId}, ${campos.categoryId}, ${campos.description}, 'estorno',
                ${campos.amountCents}, ${campos.date}, 'manual',
                ${campos.installmentGroupId}, ${campos.installmentNumber}, ${campos.installmentTotal},
                ${campos.estornoOfId}, ${campos.paidAt}, true, ${p.createdById ?? null}, ${nowIso()})`;
      // Saldo: o estorno devolve o que a despesa tirou - so quando ela
      // de fato moveu o saldo (cartao sem parcela; conta paga). Parcela
      // e conta pendente nunca moveram, entao tambem nao devolvem.
      if (
        lancamentoMoveuSaldo({
          type: "expense",
          paidAt: alvoOriginal.paid_at,
          installmentGroupId: alvoOriginal.installment_group_id,
          contaTipo: alvoOriginal.account_type,
        })
      ) {
        await applyBalanceDelta(tx, alvoOriginal.account_id, campos.amountCents);
      }
      // Acerto recalculado como no estorno manual: cada pessoa passa a
      // dever proporcionalmente menos; o delta fica registrado para o
      // Desfazer devolver.
      if (item.alvo.splits.length > 0) {
        const ajustes = reduzirSplitsPorEstorno(
          item.alvo.splits.map((s) => ({ id: s.id, shareCents: Number(s.share_cents) })),
          Number(alvoOriginal.amount_cents),
          campos.amountCents
        );
        for (const ajuste of ajustes) {
          if (ajuste.deltaCents === 0) continue;
          await tx`UPDATE transaction_splits SET share_cents = ${ajuste.novaParteCents} WHERE id = ${ajuste.id}`;
          await tx`INSERT INTO estorno_split_adjustments
            (id, household_id, estorno_id, split_id, delta_cents, created_at)
            VALUES (${newId()}, ${householdId}, ${item.estornoId}, ${ajuste.id}, ${ajuste.deltaCents}, ${nowIso()})`;
        }
      }
    }
  });
  const [row] = await sql`SELECT * FROM transactions WHERE id = ${itens[0].estornoId}`;
  return { estorno: await shapeTransaction(row), exclusaoId, estornados: itens.length };
}

// Registra um estorno: credito no cartao ligado a compra original.
// O estorno reduz a fatura e o limite usado, recalcula o acerto das
// pessoas da divisao e NUNCA vira receita (tipo proprio, fora das
// somas de entrada das views).
export async function createEstorno(householdId: string, p: {
  transactionId: string;
  amount: number; // reais, positivo
  date: string;
  description?: string | null;
  createdById?: string | null;
}): Promise<Row> {
  const [original] = await sql`
    SELECT t.*, a.type AS account_type, a.closing_day, a.due_day
    FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE t.id = ${p.transactionId} AND a.household_id = ${householdId}
  `;
  if (!original) throw new ApiError("Lançamento não encontrado", 404);
  if (original.type !== "expense") {
    throw new ApiError("Estorno só cabe em compra (gasto) no cartão.", 400, "VALIDACAO");
  }
  if (original.account_type !== "CARTAO") {
    throw new ApiError("Estorno é do cartão de crédito: a compra precisa estar num cartão.", 400, "VALIDACAO");
  }
  const cents = toCents(Math.abs(p.amount));
  if (cents <= 0) throw new ApiError("Informe o valor do estorno.", 400, "VALIDACAO");
  const estornosAnteriores = await sql`
    SELECT amount_cents FROM transactions WHERE estorno_of_id = ${p.transactionId} AND type = 'estorno'
  `;
  const maximo = estornoMaximoCents(
    Number(original.amount_cents),
    estornosAnteriores.map((e) => Number(e.amount_cents))
  );
  if (cents > maximo) {
    throw new ApiError(
      `O estorno passa do que falta estornar desta compra (${(maximo / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}).`,
      400,
      "VALIDACAO"
    );
  }
  const data = toDateOnly(p.date);
  const id = newId();
  const descricao = p.description?.trim() || `Estorno: ${original.description}`;
  await inTransaction(async (tx) => {
    await tx`INSERT INTO transactions
      (id, account_id, category_id, description, type, amount_cents, date, source,
       installment_group_id, installment_number, installment_total,
       estorno_of_id, is_manual, created_by_id, created_at)
      VALUES (${id}, ${original.account_id}, ${original.category_id}, ${descricao}, 'estorno',
              ${cents}, ${data}, 'manual',
              ${original.installment_group_id}, ${original.installment_number}, ${original.installment_total},
              ${p.transactionId}, true, ${p.createdById ?? null}, ${nowIso()})`;
    // Credito no cartao: o saldo (negativo = devido) sobe de volta.
    // Parcela futura nunca mexeu no saldo, entao o estorno dela tambem nao.
    if (!original.installment_group_id) {
      await applyBalanceDelta(tx, original.account_id, cents);
    }
    // Acerto recalculado: cada pessoa passa a dever proporcionalmente
    // menos; o delta fica registrado para poder desfazer.
    const splits = await tx`
      SELECT id, share_cents FROM transaction_splits
      WHERE household_id = ${householdId} AND transaction_id = ${p.transactionId}
    `;
    if (splits.length > 0) {
      const ajustes = reduzirSplitsPorEstorno(
        splits.map((s) => ({ id: s.id, shareCents: Number(s.share_cents) })),
        Number(original.amount_cents),
        cents
      );
      for (const ajuste of ajustes) {
        if (ajuste.deltaCents === 0) continue;
        await tx`UPDATE transaction_splits SET share_cents = ${ajuste.novaParteCents} WHERE id = ${ajuste.id}`;
        await tx`INSERT INTO estorno_split_adjustments
          (id, household_id, estorno_id, split_id, delta_cents, created_at)
          VALUES (${newId()}, ${householdId}, ${id}, ${ajuste.id}, ${ajuste.deltaCents}, ${nowIso()})`;
      }
    }
  });
  // SEG-07: releitura pos-salvar filtrada pela casa - id sozinho
  // devolvia lancamento de outra casa se o id fosse de la.
  const [row] = await sql`
    SELECT t.* FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE t.id = ${id} AND a.household_id = ${householdId}
  `;
  return shapeTransaction(row);
}

// Desfaz um estorno: devolve as partes do acerto ao combinado original
// e o saldo do cartao ao estado anterior.
export async function deleteEstorno(householdId: string, estornoId: string): Promise<void> {
  const [estorno] = await sql`
    SELECT t.* FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE t.id = ${estornoId} AND a.household_id = ${householdId} AND t.type = 'estorno'
  `;
  if (!estorno) throw new ApiError("Estorno não encontrado", 404);
  await inTransaction(async (tx) => {
    const ajustes = await tx`
      SELECT split_id, delta_cents FROM estorno_split_adjustments
      WHERE household_id = ${householdId} AND estorno_id = ${estornoId}
    `;
    for (const ajuste of ajustes) {
      await tx`UPDATE transaction_splits
               SET share_cents = share_cents - ${Number(ajuste.delta_cents)}
               WHERE id = ${ajuste.split_id}`;
    }
    if (!estorno.installment_group_id) {
      await applyBalanceDelta(tx, estorno.account_id, -Number(estorno.amount_cents));
    }
    await tx`DELETE FROM transactions WHERE id = ${estornoId}`;
  });
}

// Paga (total ou parcial) a fatura de um mes: transfere da conta
// escolhida para o cartao e registra o pagamento. A compra ja contou
// como despesa na competencia - pagar a fatura nao gasta de novo.
export async function pagarFatura(householdId: string, p: {
  accountId: string; // o cartao
  fromAccountId: string;
  faturaMonth: string;
  amount: number; // reais, positivo
  date: string;
  createdById?: string | null;
}): Promise<Row> {
  const [conta] = await sql`SELECT * FROM accounts WHERE id = ${p.accountId} AND household_id = ${householdId}`;
  if (!conta) throw new ApiError("Conta não encontrada", 404);
  if (conta.type !== "CARTAO") throw new ApiError("Esta conta não é um cartão de crédito.", 400, "VALIDACAO");
  if (p.fromAccountId === p.accountId) {
    throw new ApiError("Escolha outra conta para pagar a fatura.", 400, "VALIDACAO");
  }
  await assertAccountInHousehold(householdId, p.fromAccountId);
  const dados = await faturasDaConta(conta);
  if (!dados) {
    throw new ApiError("Configure o fechamento e o vencimento do cartão para pagar a fatura.", 400, "VALIDACAO");
  }
  const fatura = dados.faturas.find((f) => f.mesFatura === p.faturaMonth);
  if (!fatura) throw new ApiError("Fatura não encontrada para este mês.", 404);
  const cents = toCents(Math.abs(p.amount));
  if (cents <= 0) throw new ApiError("Informe o valor do pagamento.", 400, "VALIDACAO");
  if (cents > fatura.restanteCents) {
    throw new ApiError("O pagamento passa do que falta pagar nesta fatura.", 400, "VALIDACAO");
  }
  const data = toDateOnly(p.date);
  const pagamentoId = newId();
  const groupId = await inTransaction(async (tx) => {
    const gid = await criarParTransferencia(tx, householdId, {
      fromAccountId: p.fromAccountId,
      toAccountId: p.accountId,
      amountCents: cents,
      description: `Pagamento da fatura ${conta.name}`,
      date: data,
      createdById: p.createdById,
    });
    await tx`INSERT INTO card_payments
      (id, household_id, account_id, from_account_id, transfer_group_id, fatura_month, amount_cents, date, created_by_id, created_at)
      VALUES (${pagamentoId}, ${householdId}, ${p.accountId}, ${p.fromAccountId}, ${gid},
              ${p.faturaMonth}, ${cents}, ${data}, ${p.createdById ?? null}, ${nowIso()})`;
    return gid;
  });
  return { id: pagamentoId, transferGroupId: groupId, fatura: shapeFatura(
    (await faturasDaConta(conta))!.faturas.find((f) => f.mesFatura === p.faturaMonth)!
  ) };
}

// ---------- Transferencias entre contas (1.1.0) ----------

function shapeTransferencia(saida: Row, entrada: Row, nomes: Map<string, string>): Row {
  return {
    groupId: saida.transfer_group_id,
    descricao: saida.description.replace(/^Transferência para .*$/, "Transferência"),
    valor: toReais(saida.amount_cents),
    valorCents: Number(saida.amount_cents),
    data: saida.date,
    deContaId: saida.account_id,
    deConta: nomes.get(saida.account_id) ?? null,
    paraContaId: entrada.account_id,
    paraConta: nomes.get(entrada.account_id) ?? null,
  };
}

async function nomesDasContas(householdId: string): Promise<Map<string, string>> {
  const rows = await sql`SELECT id, name FROM accounts WHERE household_id = ${householdId}`;
  return new Map(rows.map((r) => [r.id as string, r.name as string]));
}

export async function listTransfers(householdId: string, month?: string | null): Promise<Row[]> {
  const rows = await sql`
    SELECT t.* FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE a.household_id = ${householdId} AND t.type = 'transfer'
      ${month ? sql`AND substr(t.date, 1, 7) = ${month}` : sql``}
    ORDER BY t.date DESC, t.id ASC
  `;
  const nomes = await nomesDasContas(householdId);
  const grupos = new Map<string, { saida?: Row; entrada?: Row }>();
  for (const r of rows) {
    const g = grupos.get(r.transfer_group_id) ?? {};
    if (r.transfer_direction === "saida") g.saida = r;
    else g.entrada = r;
    grupos.set(r.transfer_group_id, g);
  }
  return [...grupos.values()]
    .filter((g) => g.saida && g.entrada)
    .map((g) => shapeTransferencia(g.saida!, g.entrada!, nomes));
}

// Cria o par saida/entrada e ajusta os saldos das contas manuais.
// Contas da Pluggy nao tem saldo ajustado aqui (o saldo vem do banco),
// igual aos lancamentos comuns.
async function criarParTransferencia(
  tx: postgres.TransactionSql,
  householdId: string,
  p: {
    fromAccountId: string;
    toAccountId: string;
    amountCents: number;
    description?: string | null;
    date: string;
    createdById?: string | null;
    // Importação (2.2.0): os dois lados nascem source='import' com o
    // lote e o fingerprint da linha, para o dedup continuar estável.
    importBatchId?: string | null;
    fingerprint?: string | null;
  }
): Promise<string> {
  const groupId = newId();
  const nomes = new Map<string, string>();
  for (const contaId of [p.fromAccountId, p.toAccountId]) {
    const [conta] = await tx`SELECT name FROM accounts WHERE id = ${contaId}`;
    nomes.set(contaId, conta?.name ?? "conta");
  }
  const base = p.description?.trim() || "Transferência";
  const data = toDateOnly(p.date);
  const fonte = p.importBatchId ? "import" : "transfer";
  await tx`INSERT INTO transactions
    (id, account_id, description, type, amount_cents, date, source, transfer_group_id, transfer_direction, import_batch_id, fingerprint, is_manual, created_by_id, created_at)
    VALUES (${newId()}, ${p.fromAccountId}, ${`${base} para ${nomes.get(p.toAccountId)}`}, 'transfer',
            ${p.amountCents}, ${data}, ${fonte}, ${groupId}, 'saida', ${p.importBatchId ?? null}, ${p.fingerprint ?? null}, ${!p.importBatchId}, ${p.createdById ?? null}, ${nowIso()})`;
  await tx`INSERT INTO transactions
    (id, account_id, description, type, amount_cents, date, source, transfer_group_id, transfer_direction, import_batch_id, fingerprint, is_manual, created_by_id, created_at)
    VALUES (${newId()}, ${p.toAccountId}, ${`${base} de ${nomes.get(p.fromAccountId)}`}, 'transfer',
            ${p.amountCents}, ${data}, ${fonte}, ${groupId}, 'entrada', ${p.importBatchId ?? null}, ${p.fingerprint ?? null}, ${!p.importBatchId}, ${p.createdById ?? null}, ${nowIso()})`;
  await applyBalanceDelta(tx, p.fromAccountId, -p.amountCents);
  await applyBalanceDelta(tx, p.toAccountId, p.amountCents);
  return groupId;
}

export async function createTransfer(householdId: string, p: {
  fromAccountId: string;
  toAccountId: string;
  amount: number; // reais, positivo
  description?: string | null;
  date: string;
  createdById?: string | null;
}): Promise<Row> {
  if (p.fromAccountId === p.toAccountId) {
    throw new ApiError("Escolha duas contas diferentes para transferir.", 400, "VALIDACAO");
  }
  await assertAccountInHousehold(householdId, p.fromAccountId);
  await assertAccountInHousehold(householdId, p.toAccountId);
  const cents = toCents(Math.abs(p.amount));
  if (cents <= 0) throw new ApiError("Informe um valor maior que zero.", 400, "VALIDACAO");
  const groupId = await inTransaction((tx) =>
    criarParTransferencia(tx, householdId, {
      fromAccountId: p.fromAccountId,
      toAccountId: p.toAccountId,
      amountCents: cents,
      description: p.description,
      date: p.date,
      createdById: p.createdById,
    })
  );
  const [criada] = (await listTransfers(householdId)).filter((t) => t.groupId === groupId);
  return criada;
}

async function ladosDaTransferencia(householdId: string, groupId: string): Promise<{ saida: Row; entrada: Row }> {
  const rows = await sql`
    SELECT t.* FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE t.transfer_group_id = ${groupId} AND a.household_id = ${householdId}
  `;
  const saida = rows.find((r) => r.transfer_direction === "saida");
  const entrada = rows.find((r) => r.transfer_direction === "entrada");
  if (!saida || !entrada) throw new ApiError("Transferência não encontrada", 404);
  return { saida, entrada };
}

// Editar ajusta os DOIS lados e os DOIS saldos na mesma transacao.
export async function updateTransfer(householdId: string, groupId: string, patch: {
  amount?: number;
  date?: string;
  description?: string;
}): Promise<Row> {
  const { saida, entrada } = await ladosDaTransferencia(householdId, groupId);
  const centsAntigo = Number(saida.amount_cents);
  const centsNovo = patch.amount === undefined ? centsAntigo : toCents(Math.abs(patch.amount));
  if (centsNovo <= 0) throw new ApiError("Informe um valor maior que zero.", 400, "VALIDACAO");
  const data = patch.date ? toDateOnly(patch.date) : saida.date;
  const nomes = await nomesDasContas(householdId);
  const base = patch.description?.trim()
    || saida.description.replace(/ para .*$/, "");

  // Transferencia que pagou fatura tem um registro em card_payments: o
  // valor/data dele acompanham a edicao, senao a fatura mostra um pago
  // diferente do dinheiro que de fato saiu. E o novo valor nao pode
  // passar do que falta na fatura (restante + este pagamento).
  const [pagamento] = await sql`
    SELECT * FROM card_payments
    WHERE household_id = ${householdId} AND transfer_group_id = ${groupId}
  `;
  if (pagamento && centsNovo !== centsAntigo) {
    const [contaCartao] = await sql`SELECT * FROM accounts WHERE id = ${pagamento.account_id}`;
    const dados = contaCartao ? await faturasDaConta(contaCartao) : null;
    const fatura = dados?.faturas.find((f) => f.mesFatura === pagamento.fatura_month);
    if (fatura && centsNovo > fatura.restanteCents + centsAntigo) {
      throw new ApiError("O pagamento passa do que falta pagar nesta fatura.", 400, "VALIDACAO");
    }
  }

  await inTransaction(async (tx) => {
    await tx`UPDATE transactions SET
        amount_cents = ${centsNovo}, date = ${data},
        description = ${`${base} para ${nomes.get(entrada.account_id) ?? "conta"}`}
      WHERE id = ${saida.id}`;
    await tx`UPDATE transactions SET
        amount_cents = ${centsNovo}, date = ${data},
        description = ${`${base} de ${nomes.get(saida.account_id) ?? "conta"}`}
      WHERE id = ${entrada.id}`;
    const diferenca = centsNovo - centsAntigo;
    await applyBalanceDelta(tx, saida.account_id, -diferenca);
    await applyBalanceDelta(tx, entrada.account_id, diferenca);
    if (pagamento) {
      await tx`UPDATE card_payments SET amount_cents = ${centsNovo}, date = ${data}
               WHERE id = ${pagamento.id}`;
    }
  });
  const [atualizada] = (await listTransfers(householdId)).filter((t) => t.groupId === groupId);
  return atualizada;
}

export async function deleteTransfer(
  householdId: string,
  groupId: string,
  userId?: string | null
): Promise<{ exclusaoId: string }> {
  const { saida, entrada } = await ladosDaTransferencia(householdId, groupId);
  const pagamentos = await sql`
    SELECT * FROM card_payments
    WHERE household_id = ${householdId} AND transfer_group_id = ${groupId}
  `;
  let exclusaoId = "";
  await inTransaction(async (tx) => {
    exclusaoId = await gravarRetrato(tx, householdId, userId, "transferencia", {
      tabelas: { transactions: [saida, entrada], card_payments: pagamentos },
      saldos: [
        { accountId: saida.account_id, deltaCents: -Number(saida.amount_cents) },
        { accountId: entrada.account_id, deltaCents: Number(entrada.amount_cents) },
      ],
    });
    // Se a transferencia era pagamento de fatura, o registro do
    // pagamento sai junto: sem isso a fatura continuava "paga" com o
    // dinheiro ja devolvido, e repagar era recusado.
    await tx`DELETE FROM card_payments
             WHERE household_id = ${householdId} AND transfer_group_id = ${groupId}`;
    await applyBalanceDelta(tx, saida.account_id, Number(saida.amount_cents));
    await applyBalanceDelta(tx, entrada.account_id, -Number(entrada.amount_cents));
    await tx`DELETE FROM transactions WHERE transfer_group_id = ${groupId}`;
  });
  return { exclusaoId };
}

// ---------- Transferencias programadas ----------

function shapeScheduled(r: Row, nomes: Map<string, string>): Row {
  return {
    id: r.id,
    deContaId: r.from_account_id,
    deConta: nomes.get(r.from_account_id) ?? null,
    paraContaId: r.to_account_id,
    paraConta: nomes.get(r.to_account_id) ?? null,
    valor: toReais(r.amount_cents),
    descricao: r.description,
    dataProgramada: r.scheduled_date,
    billId: r.bill_id,
    status: r.status,
    executadaEm: r.executed_at,
  };
}

export async function createScheduledTransfer(householdId: string, p: {
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  description?: string | null;
  scheduledDate: string;
  billId?: string | null;
  createdById?: string | null;
}): Promise<Row> {
  if (p.fromAccountId === p.toAccountId) {
    throw new ApiError("Escolha duas contas diferentes para transferir.", 400, "VALIDACAO");
  }
  await assertAccountInHousehold(householdId, p.fromAccountId);
  await assertAccountInHousehold(householdId, p.toAccountId);
  const cents = toCents(Math.abs(p.amount));
  if (cents <= 0) throw new ApiError("Informe um valor maior que zero.", 400, "VALIDACAO");
  if (p.billId) {
    const [bill] = await sql`
      SELECT id FROM bills WHERE id = ${p.billId} AND household_id = ${householdId}
    `;
    if (!bill) throw new ApiError("Conta a pagar não encontrada", 404);
  }
  const id = newId();
  await sql`INSERT INTO scheduled_transfers
    (id, household_id, from_account_id, to_account_id, amount_cents, description,
     scheduled_date, bill_id, status, created_by_id, created_at)
    VALUES (${id}, ${householdId}, ${p.fromAccountId}, ${p.toAccountId}, ${cents},
            ${p.description?.trim() || "Transferência"}, ${toDateOnly(p.scheduledDate)},
            ${p.billId ?? null}, 'pendente', ${p.createdById ?? null}, ${nowIso()})`;
  // Programada para hoje (ou atrasada) executa na hora.
  await executarTransferenciasAgendadas(householdId);
  const [criada] = (await listScheduledTransfers(householdId)).filter((s) => s.id === id);
  return criada;
}

export async function listScheduledTransfers(householdId: string): Promise<Row[]> {
  const rows = await sql`
    SELECT * FROM scheduled_transfers
    WHERE household_id = ${householdId}
    ORDER BY scheduled_date DESC, created_at DESC
  `;
  const nomes = await nomesDasContas(householdId);
  return rows.map((r) => shapeScheduled(r, nomes));
}

export async function cancelScheduledTransfer(householdId: string, id: string): Promise<void> {
  const rows = await sql`
    UPDATE scheduled_transfers SET status = 'cancelada'
    WHERE household_id = ${householdId} AND id = ${id} AND status = 'pendente'
    RETURNING id
  `;
  if (rows.length === 0) {
    throw new ApiError("Transferência programada não encontrada ou já executada.", 404);
  }
}

// Executa as programadas vencidas. Idempotente: o status vira
// 'executada' na mesma transacao que cria o par, entao rodar duas
// vezes (duas telas abertas) nao duplica a transferencia.
export async function executarTransferenciasAgendadas(householdId: string): Promise<number> {
  const hoje = dataDeHojeSP();
  const vencidas = await sql`
    SELECT * FROM scheduled_transfers
    WHERE household_id = ${householdId} AND status = 'pendente' AND scheduled_date <= ${hoje}
    ORDER BY scheduled_date ASC
  `;
  let executadas = 0;
  for (const s of vencidas) {
    await inTransaction(async (tx) => {
      const [marcada] = await tx`
        UPDATE scheduled_transfers SET status = 'executada', executed_at = ${nowIso()}
        WHERE id = ${s.id} AND status = 'pendente'
        RETURNING id
      `;
      if (!marcada) return;
      const groupId = await criarParTransferencia(tx, householdId, {
        fromAccountId: s.from_account_id,
        toAccountId: s.to_account_id,
        amountCents: Number(s.amount_cents),
        description: s.description,
        date: s.scheduled_date,
        createdById: s.created_by_id,
      });
      await tx`UPDATE scheduled_transfers SET executed_transfer_group_id = ${groupId} WHERE id = ${s.id}`;
      executadas++;
    });
  }
  return executadas;
}

// ---------- Versao 1.4.0: saldo comprometido, extrato e setup ----------

function somarDias(dataIso: string, dias: number): string {
  const d = new Date(`${dataIso.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

// "Quanto sobra de verdade": saldo nas contas menos tudo que ja tem
// destino. As regras puras vivem em saldo.ts; aqui so juntamos os
// ingredientes do ledger:
//
// - SALDO: contas que guardam dinheiro (cartao nao guarda, deve).
// - PENDENTES: compromissos cujo dinheiro ainda NAO saiu do saldo -
//   parcelas e contas fixas nao pagas com vencimento ate o fim do mes.
//   Gasto avulso ja debitou o saldo quando foi lancado, entao ele nao
//   entra (senao subtrairia duas vezes). Compra de cartao com fatura
//   configurada tambem nao entra aqui: ela entra pelas faturas.
//   Cartao SEM fechamento/vencimento nao tem fatura calculavel, entao
//   as compras dele contam como pendentes (igual a tela A pagar).
// - FATURAS: fechadas nao pagas pesam como conta; a aberta e' reserva.
export async function saldoComprometidoDaCasa(householdId: string, opcoes: { cartoes?: Row[] | Promise<Row[]>; jaGerouFixas?: boolean; semProjecao?: boolean } = {}): Promise<Row> {
  const hoje = dataDeHojeSP();
  if (!opcoes.jaGerouFixas) await Promise.all([0,1].map(i=>gerarContasFixasDoMes(householdId, addMonthKey(hoje.slice(0, 7), i))));
  const mes = hoje.slice(0, 7);
  const fimDoMes = vencimentoNoMes(mes, 31);
  const limite7 = somarDias(hoje, 7);

  const [saldos, pendentesRows, estornosRows, cartoes, projecao] = await Promise.all([
    // Regua 1.1-5: cofrinho (INVESTIMENTO) e' dinheiro guardado -
    // fora do saldo disponivel, dentro do patrimonio.
    // NOVO-12: a soma respeita a escolha POR CONTA (entra_no_disponivel,
    // migration 0050) - por isso as linhas vem por conta e a soma e' a
    // funcao pura somarSaldoNoDisponivelCents, nao um sum() cego.
    sql`
      SELECT balance::bigint AS cents, type, entra_no_disponivel
      FROM accounts
      WHERE household_id = ${householdId} AND archived = false AND type <> 'CARTAO'
    `,
    sql`
      SELECT t.id, t.description, t.amount_cents,
             coalesce(t.due_date, t.date) AS vencimento,
             t.bill_id, t.installment_group_id, t.account_id, t.due_date,
             a.name AS conta_nome, a.type AS conta_tipo,
             a.closing_day, a.due_day
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      JOIN households h ON h.id = a.household_id
      WHERE a.household_id = ${householdId} AND t.type = 'expense'
        AND t.paid_at IS NULL
        -- Pendente pre-D0 nao compromete o saldo de hoje; pendente
        -- passado >= D0 continua comprometendo (atrasado real).
        AND (h.inicio_controle IS NULL
             OR substr(coalesce(t.due_date, t.date), 1, 7) >= h.inicio_controle)
        AND coalesce(t.due_date, t.date) <= ${fimDoMes}
      ORDER BY vencimento ASC
    `,
    // Estorno em cartao sem fatura configurada abate as compras dele:
    // sem isso, uma compra cancelada continuaria "comprometendo" o saldo.
    sql`
      SELECT t.account_id, sum(t.amount_cents)::bigint AS cents
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      JOIN households h ON h.id = a.household_id
      WHERE a.household_id = ${householdId} AND t.type = 'estorno'
        AND a.type = 'CARTAO' AND (a.closing_day IS NULL OR a.due_day IS NULL)
        AND (h.inicio_controle IS NULL
             OR substr(t.date, 1, 7) >= h.inicio_controle)
        AND t.date <= ${fimDoMes}
      GROUP BY t.account_id
    `,
    opcoes.cartoes ?? listCartoes(householdId),
    opcoes.semProjecao ? Promise.resolve([] as Row[]) : projecaoContasAPagar(householdId, mes, 6),
  ]);

  const estornoPorConta = new Map<string, number>(
    estornosRows.map((r) => [r.account_id as string, Number(r.cents)])
  );
  const pendentePorConta = new Map<string, number>();
  const vencendo: Row[] = [];

  for (const r of pendentesRows) {
    const cartaoConfigurado =
      r.conta_tipo === "CARTAO" && r.closing_day != null && r.due_day != null;
    if (cartaoConfigurado) continue;
    // Compromisso = dinheiro que ainda vai sair: conta fixa, parcela,
    // compra de cartao sem fatura e boleto avulso (due_date). Avulsa
    // comum ja debitou na criacao (nasce paga), entao nao entra.
    const compromisso =
      r.bill_id != null || r.installment_group_id != null || r.conta_tipo === "CARTAO" || r.due_date != null;
    if (!compromisso) continue;
    pendentePorConta.set(
      r.account_id,
      (pendentePorConta.get(r.account_id) ?? 0) + Number(r.amount_cents)
    );
    if (r.vencimento >= hoje && r.vencimento <= limite7) {
      vencendo.push({
        descricao: r.description,
        valor: toReais(Number(r.amount_cents)),
        vencimento: r.vencimento,
        tipo: r.bill_id != null ? "Conta fixa" : r.installment_group_id != null ? "Parcela" : r.conta_tipo === "CARTAO" ? "Cartão" : "Boleto",
      });
    }
  }

  let pendentesCents = 0;
  for (const [contaId, cents] of pendentePorConta) {
    pendentesCents += Math.max(0, cents - (estornoPorConta.get(contaId) ?? 0));
  }

  let faturasFechadasCents = 0;
  let faturaAbertaCents = 0;
  for (const cartao of cartoes) {
    if (!cartao.configurado) continue;
    for (const f of cartao.faturas as Row[]) {
      const restanteCents = toCents(Number(f.restante));
      const balde = baldeDaFatura(
        { fechamento: f.fechamento, restanteCents, status: f.status },
        hoje
      );
      if (balde === "fechada") faturasFechadasCents += restanteCents;
      if (balde === "aberta") faturaAbertaCents += restanteCents;
      if (restanteCents > 0 && f.vencimento >= hoje && f.vencimento <= limite7) {
        vencendo.push({
          descricao: `Fatura ${cartao.name}`,
          valor: toReais(restanteCents),
          vencimento: f.vencimento,
          tipo: "Fatura",
        });
      }
    }
  }
  vencendo.sort((a, b) => a.vencimento.localeCompare(b.vencimento));

  // NOVO-12: cofrinho exibido segue somando todo INVESTIMENTO; ja o
  // saldo que entra no disponivel so conta as contas que a pessoa nao
  // tirou do calculo (vale/poupanca desligados ficam fora), e o
  // cofrinho incluido sai uma vez so - desligar o cofrinho nao pode
  // subtrair o que nunca entrou.
  const contasSaldo = (saldos as Row[]).map((r) => ({
    saldoCents: Number(r.cents),
    tipo: r.type as string,
    entraNoDisponivel: r.entra_no_disponivel !== false,
  }));
  const cofrinhoCents = contasSaldo
    .filter((c) => c.tipo === "INVESTIMENTO")
    .reduce((soma, c) => soma + c.saldoCents, 0);
  const cofrinhoIncluidoCents = somarSaldoNoDisponivelCents(
    contasSaldo.filter((c) => c.tipo === "INVESTIMENTO")
  );
  const saldoContasCents = somarSaldoNoDisponivelCents(contasSaldo) - cofrinhoIncluidoCents;
  // NOVO-12: saldo das contas (sem INVESTIMENTO) que a pessoa tirou do
  // disponivel. Fora do "posso gastar?", mas o dinheiro existe: o
  // patrimonio soma de volta (patrimonioDaCasa) para nao encolher.
  const foraDoDisponivelCents = contasSaldo
    .filter((c) => c.tipo !== "INVESTIMENTO" && c.entraNoDisponivel === false)
    .reduce((soma, c) => soma + c.saldoCents, 0);

  // BUG-09: proxima receita fixa (salario etc.) DEPOIS de hoje - e' ate
  // ela que o "pode gastar por dia" divide a sobra. Sem receita fixa
  // futura, calcularSaldoComprometido cai no fim do mes.
  // Decisao do Cleyton (2026-12-27): daqui sai SO A DATA (horizonte de
  // dias). O VALOR dessa receita nao entra na base do "pode gastar":
  // enquanto nao for confirmada ("recebi"), nao e' dinheiro na conta;
  // confirmada, ela ja esta dentro do saldo das contas acima.
  const billsReceita = await sql`
    SELECT due_day, inicio, fim, gerar_a_partir_de FROM bills
    WHERE household_id = ${householdId} AND ativa = true AND tipo = 'receita'
  `;
  let proximaReceitaEm: string | null = null;
  for (const b of billsReceita) {
    for (const desloc of [0, 1]) {
      const m = addMonthKey(mes, desloc);
      const vale =
        (!b.inicio || b.inicio <= m) &&
        (!b.fim || b.fim >= m) &&
        (!b.gerar_a_partir_de || b.gerar_a_partir_de <= m);
      if (!vale) continue;
      const data = vencimentoNoMes(m, Number(b.due_day) || 1);
      if (data > hoje && (proximaReceitaEm === null || data < proximaReceitaEm)) {
        proximaReceitaEm = data;
      }
    }
  }

  const saldo = calcularSaldoComprometido({
    saldoContasCents,
    pendentesCents,
    faturasFechadasCents,
    faturaAbertaCents,
    hoje,
    proximaReceitaEm,
  });

  const projecaoSaldo = projetarSaldo(
    saldo.disponivelCents,
    projecao.map((p) => ({
      month: p.month,
      comprometidoCents: toCents(Number(p.total)),
      receitaConhecidaCents: toCents(Number(p.receitasFixas ?? 0)),
    }))
  );

  return {
    saldoContas: toReais(saldo.saldoContasCents),
    pendentes: toReais(saldo.pendentesCents),
    faturasFechadas: toReais(saldo.faturasFechadasCents),
    faturaAberta: toReais(saldo.faturaAbertaCents),
    disponivel: toReais(saldo.disponivelCents),
    cofrinho: toReais(cofrinhoCents),
    foraDoDisponivel: toReais(foraDoDisponivelCents),
    podeGastarPorDia: toReais(saldo.podeGastarPorDiaCents),
    diasRestantes: saldo.diasRestantes,
    basePodeGastar: saldo.basePodeGastar,
    proximaReceitaEm: saldo.proximaReceitaEm,
    comprometidoPct: saldo.comprometidoPct,
    vencendoEm7Dias: vencendo.slice(0, 8),
    projecao: projecaoSaldo.map((p) => ({
      month: p.month,
      comprometido: toReais(p.comprometidoCents),
      receitaConhecida: toReais(p.receitaConhecidaCents),
      saldoProjetado: toReais(p.saldoProjetadoCents),
    })),
  };
}

// Extrato para exportar (PDF/CSV). Busca o ledger inteiro da casa num
// JOIN so e monta os itens no formato de extrato.ts - os filtros e os
// totais sao as funcoes puras testadas, as mesmas da previa na tela.
export async function extratoParaExportacao(
  householdId: string,
  filtros: FiltrosExtrato
): Promise<Row> {
  // Escopo com id confere a casa antes de qualquer leitura (404 para
  // conta/divisao de outra casa, igual ao resto da API).
  let contaEscopo: Row | null = null;
  if (filtros.escopo === "conta" || filtros.escopo === "cartao" || filtros.escopo === "fatura") {
    if (!filtros.contaId) throw new ApiError("Escolha a conta do extrato.", 400, "VALIDACAO");
    await assertAccountInHousehold(householdId, filtros.contaId);
    const [conta] = await sql`SELECT * FROM accounts WHERE id = ${filtros.contaId}`;
    contaEscopo = conta;
    if (filtros.escopo === "cartao" && conta.type !== "CARTAO") {
      throw new ApiError("Esta conta não é um cartão de crédito.", 400, "VALIDACAO");
    }
    if (filtros.escopo === "fatura") {
      if (!filtros.mesFatura) throw new ApiError("Escolha a fatura.", 400, "VALIDACAO");
      if (!configDoCartao(conta)) {
        throw new ApiError(
          "Este cartão ainda não tem fechamento e vencimento cadastrados, então não tem fatura calculável.",
          400,
          "VALIDACAO"
        );
      }
    }
  }
  let divisaoEscopo: Row | null = null;
  if (filtros.escopo === "divisao") {
    if (!filtros.divisaoId) throw new ApiError("Escolha a divisão do extrato.", 400, "VALIDACAO");
    await assertEntityInHousehold(householdId, filtros.divisaoId);
    const [entidade] = await sql`SELECT * FROM entities WHERE id = ${filtros.divisaoId}`;
    divisaoEscopo = entidade;
  }

  const rows = await sql`
    SELECT t.id, t.date, t.description, t.type, t.amount_cents, t.paid_at,
           t.bill_id, t.installment_group_id, t.installment_number,
           t.installment_total, t.transfer_direction, t.estorno_of_id,
           t.account_id, t.category_id,
           a.name AS conta_nome, a.type AS conta_tipo, a.entity_id,
           a.closing_day, a.due_day, a.card_limit_cents,
           e.name AS divisao_nome,
           c.name AS categoria_nome
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    JOIN households h ON h.id = a.household_id
    LEFT JOIN entities e ON e.id = a.entity_id
    LEFT JOIN categories c ON c.id = t.category_id
    WHERE a.household_id = ${householdId}
      -- NOVO-05: mesmo recorte do Inicio/Dashboard (v_transaction_scope):
      -- nada de antes do inicio do controle (D0) entra no extrato.
      AND (h.inicio_controle IS NULL OR substr(t.date, 1, 7) >= h.inicio_controle)
    ORDER BY t.date ASC, t.id ASC
    LIMIT 20000
  `;

  // Divisao com outra pessoa e ajuste de estorno dividido, por
  // lancamento: alimentam o resultado canonico (resultadoMes.ts) sem
  // mudar o valor cheio exibido de cada item.
  const idsExtrato = rows.map((r) => r.id as string);
  const [divisoesRows, ajustesEstornoRows] = idsExtrato.length
    ? await Promise.all([
        sql`
          SELECT transaction_id, sum(share_cents)::bigint AS cents
          FROM transaction_splits
          WHERE household_id = ${householdId} AND transaction_id = ANY(${idsExtrato})
          GROUP BY transaction_id
        `,
        sql`
          SELECT estorno_id, sum(delta_cents)::bigint AS cents
          FROM estorno_split_adjustments
          WHERE household_id = ${householdId} AND estorno_id = ANY(${idsExtrato})
          GROUP BY estorno_id
        `,
      ])
    : [[], []];
  const divisaoPorLancamento = new Map(
    divisoesRows.map((r) => [r.transaction_id as string, Number(r.cents)])
  );
  const ajustePorEstorno = new Map(
    ajustesEstornoRows.map((r) => [r.estorno_id as string, Number(r.cents)])
  );

  const cfgPorConta = new Map<string, ConfigCartao | null>();
  const cfgDaConta = (r: Row): ConfigCartao | null => {
    if (!cfgPorConta.has(r.account_id)) {
      cfgPorConta.set(
        r.account_id,
        r.conta_tipo === "CARTAO" && r.closing_day != null && r.due_day != null
          ? {
              limiteCents: r.card_limit_cents == null ? null : Number(r.card_limit_cents),
              diaFechamento: Number(r.closing_day),
              diaVencimento: Number(r.due_day),
            }
          : null
      );
    }
    return cfgPorConta.get(r.account_id) ?? null;
  };

  const itens: ItemExtrato[] = rows.map((r) => {
    // NOVO-05: ajuste de saldo e' movimento neutro como a
    // transferencia (so' muda o saldo da conta) - antes caia no
    // balde "estorno" e abatia o gasto do periodo no extrato, sem
    // abater no Inicio/Dashboard.
    const tipo =
      r.type === "expense"
        ? ("gasto" as const)
        : r.type === "income"
          ? ("receita" as const)
          : r.type === "transfer" || r.type === "ajuste"
            ? ("transferencia" as const)
            : ("estorno" as const);
    const natureza =
      r.type === "transfer" || r.type === "ajuste"
        ? ("transferencia" as const)
        : r.type === "estorno"
          ? ("estorno" as const)
          : r.bill_id != null
            ? ("fixa" as const)
            : r.installment_group_id != null
              ? ("parcela" as const)
              : ("avulso" as const);
    const cfg = cfgDaConta(r);
    // Estorno cai na fatura da propria data (mesma regra de cartao.ts).
    const dataFatura = r.date;
    return {
      id: r.id,
      data: r.date,
      descricao: r.description,
      tipo,
      natureza,
      status: r.type === "expense" && !r.paid_at ? ("pendente" as const) : ("pago" as const),
      valorCents: Number(r.amount_cents),
      direcao: r.transfer_direction ?? null,
      contaId: r.account_id,
      contaNome: r.conta_nome,
      contaTipo: r.conta_tipo,
      divisaoId: r.entity_id ?? null,
      divisaoNome: r.divisao_nome ?? null,
      categoriaId: r.category_id ?? null,
      categoriaNome: r.categoria_nome ?? null,
      parcela: r.installment_number ?? null,
      parcelaTotal: r.installment_total ?? null,
      mesFatura: cfg ? faturaDoLancamento(dataFatura, cfg).mesFatura : null,
      divisaoCents: divisaoPorLancamento.get(r.id) ?? 0,
      ajusteDivisaoCents: ajustePorEstorno.get(r.id) ?? 0,
    };
  });

  const filtrados = aplicarFiltrosExtrato(itens, filtros);
  const totaisBrutos = totalizarExtrato(filtrados);
  // NOVO-05: no escopo GERAL, os totais exibidos (previa, PDF e CSV)
  // sao os canonicos de resultadoMes.ts - os mesmos do Inicio e do
  // Dashboard. Nos recortes de conta/cartao/fatura/divisao o extrato
  // continua sendo extrato: valor cheio dos itens daquele recorte
  // (na fatura, a soma tem que bater com o total oficial dela).
  const totais =
    filtros.escopo === "geral"
      ? {
          ...totaisBrutos,
          receitasCents: totaisBrutos.receitasMesCents,
          gastosCents: totaisBrutos.despesasBrutasMesCents,
          gastosLiquidosCents: totaisBrutos.despesasMesCents,
          estornosCents: totaisBrutos.estornosMesCents,
          saldoPeriodoCents: totaisBrutos.resultadoMesCents,
        }
      : totaisBrutos;

  let escopoRotulo = "Geral do período";
  if (filtros.escopo === "conta") escopoRotulo = `Conta ${contaEscopo?.name ?? ""}`;
  if (filtros.escopo === "cartao") escopoRotulo = `Cartão ${contaEscopo?.name ?? ""}`;
  if (filtros.escopo === "divisao") escopoRotulo = `Divisão ${divisaoEscopo?.name ?? ""}`;

  let fatura: Row | null = null;
  if (filtros.escopo === "fatura") {
    const dados = await getFaturasCartao(householdId, filtros.contaId!);
    const achada = (dados.faturas as Row[]).find((f) => f.mesFatura === filtros.mesFatura);
    if (!achada) throw new ApiError("Fatura não encontrada para este cartão.", 404);
    fatura = {
      cartao: contaEscopo?.name ?? "",
      mesFatura: achada.mesFatura,
      fechamento: achada.fechamento,
      vencimento: achada.vencimento,
      total: achada.total,
      pago: achada.pago,
      restante: achada.restante,
      status: achada.status,
    };
    escopoRotulo = `Fatura de ${achada.mesFatura} — ${contaEscopo?.name ?? ""}`;
  }

  return {
    escopoRotulo,
    fatura,
    itens: filtrados.map((i) => ({
      id: i.id,
      data: i.data,
      descricao: i.descricao,
      tipo: i.tipo,
      natureza: i.natureza,
      status: i.status,
      valor: toReais(i.valorCents),
      direcao: i.direcao ?? null,
      contaNome: i.contaNome,
      divisaoNome: i.divisaoNome,
      categoriaNome: i.categoriaNome,
      parcela: i.parcela ?? null,
      parcelaTotal: i.parcelaTotal ?? null,
    })),
    totais: {
      receitas: toReais(totais.receitasCents),
      gastos: toReais(totais.gastosCents),
      gastosLiquidos: toReais(totais.gastosLiquidosCents),
      estornos: toReais(totais.estornosCents),
      transferencias: toReais(totais.transferenciasCents),
      saldoPeriodo: toReais(totais.saldoPeriodoCents),
      quantidade: totais.quantidade,
    },
    // Itens em centavos para o gerador de PDF/CSV nao refazer a conta.
    itensCents: filtrados,
    totaisCents: totais,
  };
}

// Primeiros passos da casa (setup guiado). O assistente aparece para
// casa nova (sem conta ou sem lancamento) e para casa antiga sem as
// divisoes padrao (Fatia 6: o passo "Suas divisoes" cria Casa +
// Pessoal em um toque) - sempre so ate concluir ou dispensar.
export async function estadoSetup(householdId: string, userId?: string): Promise<Row> {
  // Contagens numa consulta so (eram 6 idas ao banco em toda abertura
  // do Inicio, disputando o pool de 5 conexoes com o resto da tela).
  const [contagens, divisoes] = await Promise.all([
    sql`
      SELECT
        (SELECT setup_completed_at FROM households WHERE id = ${householdId}) AS setup_completed_at,
        (SELECT setup_dismissed_at FROM households WHERE id = ${householdId}) AS setup_dismissed_at,
        (SELECT count(*)::int FROM accounts WHERE household_id = ${householdId} AND archived = false) AS n_contas,
        (SELECT count(*)::int FROM accounts WHERE household_id = ${householdId} AND archived = false AND type = 'CARTAO') AS n_cartoes,
        (SELECT CASE WHEN EXISTS (SELECT 1 FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE a.household_id = ${householdId}) THEN 1 ELSE 0 END) AS n_lancamentos,
        (SELECT count(*)::int FROM household_members WHERE household_id = ${householdId}) AS n_membros,
        (SELECT count(*)::int FROM budgets WHERE household_id = ${householdId}) AS n_limites
    `,
    divisoesDaCasa(sql, householdId),
  ]);
  const casa = contagens;
  const contas = [{ n: contagens[0]?.n_contas }];
  const cartoes = [{ n: contagens[0]?.n_cartoes }];
  const membros = [{ n: contagens[0]?.n_membros }];
  const limites = [{ n: contagens[0]?.n_limites }];

  const concluido = casa[0]?.setup_completed_at != null;
  const dispensado = casa[0]?.setup_dismissed_at != null;
  const nContas = Number(contas[0]?.n ?? 0);
  const nLancamentos = Number(contagens[0]?.n_lancamentos ?? 0);
  // Sem userId (chamadas internas), a Pessoal de qualquer membro conta.
  const falta = userId
    ? oQueFaltaDivisoesPadrao(divisoes, userId)
    : {
        casa: oQueFaltaDivisoesPadrao(divisoes, "").casa,
        pessoal: !divisoes.some((d) => d.type === "PESSOAL"),
      };
  const divisoesFaltando = falta.casa || falta.pessoal;

  const passos = [
    { id: "divisoes", feito: !divisoesFaltando },
    { id: "conta", feito: nContas > 0 },
    { id: "cartao", feito: Number(cartoes[0]?.n ?? 0) > 0 },
    { id: "lancamento", feito: nLancamentos > 0 },
    { id: "convite", feito: Number(membros[0]?.n ?? 0) > 1 },
    { id: "limites", feito: Number(limites[0]?.n ?? 0) > 0 },
  ];
  return {
    // UX-15: o card fica ate TODOS os passos estarem feitos (ou a
    // pessoa concluir/dispensar). Antes ele sumia assim que existia
    // conta + lancamento, com convite/limites pendentes.
    mostrar: passos.some((p) => !p.feito) && !concluido && !dispensado,
    concluido,
    dispensado,
    divisoes: { casa: !falta.casa, pessoal: !falta.pessoal },
    passos,
  };
}

export async function marcarSetup(
  householdId: string,
  acao: "concluir" | "dispensar",
  userId?: string
): Promise<Row> {
  const coluna = acao === "concluir" ? "setup_completed_at" : "setup_dismissed_at";
  await sql`UPDATE households SET ${sql(coluna)} = ${nowIso()} WHERE id = ${householdId}`;
  return estadoSetup(householdId, userId);
}

// ---------- Reparo assistido de pares importados (2.2.0 Fatia 2) ----------
//
// Importacoes antigas gravaram transferencias internas como
// receita+despesa e pagamentos de fatura como despesa nova. O reparo
// detecta os candidatos (regras puras em reparo.ts) e a pessoa confirma
// item a item; a conversao reclassifica pelos caminhos nativos,
// preservando ids, datas, descricoes e saldos, com snapshot para o
// Desfazer. Recusado nao volta a ser sugerido (reparo_recusados).

type DadosReparo = {
  contas: Row[];
  lancamentos: LancamentoReparo[];
  linhas: Map<string, Row>;
  faturas: FaturaReparo[];
  recusados: Set<string>;
};

async function carregarDadosReparo(
  householdId: string,
  executor: typeof sql | postgres.TransactionSql = sql
): Promise<DadosReparo> {
  const contas = await executor`
    SELECT * FROM accounts WHERE household_id = ${householdId} ORDER BY created_at ASC
  `;
  const rows = await executor`
    SELECT t.*,
      EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.id) AS tem_split,
      EXISTS (SELECT 1 FROM transactions e WHERE e.estorno_of_id = t.id) AS tem_estorno_filho,
      a.type AS conta_tipo
    FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE a.household_id = ${householdId}
    ORDER BY t.date ASC, t.id ASC
    LIMIT 20000
  `;
  const recusadosRows = await executor`
    SELECT chave FROM reparo_recusados WHERE household_id = ${householdId}
  `;
  const faturas: FaturaReparo[] = [];
  for (const conta of contas) {
    if (conta.type !== "CARTAO") continue;
    const dados = await faturasDaConta(conta, executor);
    if (!dados) continue;
    for (const f of dados.faturas) {
      faturas.push({
        accountId: conta.id,
        mesFatura: f.mesFatura,
        fechamento: f.fechamento,
        vencimento: f.vencimento,
        totalCents: f.totalCents,
        pagoCents: f.pagoCents,
        restanteCents: f.restanteCents,
      });
    }
  }
  return {
    contas,
    lancamentos: rows.map((r) => ({
      id: r.id,
      accountId: r.account_id,
      type: r.type,
      amountCents: Number(r.amount_cents),
      date: String(r.date).slice(0, 10),
      description: r.description,
      paidAt: r.paid_at ?? null,
      installmentGroupId: r.installment_group_id ?? null,
      estornoOfId: r.estorno_of_id ?? null,
      transferGroupId: r.transfer_group_id ?? null,
      temSplit: Boolean(r.tem_split),
      temEstornoFilho: Boolean(r.tem_estorno_filho),
    })),
    linhas: new Map(rows.map((r) => [r.id as string, r])),
    faturas,
    recusados: new Set(recusadosRows.map((r) => r.chave as string)),
  };
}

function shapeLancamentoReparo(linha: Row, nomes: Map<string, string>): Row {
  return {
    id: linha.id,
    descricao: linha.description,
    data: String(linha.date).slice(0, 10),
    valor: toReais(linha.amount_cents),
    contaId: linha.account_id,
    contaNome: nomes.get(linha.account_id) ?? null,
    fonte: linha.source,
  };
}

function shapeCandidatoReparo(c: CandidatoReparo, dados: DadosReparo): Row {
  const nomes = new Map(dados.contas.map((c2) => [c2.id as string, c2.name as string]));
  const saida = dados.linhas.get(c.saidaId)!;
  const entrada = c.entradaId ? dados.linhas.get(c.entradaId) : null;
  return {
    chave: c.chave,
    tipo: c.tipo,
    valor: toReais(c.valorCents),
    valorCents: c.valorCents,
    diasDiferenca: c.diasDiferenca,
    motivo: c.motivo,
    saida: shapeLancamentoReparo(saida, nomes),
    entrada: entrada ? shapeLancamentoReparo(entrada, nomes) : null,
    fatura: c.fatura
      ? {
          cartaoId: c.fatura.cartaoId,
          cartaoNome: nomes.get(c.fatura.cartaoId) ?? null,
          mesFatura: c.fatura.mesFatura,
          fechamento: c.fatura.fechamento,
          vencimento: c.fatura.vencimento,
          total: toReais(c.fatura.totalCents),
          restante: toReais(c.fatura.restanteCents),
          confianca: c.fatura.confianca,
        }
      : null,
  };
}

export async function detectarReparo(householdId: string): Promise<Row> {
  const dados = await carregarDadosReparo(householdId);
  const { candidatos, revisaoManual } = detectarCandidatosReparo(
    dados.lancamentos,
    dados.contas.map((c) => ({ id: c.id, name: c.name, type: c.type })),
    dados.faturas,
    dados.recusados
  );
  const nomes = new Map(dados.contas.map((c) => [c.id as string, c.name as string]));
  const resumo = simularReparo(
    dados.lancamentos,
    candidatos,
    new Set(candidatos.map((c) => c.chave))
  );
  return {
    candidatos: candidatos.map((c) => shapeCandidatoReparo(c, dados)),
    revisaoManual: revisaoManual.map((r) => ({
      ...shapeLancamentoReparo(dados.linhas.get(r.lancamentoId)!, nomes),
      motivo: r.motivo,
    })),
    // Antes/depois por mes se TODOS os candidatos forem confirmados;
    // a tela recalcula ao marcar/desmarcar (mesma regra pura).
    resumoMeses: resumo.map((r) => ({
      mes: r.mes,
      entrouAntes: toReais(r.entrouAntesCents),
      saiuAntes: toReais(r.saiuAntesCents),
      entrouDepois: toReais(r.entrouDepoisCents),
      saiuDepois: toReais(r.saiuDepoisCents),
    })),
    recusados: dados.recusados.size,
  };
}

export async function listarConversoesReparo(householdId: string): Promise<Row[]> {
  const rows = await sql`
    SELECT id, tipo, chave, snapshot, created_at, undone_at
    FROM reparo_conversoes WHERE household_id = ${householdId}
    ORDER BY created_at DESC
  `;
  return rows.map((r) => ({
    id: r.id,
    tipo: r.tipo,
    chave: r.chave,
    descricao: (r.snapshot as Row)?.descricao ?? null,
    valor: (r.snapshot as Row)?.valorCents != null ? toReais((r.snapshot as Row).valorCents) : null,
    criadoEm: r.created_at,
    desfeitoEm: r.undone_at,
  }));
}

export async function recusarCandidatoReparo(
  householdId: string,
  chave: string,
  createdById?: string | null
): Promise<Row> {
  await sql`
    INSERT INTO reparo_recusados (id, household_id, chave, created_by_id, created_at)
    VALUES (${newId()}, ${householdId}, ${chave}, ${createdById ?? null}, ${nowIso()})
    ON CONFLICT (household_id, chave) DO NOTHING
  `;
  return { ok: true, chave };
}

// Quanto a perna ja contribuiu para o saldo da conta: despesa paga
// debitou, receita paga creditou, pendente nao moveu (lancamentoMoveuSaldo).
function contribuicaoAtual(linha: Row): number {
  const moveu = lancamentoMoveuSaldo({
    type: linha.type,
    paidAt: linha.paid_at ?? null,
    installmentGroupId: linha.installment_group_id ?? null,
    contaTipo: linha.conta_tipo,
  });
  return moveu ? sinalDoLancamento(linha.type, Number(linha.amount_cents)) : 0;
}

async function linhaDaCasa(
  tx: postgres.TransactionSql,
  householdId: string,
  id: string
): Promise<Row> {
  const [linha] = await tx`
    SELECT t.*, a.type AS conta_tipo,
      EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.id) AS tem_split,
      EXISTS (SELECT 1 FROM transactions e WHERE e.estorno_of_id = t.id) AS tem_estorno_filho
    FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE t.id = ${id} AND a.household_id = ${householdId}
  `;
  if (!linha) throw new ApiError("Lançamento não encontrado", 404);
  return linha;
}

function assertElegivelReparo(linha: Row): void {
  if (linha.type !== "expense" && linha.type !== "income") {
    throw new ApiError("Este lançamento não pode ser reparado.", 400, "VALIDACAO");
  }
  if (linha.transfer_group_id) {
    throw new ApiError("Este lançamento já é uma transferência.", 400, "VALIDACAO");
  }
  if (linha.estorno_of_id || linha.tem_estorno_filho) {
    throw new ApiError("Lançamento com estorno precisa de revisão manual.", 400, "VALIDACAO");
  }
  if (linha.tem_split) {
    throw new ApiError("Lançamento dividido precisa de revisão manual.", 400, "VALIDACAO");
  }
  if (linha.installment_group_id) {
    throw new ApiError("Parcela de compra não entra no reparo automático.", 400, "VALIDACAO");
  }
}

function snapshotPerna(linha: Row): Row {
  return {
    id: linha.id,
    type: linha.type,
    categoryId: linha.category_id ?? null,
    transferGroupId: linha.transfer_group_id ?? null,
    transferDirection: linha.transfer_direction ?? null,
  };
}

export async function aplicarReparo(
  householdId: string,
  item: {
    tipo: "transferencia" | "pagamento_fatura" | "duplicado";
    chave: string;
    saidaId: string;
    entradaId?: string | null;
    cartaoId?: string | null;
    mesFatura?: string | null;
  },
  createdById?: string | null
): Promise<Row> {
  const [recusado] = await sql`
    SELECT id FROM reparo_recusados WHERE household_id = ${householdId} AND chave = ${item.chave}
  `;
  if (recusado) throw new ApiError("Este candidato foi recusado antes.", 400, "VALIDACAO");

  const conversaoId = newId();
  const resultado = await inTransaction(async (tx) => {
    const saida = await linhaDaCasa(tx, householdId, item.saidaId);
    assertElegivelReparo(saida);
    if (saida.type !== "expense") {
      throw new ApiError("A saída do reparo precisa ser uma despesa.", 400, "VALIDACAO");
    }
    const cents = Number(saida.amount_cents);
    const deltas: { accountId: string; deltaCents: number }[] = [];
    const aplicarDelta = async (accountId: string, deltaCents: number) => {
      if (!deltaCents) return;
      await applyBalanceDelta(tx, accountId, deltaCents);
      deltas.push({ accountId, deltaCents });
    };

    if (item.tipo === "transferencia") {
      if (!item.entradaId) throw new ApiError("Informe a receita do par.", 400, "VALIDACAO");
      const entrada = await linhaDaCasa(tx, householdId, item.entradaId);
      assertElegivelReparo(entrada);
      if (entrada.type !== "income" || Number(entrada.amount_cents) !== cents || entrada.account_id === saida.account_id) {
        throw new ApiError("Este par não fecha mais como transferência.", 400, "VALIDACAO");
      }
      const groupId = newId();
      const snapshot = {
        descricao: `Transferência de ${currency.format(toReais(cents))} entre contas`,
        valorCents: cents,
        saida: snapshotPerna(saida),
        entrada: snapshotPerna(entrada),
        deltas,
        groupId,
      };
      await tx`UPDATE transactions SET type = 'transfer', transfer_group_id = ${groupId},
                 transfer_direction = 'saida', category_id = NULL WHERE id = ${saida.id}`;
      await tx`UPDATE transactions SET type = 'transfer', transfer_group_id = ${groupId},
                 transfer_direction = 'entrada', category_id = NULL WHERE id = ${entrada.id}`;
      // Perna de transferencia sempre move saldo; ajusta so o que a
      // perna ainda nao tinha movido (pendente vira movimento agora).
      await aplicarDelta(saida.account_id, -cents - contribuicaoAtual(saida));
      await aplicarDelta(entrada.account_id, cents - contribuicaoAtual(entrada));
      snapshot.deltas = deltas;
      await tx`INSERT INTO reparo_conversoes
        (id, household_id, tipo, chave, transfer_group_id, card_payment_id, snapshot, created_by_id, created_at)
        VALUES (${conversaoId}, ${householdId}, 'transferencia', ${item.chave}, ${groupId}, NULL,
                ${tx.json(snapshot as any)}, ${createdById ?? null}, ${nowIso()})`;
      return { conversaoId, transferGroupId: groupId };
    }

    if (item.tipo === "pagamento_fatura") {
      if (!item.cartaoId || !item.mesFatura) {
        throw new ApiError("Informe o cartão e o mês da fatura.", 400, "VALIDACAO");
      }
      if (saida.conta_tipo === "CARTAO") {
        throw new ApiError("O pagamento precisa sair de uma conta que não é cartão.", 400, "VALIDACAO");
      }
      const [contaCartao] = await tx`
        SELECT * FROM accounts WHERE id = ${item.cartaoId} AND household_id = ${householdId}
      `;
      if (!contaCartao) throw new ApiError("Conta não encontrada", 404);
      if (contaCartao.type !== "CARTAO") throw new ApiError("Esta conta não é um cartão de crédito.", 400, "VALIDACAO");
      const dados = await faturasDaConta(contaCartao, tx);
      const fatura = dados?.faturas.find((f) => f.mesFatura === item.mesFatura);
      if (!fatura) throw new ApiError("Fatura não encontrada para este mês.", 404);
      if (cents > fatura.restanteCents) {
        throw new ApiError("O pagamento passa do que falta pagar nesta fatura.", 400, "VALIDACAO");
      }
      const data = String(saida.date).slice(0, 10);
      const groupId = newId();
      const pernaEntradaId = newId();
      const pagamentoId = newId();
      const [contaPagadora] = await tx`SELECT name FROM accounts WHERE id = ${saida.account_id}`;
      const snapshot = {
        descricao: `Pagamento da fatura ${item.mesFatura} do ${contaCartao.name}`,
        valorCents: cents,
        despesa: snapshotPerna(saida),
        pernaEntradaId,
        cardPaymentId: pagamentoId,
        deltas,
        groupId,
      };
      await tx`UPDATE transactions SET type = 'transfer', transfer_group_id = ${groupId},
                 transfer_direction = 'saida', category_id = NULL WHERE id = ${saida.id}`;
      await tx`INSERT INTO transactions
        (id, account_id, description, type, amount_cents, date, source, transfer_group_id, transfer_direction, is_manual, created_by_id, created_at)
        VALUES (${pernaEntradaId}, ${item.cartaoId},
                ${`Pagamento da fatura ${contaCartao.name} de ${contaPagadora?.name ?? "conta"}`},
                'transfer', ${cents}, ${data}, 'transfer', ${groupId}, 'entrada', ${true},
                ${createdById ?? null}, ${nowIso()})`;
      await tx`INSERT INTO card_payments
        (id, household_id, account_id, from_account_id, transfer_group_id, fatura_month, amount_cents, date, created_by_id, created_at)
        VALUES (${pagamentoId}, ${householdId}, ${item.cartaoId}, ${saida.account_id}, ${groupId},
                ${item.mesFatura}, ${cents}, ${data}, ${createdById ?? null}, ${nowIso()})`;
      await aplicarDelta(saida.account_id, -cents - contribuicaoAtual(saida));
      await aplicarDelta(item.cartaoId, cents);
      snapshot.deltas = deltas;
      await tx`INSERT INTO reparo_conversoes
        (id, household_id, tipo, chave, transfer_group_id, card_payment_id, snapshot, created_by_id, created_at)
        VALUES (${conversaoId}, ${householdId}, 'pagamento_fatura', ${item.chave}, ${groupId}, ${pagamentoId},
                ${tx.json(snapshot as any)}, ${createdById ?? null}, ${nowIso()})`;
      return { conversaoId, transferGroupId: groupId, cardPaymentId: pagamentoId };
    }

    // duplicado: a fatura ja consta paga; exclui a despesa importada
    // devolvendo o saldo, com a linha inteira no snapshot para desfazer.
    if (!item.cartaoId || !item.mesFatura) {
      throw new ApiError("Informe o cartão e o mês da fatura.", 400, "VALIDACAO");
    }
    const [contaCartao] = await tx`
      SELECT * FROM accounts WHERE id = ${item.cartaoId} AND household_id = ${householdId}
    `;
    if (!contaCartao) throw new ApiError("Conta não encontrada", 404);
    const dados = await faturasDaConta(contaCartao, tx);
    const fatura = dados?.faturas.find((f) => f.mesFatura === item.mesFatura);
    if (!fatura || fatura.restanteCents !== 0 || fatura.pagoCents <= 0 || fatura.totalCents !== cents) {
      throw new ApiError("Esta fatura não está mais no estado de duplicado.", 400, "VALIDACAO");
    }
    const { tem_split: _ts, tem_estorno_filho: _te, conta_tipo: _ct, ...linhaInteira } = saida;
    const snapshot = {
      descricao: `Duplicado de pagamento da fatura ${item.mesFatura} do ${contaCartao.name}`,
      valorCents: cents,
      despesa: { ...linhaInteira, amount_cents: cents },
      deltas,
    };
    await aplicarDelta(saida.account_id, -contribuicaoAtual(saida));
    await tx`DELETE FROM transactions WHERE id = ${saida.id}`;
    snapshot.deltas = deltas;
    await tx`INSERT INTO reparo_conversoes
      (id, household_id, tipo, chave, transfer_group_id, card_payment_id, snapshot, created_by_id, created_at)
      VALUES (${conversaoId}, ${householdId}, 'duplicado_excluido', ${item.chave}, NULL, NULL,
              ${tx.json(snapshot as any)}, ${createdById ?? null}, ${nowIso()})`;
    return { conversaoId };
  });

  return { ok: true, ...resultado };
}

export async function desfazerReparo(householdId: string, conversaoId: string): Promise<Row> {
  const [conversao] = await sql`
    SELECT * FROM reparo_conversoes WHERE id = ${conversaoId} AND household_id = ${householdId}
  `;
  if (!conversao) throw new ApiError("Conversão não encontrada", 404);
  if (conversao.undone_at) throw new ApiError("Esta conversão já foi desfeita.", 400, "VALIDACAO");
  const snapshot = conversao.snapshot as Row;

  await inTransaction(async (tx) => {
    const reverterDeltas = async () => {
      for (const d of (snapshot.deltas ?? []) as { accountId: string; deltaCents: number }[]) {
        await applyBalanceDelta(tx, d.accountId, -d.deltaCents);
      }
    };
    const restaurarPerna = async (perna: Row) => {
      await tx`UPDATE transactions SET type = ${perna.type}, category_id = ${perna.categoryId ?? null},
                 transfer_group_id = ${perna.transferGroupId ?? null},
                 transfer_direction = ${perna.transferDirection ?? null}
               WHERE id = ${perna.id}`;
    };

    if (conversao.tipo === "transferencia") {
      await restaurarPerna(snapshot.saida);
      await restaurarPerna(snapshot.entrada);
      await reverterDeltas();
    } else if (conversao.tipo === "pagamento_fatura") {
      await tx`DELETE FROM card_payments WHERE id = ${snapshot.cardPaymentId}`;
      await tx`DELETE FROM transactions WHERE id = ${snapshot.pernaEntradaId}`;
      await restaurarPerna(snapshot.despesa);
      await reverterDeltas();
    } else {
      // duplicado_excluido: reinsere a linha exatamente como era.
      const d = snapshot.despesa as Row;
      await tx`INSERT INTO transactions
        (id, account_id, category_id, description, type, amount_cents, date, source, is_manual, notes,
         created_by_id, pluggy_transaction_id, installment_group_id, installment_number, installment_total,
         import_batch_id, fingerprint, created_at, bill_id, due_date, paid_at, transfer_group_id,
         transfer_direction, estorno_of_id)
        VALUES (${d.id}, ${d.account_id}, ${d.category_id ?? null}, ${d.description}, ${d.type},
                ${Number(d.amount_cents)}, ${d.date}, ${d.source}, ${d.is_manual}, ${d.notes ?? null},
                ${d.created_by_id ?? null}, ${d.pluggy_transaction_id ?? null}, ${d.installment_group_id ?? null},
                ${d.installment_number ?? null}, ${d.installment_total ?? null}, ${d.import_batch_id ?? null},
                ${d.fingerprint ?? null}, ${d.created_at}, ${d.bill_id ?? null}, ${d.due_date ?? null},
                ${d.paid_at ?? null}, ${d.transfer_group_id ?? null}, ${d.transfer_direction ?? null},
                ${d.estorno_of_id ?? null})`;
      await reverterDeltas();
    }
    await tx`UPDATE reparo_conversoes SET undone_at = ${nowIso()} WHERE id = ${conversaoId}`;
  });

  return { ok: true, conversaoId };
}
