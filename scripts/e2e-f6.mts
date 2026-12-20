// E2E Fatia 6 — divisoes padrao (D-F6 a-e) contra o repo real, em
// banco descartavel: casa nova nasce com Casa + Pessoal, convidado
// ganha a sua Pessoal, casa antiga cria pelo caminho do botao sem
// duplicar, e a fixa pela frase conclui na Casa.
const repo = await import("../src/lib/repo.ts");
const {
  createHousehold, addHouseholdMember, criarDivisoesPadrao, listEntities,
  createEntity, createAccount, createBill, gerarContasFixasDoMes,
  contasAPagarDoMes, estadoSetup, updateEntity, deleteEntity,
} = repo as any;
const { divisaoPadraoFixa } = await import("../src/lib/divisoes.ts");
const { interpretarFrase } = await import("../src/lib/frase.ts");
const { sql } = await import("../src/lib/db.ts");

let falhas = 0;
function check(nome: string, ok: boolean, detalhe = "") {
  if (!ok) falhas++;
  console.log(`${ok ? "PASS" : "FAIL"} ${nome}${detalhe ? ` — ${detalhe}` : ""}`);
}

async function novoUsuario(id: string, nome: string) {
  await sql`INSERT INTO users (id, name, email, password_hash, email_verified_at, must_change_password, created_at)
    VALUES (${id}, ${nome}, ${`${id}@exemplo.com`}, 'x', now(), false, now())
    ON CONFLICT (id) DO NOTHING`;
}

// ---------- (a) casa nova nasce com Casa + Pessoal ----------
await novoUsuario("f6-ana", "Ana F6");
const casaNova = await createHousehold("Casa Nova F6");
await addHouseholdMember(casaNova.id, "f6-ana");
let divs = await listEntities(casaNova.id);
check("casa nova nasce com 2 divisoes", divs.length === 2, divs.map((d: any) => d.name).join(", "));
const casaDiv = divs.find((d: any) => d.name === "Casa");
const pessoalAna = divs.find((d: any) => d.name === "Pessoal");
check("Casa e compartilhada (CASA, sem dono)", !!casaDiv && casaDiv.type === "CASA" && !casaDiv.ownerId);
check("Pessoal e da criadora", !!pessoalAna && pessoalAna.type === "PESSOAL" && pessoalAna.ownerId === "f6-ana");

// ---------- (b) convidado ganha a sua Pessoal ----------
await novoUsuario("f6-beto", "Beto F6");
await addHouseholdMember(casaNova.id, "f6-beto");
divs = await listEntities(casaNova.id);
const pessoalBeto = divs.find((d: any) => d.ownerId === "f6-beto");
check("convidado ganha a sua Pessoal", !!pessoalBeto && pessoalBeto.type === "PESSOAL");
check("Casa continua uma so", divs.filter((d: any) => d.name === "Casa").length === 1);
check("total de divisoes = 3", divs.length === 3);

// Reentrar (addHouseholdMember de novo) nao duplica nada.
await addHouseholdMember(casaNova.id, "f6-beto");
divs = await listEntities(casaNova.id);
check("reentrar nao duplica divisoes", divs.length === 3);

// ---------- setup da casa nova: passo divisoes feito ----------
const setupNova = await estadoSetup(casaNova.id, "f6-ana");
check(
  "setup: passo divisoes feito na casa nova",
  setupNova.passos.find((p: any) => p.id === "divisoes")?.feito === true
);

// ---------- (d) fixa pela frase conclui na Casa ----------
const conta = await createAccount(casaNova.id, {
  name: "Conta F6", type: "CORRENTE", entityId: casaDiv.id, balance: 3000,
});
const frase = interpretarFrase("internet 119,90 todo mês vence dia 8", {
  hoje: "2027-01-02",
  contas: [{ id: conta.id, name: "Conta F6", type: "CORRENTE" }],
  categorias: [],
});
check("frase vira conta_fixa", frase.tipo === "conta_fixa", frase.tipo);
const padrao = divisaoPadraoFixa(
  divs.map((d: any) => ({ id: d.id, name: d.name, type: d.type, ownerId: d.ownerId }))
);
check("padrao da fixa e a Casa", padrao?.id === casaDiv.id);
const fixa = await createBill(casaNova.id, {
  entityId: padrao.id, name: frase.descricao || "Internet",
  amount: (frase.valorCents ?? 11990) / 100, dueDay: frase.diaVencimento ?? 8,
  accountId: conta.id, inicio: "2027-01",
});
check("fixa criada na Casa", fixa.entityId === casaDiv.id);
await gerarContasFixasDoMes(casaNova.id, "2027-01");
const aPagar = await contasAPagarDoMes(casaNova.id, "2027-01");
check("fixa entra no A pagar de jan", JSON.stringify(aPagar).includes("Internet"));

// ---------- (c) casa antiga: botao cria sem duplicar ----------
await novoUsuario("f6-clayton", "Clayton F6");
const casaAntiga = await createHousehold("Casa Antiga F6");
// Membro inserido direto (como casas de antes da F6): nenhuma divisao.
await sql`INSERT INTO household_members (household_id, user_id, role, joined_at)
  VALUES (${casaAntiga.id}, 'f6-clayton', 'owner', now())`;
await createEntity(casaAntiga.id, { name: "Família Exemplo", type: "CASA" });

const setupAntiga = await estadoSetup(casaAntiga.id, "f6-clayton");
check("setup aparece na casa antiga sem divisoes", setupAntiga.mostrar === true);
check(
  "setup: passo divisoes pendente",
  setupAntiga.passos.find((p: any) => p.id === "divisoes")?.feito === false
);
check(
  "setup: falta Casa e Pessoal (exemplo nao conta)",
  setupAntiga.divisoes.casa === false && setupAntiga.divisoes.pessoal === false
);

const r1 = await criarDivisoesPadrao(casaAntiga.id, "f6-clayton");
check("botao cria Casa e Pessoal", r1.criadas.length === 2, r1.criadas.map((c: any) => c.name).join(", "));
const r2 = await criarDivisoesPadrao(casaAntiga.id, "f6-clayton");
check("segundo toque nao duplica", r2.criadas.length === 0);
const divsAntiga = await listEntities(casaAntiga.id);
check(
  "casa antiga fica com exemplo + Casa + Pessoal",
  divsAntiga.length === 3,
  divsAntiga.map((d: any) => d.name).join(", ")
);
const setupDepois = await estadoSetup(casaAntiga.id, "f6-clayton");
check(
  "setup: passo divisoes feito apos o botao",
  setupDepois.passos.find((p: any) => p.id === "divisoes")?.feito === true
);

// Convidado em casa antiga ganha so a Pessoal (Casa nao nasce em silencio).
await novoUsuario("f6-convidada", "Convidada F6");
const casaAntiga2 = await createHousehold("Casa Antiga 2 F6");
await sql`INSERT INTO household_members (household_id, user_id, role, joined_at)
  VALUES (${casaAntiga2.id}, 'f6-clayton', 'owner', now())`;
await addHouseholdMember(casaAntiga2.id, "f6-convidada");
const divs2 = await listEntities(casaAntiga2.id);
check(
  "convidado em casa antiga: so a Pessoal dele, sem Casa silenciosa",
  divs2.length === 1 && divs2[0].ownerId === "f6-convidada" && divs2[0].type === "PESSOAL"
);

// ---------- (e) renomear e apagar pelas travas existentes ----------
const pessoalClayton = divsAntiga.find((d: any) => d.name === "Pessoal");
const renomeada = await updateEntity(casaAntiga.id, pessoalClayton.id, { name: "Meu bolso" });
check("Pessoal renomeavel", renomeada.name === "Meu bolso");
const r3 = await criarDivisoesPadrao(casaAntiga.id, "f6-clayton");
check("renomeada nao faz o botao criar outra Pessoal", r3.criadas.length === 0);
const exemplo = divsAntiga.find((d: any) => d.name === "Família Exemplo");
const { exclusaoId } = await deleteEntity(casaAntiga.id, exemplo.id, "f6-clayton");
check("divisao de exemplo vazia apaga (com Desfazer)", !!exclusaoId);
const divsFinal = await listEntities(casaAntiga.id);
check("restam Casa + Pessoal renomeada", divsFinal.length === 2);

console.log(falhas === 0 ? "\nE2E F6: tudo PASS" : `\nE2E F6: ${falhas} FAIL`);
process.exit(falhas === 0 ? 0 : 1);
