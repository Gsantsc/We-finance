// E2E Fatia 4 — reproduz os numeros da prova descartavel do kit de domingo
// (f4-prova/saida.txt) contra o repo real, em banco descartavel.
const repo = await import("../src/lib/repo.ts");
const {
  createHousehold, createEntity, createAccount, createBill, updateBill,
  gerarContasFixasDoMes, contasAPagarDoMes, marcarPagamento, listAccounts,
  listCartoes, acertoDoMes, projecaoContasAPagar, pagarFatura,
} = repo as any;

const cents = (v: unknown) => Math.round(Number(v) * 100);
let falhas = 0;
function check(nome: string, esperado: number, obtido: number) {
  const ok = esperado === obtido;
  if (!ok) falhas++;
  console.log(`${ok ? "PASS" : "FAIL"} ${nome}: esperado ${esperado} obtido ${obtido}`);
}

const casa = await createHousehold("Casa E2E F4");
const casaId = casa.id as string;
const ent = await createEntity(casaId, { name: "Casa", type: "CASA" });
const contaA = await createAccount(casaId, { name: "Conta A", type: "CORRENTE", entityId: ent.id, balance: 5000 });
const contaB = await createAccount(casaId, { name: "Conta B", type: "CORRENTE", entityId: ent.id, balance: 1000 });
const cartao = await createAccount(casaId, { name: "Cartão Azul", type: "CARTAO", entityId: ent.id, cardLimit: 10000, closingDay: 10, dueDay: 17 });

const internet = await createBill(casaId, { entityId: ent.id, tipo: "despesa", accountId: cartao.id, name: "Internet", amount: 119.9, dueDay: 8, inicio: "2027-01" });
await createBill(casaId, { entityId: ent.id, tipo: "despesa", accountId: cartao.id, name: "Streaming", amount: 39.9, dueDay: 12, inicio: "2027-01" });
const aluguel = await createBill(casaId, { entityId: ent.id, tipo: "despesa", accountId: contaA.id, name: "Aluguel", amount: 1800, dueDay: 10, inicio: "2027-01" });
await createBill(casaId, { entityId: ent.id, tipo: "receita", accountId: contaA.id, name: "Salário", amount: 7500, dueDay: 5, inicio: "2027-01", fim: "2027-04" });

const saldos = async () => {
  const cs = await listAccounts(casaId);
  const get = (id: string) => cents((cs as any[]).find((a) => a.id === id).balance);
  return { a: get(contaA.id), b: get(contaB.id), cartao: get(cartao.id) };
};

const g1 = await gerarContasFixasDoMes(casaId, "2027-01");
let s = await saldos();
check("geracao jan debita cartao -159,80", -15980, s.cartao);
check("geracao jan nao mexe na conta A", 500000, s.a);
const g2 = await gerarContasFixasDoMes(casaId, "2027-01");
check("idempotente: 2a geracao cria 0", 0, g2.criadas);

const cartoes = await listCartoes(casaId);
const cx = (cartoes as any[]).find((c) => c.id === cartao.id);
const fJan = (cx.faturas as any[]).find((f) => f.mesFatura === "2027-01");
const fFev = (cx.faturas as any[]).find((f) => f.mesFatura === "2027-02");
check("fatura jan = Internet 119,90 (dia 8, fecha 10)", 11990, fJan ? cents(fJan.total) : -1);
check("fatura fev = Streaming 39,90 (dia 12)", 3990, fFev ? cents(fFev.total) : -1);

const apJan = await contasAPagarDoMes(casaId, "2027-01");
const salario = (apJan.receitas as any[]).find((r) => r.descricao === "Salário");
await marcarPagamento(casaId, salario.id, true, "2027-01-05");
s = await saldos();
check("salario recebido: A = 12.500", 1250000, s.a);

const aluguelJan = (apJan.itens as any[]).find((i) => i.descricao === "Aluguel");
await marcarPagamento(casaId, aluguelJan.id, true, "2027-01-10");
s = await saldos();
check("aluguel pago: A = 10.700", 1070000, s.a);
await marcarPagamento(casaId, aluguelJan.id, false, null);
s = await saldos();
check("desmarcar aluguel: A volta a 12.500", 1250000, s.a);

await pagarFatura(casaId, { accountId: cartao.id, fromAccountId: contaA.id, amount: 119.9, date: "2027-01-17", faturaMonth: "2027-01" });
s = await saldos();
check("pagar fatura jan: A = 12.380,10 (aluguel desmarcado)", 1238010, s.a);
check("pagar fatura jan: cartao = -39,90", -3990, s.cartao);

await gerarContasFixasDoMes(casaId, "2027-02");
const apFev = await contasAPagarDoMes(casaId, "2027-02");
const salarioFev = (apFev.receitas as any[]).find((r) => r.descricao === "Salário");
await marcarPagamento(casaId, salarioFev.id, true, "2027-02-05", { participantes: [{ nome: "Parceira" }] });
s = await saldos();
check("salario dividido credita total: A = 19.880,10", 1988010, s.a);
const acerto = await acertoDoMes(casaId, "2027-02");
const parc = (acerto.pessoas as any[]).find((p) => p.pessoa === "Parceira");
check("acerto da divisao 50/50 = 3.750", 375000, parc ? cents(parc.aPagar) : -1);

// Pausa Internet em fev (ja gerada) -> pausar vale de mar; retomar em abr.
await updateBill(casaId, internet.id, { ativa: false });
await gerarContasFixasDoMes(casaId, "2027-03");
const apMar = await contasAPagarDoMes(casaId, "2027-03");
check("pausada nao gera em mar", 0, (apMar.itens as any[]).some((i) => i.descricao === "Internet") ? 1 : 0);
await updateBill(casaId, internet.id, { ativa: true });
await gerarContasFixasDoMes(casaId, "2027-03");
const apMar2 = await contasAPagarDoMes(casaId, "2027-03");
check("retomar nao retroage mar", 0, (apMar2.itens as any[]).some((i) => i.descricao === "Internet") ? 1 : 0);

// Troca origem do aluguel A->B: abr cai na B.
await updateBill(casaId, aluguel.id, { accountId: contaB.id });
await gerarContasFixasDoMes(casaId, "2027-04");
const apAbr = await contasAPagarDoMes(casaId, "2027-04");
const aluguelAbr = (apAbr.itens as any[]).find((i) => i.descricao === "Aluguel");
check("troca de origem: aluguel abr na Conta B", 1, aluguelAbr && aluguelAbr.conta === "Conta B" ? 1 : 0);
await marcarPagamento(casaId, aluguelAbr.id, true, "2027-04-10");
s = await saldos();
check("aluguel abr pago debita B: -800", -80000, s.b);

// Projecao: receita 7.500 fev-abr, 0 apos fim; despesas fixas 2.159,80.
const proj = await projecaoContasAPagar(casaId, "2027-01", 5);
const pFev = (proj as any[]).find((x) => x.month === "2027-02");
const pMai = (proj as any[]).find((x) => x.month === "2027-05");
check("projecao receita fev = 7.500", 750000, cents(pFev.receitasFixas));
check("projecao receita mai = 0 (apos fim)", 0, cents(pMai.receitasFixas));
check("projecao despesas fixas fev = 1.959,80 (aluguel+internet+streaming)", 195980, cents(pFev.fixas));

console.log(falhas === 0 ? "\nE2E F4: TUDO PASSOU" : `\nE2E F4: ${falhas} FALHA(S)`);
process.exit(falhas === 0 ? 0 : 1);
