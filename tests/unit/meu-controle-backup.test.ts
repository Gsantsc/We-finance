import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validarBackup, planejarRestauracao, type EstadoExistente } from "@/lib/backupRestore";
import { converterBackupMeuControle } from "@/lib/meuControleBackup";

const backup = {
  app: "meu-controle-financeiro",
  exportedAt: "2026-12-22T22:39:00.000Z",
  db: {
    pix: "NAO-COPIAR",
    cats: ["Salário", "Alimentação"],
    contas: [
      { id: "c1", nome: "Conta", tipo: "Conta", saldoInicial: 1000 },
      { id: "c2", nome: "Cartão", tipo: "Cartão", saldoInicial: 0, limite: 5000, fech: 4, venc: 10 },
      { id: "c3", nome: "Cofrinho", tipo: "Investimento", saldoInicial: 5000, cdiPct: 130, cdiAcum: 2.56, cdiTaxa: 0.050788, cdiLoteInicial: "2026-12-19" },
    ],
    lanc: [
      { id: "l1", data: "2026-12-01", tipo: "R", cat: "Salário", desc: "Salário", valor: 3000, conta: "c1", pago: true },
      { id: "l2", data: "2026-12-02", tipo: "D", cat: "Alimentação", desc: "Café", valor: 4, conta: "c2", pago: false },
      { id: "l3", data: "2026-12-03", tipo: "R", cat: "Estorno", desc: "Estorno café", valor: 4, conta: "c2", pago: false, estorno: true },
      { id: "l4", data: "2026-12-05", tipo: "T", cat: "Transferência", desc: "Guardar", valor: 500, conta: "c1", dest: "c3", pago: true },
      { id: "l5", data: "2026-12-06", tipo: "D", cat: "Alimentação", desc: "Jantar", valor: 120, conta: "c1", pago: true, div: { nome: "Pessoa", pct: 50, acertado: false } },
      { id: "l6", data: "2026-12-10", tipo: "D", cat: "Moradia", desc: "Aluguel", valor: 800, conta: "c1", pago: false, rec: "r1" },
      { id: "l7", data: "2026-12-10", tipo: "D", cat: "Pagamento de Fatura", desc: "Pagamento fatura", valor: 300, conta: "c1", pago: true, ignorarNoDashboard: true, fatCid: "c2", fatK: "2026-11" },
    ],
    rec: [{ id: "r1", tipo: "D", desc: "Aluguel", cat: "Moradia", valor: 800, dia: 10, conta: "c1", inicio: "2026-01", fim: "", parcelas: 0 }],
    metas: [{ id: "m1", nome: "Viagem", alvo: 2000, atual: 250, aporte: 100, prazo: "2027-06" }],
    pag: [{ id: "p1", cid: "c2", conta: "c1", k: "2026-11", valor: 300, data: "2026-12-10" }],
    orc: { "Alimentação": 600 },
  },
};

const estado: EstadoExistente = {
  householdId: "casa-clone", userIdAtual: "u1", membrosAtuais: [{ id: "u1", email: null }],
  idsNaCasa: {}, idsOcupados: {}, categoriasUtilizaveis: [],
  fingerprintsExistentes: new Map(), fixasMesesExistentes: new Map(),
  orcamentosExistentes: [], chavesRecusadasExistentes: [],
};

describe("backup Meu Controle -> WeFinance", () => {
  it("converte sem Pix e preserva estruturas", () => {
    const convertido = converterBackupMeuControle(backup);
    expect(JSON.stringify(convertido)).not.toContain("NAO-COPIAR");
    expect(convertido.contas).toHaveLength(3);
    expect(convertido.contas[1]).toMatchObject({ type: "CARTAO", closing_day: 4, due_day: 10 });
    expect(convertido.contasAPagar).toHaveLength(1);
    expect(convertido.metas[0]).toMatchObject({ target_amount: "200000", current_amount: "25000" });
    expect(convertido.divisoesDeGastos[0]).toMatchObject({ share_cents: "6000", status: "pendente" });
    expect(convertido.pagamentosDeFatura).toHaveLength(0); // total: itens pagos ja quitam
    expect(convertido.cofrinhoConfig[0]).toMatchObject({ pct_cdi: "130", saldo_inicial_cents: "550000" });
  });

  it("valida, planeja e estorno vincula compra", () => {
    const validado = validarBackup(backup);
    const estorno = validado.secoes.transacoes.find((t) => t.type === "estorno")!;
    expect(estorno.estorno_of_id).toBe("mc-lanc-l2");
    const plano = planejarRestauracao(validado, estado, "2026-12-22T23:00:00.000Z");
    expect(plano.secoes.contas.criar).toBe(3);
    expect(plano.secoes.transacoes.criar).toBeGreaterThanOrEqual(9);
    expect(plano.secoes.pagamentosDeFatura.criar).toBe(0);
  });
});

describe("paridade calculos importacao real", () => {
  const b2 = {
    app: "meu-controle-financeiro",
    exportedAt: "2026-12-23T01:43:48.890Z", // 22/12 22:43 SP
    db: {
      inicio: "2026-11",
      contas: [
        { id: "c1", nome: "Conta", tipo: "Conta", saldoInicial: 0 },
        { id: "c2", nome: "Cartão", tipo: "Cartão", saldoInicial: 0, limite: 5000, fech: 18, venc: 25 },
      ],
      lanc: [
        { id: "pre", data: "2026-10-15", tipo: "D", cat: "Moradia", desc: "IPTU (9/10)", valor: 156, conta: "c1", pago: true, rec: "r1" },
        { id: "nov", data: "2026-11-15", tipo: "D", cat: "Moradia", desc: "IPTU (10/10)", valor: 156, conta: "c1", pago: true, rec: "r1" },
        { id: "sal", data: "2026-12-30", tipo: "R", cat: "Salário", desc: "Salário - D30", valor: 4145.56, conta: "c1", pago: false, rec: "r2" },
        { id: "fixaFut", data: "2027-01-23", tipo: "D", cat: "Assinaturas", desc: "Vivo", valor: 30, conta: "c2", pago: false, rec: "r3", consumirLimite: false },
        // Fatura aberta em 22/12 (fecha 18/01, vence 25/01): fixa de
        // 23/12 e de 10/01 e compra manual de 28/12 tem data futura,
        // mas sao itens dela - preservar, senao a fatura aberta zera.
        { id: "fixaAberta", data: "2026-12-23", tipo: "D", cat: "Assinaturas", desc: "Vivo", valor: 30, conta: "c2", pago: false, rec: "r3", consumirLimite: false },
        { id: "fixaAbertaJan", data: "2027-01-10", tipo: "D", cat: "Assinaturas", desc: "Cloud", valor: 24.99, conta: "c2", pago: false, rec: "r5", consumirLimite: false },
        { id: "manualAberta", data: "2026-12-28", tipo: "D", cat: "Lazer", desc: "Ingresso", valor: 80, conta: "c2", pago: false },
        { id: "parcFut", data: "2027-01-12", tipo: "D", cat: "Lazer", desc: "PS5 (3/12)", valor: 141.62, conta: "c2", pago: false, grp: "g1" },
        { id: "cursoAgo", data: "2026-08-05", tipo: "D", cat: "Educação", desc: "Curso (1/12)", valor: 389, conta: "c2", pago: true, rec: "r4" },
      ],
      rec: [
        { id: "r1", tipo: "D", desc: "IPTU", cat: "Moradia", valor: 156, dia: 15, conta: "c1", inicio: "2026-02", parcelas: 10 },
        { id: "r2", tipo: "R", desc: "Salário - D30", cat: "Salário", valor: 4145.56, dia: 30, conta: "c1", inicio: "2026-11", parcelas: 0 },
        { id: "r3", tipo: "D", desc: "Vivo", cat: "Assinaturas", valor: 30, dia: 23, conta: "c2", inicio: "2026-11", parcelas: 0, consumirLimite: false },
        { id: "r4", tipo: "D", desc: "Curso", cat: "Educação", valor: 389, dia: 5, conta: "c2", inicio: "2026-08", parcelas: 12 },
        { id: "r5", tipo: "D", desc: "Cloud", cat: "Assinaturas", valor: 24.99, dia: 10, conta: "c2", inicio: "2026-12", parcelas: 0, consumirLimite: false },
      ],
      metas: [], pag: [], orc: {},
    },
  };
  it("corta D0, nao leva fixa futura, mantem parcela cartao, fim parcelas", () => {
    const c = converterBackupMeuControle(b2);
    const ids = c.transacoes.map((t: any) => t.id);
    expect(ids).not.toContain("mc-lanc-pre");
    expect(ids).not.toContain("mc-lanc-sal");
    expect(ids).not.toContain("mc-lanc-fixaFut");
    expect(ids).not.toContain("mc-lanc-cursoAgo"); // antes da trava
    expect(ids).toContain("mc-lanc-nov");
    expect(ids).toContain("mc-lanc-parcFut");
    // Fatura aberta preservada mesmo com data futura; a de 23/01 cai
    // na fatura de fevereiro (futura) e continua fora.
    expect(ids).toContain("mc-lanc-fixaAberta");
    expect(ids).toContain("mc-lanc-fixaAbertaJan");
    expect(ids).toContain("mc-lanc-manualAberta");
    const iptu = c.contasAPagar.find((x: any) => x.name === "IPTU");
    expect(iptu).toMatchObject({ fim: "2026-11", gerar_a_partir_de: "2026-11" });
    const vivo = c.contasAPagar.find((x: any) => x.name === "Vivo");
    expect(vivo.consumir_limite).toBe(false);
    // Legados da primeira importacao: excluidos viram lista de remocao
    // deterministica; incluidos nunca entram nela.
    expect(c.removerTransacoesMc).toContain("mc-lanc-pre");
    expect(c.removerTransacoesMc).toContain("mc-lanc-sal");
    expect(c.removerTransacoesMc).toContain("mc-lanc-fixaFut");
    expect(c.removerTransacoesMc).not.toContain("mc-lanc-nov");
    expect(c.removerTransacoesMc).not.toContain("mc-lanc-parcFut");
    expect(c.removerTransacoesMc).not.toContain("mc-lanc-fixaAberta");
    expect(c.removerTransacoesMc).not.toContain("mc-lanc-fixaAbertaJan");
    expect(c.removerTransacoesMc).not.toContain("mc-lanc-manualAberta");
    expect(validarBackup(b2).removerTransacoesMc).toContain("mc-lanc-sal");
  });
});

describe("@regression restore backup 2026-12-23", () => {
  it("removerTransacoesMc nao e' secao desconhecida/ignorada", () => {
    const validado = validarBackup(backup);
    expect(validado.avisosValidacao.join(" ")).not.toMatch(/removerTransacoesMc/);
    // Arquivo ja convertido (formato interno) reenviado: a lista de
    // remocao sobrevive a validacao em vez de ser descartada.
    const convertido = converterBackupMeuControle(backup);
    convertido.removerTransacoesMc = ["mc-lanc-legado", "mc-lanc-legado", 42, ""];
    const revalidado = validarBackup(convertido);
    expect(revalidado.removerTransacoesMc).toEqual(["mc-lanc-legado"]);
    expect(revalidado.avisosValidacao.join(" ")).not.toMatch(/ignoradas/);
  });

  it("reconciliacao manda boolean[] via tx.array (postgres.js 42846)", () => {
    // Array JS de booleanos puro vira boolean escalar no postgres.js e
    // o cast ::boolean[] abortava o restore inteiro ("Erro interno",
    // nada gravado). Guarda de fonte: todo ::boolean[] da
    // reconciliacao tem que nascer de tx.array(...).
    const fonte = readFileSync(join(process.cwd(), "src", "lib", "backupRestoreDb.ts"), "utf8");
    const codigo = fonte.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
    const casts = [...codigo.matchAll(/::boolean\[\]/g)];
    expect(casts.length).toBeGreaterThan(0);
    expect(codigo).not.toMatch(/\$\{lote\.map\([^}]*\)\}::boolean\[\]/);
    expect([...codigo.matchAll(/tx\.array\(lote\.map/g)]).toHaveLength(casts.length);
  });

  it("reconciliacao nao apaga ocorrencia da fatura aberta (data futura)", () => {
    // O DELETE de futuros cortava por t.date > hoje e apagava a
    // ocorrencia ja gerada da fatura aberta (fixa de janeiro), zerando
    // a fatura na reimportacao. O corte e' competencia alem do mes
    // seguinte; importado alem da aberta sai por removerTransacoesMc.
    const fonte = readFileSync(join(process.cwd(), "src", "lib", "backupRestoreDb.ts"), "utf8");
    expect(fonte).toContain("coalesce(t.occurrence_month, substr(t.date,1,7)) > ${mesSeguinte}");
    expect(fonte).not.toContain("OR t.date > ${hoje}");
  });

  it("gerada duplicada sai antes do plano e geracao respeita competencia", () => {
    // Meli+ dez/28-11 paga + gerada 12/12 nao paga = despesas +9,90 e
    // sino vencida. A limpeza da gerada tem que rodar antes de
    // carregarEstado/planejar/inserir (depois, o update de
    // occurrence_month colidia com o unique e o restore caia em 409),
    // e a geracao nao pode criar ocorrencia cuja competencia ja
    // existe importada antecipada.
    const db = readFileSync(join(process.cwd(), "src", "lib", "backupRestoreDb.ts"), "utf8");
    const restaurar = db.slice(db.indexOf("export async function restaurarBackup"));
    expect(restaurar.indexOf("apagarGeradasDuplicadasMc(tx")).toBeGreaterThan(-1);
    expect(restaurar.indexOf("apagarGeradasDuplicadasMc(tx")).toBeLessThan(
      restaurar.indexOf("carregarEstado(tx")
    );
    const repo = readFileSync(join(process.cwd(), "src", "lib", "repo.ts"), "utf8");
    const gerar = repo.slice(
      repo.indexOf("export async function gerarContasFixasDoMes"),
      repo.indexOf("export type FiltroContas")
    );
    expect(gerar).toContain("NOT EXISTS");
    expect(gerar).toContain("t.fingerprint LIKE '%|' || ${month}");
  });
});
