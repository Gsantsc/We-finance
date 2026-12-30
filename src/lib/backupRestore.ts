// Restauracao do backup JSON exportado (formato "we-finance/v1", gerado
// por exportarDadosDaCasa em repo.ts) na casa ATUAL de quem esta logado.
//
// Este modulo e' PURO: valida o arquivo, compara com um retrato do que ja
// existe (EstadoExistente, montado pela camada de banco em
// backupRestoreDb.ts) e produz um PLANO de insercoes. Nada aqui toca o
// banco - a previa e a restauracao usam o mesmo plano, entao o numero
// mostrado na previa e' o numero que a confirmacao grava.
//
// Regras do desenho (decisoes documentadas de proposito):
//
// * NUNCA apaga nem sobrescreve: o plano so contem INSERTs de linhas que
//   nao existem na casa atual. Nome/chave Pix da casa de origem NAO sao
//   aplicados por cima da casa atual.
// * Idempotente: restaurar o mesmo arquivo duas vezes nao duplica. Se o
//   backup e' da PROPRIA casa (casa.id == casa atual), os ids originais
//   sao preservados e linha que ja existe e' ignorada. Se e' de OUTRA
//   casa (ou a casa de origem nao veio no arquivo), cada id e'
//   remapeado de forma DETERMINISTICA (hash de casa atual + secao + id
//   original): a segunda restauracao encontra os mesmos ids finais ja
//   na casa e ignora tudo. Id deterministico tambem evita misturar
//   grupos (transfer_group_id/installment_group_id) com os da casa de
//   origem, que algumas consultas do repo leem sem escopo de casa.
// * Membros do backup NAO viram login: nenhum usuario e' criado. Um
//   membro so e' vinculado se ja for membro da casa atual (mesmo id ou
//   mesmo e-mail); referencias (owner_id, created_by_id,
//   person_user_id) de quem nao vincula viram NULL. O nome livre da
//   pessoa nas divisoes (person_name) e' preservado.
// * Categorias: o export atual NAO inclui a secao "categorias"
//   (categories e' global + por casa desde a 0025). category_id que
//   aponta para categoria padrao (global) ou desta casa e' mantido;
//   categoria de outra casa/inexistente e' orfa: vira NULL onde a
//   coluna aceita (lancamento, conta fixa) e a linha e' ignorada onde
//   nao aceita (orcamento, regra de categorizacao). Se um backup
//   futuro trouxer "categorias", elas sao recriadas na casa atual
//   (com dedup por nome contra as ja visiveis).
// * Vinculo Pluggy nao e' restaurado (pluggy_item_id/pluggy_account_id/
//   pluggy_transaction_id viram NULL e a conta volta manual): o id do
//   banco e' unico no banco inteiro e restaurar nao pode sequestrar a
//   conexao de outra casa nem travar num conflito de unicidade. Quem
//   quiser reconecta o banco depois. O fingerprint de importacao e'
//   preservado (e' ele que segura o dedup de CSV/OFX).
// * reparosDeImportacao (reparo_conversoes) NAO sao restaurados: o
//   snapshot guarda o estado anterior com ids da casa de origem e
//   restaurar criaria um "Desfazer" apontando para linhas erradas. E'
//   historico de auditoria, nao dado financeiro. reparosRecusados
//   (a recusa "manter separado") sao restaurados com dedup pela chave.
// * O que o export nao traz nao volta: installment_plans (metadado do
//   parcelamento; as parcelas voltam como lancamentos com o grupo),
//   estorno_split_adjustments (as divisoes voltam ja com a parte final)
//   e fechamentos mensais nao estao no arquivo.

import { createHash } from "node:crypto";
import { converterBackupMeuControle, ehBackupMeuControle } from "./meuControleBackup";
import { magnitudeBigintTexto, mesD0Valido } from "./inicioControle";
import { iconeCategoria, iconeGenerico, nomeCategoriaPt } from "./categorias";

export const FORMATO_BACKUP = "we-finance/v1";
export const MAX_LINHAS_BACKUP = 250_000;

export class BackupInvalidoError extends Error {
  problemas: string[];
  constructor(problemas: string[]) {
    super(
      problemas.length === 1
        ? problemas[0]
        : `Arquivo de backup inválido: ${problemas.slice(0, 5).join("; ")}${problemas.length > 5 ? ` (e mais ${problemas.length - 5} problemas)` : ""}`
    );
    this.name = "BackupInvalidoError";
    this.problemas = problemas;
  }
}

export type SecaoBackup =
  | "categorias"
  | "entidades"
  | "contas"
  | "lotesDeImportacao"
  | "contasAPagar"
  | "metas"
  | "bens"
  | "transacoes"
  | "aportesDeMetas"
  | "orcamentos"
  | "regrasDeCategorizacao"
  | "divisoesDeGastos"
  | "transferenciasProgramadas"
  | "pagamentosDeFatura"
  | "contatosPessoas"
  | "cofrinhoConfig"
  | "cofrinhoLotes"
  | "cofrinhoCreditos"
  | "reparosRecusados"
  | "reparosDeImportacao";

// Ordem de insercao = ordem das FKs (pai antes do filho).
export const SECOES_BACKUP: { secao: SecaoBackup; tabela: string; rotulo: string }[] = [
  { secao: "categorias", tabela: "categories", rotulo: "Categorias" },
  { secao: "entidades", tabela: "entities", rotulo: "Divisões" },
  { secao: "contas", tabela: "accounts", rotulo: "Contas e cartões" },
  { secao: "lotesDeImportacao", tabela: "import_batches", rotulo: "Lotes de importação" },
  { secao: "contasAPagar", tabela: "bills", rotulo: "Contas fixas" },
  { secao: "metas", tabela: "goals", rotulo: "Metas" },
  { secao: "bens", tabela: "assets", rotulo: "Bens do patrimônio" },
  { secao: "transacoes", tabela: "transactions", rotulo: "Lançamentos" },
  { secao: "aportesDeMetas", tabela: "goal_contributions", rotulo: "Aportes de metas" },
  { secao: "orcamentos", tabela: "budgets", rotulo: "Orçamentos" },
  { secao: "regrasDeCategorizacao", tabela: "categorization_rules", rotulo: "Regras de categorização" },
  { secao: "divisoesDeGastos", tabela: "transaction_splits", rotulo: "Divisões de gastos" },
  { secao: "transferenciasProgramadas", tabela: "scheduled_transfers", rotulo: "Transferências programadas" },
  { secao: "pagamentosDeFatura", tabela: "card_payments", rotulo: "Pagamentos de fatura" },
  { secao: "contatosPessoas", tabela: "pessoas_divisao_contatos", rotulo: "Contatos das pessoas" },
  { secao: "cofrinhoConfig", tabela: "cofrinho_config", rotulo: "Cofrinho (configuração)" },
  { secao: "cofrinhoLotes", tabela: "cofrinho_lotes", rotulo: "Cofrinho (lotes)" },
  { secao: "cofrinhoCreditos", tabela: "cofrinho_creditos", rotulo: "Cofrinho (rendimentos)" },
  { secao: "reparosRecusados", tabela: "reparo_recusados", rotulo: "Reparos recusados" },
  { secao: "reparosDeImportacao", tabela: "reparo_conversoes", rotulo: "Reparos de importação" },
];

export type LinhaBackup = Record<string, unknown>;

export type BackupValidado = {
  exportadoEm: string | null;
  /** D0 (inicio do controle, 'YYYY-MM'): passado anterior nao conta. */
  inicioControle?: string | null;
  casaOrigem: { id: string | null; name: string | null } | null;
  membros: { id: string; name: string | null; email: string | null }[];
  secoes: Record<SecaoBackup, LinhaBackup[]>;
  avisosValidacao: string[];
  removerTransacoesMc?: string[];
};

// Retrato do banco que o plano precisa conhecer. A camada de banco monta
// isto com consultas escopadas (ids relevantes: originais + remapeados).
export type EstadoExistente = {
  householdId: string;
  userIdAtual: string;
  membrosAtuais: { id: string; email: string | null }[];
  // Ids que ja existem NA CASA ATUAL, por secao (ja restaurado = ignorar).
  idsNaCasa: Partial<Record<SecaoBackup, Iterable<string>>>;
  // Ids que existem em QUALQUER casa (PK ocupada: preservar colidiria).
  idsOcupados: Partial<Record<SecaoBackup, Iterable<string>>>;
  // Categorias que esta casa pode usar (padrao global + as dela).
  categoriasUtilizaveis: { id: string; name: string }[];
  // `${accountId}|${fingerprint}` -> id do lancamento existente (import).
  fingerprintsExistentes: ReadonlyMap<string, string>;
  // `${billId}|${YYYY-MM}` -> id do lancamento existente (unique parcial).
  fixasMesesExistentes: ReadonlyMap<string, string>;
  // Chaves de fixasMesesExistentes cuja linha atual e' gerada/manual
  // (fingerprint nao mc-*): ocorrencia importada do Meu Controle vence
  // essa duplicada (a camada de banco apaga a gerada antes de inserir;
  // sem isto a importada antecipada paga era ignorada e a gerada
  // nao paga ficava - despesas +valor da fixa e sino vencida).
  fixasMesesGeradas?: ReadonlySet<string>;
  // `${entityId}|${categoryId}|${month}|${year}` de orcamentos da casa.
  orcamentosExistentes: Iterable<string>;
  chavesRecusadasExistentes: Iterable<string>;
  // nome_normalizado dos contatos que a casa ja tem (unique casa+nome).
  contatosExistentes?: Iterable<string>;
  // account_id que ja tem cofrinho configurado (unique por conta).
  cofrinhoContasConfiguradas?: Iterable<string>;
  // `${accountId}|${chave}` de lotes e `${accountId}|${lote}|${data}`
  // de creditos ja existentes (uniques anti-duplicacao do cofrinho).
  cofrinhoLotesExistentes?: Iterable<string>;
  cofrinhoCreditosExistentes?: Iterable<string>;
};

export type ResumoSecao = {
  rotulo: string;
  total: number;
  criar: number;
  jaExiste: number;
  ignorados: number;
  motivos: Record<string, number>;
};

export type PlanoRestauracao = {
  mesmaCasa: boolean;
  secoes: Record<SecaoBackup, ResumoSecao>;
  insercoes: { secao: SecaoBackup; tabela: string; linha: LinhaBackup }[];
  // Contas que receberam lancamento ou nasceram: o saldo espelho
  // (accounts.balance) precisa ser ressincronizado na transacao.
  contasAfetadas: string[];
  // Metas que nasceram ou receberam aporte: current_amount e' espelho
  // da soma dos aportes e precisa ser ressincronizado.
  metasAfetadas: string[];
  membros: { total: number; vinculados: number; naoVinculados: number };
  idsRemapeados: number;
  avisos: string[];
};

// Id final deterministico para backup de outra casa (ou colisao de PK):
// mesmo arquivo + mesma casa de destino = mesmo id, sempre. E' isso que
// torna a segunda restauracao um no-op em vez de uma duplicacao.
export function idRemapeado(householdId: string, secao: string, idOriginal: string): string {
  const hex = createHash("sha256")
    .update(`${householdId}|${secao}|${idOriginal}`)
    .digest("hex");
  // Formato UUID (versao 5 / variante RFC) para conviver com os ids do app.
  const variante = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variante}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function normalizarNomeCategoria(nome: string): string {
  return nome
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

// ---------------------------------------------------------------------------
// Validacao
// ---------------------------------------------------------------------------

type TipoColuna = "texto" | "inteiro" | "bigint" | "decimal" | "bool" | "data" | "mes" | "timestamp" | "json";
type Coluna = {
  tipo: TipoColuna;
  obrigatorio?: boolean;
  enum?: string[];
  min?: number;
  max?: number;
};

// Whitelist de colunas por secao (schema das migrations 0001-0032).
// Coluna desconhecida e' descartada com aviso (compatibilidade futura
// dentro do v1), nunca gravada: o arquivo nao escolhe coluna do banco.
const COLUNAS: Record<SecaoBackup, Record<string, Coluna>> = {
  categorias: {
    id: { tipo: "texto", obrigatorio: true },
    name: { tipo: "texto", obrigatorio: true },
    icon: { tipo: "texto" },
    is_income: { tipo: "bool" },
    household_id: { tipo: "texto" },
    painel_fatia: { tipo: "texto", enum: ["SALARIO", "VA", "VR", "INVESTIMENTO"] },
  },
  entidades: {
    id: { tipo: "texto", obrigatorio: true },
    household_id: { tipo: "texto" },
    name: { tipo: "texto", obrigatorio: true },
    type: { tipo: "texto", obrigatorio: true, enum: ["CASA", "PESSOAL", "PJ"] },
    owner_id: { tipo: "texto" },
    color: { tipo: "texto" },
    archived: { tipo: "bool" },
    created_at: { tipo: "timestamp" },
  },
  contas: {
    id: { tipo: "texto", obrigatorio: true },
    household_id: { tipo: "texto" },
    entity_id: { tipo: "texto" },
    name: { tipo: "texto", obrigatorio: true },
    type: {
      tipo: "texto",
      obrigatorio: true,
      enum: ["CORRENTE", "POUPANCA", "CARTAO", "INVESTIMENTO", "DINHEIRO", "VALE_ALIMENTACAO", "VALE_REFEICAO", "OUTRO"],
    },
    institution: { tipo: "texto" },
    balance: { tipo: "bigint" },
    initial_balance_cents: { tipo: "bigint" },
    currency: { tipo: "texto" },
    pluggy_item_id: { tipo: "texto" },
    pluggy_account_id: { tipo: "texto" },
    is_manual: { tipo: "bool" },
    archived: { tipo: "bool" },
    created_at: { tipo: "timestamp" },
    updated_at: { tipo: "timestamp" },
    card_limit_cents: { tipo: "bigint", min: 0 },
    closing_day: { tipo: "inteiro", min: 1, max: 31 },
    due_day: { tipo: "inteiro", min: 1, max: 31 },
  },
  lotesDeImportacao: {
    id: { tipo: "texto", obrigatorio: true },
    household_id: { tipo: "texto" },
    account_id: { tipo: "texto", obrigatorio: true },
    filename: { tipo: "texto" },
    format: { tipo: "texto", enum: ["csv", "ofx", "xlsx"] },
    row_count: { tipo: "inteiro", min: 0 },
    created_by_id: { tipo: "texto" },
    imported_at: { tipo: "timestamp" },
  },
  contasAPagar: {
    id: { tipo: "texto", obrigatorio: true },
    household_id: { tipo: "texto" },
    entity_id: { tipo: "texto", obrigatorio: true },
    name: { tipo: "texto", obrigatorio: true },
    amount: { tipo: "bigint", obrigatorio: true },
    due_day: { tipo: "inteiro", obrigatorio: true, min: 1, max: 31 },
    recurring: { tipo: "bool" },
    last_paid_at: { tipo: "timestamp" },
    category_id: { tipo: "texto" },
    account_id: { tipo: "texto" },
    inicio: { tipo: "mes" },
    fim: { tipo: "mes" },
    ativa: { tipo: "bool" },
    tipo: { tipo: "texto", enum: ["despesa", "receita"] },
    gerar_a_partir_de: { tipo: "mes" },
    parcelas_pagas_antes: { tipo: "inteiro", min: 0, max: 600 },
    consumir_limite: { tipo: "bool" },
    created_at: { tipo: "timestamp" },
  },
  metas: {
    id: { tipo: "texto", obrigatorio: true },
    household_id: { tipo: "texto" },
    entity_id: { tipo: "texto", obrigatorio: true },
    name: { tipo: "texto", obrigatorio: true },
    target_amount: { tipo: "bigint", obrigatorio: true },
    current_amount: { tipo: "bigint" },
    monthly_amount: { tipo: "bigint" },
    target_date: { tipo: "data" },
    created_at: { tipo: "timestamp" },
  },
  transacoes: {
    id: { tipo: "texto", obrigatorio: true },
    account_id: { tipo: "texto", obrigatorio: true },
    category_id: { tipo: "texto" },
    description: { tipo: "texto", obrigatorio: true },
    type: { tipo: "texto", obrigatorio: true, enum: ["income", "expense", "transfer", "estorno", "ajuste"] },
    // Sem min: negativo e normalizado para magnitude abaixo (tipo manda).
    amount_cents: { tipo: "bigint", obrigatorio: true },
    date: { tipo: "data", obrigatorio: true },
    due_date: { tipo: "data" },
    paid_at: { tipo: "timestamp" },
    source: { tipo: "texto", enum: ["manual", "import", "recurring", "pluggy", "transfer", "cofrinho"] },
    is_manual: { tipo: "bool" },
    notes: { tipo: "texto" },
    created_by_id: { tipo: "texto" },
    pluggy_transaction_id: { tipo: "texto" },
    installment_group_id: { tipo: "texto" },
    installment_number: { tipo: "inteiro", min: 1 },
    installment_total: { tipo: "inteiro", min: 1 },
    import_batch_id: { tipo: "texto" },
    fingerprint: { tipo: "texto" },
    bill_id: { tipo: "texto" },
    occurrence_month: { tipo: "mes" },
    transfer_group_id: { tipo: "texto" },
    transfer_direction: { tipo: "texto", enum: ["saida", "entrada"] },
    estorno_of_id: { tipo: "texto" },
    consumir_limite: { tipo: "bool" },
    created_at: { tipo: "timestamp" },
    updated_at: { tipo: "timestamp" },
  },
  bens: {
    id: { tipo: "texto", obrigatorio: true },
    household_id: { tipo: "texto" },
    entity_id: { tipo: "texto", obrigatorio: true },
    name: { tipo: "texto", obrigatorio: true },
    kind: { tipo: "texto", obrigatorio: true, enum: ["IMOVEL", "VEICULO", "OUTRO"] },
    value_cents: { tipo: "bigint", min: 0 },
    debt_cents: { tipo: "bigint", min: 0 },
    created_at: { tipo: "timestamp" },
    updated_at: { tipo: "timestamp" },
  },
  aportesDeMetas: {
    id: { tipo: "texto", obrigatorio: true },
    goal_id: { tipo: "texto", obrigatorio: true },
    household_id: { tipo: "texto" },
    amount_cents: { tipo: "bigint", obrigatorio: true },
    date: { tipo: "data", obrigatorio: true },
    note: { tipo: "texto" },
    transaction_id: { tipo: "texto" },
    created_by_id: { tipo: "texto" },
    created_at: { tipo: "timestamp" },
  },
  orcamentos: {
    id: { tipo: "texto", obrigatorio: true },
    household_id: { tipo: "texto" },
    entity_id: { tipo: "texto", obrigatorio: true },
    category_id: { tipo: "texto", obrigatorio: true },
    month: { tipo: "inteiro", obrigatorio: true, min: 1, max: 12 },
    year: { tipo: "inteiro", obrigatorio: true, min: 1900, max: 2200 },
    amount: { tipo: "bigint", obrigatorio: true },
    alert_threshold_pct: { tipo: "inteiro", min: 1, max: 500 },
    alert_enabled: { tipo: "bool" },
    created_at: { tipo: "timestamp" },
  },
  regrasDeCategorizacao: {
    id: { tipo: "texto", obrigatorio: true },
    household_id: { tipo: "texto" },
    match_type: { tipo: "texto", obrigatorio: true, enum: ["contains", "starts_with", "regex"] },
    pattern: { tipo: "texto", obrigatorio: true },
    category_id: { tipo: "texto", obrigatorio: true },
    priority: { tipo: "inteiro" },
    active: { tipo: "bool" },
    created_at: { tipo: "timestamp" },
  },
  divisoesDeGastos: {
    id: { tipo: "texto", obrigatorio: true },
    household_id: { tipo: "texto" },
    transaction_id: { tipo: "texto", obrigatorio: true },
    person_name: { tipo: "texto", obrigatorio: true },
    person_user_id: { tipo: "texto" },
    share_cents: { tipo: "bigint", obrigatorio: true, min: 0 },
    status: { tipo: "texto", enum: ["pendente", "acertado"] },
    settled_at: { tipo: "timestamp" },
    month: { tipo: "mes", obrigatorio: true },
    created_at: { tipo: "timestamp" },
  },
  transferenciasProgramadas: {
    id: { tipo: "texto", obrigatorio: true },
    household_id: { tipo: "texto" },
    from_account_id: { tipo: "texto", obrigatorio: true },
    to_account_id: { tipo: "texto", obrigatorio: true },
    amount_cents: { tipo: "bigint", obrigatorio: true, min: 1 },
    description: { tipo: "texto" },
    scheduled_date: { tipo: "data", obrigatorio: true },
    bill_id: { tipo: "texto" },
    status: { tipo: "texto", enum: ["pendente", "executada", "cancelada"] },
    executed_transfer_group_id: { tipo: "texto" },
    executed_at: { tipo: "timestamp" },
    created_by_id: { tipo: "texto" },
    created_at: { tipo: "timestamp" },
  },
  pagamentosDeFatura: {
    id: { tipo: "texto", obrigatorio: true },
    household_id: { tipo: "texto" },
    account_id: { tipo: "texto", obrigatorio: true },
    from_account_id: { tipo: "texto", obrigatorio: true },
    transfer_group_id: { tipo: "texto" },
    fatura_month: { tipo: "mes", obrigatorio: true },
    amount_cents: { tipo: "bigint", obrigatorio: true, min: 1 },
    date: { tipo: "data", obrigatorio: true },
    created_by_id: { tipo: "texto" },
    created_at: { tipo: "timestamp" },
  },
  contatosPessoas: {
    id: { tipo: "texto", obrigatorio: true },
    household_id: { tipo: "texto" },
    nome: { tipo: "texto", obrigatorio: true },
    nome_normalizado: { tipo: "texto", obrigatorio: true },
    telefone: { tipo: "texto" },
    pix_key: { tipo: "texto" },
    created_at: { tipo: "timestamp" },
    updated_at: { tipo: "timestamp" },
  },
  cofrinhoConfig: {
    id: { tipo: "texto", obrigatorio: true },
    household_id: { tipo: "texto" },
    account_id: { tipo: "texto", obrigatorio: true },
    pct_cdi: { tipo: "decimal", obrigatorio: true, min: 0, max: 1000 },
    taxa_dia_manual: { tipo: "decimal", min: 0, max: 1 },
    teto_cents: { tipo: "bigint", min: 1 },
    pct_cdi_acima_teto: { tipo: "decimal", min: 0, max: 1000 },
    ativo: { tipo: "bool" },
    inicio: { tipo: "data", obrigatorio: true },
    saldo_inicial_cents: { tipo: "bigint" },
    created_at: { tipo: "timestamp" },
    updated_at: { tipo: "timestamp" },
  },
  cofrinhoLotes: {
    id: { tipo: "texto", obrigatorio: true },
    household_id: { tipo: "texto" },
    account_id: { tipo: "texto", obrigatorio: true },
    chave: { tipo: "texto", obrigatorio: true },
    valor_cents: { tipo: "bigint", obrigatorio: true, min: 0 },
    data_aporte: { tipo: "data", obrigatorio: true },
    updated_at: { tipo: "timestamp" },
  },
  cofrinhoCreditos: {
    id: { tipo: "texto", obrigatorio: true },
    household_id: { tipo: "texto" },
    account_id: { tipo: "texto", obrigatorio: true },
    lote_chave: { tipo: "texto", obrigatorio: true },
    data_credito: { tipo: "data", obrigatorio: true },
    base_cents: { tipo: "bigint", obrigatorio: true, min: 0 },
    base_promocional_cents: { tipo: "bigint", min: 0 },
    valor_cents: { tipo: "bigint", obrigatorio: true, min: 0 },
    valor_calculado_cents: { tipo: "bigint", min: 0 },
    valor_real_cents: { tipo: "bigint", min: 0 },
    status_antes_ajuste: { tipo: "texto", enum: ["oficial", "provisorio", "manual"] },
    ajustado_em: { tipo: "timestamp" },
    taxa_dia: { tipo: "decimal", obrigatorio: true, min: 0, max: 1 },
    pct_cdi: { tipo: "decimal", obrigatorio: true, min: 0, max: 1000 },
    pct_cdi_acima_teto: { tipo: "decimal", min: 0, max: 1000 },
    status: { tipo: "texto", obrigatorio: true, enum: ["oficial", "provisorio", "manual", "ajustado"] },
    transaction_id: { tipo: "texto" },
    created_at: { tipo: "timestamp" },
    reconciliado_em: { tipo: "timestamp" },
  },
  reparosRecusados: {
    id: { tipo: "texto", obrigatorio: true },
    household_id: { tipo: "texto" },
    chave: { tipo: "texto", obrigatorio: true },
    created_by_id: { tipo: "texto" },
    created_at: { tipo: "timestamp" },
  },
  reparosDeImportacao: {
    id: { tipo: "texto", obrigatorio: true },
    household_id: { tipo: "texto" },
    tipo: { tipo: "texto", enum: ["transferencia", "pagamento_fatura", "duplicado_excluido"] },
    chave: { tipo: "texto" },
    transfer_group_id: { tipo: "texto" },
    card_payment_id: { tipo: "texto" },
    snapshot: { tipo: "json" },
    created_by_id: { tipo: "texto" },
    created_at: { tipo: "timestamp" },
    undone_at: { tipo: "timestamp" },
  },
};

function ehObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function dataValida(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return (
    d.getUTCFullYear() === Number(m[1]) &&
    d.getUTCMonth() === Number(m[2]) - 1 &&
    d.getUTCDate() === Number(m[3])
  );
}

// Valida e normaliza um valor. Devolve {ok, valor} - bigint vira string
// (postgres.js devolve bigint como string no export; numero seguro tambem
// e' aceito e normalizado para string, sem passar por float).
function validarValor(
  coluna: string,
  spec: Coluna,
  bruto: unknown
): { ok: true; valor: unknown } | { ok: false } {
  if (bruto === null || bruto === undefined) {
    return spec.obrigatorio ? { ok: false } : { ok: true, valor: null };
  }
  switch (spec.tipo) {
    case "texto": {
      if (typeof bruto !== "string") return { ok: false };
      const maxLen = coluna === "id" || coluna.endsWith("_id") ? 200 : 10_000;
      if (bruto.length > maxLen) return { ok: false };
      if (spec.obrigatorio && bruto.trim() === "") return { ok: false };
      if (spec.enum && !spec.enum.includes(bruto)) return { ok: false };
      return { ok: true, valor: bruto };
    }
    case "decimal": {
      // numeric do Postgres chega como string no export; numero tambem
      // e' aceito. Guarda como string para nao passar por float.
      const texto =
        typeof bruto === "number" && Number.isFinite(bruto)
          ? String(bruto)
          : typeof bruto === "string" && /^-?\d+(\.\d+)?$/.test(bruto.trim())
            ? bruto.trim()
            : null;
      if (texto === null) return { ok: false };
      const n = Number(texto);
      if (spec.min !== undefined && n < spec.min) return { ok: false };
      if (spec.max !== undefined && n > spec.max) return { ok: false };
      return { ok: true, valor: texto };
    }
    case "bool":
      return typeof bruto === "boolean" ? { ok: true, valor: bruto } : { ok: false };
    case "inteiro": {
      const n =
        typeof bruto === "number"
          ? bruto
          : typeof bruto === "string" && /^-?\d+$/.test(bruto)
            ? Number(bruto)
            : NaN;
      if (!Number.isInteger(n)) return { ok: false };
      if (spec.min !== undefined && n < spec.min) return { ok: false };
      if (spec.max !== undefined && n > spec.max) return { ok: false };
      return { ok: true, valor: n };
    }
    case "bigint": {
      let v: bigint;
      if (typeof bruto === "number" && Number.isSafeInteger(bruto)) v = BigInt(bruto);
      else if (typeof bruto === "string" && /^-?\d{1,19}$/.test(bruto)) v = BigInt(bruto);
      else return { ok: false };
      if (spec.min !== undefined && v < BigInt(spec.min)) return { ok: false };
      if (spec.max !== undefined && v > BigInt(spec.max)) return { ok: false };
      return { ok: true, valor: v.toString() };
    }
    case "data":
      return typeof bruto === "string" && dataValida(bruto)
        ? { ok: true, valor: bruto }
        : { ok: false };
    case "mes":
      return typeof bruto === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(bruto)
        ? { ok: true, valor: bruto }
        : { ok: false };
    case "timestamp": {
      if (typeof bruto !== "string" || bruto.length > 64) return { ok: false };
      // paid_at/settled_at podem ser so a data; created_at e' ISO completo.
      const ok = dataValida(bruto.slice(0, 10)) && !Number.isNaN(Date.parse(bruto));
      return ok ? { ok: true, valor: bruto } : { ok: false };
    }
    case "json":
      return ehObjeto(bruto) || Array.isArray(bruto)
        ? { ok: true, valor: bruto }
        : { ok: false };
  }
}

export function validarBackup(bruto: unknown): BackupValidado {
  const problemas: string[] = [];
  const avisos: string[] = [];
  if (!ehObjeto(bruto)) {
    throw new BackupInvalidoError([
      "O arquivo não é um backup do WeFinance (esperado um objeto JSON).",
    ]);
  }
  if (bruto.formato !== FORMATO_BACKUP) {
    // Backup do Meu Controle Financeiro: converte fielmente (contas,
    // cartões, fixas, metas, divisões, pagamentos de fatura, cofrinho)
    // e valida o resultado pelas mesmas regras.
    if (ehBackupMeuControle(bruto)) {
      const brutoConvertido = converterBackupMeuControle(bruto);
      const convertido = validarBackup(brutoConvertido);
      convertido.inicioControle = mesD0Valido(brutoConvertido.inicioControle)
        ? brutoConvertido.inicioControle
        : null;
      convertido.removerTransacoesMc = Array.isArray(brutoConvertido.removerTransacoesMc)
        ? brutoConvertido.removerTransacoesMc.filter((x: unknown) => typeof x === "string")
        : [];
      convertido.avisosValidacao.unshift(
        "Backup do Meu Controle Financeiro convertido: confira a prévia antes de confirmar."
      );
      return convertido;
    }
    throw new BackupInvalidoError([
      `Formato não reconhecido: esperado "${FORMATO_BACKUP}", recebido ${JSON.stringify(bruto.formato ?? null)}. Baixe um backup novo em Minha casa › Seus dados.`,
    ]);
  }

  let exportadoEm: string | null = null;
  if (bruto.exportadoEm !== undefined && bruto.exportadoEm !== null) {
    if (typeof bruto.exportadoEm === "string" && !Number.isNaN(Date.parse(bruto.exportadoEm))) {
      exportadoEm = bruto.exportadoEm;
    } else {
      problemas.push("exportadoEm não é uma data válida");
    }
  }

  const inicioControleBruto =
    bruto.inicioControle ??
    (ehObjeto(bruto.casa) ? bruto.casa.inicio_controle : null);
  const inicioControle = mesD0Valido(inicioControleBruto)
    ? inicioControleBruto
    : null;
  if (inicioControleBruto != null && !inicioControle) {
    problemas.push("inicioControle inválido (use AAAA-MM)");
  }

  let casaOrigem: BackupValidado["casaOrigem"] = null;
  if (bruto.casa !== undefined && bruto.casa !== null) {
    if (!ehObjeto(bruto.casa)) {
      problemas.push("casa não é um objeto");
    } else {
      casaOrigem = {
        id: typeof bruto.casa.id === "string" ? bruto.casa.id : null,
        name: typeof bruto.casa.name === "string" ? bruto.casa.name : null,
      };
    }
  }

  const membros: BackupValidado["membros"] = [];
  if (bruto.membros !== undefined && bruto.membros !== null) {
    if (!Array.isArray(bruto.membros)) {
      problemas.push("membros não é uma lista");
    } else {
      bruto.membros.forEach((m, i) => {
        if (!ehObjeto(m) || typeof m.id !== "string" || m.id === "") {
          problemas.push(`membros[${i}] sem id válido`);
          return;
        }
        membros.push({
          id: m.id,
          name: typeof m.name === "string" ? m.name : null,
          email: typeof m.email === "string" ? m.email : null,
        });
      });
    }
  }

  const secoes = {} as Record<SecaoBackup, LinhaBackup[]>;
  let totalLinhas = 0;
  let colunasDescartadas = 0;
  for (const { secao } of SECOES_BACKUP) {
    const brutoSecao = bruto[secao];
    secoes[secao] = [];
    if (brutoSecao === undefined || brutoSecao === null) continue;
    if (!Array.isArray(brutoSecao)) {
      problemas.push(`${secao} não é uma lista`);
      continue;
    }
    totalLinhas += brutoSecao.length;
    const specs = COLUNAS[secao];
    brutoSecao.forEach((linhaBruta, i) => {
      if (!ehObjeto(linhaBruta)) {
        problemas.push(`${secao}[${i}] não é um objeto`);
        return;
      }
      const linha: LinhaBackup = {};
      for (const chave of Object.keys(linhaBruta)) {
        if (!(chave in specs)) colunasDescartadas++;
      }
      for (const [coluna, spec] of Object.entries(specs)) {
        const r = validarValor(coluna, spec, linhaBruta[coluna]);
        if (!r.ok) {
          problemas.push(
            `${secao}[${i}].${coluna} inválido (${JSON.stringify(linhaBruta[coluna] ?? null)?.slice(0, 60)})`
          );
        } else if (r.valor !== null) {
          linha[coluna] = r.valor;
        }
      }
      // Magnitude pelo tipo: salario/fixa/receita gravados negativos na
      // origem entram positivos (o sinal mora no tipo, nao no valor).
      // Saldo/inicial e aporte de meta sao assinados de verdade e ficam.
      const camposMagnitude: Record<string, string[]> = {
        contasAPagar: ["amount"],
        transacoes: ["amount_cents"],
        metas: ["target_amount", "current_amount", "monthly_amount"],
        orcamentos: ["amount"],
      };
      for (const campo of camposMagnitude[secao] ?? []) {
        if (typeof linha[campo] === "string") {
          linha[campo] = magnitudeBigintTexto(linha[campo] as string);
        }
      }
      // Checks cruzados que o banco tambem impoe (0019/0020/0031): melhor
      // recusar o arquivo com erro claro do que abortar a transacao.
      if (secao === "transacoes") {
        const tipo = linha.type as string | undefined;
        const direcao = linha.transfer_direction as string | undefined;
        if ((tipo === "transfer" || tipo === "ajuste") && !direcao) {
          problemas.push(`transacoes[${i}] do tipo ${tipo} sem transfer_direction`);
        }
        if (tipo && tipo !== "transfer" && tipo !== "ajuste" && direcao) {
          problemas.push(`transacoes[${i}] do tipo ${tipo} com transfer_direction`);
        }
        if (tipo === "estorno" && !linha.estorno_of_id) {
          problemas.push(`transacoes[${i}] é estorno sem estorno_of_id`);
        }
        if (tipo && tipo !== "estorno" && linha.estorno_of_id) {
          problemas.push(`transacoes[${i}] do tipo ${tipo} com estorno_of_id`);
        }
      }
      if (secao === "transferenciasProgramadas" && linha.from_account_id === linha.to_account_id) {
        problemas.push(`transferenciasProgramadas[${i}] com origem igual ao destino`);
      }
      secoes[secao].push(linha);
    });
  }

  const conhecidas = new Set<string>([
    "exportadoEm",
    "inicioControle",
    "formato",
    "casa",
    "membros",
    // Secao interna da conversao do Meu Controle (ids legados a
    // remover na reconciliacao): conhecida, nao e' "ignorada".
    "removerTransacoesMc",
    ...SECOES_BACKUP.map((s) => s.secao),
  ]);
  const desconhecidas = Object.keys(bruto).filter((k) => !conhecidas.has(k));
  if (desconhecidas.length > 0) {
    avisos.push(
      `Seções desconhecidas ignoradas: ${desconhecidas.join(", ")}.`
    );
  }
  if (colunasDescartadas > 0) {
    avisos.push(
      `${colunasDescartadas} campo(s) desconhecido(s) do arquivo foram descartados.`
    );
  }
  if (totalLinhas > MAX_LINHAS_BACKUP) {
    problemas.push(
      `Backup grande demais (${totalLinhas} registros; limite ${MAX_LINHAS_BACKUP}).`
    );
  }
  if (problemas.length > 0) throw new BackupInvalidoError(problemas);
  if (totalLinhas === 0) {
    throw new BackupInvalidoError([
      "O backup não tem nenhum registro para restaurar.",
    ]);
  }
  // Preserva a lista de remocao tambem quando o arquivo convertido
  // (formato interno) e' reenviado: sem isto ela era descartada em
  // silencio e os legados futuros/pre-D0 ficavam. So ids texto curtos;
  // o DELETE da reconciliacao e' escopado as contas importadas.
  const removerTransacoesMc = Array.isArray(bruto.removerTransacoesMc)
    ? [...new Set(bruto.removerTransacoesMc.filter(
        (x): x is string => typeof x === "string" && x.length > 0 && x.length <= 200
      ))]
    : undefined;
  return { exportadoEm, inicioControle, casaOrigem, membros, secoes, avisosValidacao: avisos, removerTransacoesMc };
}

// ---------------------------------------------------------------------------
// Plano
// ---------------------------------------------------------------------------

// Quanto um lancamento moveu o saldo espelho da conta (mesma semantica do
// backfill da 0031 / composicao do shapeAccount). Usado so para derivar
// initial_balance_cents de backup antigo que nao traz a coluna.
export function deltaSaldoLancamento(
  tx: { type: string; amount_cents: string; paid_at?: string | null; transfer_direction?: string | null },
  tipoConta: string
): bigint {
  const valor = BigInt(tx.amount_cents);
  switch (tx.type) {
    case "income":
      return tx.paid_at ? valor : BigInt(0);
    case "expense":
      return tx.paid_at || tipoConta === "CARTAO" ? -valor : BigInt(0);
    case "estorno":
      return valor;
    case "transfer":
    case "ajuste":
      return tx.transfer_direction === "entrada" ? valor : -valor;
    default:
      return BigInt(0);
  }
}

export function planejarRestauracao(
  backup: BackupValidado,
  estado: EstadoExistente,
  agoraIso: string
): PlanoRestauracao {
  const householdId = estado.householdId;
  const mesmaCasa = backup.casaOrigem?.id != null && backup.casaOrigem.id === householdId;

  const idsNaCasa = new Map<SecaoBackup, Set<string>>();
  const idsOcupados = new Map<SecaoBackup, Set<string>>();
  for (const { secao } of SECOES_BACKUP) {
    idsNaCasa.set(secao, new Set(estado.idsNaCasa[secao] ?? []));
    idsOcupados.set(secao, new Set(estado.idsOcupados[secao] ?? []));
  }
  const orcamentosExistentes = new Set(estado.orcamentosExistentes);
  const chavesRecusadas = new Set(estado.chavesRecusadasExistentes);
  const contatosExistentes = new Set(estado.contatosExistentes ?? []);
  const cofrinhoContasConfiguradas = new Set(estado.cofrinhoContasConfiguradas ?? []);
  const cofrinhoLotesExistentes = new Set(estado.cofrinhoLotesExistentes ?? []);
  const cofrinhoCreditosExistentes = new Set(estado.cofrinhoCreditosExistentes ?? []);

  const secoes = {} as Record<SecaoBackup, ResumoSecao>;
  for (const { secao, rotulo } of SECOES_BACKUP) {
    secoes[secao] = {
      rotulo,
      total: backup.secoes[secao].length,
      criar: 0,
      jaExiste: 0,
      ignorados: 0,
      motivos: {},
    };
  }
  const contar = (secao: SecaoBackup, destino: "criar" | "jaExiste" | "ignorados", motivo?: string) => {
    secoes[secao][destino]++;
    if (motivo) secoes[secao].motivos[motivo] = (secoes[secao].motivos[motivo] ?? 0) + 1;
  };

  const insercoes: PlanoRestauracao["insercoes"] = [];
  const tabelaDe = new Map(SECOES_BACKUP.map((s) => [s.secao, s.tabela]));
  // id original -> id final utilizavel (criado agora ou ja existente).
  const mapa = new Map<SecaoBackup, Map<string, string>>();
  for (const { secao } of SECOES_BACKUP) mapa.set(secao, new Map());
  let idsRemapeados = 0;

  // --- membros: vinculo so com quem ja e' da casa atual -------------------
  const membroPorId = new Map(estado.membrosAtuais.map((m) => [m.id, m.id]));
  const membroPorEmail = new Map(
    estado.membrosAtuais
      .filter((m) => m.email)
      .map((m) => [m.email!.trim().toLowerCase(), m.id])
  );
  const mapaUsuario = new Map<string, string>();
  for (const m of backup.membros) {
    const destino =
      membroPorId.get(m.id) ??
      (m.email ? membroPorEmail.get(m.email.trim().toLowerCase()) : undefined);
    if (destino) mapaUsuario.set(m.id, destino);
  }
  const resolverUsuario = (id: unknown): string | null => {
    if (typeof id !== "string" || id === "") return null;
    return mapaUsuario.get(id) ?? membroPorId.get(id) ?? null;
  };
  const membrosResumo = {
    total: backup.membros.length,
    vinculados: mapaUsuario.size,
    naoVinculados: backup.membros.length - mapaUsuario.size,
  };

  // --- categorias utilizaveis ---------------------------------------------
  const categoriaUtilizavel = new Map(estado.categoriasUtilizaveis.map((c) => [c.id, c]));
  const categoriaPorNome = new Map(
    // Chave pelo nome em portugues: categoria importada em ingles
    // (Health) mescla na equivalente (Saude) sem duplicar lancamento.
    estado.categoriasUtilizaveis.map((c) => [normalizarNomeCategoria(nomeCategoriaPt(c.name)), c.id])
  );
  let categoriasOrfasNuladas = 0;
  let categoriasOrfasIgnoradas = 0;
  const resolverCategoria = (
    id: unknown,
    destino: "nulo" | "ignorar" = "nulo"
  ): string | null => {
    if (typeof id !== "string" || id === "") return null;
    const doBackup = mapa.get("categorias")!.get(id);
    if (doBackup) return doBackup;
    if (categoriaUtilizavel.has(id)) return id;
    if (destino === "nulo") categoriasOrfasNuladas++;
    else categoriasOrfasIgnoradas++;
    return null;
  };
  // FK opcional apontando para linha que nao veio/nao restaurou: vira
  // NULL (a linha principal entra), contada para o aviso da previa.
  let referenciasNuladas = 0;
  const resolverFkOpcional = (secao: SecaoBackup, id: unknown): string | null => {
    if (typeof id !== "string" || id === "") return null;
    const destino = resolverFk(secao, id);
    if (!destino) referenciasNuladas++;
    return destino;
  };

  const resolverGrupo = (id: unknown): string | null => {
    if (typeof id !== "string" || id === "") return null;
    return mesmaCasa ? id : idRemapeado(householdId, "grupo", id);
  };

  // Resolve FK para linha de outra secao: mapa do backup, ou linha que ja
  // existe na casa atual mesmo sem estar no arquivo (backup parcial).
  const resolverFk = (secao: SecaoBackup, id: unknown): string | null => {
    if (typeof id !== "string" || id === "") return null;
    const doMapa = mapa.get(secao)!.get(id);
    if (doMapa) return doMapa;
    if (idsNaCasa.get(secao)!.has(id)) return id;
    // Backup parcial de outra casa: o pai pode ja ter sido restaurado
    // antes com o id deterministico, mesmo sem vir neste arquivo.
    if (!mesmaCasa) {
      const remapeado = idRemapeado(householdId, secao, id);
      if (idsNaCasa.get(secao)!.has(remapeado)) return remapeado;
    }
    return null;
  };

  type Decisao =
    | { acao: "criar"; idFinal: string }
    | { acao: "jaExiste"; idFinal: string; motivo: string }
    | { acao: "ignorar"; motivo: string };

  // Decide o id final de uma linha. Quem chama ainda pode vetar a criacao
  // por FK quebrada (ai conta como ignorado, sem registrar no mapa).
  const decidirId = (secao: SecaoBackup, idOriginal: string): Decisao => {
    if (mapa.get(secao)!.has(idOriginal)) {
      return { acao: "ignorar", motivo: "duplicado-no-arquivo" };
    }
    const candidato = mesmaCasa
      ? idOriginal
      : idRemapeado(householdId, secao, idOriginal);
    if (idsNaCasa.get(secao)!.has(candidato)) {
      return { acao: "jaExiste", idFinal: candidato, motivo: "ja-na-casa" };
    }
    if (idsOcupados.get(secao)!.has(candidato)) {
      // PK ocupada (backup da propria casa, mas a linha hoje mora em
      // outra casa): remapeia deterministicamente em vez de colidir.
      const remapeado = idRemapeado(householdId, secao, idOriginal);
      if (idsNaCasa.get(secao)!.has(remapeado)) {
        return { acao: "jaExiste", idFinal: remapeado, motivo: "ja-na-casa" };
      }
      if (idsOcupados.get(secao)!.has(remapeado)) {
        return { acao: "ignorar", motivo: "conflito-de-id" };
      }
      return { acao: "criar", idFinal: remapeado };
    }
    return { acao: "criar", idFinal: candidato };
  };

  const registrar = (
    secao: SecaoBackup,
    idOriginal: string,
    decisao: Decisao,
    linha?: LinhaBackup
  ) => {
    if (decisao.acao === "criar") {
      contar(secao, "criar");
      mapa.get(secao)!.set(idOriginal, decisao.idFinal);
      if (decisao.idFinal !== idOriginal) idsRemapeados++;
      if (linha) insercoes.push({ secao, tabela: tabelaDe.get(secao)!, linha });
    } else if (decisao.acao === "jaExiste") {
      contar(secao, "jaExiste", decisao.motivo);
      mapa.get(secao)!.set(idOriginal, decisao.idFinal);
    } else {
      contar(secao, "ignorados", decisao.motivo);
    }
  };

  const texto = (linha: LinhaBackup, coluna: string): string | null =>
    typeof linha[coluna] === "string" ? (linha[coluna] as string) : null;
  const bool = (linha: LinhaBackup, coluna: string, padrao: boolean): boolean =>
    typeof linha[coluna] === "boolean" ? (linha[coluna] as boolean) : padrao;
  const carimbo = (linha: LinhaBackup, coluna: string): string =>
    texto(linha, coluna) ?? agoraIso;

  let pluggyContas = 0;
  let pluggyLancamentos = 0;
  const contasAfetadas = new Set<string>();
  const metasAfetadas = new Set<string>();

  // Movimentos por conta (para derivar saldo inicial de backup antigo).
  const tipoContaOriginal = new Map(
    backup.secoes.contas.map((c) => [c.id as string, c.type as string])
  );
  const movimentosPorConta = new Map<string, bigint>();
  for (const tx of backup.secoes.transacoes) {
    const contaId = tx.account_id as string;
    const delta = deltaSaldoLancamento(
      tx as { type: string; amount_cents: string; paid_at?: string | null; transfer_direction?: string | null },
      tipoContaOriginal.get(contaId) ?? ""
    );
    movimentosPorConta.set(contaId, (movimentosPorConta.get(contaId) ?? BigInt(0)) + delta);
  }

  for (const { secao } of SECOES_BACKUP) {
    const linhas = backup.secoes[secao];

    if (secao === "reparosDeImportacao") {
      for (const _linha of linhas) contar(secao, "ignorados", "historico-de-reparo");
      continue;
    }

    // Lancamentos: estorno depende da compra original; processa os
    // demais primeiro para o mapa ja conhecer o destino do estorno_of.
    const ordenadas =
      secao === "transacoes"
        ? [...linhas.filter((l) => l.type !== "estorno"), ...linhas.filter((l) => l.type === "estorno")]
        : linhas;

    const fingerprintsPlanejados = new Set<string>();
    const fixasMesesPlanejados = new Set<string>();
    const orcamentosPlanejados = new Set<string>();
    const chavesPlanejadas = new Set<string>();

    const idsVistos = new Set<string>();
    for (const linha of ordenadas) {
      const idOriginal = linha.id as string;
      if (idsVistos.has(idOriginal)) {
        contar(secao, "ignorados", "duplicado-no-arquivo");
        continue;
      }
      idsVistos.add(idOriginal);
      const decisao = decidirId(secao, idOriginal);
      if (decisao.acao !== "criar") {
        registrar(secao, idOriginal, decisao);
        continue;
      }
      const idFinal = decisao.idFinal;
      const ignorar = (motivo: string) =>
        registrar(secao, idOriginal, { acao: "ignorar", motivo });

      switch (secao) {
        case "categorias": {
          const nome = nomeCategoriaPt(linha.name as string);
          const existentePorNome = categoriaPorNome.get(normalizarNomeCategoria(nome));
          if (existentePorNome) {
            registrar(secao, idOriginal, {
              acao: "jaExiste",
              idFinal: existentePorNome,
              motivo: "categoria-ja-existe",
            });
            break;
          }
          categoriaPorNome.set(normalizarNomeCategoria(nome), idFinal);
          registrar(secao, idOriginal, decisao, {
            id: idFinal,
            name: nome,
            icon: iconeGenerico(texto(linha, "icon")) ? iconeCategoria(nome) : texto(linha, "icon"),
            is_income: bool(linha, "is_income", false),
            household_id: householdId,
            painel_fatia: texto(linha, "painel_fatia"),
          });
          break;
        }
        case "entidades":
          registrar(secao, idOriginal, decisao, {
            id: idFinal,
            household_id: householdId,
            name: linha.name,
            type: linha.type,
            owner_id: resolverUsuario(linha.owner_id),
            color: texto(linha, "color") ?? "#6366f1",
            archived: bool(linha, "archived", false),
            created_at: carimbo(linha, "created_at"),
          });
          break;
        case "contas": {
          const tinhaPluggy = Boolean(linha.pluggy_item_id || linha.pluggy_account_id);
          if (tinhaPluggy) pluggyContas++;
          const saldo = typeof linha.balance === "string" ? linha.balance : "0";
          const inicial =
            typeof linha.initial_balance_cents === "string"
              ? linha.initial_balance_cents
              : (BigInt(saldo) - (movimentosPorConta.get(idOriginal) ?? BigInt(0))).toString();
          contasAfetadas.add(idFinal);
          registrar(secao, idOriginal, decisao, {
            id: idFinal,
            household_id: householdId,
            entity_id: resolverFkOpcional("entidades", linha.entity_id),
            name: linha.name,
            type: linha.type,
            institution: texto(linha, "institution"),
            balance: saldo,
            initial_balance_cents: inicial,
            currency: texto(linha, "currency") ?? "BRL",
            pluggy_item_id: null,
            pluggy_account_id: null,
            // Sem o vinculo do banco, a conta volta manual (senao o
            // saldo ficaria congelado esperando um sync que nao vem).
            is_manual: tinhaPluggy ? true : bool(linha, "is_manual", true),
            archived: bool(linha, "archived", false),
            created_at: carimbo(linha, "created_at"),
            updated_at: carimbo(linha, "updated_at"),
            card_limit_cents: linha.card_limit_cents ?? null,
            closing_day: linha.closing_day ?? null,
            due_day: linha.due_day ?? null,
          });
          break;
        }
        case "lotesDeImportacao": {
          const contaId = resolverFk("contas", linha.account_id);
          if (!contaId) { ignorar("conta-ausente"); break; }
          registrar(secao, idOriginal, decisao, {
            id: idFinal,
            household_id: householdId,
            account_id: contaId,
            filename: texto(linha, "filename"),
            format: texto(linha, "format"),
            row_count: linha.row_count ?? null,
            created_by_id: resolverUsuario(linha.created_by_id),
            imported_at: carimbo(linha, "imported_at"),
          });
          break;
        }
        case "contasAPagar": {
          const entidadeId = resolverFk("entidades", linha.entity_id);
          if (!entidadeId) { ignorar("divisao-ausente"); break; }
          registrar(secao, idOriginal, decisao, {
            id: idFinal,
            household_id: householdId,
            entity_id: entidadeId,
            name: linha.name,
            amount: linha.amount,
            due_day: linha.due_day,
            recurring: bool(linha, "recurring", true),
            last_paid_at: texto(linha, "last_paid_at"),
            category_id: resolverCategoria(linha.category_id),
            account_id: resolverFkOpcional("contas", linha.account_id),
            inicio: texto(linha, "inicio"),
            fim: texto(linha, "fim"),
            ativa: bool(linha, "ativa", true),
            tipo: texto(linha, "tipo") ?? "despesa",
            gerar_a_partir_de: texto(linha, "gerar_a_partir_de"),
            parcelas_pagas_antes: linha.parcelas_pagas_antes ?? 0,
            consumir_limite: bool(linha, "consumir_limite", true),
            created_at: carimbo(linha, "created_at"),
          });
          break;
        }
        case "metas": {
          const entidadeId = resolverFk("entidades", linha.entity_id);
          if (!entidadeId) { ignorar("divisao-ausente"); break; }
          metasAfetadas.add(idFinal);
          registrar(secao, idOriginal, decisao, {
            id: idFinal,
            household_id: householdId,
            entity_id: entidadeId,
            name: linha.name,
            target_amount: linha.target_amount,
            current_amount: linha.current_amount ?? "0",
            monthly_amount: linha.monthly_amount ?? "0",
            target_date: texto(linha, "target_date"),
            created_at: carimbo(linha, "created_at"),
          });
          break;
        }
        case "bens": {
          const entidadeId = resolverFk("entidades", linha.entity_id);
          if (!entidadeId) { ignorar("divisao-ausente"); break; }
          registrar(secao, idOriginal, decisao, {
            id: idFinal,
            household_id: householdId,
            entity_id: entidadeId,
            name: linha.name,
            kind: linha.kind,
            value_cents: linha.value_cents ?? "0",
            debt_cents: linha.debt_cents ?? null,
            created_at: carimbo(linha, "created_at"),
            updated_at: carimbo(linha, "updated_at"),
          });
          break;
        }
        case "transacoes": {
          const contaId = resolverFk("contas", linha.account_id);
          if (!contaId) { ignorar("conta-ausente"); break; }
          // Dedup de importacao: mesmo fingerprint na mesma conta ja
          // existe (unique parcial) - e' o mesmo lancamento, mapeia
          // para ele para divisoes/aportes apontarem certo.
          const fingerprint = texto(linha, "fingerprint");
          if (linha.source === "import" && fingerprint) {
            const chaveFp = `${contaId}|${fingerprint}`;
            const existente = estado.fingerprintsExistentes.get(chaveFp);
            if (existente) {
              registrar(secao, idOriginal, {
                acao: "jaExiste",
                idFinal: existente,
                motivo: "fingerprint-ja-existe",
              });
              break;
            }
            if (fingerprintsPlanejados.has(chaveFp)) {
              ignorar("duplicado-no-arquivo");
              break;
            }
            fingerprintsPlanejados.add(chaveFp);
          }
          const fixaId = resolverFkOpcional("contasAPagar", linha.bill_id);
          if (linha.bill_id && fixaId) {
            const chaveFixa = `${fixaId}|${(linha.occurrence_month as string) || (linha.date as string).slice(0, 7)}`;
            // Importada mc-* vence a gerada duplicada da mesma
            // competencia (backupRestoreDb apaga a gerada na mesma
            // transacao, antes de inserir/atualizar a importada).
            const importadaVenceGerada =
              idOriginal.startsWith("mc-lanc-") &&
              String(linha.bill_id).startsWith("mc-fixa-") &&
              (estado.fixasMesesGeradas?.has(chaveFixa) ?? false);
            if (
              fixasMesesPlanejados.has(chaveFixa) ||
              (estado.fixasMesesExistentes.has(chaveFixa) && !importadaVenceGerada)
            ) {
              ignorar("fixa-ja-gerada-no-mes");
              break;
            }
            fixasMesesPlanejados.add(chaveFixa);
          }
          let estornoDe: string | null = null;
          if (linha.type === "estorno") {
            estornoDe = resolverFk("transacoes", linha.estorno_of_id);
            if (!estornoDe) { ignorar("compra-do-estorno-ausente"); break; }
          }
          if (linha.pluggy_transaction_id) pluggyLancamentos++;
          contasAfetadas.add(contaId);
          registrar(secao, idOriginal, decisao, {
            id: idFinal,
            account_id: contaId,
            category_id: resolverCategoria(linha.category_id),
            description: linha.description,
            type: linha.type,
            amount_cents: linha.amount_cents,
            date: linha.date,
            due_date: texto(linha, "due_date"),
            paid_at: texto(linha, "paid_at"),
            source: texto(linha, "source") ?? "manual",
            is_manual: bool(linha, "is_manual", true),
            notes: texto(linha, "notes"),
            created_by_id: resolverUsuario(linha.created_by_id),
            pluggy_transaction_id: null,
            installment_group_id: resolverGrupo(linha.installment_group_id),
            installment_number: linha.installment_number ?? null,
            installment_total: linha.installment_total ?? null,
            import_batch_id: resolverFkOpcional("lotesDeImportacao", linha.import_batch_id),
            fingerprint,
            bill_id: fixaId,
            occurrence_month: texto(linha, "occurrence_month"),
            transfer_group_id: resolverGrupo(linha.transfer_group_id),
            transfer_direction: texto(linha, "transfer_direction"),
            estorno_of_id: estornoDe,
            consumir_limite: bool(linha, "consumir_limite", true),
            created_at: carimbo(linha, "created_at"),
            updated_at: carimbo(linha, "updated_at"),
          });
          break;
        }
        case "aportesDeMetas": {
          const metaId = resolverFk("metas", linha.goal_id);
          if (!metaId) { ignorar("meta-ausente"); break; }
          metasAfetadas.add(metaId);
          registrar(secao, idOriginal, decisao, {
            id: idFinal,
            goal_id: metaId,
            household_id: householdId,
            amount_cents: linha.amount_cents,
            date: linha.date,
            note: texto(linha, "note"),
            transaction_id: resolverFkOpcional("transacoes", linha.transaction_id),
            created_by_id: resolverUsuario(linha.created_by_id),
            created_at: carimbo(linha, "created_at"),
          });
          break;
        }
        case "orcamentos": {
          const entidadeId = resolverFk("entidades", linha.entity_id);
          if (!entidadeId) { ignorar("divisao-ausente"); break; }
          const categoriaId = resolverCategoria(linha.category_id, "ignorar");
          if (!categoriaId) { ignorar("categoria-orfa"); break; }
          const chave = `${entidadeId}|${categoriaId}|${linha.month}|${linha.year}`;
          if (orcamentosExistentes.has(chave)) {
            contar(secao, "jaExiste", "orcamento-ja-existe");
            break;
          }
          if (orcamentosPlanejados.has(chave)) { ignorar("duplicado-no-arquivo"); break; }
          orcamentosPlanejados.add(chave);
          registrar(secao, idOriginal, decisao, {
            id: idFinal,
            household_id: householdId,
            entity_id: entidadeId,
            category_id: categoriaId,
            month: linha.month,
            year: linha.year,
            amount: linha.amount,
            alert_threshold_pct: linha.alert_threshold_pct ?? 80,
            alert_enabled: bool(linha, "alert_enabled", true),
            created_at: carimbo(linha, "created_at"),
          });
          break;
        }
        case "regrasDeCategorizacao": {
          const categoriaId = resolverCategoria(linha.category_id, "ignorar");
          if (!categoriaId) { ignorar("categoria-orfa"); break; }
          registrar(secao, idOriginal, decisao, {
            id: idFinal,
            household_id: householdId,
            match_type: linha.match_type,
            pattern: linha.pattern,
            category_id: categoriaId,
            priority: linha.priority ?? 0,
            active: bool(linha, "active", true),
            created_at: carimbo(linha, "created_at"),
          });
          break;
        }
        case "divisoesDeGastos": {
          const txId = resolverFk("transacoes", linha.transaction_id);
          if (!txId) { ignorar("lancamento-ausente"); break; }
          registrar(secao, idOriginal, decisao, {
            id: idFinal,
            household_id: householdId,
            transaction_id: txId,
            person_name: linha.person_name,
            person_user_id: resolverUsuario(linha.person_user_id),
            share_cents: linha.share_cents,
            status: texto(linha, "status") ?? "pendente",
            settled_at: texto(linha, "settled_at"),
            month: linha.month,
            created_at: carimbo(linha, "created_at"),
          });
          break;
        }
        case "transferenciasProgramadas": {
          const de = resolverFk("contas", linha.from_account_id);
          const para = resolverFk("contas", linha.to_account_id);
          if (!de || !para) { ignorar("conta-ausente"); break; }
          if (de === para) { ignorar("origem-igual-destino"); break; }
          registrar(secao, idOriginal, decisao, {
            id: idFinal,
            household_id: householdId,
            from_account_id: de,
            to_account_id: para,
            amount_cents: linha.amount_cents,
            description: texto(linha, "description") ?? "Transferência",
            scheduled_date: linha.scheduled_date,
            bill_id: resolverFkOpcional("contasAPagar", linha.bill_id),
            status: texto(linha, "status") ?? "pendente",
            executed_transfer_group_id: resolverGrupo(linha.executed_transfer_group_id),
            executed_at: texto(linha, "executed_at"),
            created_by_id: resolverUsuario(linha.created_by_id),
            created_at: carimbo(linha, "created_at"),
          });
          break;
        }
        case "pagamentosDeFatura": {
          const cartaoId = resolverFk("contas", linha.account_id);
          const deId = resolverFk("contas", linha.from_account_id);
          if (!cartaoId || !deId) { ignorar("conta-ausente"); break; }
          registrar(secao, idOriginal, decisao, {
            id: idFinal,
            household_id: householdId,
            account_id: cartaoId,
            from_account_id: deId,
            transfer_group_id: resolverGrupo(linha.transfer_group_id),
            fatura_month: linha.fatura_month,
            amount_cents: linha.amount_cents,
            date: linha.date,
            created_by_id: resolverUsuario(linha.created_by_id),
            created_at: carimbo(linha, "created_at"),
          });
          break;
        }
        case "contatosPessoas": {
          const nomeNorm = linha.nome_normalizado as string;
          if (contatosExistentes.has(nomeNorm)) {
            contar(secao, "jaExiste", "contato-ja-existe");
            break;
          }
          if (chavesPlanejadas.has(nomeNorm)) { ignorar("duplicado-no-arquivo"); break; }
          chavesPlanejadas.add(nomeNorm);
          registrar(secao, idOriginal, decisao, {
            id: idFinal,
            household_id: householdId,
            nome: linha.nome,
            nome_normalizado: nomeNorm,
            telefone: texto(linha, "telefone"),
            pix_key: texto(linha, "pix_key"),
            created_at: carimbo(linha, "created_at"),
            updated_at: carimbo(linha, "updated_at"),
          });
          break;
        }
        case "cofrinhoConfig": {
          const contaId = resolverFk("contas", linha.account_id);
          if (!contaId) { ignorar("conta-ausente"); break; }
          if (cofrinhoContasConfiguradas.has(contaId) || chavesPlanejadas.has(contaId)) {
            contar(secao, "jaExiste", "cofrinho-ja-configurado");
            break;
          }
          chavesPlanejadas.add(contaId);
          registrar(secao, idOriginal, decisao, {
            id: idFinal,
            household_id: householdId,
            account_id: contaId,
            pct_cdi: linha.pct_cdi,
            taxa_dia_manual: linha.taxa_dia_manual ?? null,
            teto_cents: linha.teto_cents ?? null,
            pct_cdi_acima_teto: linha.pct_cdi_acima_teto ?? 100,
            ativo: bool(linha, "ativo", true),
            inicio: linha.inicio,
            saldo_inicial_cents: linha.saldo_inicial_cents ?? "0",
            created_at: carimbo(linha, "created_at"),
            updated_at: carimbo(linha, "updated_at"),
          });
          break;
        }
        case "cofrinhoLotes": {
          const contaId = resolverFk("contas", linha.account_id);
          if (!contaId) { ignorar("conta-ausente"); break; }
          // A chave do lote e' o id do lancamento do aporte: acompanha
          // o remapeamento do lancamento (ou fica 'inicial').
          const chaveBruta = linha.chave as string;
          const chave =
            chaveBruta === "inicial"
              ? chaveBruta
              : (resolverFk("transacoes", chaveBruta) ?? chaveBruta);
          const chaveUnica = `${contaId}|${chave}`;
          if (cofrinhoLotesExistentes.has(chaveUnica)) {
            contar(secao, "jaExiste", "lote-ja-existe");
            break;
          }
          if (chavesPlanejadas.has(chaveUnica)) { ignorar("duplicado-no-arquivo"); break; }
          chavesPlanejadas.add(chaveUnica);
          registrar(secao, idOriginal, decisao, {
            id: idFinal,
            household_id: householdId,
            account_id: contaId,
            chave,
            valor_cents: linha.valor_cents,
            data_aporte: linha.data_aporte,
            updated_at: carimbo(linha, "updated_at"),
          });
          break;
        }
        case "cofrinhoCreditos": {
          const contaId = resolverFk("contas", linha.account_id);
          if (!contaId) { ignorar("conta-ausente"); break; }
          const loteBruto = linha.lote_chave as string;
          const loteChave =
            loteBruto === "inicial"
              ? loteBruto
              : (resolverFk("transacoes", loteBruto) ?? loteBruto);
          const chaveUnica = `${contaId}|${loteChave}|${linha.data_credito}`;
          if (cofrinhoCreditosExistentes.has(chaveUnica)) {
            contar(secao, "jaExiste", "credito-ja-existe");
            break;
          }
          if (chavesPlanejadas.has(chaveUnica)) { ignorar("duplicado-no-arquivo"); break; }
          chavesPlanejadas.add(chaveUnica);
          registrar(secao, idOriginal, decisao, {
            id: idFinal,
            household_id: householdId,
            account_id: contaId,
            lote_chave: loteChave,
            data_credito: linha.data_credito,
            base_cents: linha.base_cents,
            base_promocional_cents: linha.base_promocional_cents ?? null,
            valor_cents: linha.valor_cents,
            taxa_dia: linha.taxa_dia,
            pct_cdi: linha.pct_cdi,
            pct_cdi_acima_teto: linha.pct_cdi_acima_teto ?? null,
            status: linha.status,
            transaction_id: resolverFkOpcional("transacoes", linha.transaction_id),
            created_at: carimbo(linha, "created_at"),
            reconciliado_em: texto(linha, "reconciliado_em"),
          });
          break;
        }
        case "reparosRecusados": {
          const chave = linha.chave as string;
          if (chavesRecusadas.has(chave)) {
            contar(secao, "jaExiste", "recusa-ja-existe");
            break;
          }
          if (chavesPlanejadas.has(chave)) { ignorar("duplicado-no-arquivo"); break; }
          chavesPlanejadas.add(chave);
          registrar(secao, idOriginal, decisao, {
            id: idFinal,
            household_id: householdId,
            chave,
            created_by_id: resolverUsuario(linha.created_by_id),
            created_at: carimbo(linha, "created_at"),
          });
          break;
        }
        default:
          ignorar("secao-nao-restauravel");
      }
    }
  }

  const avisos: string[] = [...backup.avisosValidacao];
  if (!mesmaCasa) {
    avisos.push(
      "O backup é de outra casa: os registros entram como cópia nesta casa, com ids novos, sem tocar na casa de origem."
    );
  }
  if (membrosResumo.naoVinculados > 0) {
    avisos.push(
      `${membrosResumo.naoVinculados} membro(s) do backup não são membros desta casa e não viram login; as referências a eles ficam vazias (o nome nas divisões é mantido). Convide a pessoa pelo link da casa se ela for entrar.`
    );
  }
  if (categoriasOrfasNuladas > 0) {
    avisos.push(
      `${categoriasOrfasNuladas} referência(s) a categoria que não existe nesta casa ficaram sem categoria (o backup não traz as categorias da casa de origem).`
    );
  }
  if (categoriasOrfasIgnoradas > 0) {
    avisos.push(
      `${categoriasOrfasIgnoradas} orçamento(s)/regra(s) foram ignorados porque a categoria deles não existe nesta casa (essas linhas não aceitam ficar sem categoria).`
    );
  }
  if (referenciasNuladas > 0) {
    avisos.push(
      `${referenciasNuladas} vínculo(s) opcional(is) apontavam para registro ausente e ficaram vazios.`
    );
  }
  if (pluggyContas > 0 || pluggyLancamentos > 0) {
    avisos.push(
      `O vínculo com o banco (Pluggy) não é restaurado: ${pluggyContas} conta(s) voltam como manuais e ${pluggyLancamentos} lançamento(s) perdem o id do banco. Reconecte o banco depois, se quiser.`
    );
  }
  if (secoes.reparosDeImportacao.total > 0) {
    avisos.push(
      "O histórico de reparos de importação não é restaurado (é auditoria do desfazer, com referências à casa de origem)."
    );
  }
  avisos.push(
    "Nada que já existe nesta casa é apagado ou sobrescrito; nome e chave Pix da casa atual ficam como estão."
  );

  return {
    mesmaCasa,
    secoes,
    insercoes,
    contasAfetadas: [...contasAfetadas],
    metasAfetadas: [...metasAfetadas],
    membros: membrosResumo,
    idsRemapeados,
    avisos,
  };
}

// Resumo que a API devolve (previa e resultado): sem as linhas do plano.
export function resumirPlano(backup: BackupValidado, plano: PlanoRestauracao) {
  const totais = { criar: 0, jaExiste: 0, ignorados: 0 };
  for (const { secao } of SECOES_BACKUP) {
    totais.criar += plano.secoes[secao].criar;
    totais.jaExiste += plano.secoes[secao].jaExiste;
    totais.ignorados += plano.secoes[secao].ignorados;
  }
  return {
    origem: {
      casa: backup.casaOrigem?.name ?? null,
      exportadoEm: backup.exportadoEm,
      inicioControle: backup.inicioControle ?? null,
      mesmaCasa: plano.mesmaCasa,
    },
    secoes: SECOES_BACKUP.map(({ secao }) => ({ secao, ...plano.secoes[secao] })),
    totais,
    membros: plano.membros,
    idsRemapeados: plano.idsRemapeados,
    avisos: plano.avisos,
  };
}
