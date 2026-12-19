// Prova descartavel da Fatia 3a (trava do apagar dados) contra o
// repo REAL: migrations + seed de staging num Postgres descartavel
// (PGlite via scripts/prova-3a-descartavel.mjs), exercitando as
// funcoes de src/lib/repo.ts e conferindo os criterios de aceite:
//
//   1. apagar sem backup -> 400; 2. preview = contagens reais do
//   banco; 3. nome errado e senha errada -> mesmo erro, nada apaga;
//   nao-owner -> 403; 4. apagar -> casa some (sessao nao resolve),
//   restaurar na graca devolve identico (contagens e saldos ao
//   centavo); 5. graca expirada -> purge -> restaurar 404;
//   7. apagar lancamento + Desfazer restaura saldo e o lancamento;
//   cross-household -> 404 no Desfazer.
//
// Uso (via o orquestrador .mjs): DATABASE_URL=postgres://...descartavel
// NUNCA aponte para producao.

import { sql } from "../src/lib/db";
import {
  apagarCasaComTrava,
  createGoalContribution,
  createTransaction,
  deleteBill,
  deleteGoal,
  deleteGoalContribution,
  estadoCasaApagada,
  excluirLancamento,
  getHouseholdIdForUser,
  previewExclusaoCasa,
  purgarCasasExpiradas,
  registrarBackupBaixado,
  restaurarCasa,
  restaurarExclusao,
  usuarioTemCasaApagada,
} from "../src/lib/repo";
import { ApiError } from "../src/lib/errors";
import { MENSAGEM_CONFIRMACAO_INVALIDA } from "../src/lib/apagarDados";

if ((process.env.DATABASE_URL ?? "").includes("mskxulfjdhourvmuzpal")) {
  console.error("RECUSADO: DATABASE_URL de producao.");
  process.exit(1);
}

let falhas = 0;
let total = 0;
function confere(rotulo: string, cond: boolean, detalhe = "") {
  total++;
  console.log(`${cond ? "ok  " : "FALHOU"} ${rotulo}${detalhe ? ` (${detalhe})` : ""}`);
  if (!cond) falhas++;
}

async function esperaErro(
  rotulo: string,
  status: number,
  fn: () => Promise<unknown>
): Promise<ApiError | null> {
  try {
    await fn();
    confere(rotulo, false, "nao lancou erro");
    return null;
  } catch (e) {
    const ok = e instanceof ApiError && e.status === status;
    confere(rotulo, ok, e instanceof ApiError ? `${e.status} ${e.message}` : String(e));
    return e instanceof ApiError ? e : null;
  }
}

const CASA = "seed-house-a";
const ANA = "seed-user-ana"; // owner
const BRUNO = "seed-user-bruno"; // member
const CAIO = "seed-user-caio"; // owner da Casa B
const NOME_CASA = "Casa da Ana e do Bruno (staging)";
const SENHA = "SenhaForte#2026";

async function contagensDiretas() {
  const [c] = await sql`
    SELECT
      (SELECT count(*)::int FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE a.household_id = ${CASA}) AS lancamentos,
      (SELECT count(*)::int FROM accounts WHERE household_id = ${CASA}) AS contas,
      (SELECT count(*)::int FROM entities WHERE household_id = ${CASA}) AS divisoes,
      (SELECT count(*)::int FROM goals WHERE household_id = ${CASA}) AS metas,
      (SELECT count(*)::int FROM bills WHERE household_id = ${CASA}) AS fixas,
      (SELECT count(*)::int FROM household_members WHERE household_id = ${CASA}) AS membros,
      (SELECT count(*)::int FROM import_batches WHERE household_id = ${CASA}) AS lotes
  `;
  return c;
}

async function saldos() {
  const rows = await sql`
    SELECT id, balance FROM accounts WHERE household_id = ${CASA} ORDER BY id
  `;
  return rows.map((r: any) => `${r.id}:${Number(r.balance)}`).join(",");
}

async function main() {
  // O gate de RLS deixa linhas ficticias nas tabelas novas (cenario
  // dele); a prova comeca sem elas para o purge so enxergar o que a
  // prova criou.
  await sql`DELETE FROM casas_apagadas WHERE id LIKE 'rls-%'`;
  await sql`DELETE FROM exclusoes_restauraveis WHERE id LIKE 'rls-%'`;

  const agora = Date.now();

  // --- aceite 2: preview = contagens reais ---
  const preview = await previewExclusaoCasa(CASA, ANA, agora);
  const diretas = await contagensDiretas();
  confere(
    "preview.lancamentos = banco",
    preview.contagens.lancamentos === Number(diretas.lancamentos),
    `${preview.contagens.lancamentos} x ${diretas.lancamentos}`
  );
  confere("preview.contasECartoes = banco", preview.contagens.contasECartoes === Number(diretas.contas));
  confere("preview.divisoes = banco", preview.contagens.divisoes === Number(diretas.divisoes));
  confere("preview.metas = banco", preview.contagens.metas === Number(diretas.metas));
  confere("preview.contasFixas = banco", preview.contagens.contasFixas === Number(diretas.fixas));
  confere("preview.membros = banco", preview.contagens.membros === Number(diretas.membros));
  confere("preview.lotes = banco", preview.contagens.lotes === Number(diretas.lotes));
  confere("preview sem backup: backupValido=false", preview.backupValido === false);
  confere("preview owner: podeApagar=true", preview.podeApagar === true);
  const previewBruno = await previewExclusaoCasa(CASA, BRUNO, agora);
  confere("preview membro: podeApagar=false", previewBruno.podeApagar === false);

  // --- aceite 1: sem backup -> 400 ---
  await esperaErro("apagar sem backup -> 400", 400, () =>
    apagarCasaComTrava(CASA, ANA, { nomeCasa: NOME_CASA, senha: SENHA }, agora)
  );

  // --- D-F3-4: nao-owner -> 403; sem vinculo -> 404 ---
  await registrarBackupBaixado(CASA);
  await esperaErro("membro nao-owner -> 403", 403, () =>
    apagarCasaComTrava(CASA, BRUNO, { nomeCasa: NOME_CASA, senha: SENHA }, agora)
  );
  await esperaErro("usuario de outra casa -> 404", 404, () =>
    apagarCasaComTrava(CASA, CAIO, { nomeCasa: NOME_CASA, senha: SENHA }, agora)
  );

  // --- aceite 3: nome errado e senha errada, mesmo erro, nada apaga ---
  const erroNome = await esperaErro("nome errado -> 400", 400, () =>
    apagarCasaComTrava(CASA, ANA, { nomeCasa: "Casa Errada", senha: SENHA }, agora)
  );
  const erroSenha = await esperaErro("senha errada -> 400", 400, () =>
    apagarCasaComTrava(CASA, ANA, { nomeCasa: NOME_CASA, senha: "senha-errada" }, agora)
  );
  confere(
    "nome/senha errados: mesma mensagem generica",
    erroNome?.message === MENSAGEM_CONFIRMACAO_INVALIDA &&
      erroSenha?.message === MENSAGEM_CONFIRMACAO_INVALIDA
  );
  const [casaIntacta] = await sql`SELECT deleted_at FROM households WHERE id = ${CASA}`;
  confere("nada apagou nas tentativas erradas", casaIntacta.deleted_at === null);

  // --- aceite 7 (antes do apagar casa): lancamento + Desfazer ---
  const saldoAntes = await saldos();
  const tx = await createTransaction(CASA, {
    accountId: "seed-acc-a-corrente",
    description: "Mercado da prova 3a",
    amount: -123.45,
    date: "2026-12-19",
    createdById: ANA,
  });
  const saldoComTx = await saldos();
  confere("lancamento moveu o saldo", saldoComTx !== saldoAntes);
  const exclusao = await excluirLancamento(CASA, tx.id, "so_esta", ANA);
  confere("apagar lancamento gera retrato", typeof exclusao.exclusaoId === "string");
  confere("apagar lancamento devolve o saldo", (await saldos()) === saldoAntes);
  await esperaErro("desfazer de outra casa -> 404", 404, () =>
    restaurarExclusao("seed-house-b", exclusao.exclusaoId!)
  );
  await restaurarExclusao(CASA, exclusao.exclusaoId!);
  confere("desfazer restaura o saldo ao centavo", (await saldos()) === saldoComTx);
  const [txVolta] = await sql`SELECT id, amount_cents, date, account_id FROM transactions WHERE id = ${tx.id}`;
  confere(
    "desfazer restaura o lancamento com o mesmo id/valor/data/conta",
    txVolta?.id === tx.id &&
      Number(txVolta.amount_cents) === 12345 &&
      String(txVolta.date).slice(0, 10) === "2026-12-19" &&
      txVolta.account_id === "seed-acc-a-corrente"
  );
  await esperaErro("desfazer de novo -> 404 (ja restaurado)", 404, () =>
    restaurarExclusao(CASA, exclusao.exclusaoId!)
  );

  // --- retratos: aporte, meta e conta fixa ---
  const [meta] = await sql`SELECT id FROM goals WHERE household_id = ${CASA} LIMIT 1`;
  if (meta) {
    const aporte = await createGoalContribution(CASA, {
      goalId: meta.id,
      amount: 50,
      date: "2026-12-19",
      createdById: ANA,
    });
    const delAporte = await deleteGoalContribution(CASA, aporte.id, ANA);
    await restaurarExclusao(CASA, delAporte.exclusaoId);
    const [metaDepois] = await sql`SELECT current_amount FROM goals WHERE id = ${meta.id}`;
    const [soma] = await sql`
      SELECT COALESCE(SUM(amount_cents),0)::bigint AS s FROM goal_contributions WHERE goal_id = ${meta.id}
    `;
    confere(
      "desfazer aporte ressincroniza a meta",
      Number(metaDepois.current_amount) === Number(soma.s),
      `${metaDepois.current_amount} x ${soma.s}`
    );
    const delMeta = await deleteGoal(CASA, meta.id, ANA);
    await restaurarExclusao(CASA, delMeta.exclusaoId!);
    const [metaVolta] = await sql`SELECT id FROM goals WHERE id = ${meta.id}`;
    const [aportesVolta] = await sql`
      SELECT count(*)::int AS n FROM goal_contributions WHERE goal_id = ${meta.id}
    `;
    confere("desfazer meta devolve meta + aportes", Boolean(metaVolta) && Number(aportesVolta.n) > 0);
  }
  const [fixa] = await sql`SELECT id FROM bills WHERE household_id = ${CASA} LIMIT 1`;
  if (fixa) {
    const delFixa = await deleteBill(CASA, fixa.id, ANA);
    await restaurarExclusao(CASA, delFixa.exclusaoId!);
    const [fixaVolta] = await sql`SELECT id FROM bills WHERE id = ${fixa.id}`;
    confere("desfazer conta fixa devolve o molde", Boolean(fixaVolta));
  }

  const [split] = await sql`
    SELECT id FROM transaction_splits WHERE household_id = ${CASA} LIMIT 1
  `;
  if (split) {
    const { removerSplit } = await import("../src/lib/repo");
    const delSplit = await removerSplit(CASA, split.id, ANA);
    await restaurarExclusao(CASA, delSplit.exclusaoId);
    const [splitVolta] = await sql`SELECT id FROM transaction_splits WHERE id = ${split.id}`;
    confere("desfazer divisao de gasto devolve a parte", Boolean(splitVolta));
  }

  // --- aceite 4: apagar -> some -> restaurar identico ---
  const saldosAntesApagar = await saldos();
  const contagensAntesApagar = await contagensDiretas();
  const [svAntes] = await sql`SELECT session_version FROM users WHERE id = ${ANA}`;
  const resultado = await apagarCasaComTrava(
    CASA,
    ANA,
    { nomeCasa: NOME_CASA, senha: SENHA },
    agora
  );
  confere("apagar devolve expiraEm +30 dias", resultado.expiraEm === new Date(agora + 30 * 86400_000).toISOString());
  const [casaApagada] = await sql`SELECT deleted_at FROM households WHERE id = ${CASA}`;
  confere("households.deleted_at marcado", casaApagada.deleted_at !== null);
  const [snapshot] = await sql`
    SELECT snapshot FROM casas_apagadas WHERE household_id = ${CASA} AND restaurado_em IS NULL
  `;
  confere(
    "snapshot completo gravado",
    Boolean(snapshot) && Array.isArray(snapshot.snapshot.transacoes) && snapshot.snapshot.transacoes.length === Number(contagensAntesApagar.lancamentos)
  );
  const [svDepois] = await sql`SELECT session_version FROM users WHERE id = ${ANA}`;
  confere("sessoes revogadas (session_version subiu)", Number(svDepois.session_version) > Number(svAntes.session_version));
  confere("sessao nao resolve a casa apagada", (await getHouseholdIdForUser(ANA)) === null);
  confere("usuarioTemCasaApagada=true", (await usuarioTemCasaApagada(ANA)) === true);
  const estado = await estadoCasaApagada(ANA, agora);
  confere("estado: apagada e podeRestaurar p/ quem apagou", estado.apagada === true && estado.podeRestaurar === true);
  const estadoBruno = await estadoCasaApagada(BRUNO, agora);
  confere("estado: membro ve apagada mas nao restaura", estadoBruno.apagada === true && estadoBruno.podeRestaurar === false);
  await esperaErro("restaurar pelo membro -> 404", 404, () => restaurarCasa(BRUNO, SENHA, agora));
  await esperaErro("restaurar com senha errada -> 400 generico", 400, () =>
    restaurarCasa(ANA, "senha-errada", agora)
  );
  await restaurarCasa(ANA, SENHA, agora + 1000);
  const [casaVolta] = await sql`SELECT deleted_at FROM households WHERE id = ${CASA}`;
  confere("restaurar limpa deleted_at", casaVolta.deleted_at === null);
  confere("restaurar devolve saldos identicos", (await saldos()) === saldosAntesApagar);
  const contagensDepois = await contagensDiretas();
  confere(
    "restaurar devolve contagens identicas",
    JSON.stringify(contagensDepois) === JSON.stringify(contagensAntesApagar),
    `${JSON.stringify(contagensDepois)} x ${JSON.stringify(contagensAntesApagar)}`
  );
  confere("sessao volta a resolver a casa", (await getHouseholdIdForUser(ANA)) === CASA);

  // --- aceite 5: graca expirada -> purge -> restaurar 404 ---
  const t2 = agora + 2 * 86400_000;
  await sql`UPDATE households SET backup_baixado_em = ${new Date(t2).toISOString()} WHERE id = ${CASA}`;
  await apagarCasaComTrava(CASA, ANA, { nomeCasa: NOME_CASA, senha: SENHA }, t2);
  const tExpirado = t2 + 31 * 86400_000;
  const estadoExpirado = await estadoCasaApagada(ANA, tExpirado);
  confere("graca expirada: estado nao oferece restaurar", estadoExpirado.apagada === false);
  const purge = await purgarCasasExpiradas(tExpirado);
  confere("purge elimina a casa vencida", purge.casas === 1, `casas=${purge.casas}`);
  const [casaSumiu] = await sql`SELECT id FROM households WHERE id = ${CASA}`;
  confere("purge: casa saiu do banco (LGPD)", !casaSumiu);
  const [snapshotSumiu] = await sql`SELECT id FROM casas_apagadas WHERE household_id = ${CASA}`;
  confere("purge: snapshot saiu junto", !snapshotSumiu);
  await esperaErro("restaurar apos purge -> 404", 404, () => restaurarCasa(ANA, SENHA, tExpirado));
  const [caioIntacto] = await sql`SELECT id FROM households WHERE id = 'seed-house-b'`;
  confere("purge nao tocou a outra casa", Boolean(caioIntacto));

  console.log(
    falhas === 0
      ? `\nProva 3a verde: ${total}/${total} verificacoes.`
      : `\nProva 3a FALHOU: ${falhas}/${total}.`
  );
  process.exitCode = falhas === 0 ? 0 : 1;
}

main()
  .catch((e) => {
    console.error("Prova 3a quebrou:", e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await sql.end();
  });
