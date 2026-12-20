// Régua "Família Exemplo" (dezembro/2026) — teste permanente da Fase B.
//
// Cenário fictício do prompt de melhorias do Clayton (19/12/2026): se
// qualquer número divergir, o gate falha. Roda contra o banco do
// job de migrations (DATABASE_URL) com as migrations já aplicadas
// pelo verificar:migrations. Nada real é tocado: a casa é fictícia
// e criada neste banco descartável.
//
// Régua: receita 9.000 · despesa 4.660 · resultado 4.340 ·
// a pagar dez 370 · fatura (vence jan) 1.050 · disponível 4.080 ·
// patrimônio 6.080 · limite restante 8.350 · Acerto Ana 120.
const repo = await import("../src/lib/repo.ts");
const {
  createHousehold, createEntity, createAccount, createTransaction,
  createBill, gerarContasFixasDoMes, contasAPagarDoMes, dashboardMonth,
  saldoComprometidoDaCasa, patrimonioDaCasa, listCartoes, acertoDoMes,
  ajustarSaldo, listAccounts,
} = repo as any;
const { sql } = await import("../src/lib/db.ts");

const cents = (v: unknown) => Math.round(Number(v) * 100);
let falhas = 0;
function item(nome: string, esperadoCents: number, obtidoCents: number, nota = "") {
  const ok = obtidoCents === esperadoCents;
  if (!ok) falhas++;
  console.log(`${ok ? "BATE  " : "DIVERGE"} ${nome}: régua ${esperadoCents} × obtido ${obtidoCents} ${nota}`);
}

// ---------- Seed Família Exemplo ----------
const casa = await createHousehold("Família Exemplo (régua)");
const casaId = casa.id as string;
await sql`INSERT INTO users (id, name, email, password_hash, email_verified_at, must_change_password, created_at)
  VALUES ('user-regua-familia', 'Família Exemplo', 'regua@exemplo.com', 'x', now(), false, now())
  ON CONFLICT (id) DO NOTHING`;
await sql`INSERT INTO household_members (household_id, user_id, role, joined_at) VALUES (${casaId}, 'user-regua-familia', 'owner', now())`;
const entCasa = await createEntity(casaId, { name: "Casa", type: "CASA" });

const conta = await createAccount(casaId, { name: "Conta Corrente", type: "CORRENTE" as never, entityId: entCasa.id as string, balance: 230 });
const cofrinho = await createAccount(casaId, { name: "Cofrinho", type: "INVESTIMENTO" as never, entityId: entCasa.id as string, balance: 2000 });
const cartao = await createAccount(casaId, { name: "Cartão Exemplo", type: "CARTAO" as never, entityId: entCasa.id as string, cardLimit: 9400, closingDay: 15, dueDay: 5 });
const contaId = conta.id as string, cartaoId = cartao.id as string;

await createTransaction(casaId, { accountId: contaId, description: "Salário", amount: 9000, date: "2026-12-05" });
await createTransaction(casaId, { accountId: contaId, description: "Mercado", amount: -1700, date: "2026-12-06" });
await createTransaction(casaId, { accountId: contaId, description: "Aluguel", amount: -1400, date: "2026-12-10" });
await createTransaction(casaId, { accountId: contaId, description: "Transporte", amount: -390, date: "2026-12-11" });
await createTransaction(casaId, {
  accountId: contaId, description: "Jantar", amount: -240, date: "2026-12-12",
  divisao: { participantes: [{ nome: "Ana" }] },
});
await createTransaction(casaId, { accountId: cartaoId, description: "Mercado cartão", amount: -400, date: "2026-12-05" });
await createTransaction(casaId, { accountId: cartaoId, description: "Farmácia", amount: -250, date: "2026-12-10" });
await createTransaction(casaId, { accountId: cartaoId, description: "Livros", amount: -200, date: "2026-12-12" });
await createTransaction(casaId, { accountId: cartaoId, description: "Streaming", amount: -200, date: "2026-12-15" });
await createBill(casaId, { entityId: entCasa.id as string, name: "Luz", amount: 250, dueDay: 20 });
await createBill(casaId, { entityId: entCasa.id as string, name: "Internet", amount: 120, dueDay: 22 });
await gerarContasFixasDoMes(casaId, "2026-12");

// ---------- Medições ----------
const dash = await dashboardMonth(casaId, "2026-12");
const total = (dash.colunas as any[]).find((c) => c.isTotal);
item("receitaMes", 900000, cents(total.entrou));
item("despesaMes", 466000, cents(total.saiu), "(só minha parte, pendentes fora)");
item("resultadoMes", 434000, cents(total.sobra));

const ap = await contasAPagarDoMes(casaId, "2026-12");
const pendentesDez = (ap.itens as any[]).filter((i) => i.status !== "pago").reduce((s, i) => s + cents(i.valor), 0);
item("aPagarDezembro", 37000, pendentesDez);
const soltasCartao = (ap.itens as any[]).filter((i) => i.conta === "Cartão Exemplo" && !i.fatura).length;
item("comprasCartaoSoltasNoAPagar", 0, soltasCartao, "(quem vence é a fatura)");

const cartoes = await listCartoes(casaId);
const cx = (cartoes as any[]).find((c) => c.id === cartaoId);
const faturaJan = (cx.faturas as any[]).find((f) => f.mesFatura === "2027-01");
item("faturaAberta", 105000, faturaJan ? cents(faturaJan.total) : -1);
item("limiteRestante", 835000, cents(cx.resumo?.limiteDisponivel));

const saldo = await saldoComprometidoDaCasa(casaId);
item("saldoDisponivel", 408000, cents(saldo.disponivel), "(cofrinho fora)");
item("cofrinhoForaDoDisponivel", 200000, cents(saldo.cofrinho));
const porDiaEsperado = Math.floor(408000 / Number(saldo.diasRestantes));
item("podeGastarPorDia", porDiaEsperado, cents(saldo.podeGastarPorDia), `(diasRestantes ${saldo.diasRestantes})`);

const patr = await patrimonioDaCasa(casaId);
item("patrimonioLiquido", 608000, patr.liquidoCents, "(cofrinho dentro)");

const acerto = await acertoDoMes(casaId, "2026-12");
const ana = (acerto.pessoas as any[]).find((p) => p.pessoa === "Ana");
item("acertoAna", 12000, ana ? cents(ana.aReceber) : -1);

// ---------- Composição + ajuste ----------
const contas = await listAccounts(casaId);
const cc = (contas as any[]).find((a) => a.id === contaId);
const comp = cc.composicao;
const fecha = cents(comp.inicial) + cents(comp.entrou) - cents(comp.saiu) + cents(comp.ajustes);
item("composicaoFecha", cents(comp.atual), fecha, `(inicial ${comp.inicial} + entrou ${comp.entrou} − saiu ${comp.saiu} + ajustes ${comp.ajustes})`);
item("composicaoInicial", 23000, cents(comp.inicial));

await ajustarSaldo(casaId, contaId, 5600);
const contas2 = await listAccounts(casaId);
const cc2 = (contas2 as any[]).find((a) => a.id === contaId);
item("ajusteMoveSaldo", 560000, cents(cc2.balance));
item("ajusteIdentificado", 10000, cents(cc2.composicao.ajustes));
const dashAjuste = await dashboardMonth(casaId, "2026-12");
const totalAjuste = (dashAjuste.colunas as any[]).find((c) => c.isTotal);
item("ajusteForaDoResultado", 434000, cents(totalAjuste.sobra), "(ajuste não é receita)");

// ---------- Nada nasce pago no futuro ----------
const hoje = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
const antes = cents(cc2.balance);
const futura = await createTransaction(casaId, { accountId: contaId, description: "Futura", amount: -100, date: hoje });
const contas3 = await listAccounts(casaId);
const cc3 = (contas3 as any[]).find((a) => a.id === contaId);
item("futuraNascePendente", 0, (futura as any).paidAt ? 1 : 0);
item("futuraNaoDebita", antes, cents(cc3.balance));

console.log(falhas === 0 ? "\nRÉGUA FAMÍLIA EXEMPLO: TUDO BATE" : `\nRÉGUA FAMÍLIA EXEMPLO: ${falhas} DIVERGÊNCIA(S)`);
process.exit(falhas === 0 ? 0 : 1);
