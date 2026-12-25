// Régua "Família Exemplo" (dezembro/2026) — teste permanente da Fase B.
//
// Cenário fictício do prompt de melhorias do Clayton (19/12/2026): se
// qualquer número divergir, o gate falha. Roda contra o banco do
// job de migrations (DATABASE_URL) com as migrations já aplicadas
// pelo verificar:migrations. Nada real é tocado: a casa é fictícia
// e criada neste banco descartável.
//
// Régua: receita 9.000 · despesa 5.030 · resultado 3.970 ·
// a pagar dez 370 · fatura (vence jan) 850 · fatura seguinte (vence
// fev) 200 · disponível 4.080 · patrimônio 6.080 · limite restante
// 8.350 · Acerto Ana 120.
//
// DECISÃO DO CLEYTON (2026-12-25): MANTER a regra da paridade com o
// Meu Controle Financeiro nos 2 pontos em que esta régua divergia da
// 3.0. A régua foi atualizada para a regra mantida — o código da
// regra NÃO mudou:
//  1. Fixa pendente do mês ENTRA na despesa e no resultado do mês
//     (Luz 250 + Internet 120 = 370): despesa 4.660 → 5.030 e
//     resultado 4.340 → 3.970. É o comportamento do Meu Controle:
//     a despesa do mês mostra o mês inteiro, pago ou ainda pendente.
//  2. Compra no DIA do fechamento vai para a fatura SEGUINTE
//     (Streaming 200 em 15/12, fechamento dia 15): fatura que vence
//     em jan 1.050 → 850, e os 200 aparecem na fatura seguinte
//     (vence fev). É a regra do Meu Controle desde a paridade:
//     compra no dia do fechamento já entra no ciclo seguinte.
const repo = await import("../src/lib/repo.ts");
const {
  createHousehold, createEntity, createAccount, createTransaction,
  createBill, gerarContasFixasDoMes, contasAPagarDoMes, dashboardMonth,
  saldoComprometidoDaCasa, patrimonioDaCasa, listCartoes, acertoDoMes,
  ajustarSaldo, listAccounts, marcarPagamento, projecaoContasAPagar, updateBill,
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
item("despesaMes", 503000, cents(total.saiu), "(só minha parte; fixas pendentes do mês entram — decisão 2026-12-25)");
item("resultadoMes", 397000, cents(total.sobra));

const ap = await contasAPagarDoMes(casaId, "2026-12");
const pendentesDez = (ap.itens as any[]).filter((i) => i.status !== "pago").reduce((s, i) => s + cents(i.valor), 0);
item("aPagarDezembro", 37000, pendentesDez);
const soltasCartao = (ap.itens as any[]).filter((i) => i.conta === "Cartão Exemplo" && !i.fatura).length;
item("comprasCartaoSoltasNoAPagar", 0, soltasCartao, "(quem vence é a fatura)");

const cartoes = await listCartoes(casaId);
const cx = (cartoes as any[]).find((c) => c.id === cartaoId);
const faturaJan = (cx.faturas as any[]).find((f) => f.mesFatura === "2027-01");
item("faturaAberta", 85000, faturaJan ? cents(faturaJan.total) : -1, "(compra no dia do fechamento fora — decisão 2026-12-25)");
const faturaFevRegua = (cx.faturas as any[]).find((f) => f.mesFatura === "2027-02");
item("faturaSeguinteDiaFechamento", 20000, faturaFevRegua ? cents(faturaFevRegua.total) : -1, "(Streaming 15/12 cai na seguinte)");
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
item("ajusteForaDoResultado", 397000, cents(totalAjuste.sobra), "(ajuste não é receita)");

// ---------- Nada nasce pago no futuro ----------
const hoje = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
const antes = cents(cc2.balance);
const futura = await createTransaction(casaId, { accountId: contaId, description: "Futura", amount: -100, date: hoje });
const contas3 = await listAccounts(casaId);
const cc3 = (contas3 as any[]).find((a) => a.id === contaId);
item("futuraNascePendente", 0, (futura as any).paidAt ? 1 : 0);
item("futuraNaoDebita", antes, cents(cc3.balance));


// ---------- Fatia 4: sondas 20–25 (mês 2027-01+, sem tocar dezembro) ----------
const fixaCartao = await createBill(casaId, {
  entityId: entCasa.id as string,
  tipo: "despesa",
  accountId: cartaoId,
  name: "Assinatura cartão",
  amount: 90,
  dueDay: 20,
  inicio: "2027-01",
});
const saldosAntes = await listAccounts(casaId);
const cartaoAntes = cents((saldosAntes as any[]).find((a) => a.id === cartaoId).balance);
const ccAntes = cents((saldosAntes as any[]).find((a) => a.id === contaId).balance);

const geracao = await gerarContasFixasDoMes(casaId, "2027-01");
const cartoesF4 = await listCartoes(casaId);
const cxF4 = (cartoesF4 as any[]).find((c) => c.id === cartaoId);
const faturaFev = (cxF4.faturas as any[]).find((f) => f.mesFatura === "2027-03");
// Sonda 20: dia 20 com fechamento 15 fecha em fev e vence na fatura 2027-03 (R$ 90,00).
item("fixaCartaoNaFaturaCerta", 9000, faturaFev ? cents(faturaFev.total) : -1, "(dia 20, fechamento 15)");
// Sonda 21: geração debita o cartão e a composição fecha (sem a divergência de 119,90).
const contasF4 = await listAccounts(casaId);
const cartaoF4 = (contasF4 as any[]).find((a) => a.id === cartaoId);
item("fixaCartaoDebitaEComposicaoFecha", cartaoAntes - 9000, cents(cartaoF4.balance));
const compC = cartaoF4.composicao;
const fechaC = cents(compC.inicial) + cents(compC.entrou) - cents(compC.saiu) + cents(compC.ajustes);
item("fixaCartaoComposicaoFecha", cents(compC.atual), fechaC);

const receitaFixa = await createBill(casaId, {
  entityId: entCasa.id as string,
  tipo: "receita",
  accountId: contaId,
  name: "Salário régua",
  amount: 1000,
  dueDay: 5,
  inicio: "2027-01",
  fim: "2027-02",
});
await gerarContasFixasDoMes(casaId, "2027-01");
// Sonda 22: receita pendente não credita.
const contasF4b = await listAccounts(casaId);
item("receitaRecorrentePendenteNaoCredita", ccAntes, cents((contasF4b as any[]).find((a) => a.id === contaId).balance));
const apJan = await contasAPagarDoMes(casaId, "2027-01");
const salarioJan = (apJan.receitas as any[]).find((r) => r.descricao === "Salário régua");
await marcarPagamento(casaId, salarioJan.id, true, "2027-01-05", { participantes: [{ nome: "Ana" }] });
// Sonda 23: recebida credita o total; acerto 50/50 = 500,00.
const contasF4c = await listAccounts(casaId);
item("receitaRecebidaCredita", ccAntes + 100000, cents((contasF4c as any[]).find((a) => a.id === contaId).balance));
const acertoJan = await acertoDoMes(casaId, "2027-01");
const anaJan = (acertoJan.pessoas as any[]).find((x) => x.pessoa === "Ana");
item("receitaDivididaAcerto", 50000, anaJan ? cents(anaJan.aPagar) : -1);

// Sonda 24: projeção com receita conhecida e fim.
const proj = await projecaoContasAPagar(casaId, "2027-01", 4);
const fevProj = (proj as any[]).find((x) => x.month === "2027-02");
const marProj = (proj as any[]).find((x) => x.month === "2027-03");
item("projecaoReceitaConhecida", 100000, cents(fevProj.receitasFixas));
item("projecaoReceitaZeroAposFim", 0, cents(marProj.receitasFixas));

// Sonda 25: pausa não gera; retomar não retroage; troca de origem vale daqui em diante.
await updateBill(casaId, fixaCartao.id as string, { ativa: false });
await gerarContasFixasDoMes(casaId, "2027-02");
const apFev = await contasAPagarDoMes(casaId, "2027-02");
const fevAssinatura = (apFev.itens as any[]).some((i) => i.descricao === "Assinatura cartão");
item("pausaNaoGera", 0, fevAssinatura ? 1 : 0);
await updateBill(casaId, fixaCartao.id as string, { ativa: true, accountId: contaId });
// Retomar grava gerar_a_partir_de = mes atual (guard anti-retroativo). O
// relogio real da regua e dez/2026; simula-se a retomada em mar/2027
// gravando o guard como o updateBill gravaria naquela data.
await sql`UPDATE bills SET gerar_a_partir_de = '2027-03' WHERE id = ${fixaCartao.id as string}`;
await gerarContasFixasDoMes(casaId, "2027-02");
const apFev2 = await contasAPagarDoMes(casaId, "2027-02");
item("retomadaNaoRetroage", 0, (apFev2.itens as any[]).some((i) => i.descricao === "Assinatura cartão") ? 1 : 0);
await gerarContasFixasDoMes(casaId, "2027-03");
const apMar = await contasAPagarDoMes(casaId, "2027-03");
const marAssinatura = (apMar.itens as any[]).find((i) => i.descricao === "Assinatura cartão");
item("trocaOrigemValeEmDiante", 1, marAssinatura && marAssinatura.conta === "Conta Corrente" ? 1 : 0);

// ---------- Sondas F6: divisoes padrao (D-F6) ----------
// Casa nova de verdade (createHousehold + addHouseholdMember) nasce
// com Casa + Pessoal; o convidado ganha a dele; o botao da casa
// antiga cria sem duplicar. Numeros em centavos so para reusar item().
const { addHouseholdMember, criarDivisoesPadrao, listEntities, estadoSetup } = repo as any;
await sql`INSERT INTO users (id, name, email, password_hash, email_verified_at, must_change_password, created_at)
  VALUES ('user-regua-f6', 'Regua F6', 'regua-f6@exemplo.com', 'x', now(), false, now())
  ON CONFLICT (id) DO NOTHING`;
const casaF6 = await createHousehold("Casa Regua F6");
await addHouseholdMember(casaF6.id, "user-regua-f6");
const divsF6 = await listEntities(casaF6.id);
item("casaNovaNasceComCasaEPessoal", 2, divsF6.length);
item(
  "casaNovaCasaCompartilhadaEPessoalDoCriador",
  1,
  divsF6.some((d: any) => d.name === "Casa" && d.type === "CASA" && !d.ownerId) &&
    divsF6.some((d: any) => d.name === "Pessoal" && d.ownerId === "user-regua-f6")
    ? 1
    : 0
);
await sql`INSERT INTO users (id, name, email, password_hash, email_verified_at, must_change_password, created_at)
  VALUES ('user-regua-f6b', 'Regua F6 Parceira', 'regua-f6b@exemplo.com', 'x', now(), false, now())
  ON CONFLICT (id) DO NOTHING`;
await addHouseholdMember(casaF6.id, "user-regua-f6b");
const divsF6b = await listEntities(casaF6.id);
item("convidadoGanhaPessoalSemDuplicarCasa", 3, divsF6b.length);
const setupF6 = await estadoSetup(casaF6.id, "user-regua-f6");
item(
  "setupDivisoesFeitoNaCasaNova",
  1,
  setupF6.passos.find((p: any) => p.id === "divisoes")?.feito ? 1 : 0
);
// Casa antiga (membro direto no banco, sem divisoes): o botao cria
// Casa + Pessoal uma vez so.
const casaF6Antiga = await createHousehold("Casa Regua F6 Antiga");
await sql`INSERT INTO household_members (household_id, user_id, role, joined_at) VALUES (${casaF6Antiga.id}, 'user-regua-f6', 'owner', now())`;
const criacaoF6 = await criarDivisoesPadrao(casaF6Antiga.id, "user-regua-f6");
item("botaoSetupCriaCasaEPessoal", 2, criacaoF6.criadas.length);
const criacaoF6b = await criarDivisoesPadrao(casaF6Antiga.id, "user-regua-f6");
item("botaoSetupNaoDuplica", 0, criacaoF6b.criadas.length);

console.log(falhas === 0 ? "\nRÉGUA FAMÍLIA EXEMPLO: TUDO BATE" : `\nRÉGUA FAMÍLIA EXEMPLO: ${falhas} DIVERGÊNCIA(S)`);
process.exit(falhas === 0 ? 0 : 1);
