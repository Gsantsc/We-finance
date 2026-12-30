import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Matriz cross-household (Versao 2.1.0, Fatia 1 - secao 4.2 do plano).
//
// Trava permanente do CI, em tres camadas:
//   1. COMPLETUDE: enumera src/app/api/**/route.ts e exige que toda
//      rota de dados tenha entrada na MATRIZ abaixo, esteja no matcher
//      do middleware e chame requireHousehold/requireSession. Rota
//      nova sem entrada quebra o CI.
//   2. RECURSO DA OUTRA CASA -> 404: sessao da Casa A tentando ler,
//      editar ou apagar recurso da Casa B recebe 404 (nunca 403 que
//      confirme existencia, nunca o dado). O repo e' mockado para
//      lancar o mesmo ApiError 404 que os asserts reais lancam
//      (assertAccountInHousehold etc. em src/lib/repo.ts); o que esta
//      camada prova e' que a rota propaga 404 e nao vaza nada.
//   3. ESCOPO: rotas de lista/resumo chamam o repo sempre com a casa
//      da sessao, mesmo quando o cliente manda id da outra casa em
//      filtro - o filtro nunca troca a casa.
//
// O isolamento de verdade (repo + banco) e' provado no gate
// scripts/verificar-rls.mjs e no roteiro E2E; aqui fica a trava de
// que nenhuma rota nasce fora da matriz.

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/pluggy", () => ({
  listItems: vi.fn(),
  listAccounts: vi.fn(),
  listTransactions: vi.fn(),
  mapAccountType: vi.fn(),
  normalizeBalance: vi.fn(),
}));
vi.mock("@/lib/repo", () => ({
  listAccounts: vi.fn(),
  createAccount: vi.fn(),
  updateAccount: vi.fn(),
  deleteAccount: vi.fn(),
  listEntities: vi.fn(),
  createEntity: vi.fn(),
  updateEntity: vi.fn(),
  deleteEntity: vi.fn(),
  listGoals: vi.fn(),
  createGoal: vi.fn(),
  updateGoal: vi.fn(),
  deleteGoal: vi.fn(),
  listAssets: vi.fn(),
  createAsset: vi.fn(),
  updateAsset: vi.fn(),
  deleteAsset: vi.fn(),
  listGoalContributions: vi.fn(),
  listGoalProgress: vi.fn(),
  createGoalContribution: vi.fn(),
  deleteGoalContribution: vi.fn(),
  listBudgets: vi.fn(),
  upsertBudget: vi.fn(),
  deleteBudget: vi.fn(),
  listRules: vi.fn(),
  createRule: vi.fn(),
  updateRule: vi.fn(),
  setRuleActive: vi.fn(),
  deleteRule: vi.fn(),
  acertoDoMes: vi.fn(),
  marcarAcertado: vi.fn(),
  removerSplit: vi.fn(),
  listPessoasDivisao: vi.fn(),
  createEstorno: vi.fn(),
  deleteEstorno: vi.fn(),
  getFaturasCartao: vi.fn(),
  listCartoes: vi.fn(),
  pagarFatura: vi.fn(),
  listTransactions: vi.fn(),
  createTransaction: vi.fn(),
  updateTransaction: vi.fn(),
  createInstallmentPurchase: vi.fn(),
  importTransactions: vi.fn(),
  verificarDuplicadosImportacao: vi.fn(),
  previewImportacao: vi.fn(),
  createTransfer: vi.fn(),
  updateTransfer: vi.fn(),
  deleteTransfer: vi.fn(),
  listTransfers: vi.fn(),
  createScheduledTransfer: vi.fn(),
  listScheduledTransfers: vi.fn(),
  cancelScheduledTransfer: vi.fn(),
  executarTransferenciasAgendadas: vi.fn(),
  listBills: vi.fn(),
  createBill: vi.fn(),
  updateBill: vi.fn(),
  deleteBill: vi.fn(),
  gerarContasFixasDoMes: vi.fn(),
  editarLancamento: vi.fn(),
  excluirLancamento: vi.fn(),
  contasAPagarDoMes: vi.fn(),
  marcarPagamento: vi.fn(),
  receitasFixasParaSino: vi.fn(),
  parcelasParaSino: vi.fn(),
  projecaoContasAPagar: vi.fn(),
  getHousehold: vi.fn(),
  listHouseholdMembers: vi.fn(),
  regenerateInviteCode: vi.fn(),
  // SEG-05: convite sob demanda + aprovacao do dono.
  gerarConviteDaCasa: vi.fn(),
  entradaPendenteDaCasa: vi.fn().mockResolvedValue(null),
  membroAprovadoNaCasa: vi.fn().mockResolvedValue(true),
  decidirEntradaPendente: vi.fn(),
  countHouseholdMembers: vi.fn(),
  updateHouseholdPixKey: vi.fn(),
  marcarSetup: vi.fn(),
  criarDivisoesPadrao: vi.fn().mockResolvedValue({ criadas: [], divisoes: [] }),
  estadoSetup: vi.fn().mockResolvedValue({ mostrar: false, passos: [] }),
  exportarDadosDaCasa: vi.fn(),
  excluirCasaEDados: vi.fn(),
  previewExclusaoCasa: vi.fn(),
  registrarBackupBaixado: vi.fn(),
  apagarCasaComTrava: vi.fn(),
  estadoCasaApagada: vi.fn(),
  restaurarCasa: vi.fn(),
  restaurarExclusao: vi.fn(),
  extratoParaExportacao: vi.fn(),
  dashboardMonth: vi.fn(),
  monthlySummary: vi.fn(),
  spendingByCategory: vi.fn(),
  listCategories: vi.fn(),
  upsertPluggyAccount: vi.fn(),
  upsertCategoryByName: vi.fn(),
  upsertPluggyTransaction: vi.fn(),
  detectarReparo: vi.fn(),
  listarConversoesReparo: vi.fn(),
  aplicarReparo: vi.fn(),
  recusarCandidatoReparo: vi.fn(),
  desfazerReparo: vi.fn(),
  ajustarSaldo: vi.fn(),
  salvarContatoPessoa: vi.fn(),
}));
vi.mock("@/lib/dashboardVisoes", () => ({ visoesDashboard: vi.fn().mockResolvedValue({}) }));
vi.mock("@/lib/cofrinhoRepo", () => ({
  estadoCofrinhos: vi.fn(),
  salvarConfigCofrinho: vi.fn(),
  sincronizarCofrinhos: vi.fn(),
}));
vi.mock("@/lib/backupRestoreDb", () => ({
  previaRestauracaoBackup: vi.fn(),
  restaurarBackup: vi.fn(),
}));

import { getServerSession } from "next-auth";
import { ApiError } from "@/lib/errors";
import * as repo from "@/lib/repo";
import { config } from "@/proxy";

import { GET as GET_CARTOES, POST as POST_CARTOES } from "@/app/api/cartoes/route";
import { GET as GET_CASA, POST as POST_CASA } from "@/app/api/casa/route";
import { GET as GET_CASA_DADOS, DELETE as DELETE_CASA_DADOS } from "@/app/api/casa/dados/route";
import { GET as GET_CASA_PREVIEW } from "@/app/api/casa/dados/preview/route";
import { GET as GET_CASA_RESTAURAR, POST as POST_CASA_RESTAURAR } from "@/app/api/casa/restaurar/route";
import { POST as POST_EXCLUSAO_RESTAURAR } from "@/app/api/exclusoes/[id]/restaurar/route";
import { GET as GET_CATEGORIAS } from "@/app/api/categorias/route";
import {
  GET as GET_CONTAS_PAGAR,
  POST as POST_CONTAS_PAGAR,
  DELETE as DELETE_CONTAS_PAGAR,
} from "@/app/api/contas-a-pagar/route";
import { POST as POST_GERAR } from "@/app/api/contas-a-pagar/gerar/route";
import {
  POST as POST_LANCAMENTO,
  DELETE as DELETE_LANCAMENTO,
} from "@/app/api/contas-a-pagar/lancamento/route";
import { GET as GET_LISTA, POST as POST_LISTA } from "@/app/api/contas-a-pagar/lista/route";
import { POST as POST_SINO_RECEITAS } from "@/app/api/sino/receitas/route";
import { GET as GET_SINO_PARCELAS } from "@/app/api/sino/parcelas/route";
import {
  GET as GET_CONTAS,
  POST as POST_CONTAS,
  DELETE as DELETE_CONTAS,
} from "@/app/api/contas/route";
import { POST as POST_AJUSTAR_SALDO } from "@/app/api/contas/ajustar-saldo/route";
import { GET as GET_DASHBOARD } from "@/app/api/dashboard/route";
import {
  GET as GET_DIVIDIR,
  POST as POST_DIVIDIR,
  DELETE as DELETE_DIVIDIR,
} from "@/app/api/dividir/route";
import {
  GET as GET_ENTIDADES,
  POST as POST_ENTIDADES,
  DELETE as DELETE_ENTIDADES,
} from "@/app/api/entidades/route";
import { POST as POST_ESTORNOS, DELETE as DELETE_ESTORNOS } from "@/app/api/estornos/route";
import { GET as GET_EXTRATO } from "@/app/api/extrato/exportar/route";
import { GET as GET_MEMBROS } from "@/app/api/membros/route";
import {
  GET as GET_APORTES,
  POST as POST_APORTES,
  DELETE as DELETE_APORTES,
} from "@/app/api/metas/aportes/route";
import {
  GET as GET_BENS,
  POST as POST_BENS,
  DELETE as DELETE_BENS,
} from "@/app/api/bens/route";
import {
  GET as GET_METAS,
  POST as POST_METAS,
  DELETE as DELETE_METAS,
} from "@/app/api/metas/route";
import {
  GET as GET_ORCAMENTOS,
  POST as POST_ORCAMENTOS,
  DELETE as DELETE_ORCAMENTOS,
} from "@/app/api/orcamentos/route";
import {
  GET as GET_REGRAS,
  POST as POST_REGRAS,
  PATCH as PATCH_REGRAS,
  DELETE as DELETE_REGRAS,
} from "@/app/api/regras/route";
import { GET as GET_RELATORIOS } from "@/app/api/relatorios/route";
import { GET as GET_VISOES } from "@/app/api/visoes/route";
import { visoesDashboard } from "@/lib/dashboardVisoes";
import { POST as POST_SYNC } from "@/app/api/sync/route";
import { POST as POST_IMPORTAR } from "@/app/api/transacoes/importar/route";
import { POST as POST_PREVIEW } from "@/app/api/transacoes/importar/preview/route";
import { GET as GET_TRANSACOES, POST as POST_TRANSACOES } from "@/app/api/transacoes/route";
import {
  GET as GET_TRANSFERENCIAS,
  POST as POST_TRANSFERENCIAS,
  PATCH as PATCH_TRANSFERENCIAS,
  DELETE as DELETE_TRANSFERENCIAS,
} from "@/app/api/transferencias/route";
import { GET as GET_REPARO, POST as POST_REPARO } from "@/app/api/reparo/route";
import { GET as GET_COFRINHO, POST as POST_COFRINHO } from "@/app/api/cofrinho/route";
import { POST as POST_DIVIDIR_CONTATO } from "@/app/api/dividir/contato/route";
import { POST as POST_BACKUP_PREVIEW } from "@/app/api/casa/backup/preview/route";
import { POST as POST_BACKUP_RESTAURAR } from "@/app/api/casa/backup/restaurar/route";
import * as cofrinhoRepo from "@/lib/cofrinhoRepo";
import * as backupRestoreDb from "@/lib/backupRestoreDb";

const CASA_A = "house-a";
const RECURSO_B = "recurso-da-casa-b";
const session = {
  user: { id: "user-a", email: "ana@exemplo.com", householdId: CASA_A, mustChangePassword: false },
};

// Rotas publicas por desenho (sem sessao): cada uma tem a propria
// trava (token de uso unico, rate limit, allowlist). Qualquer outra
// rota fora da MATRIZ quebra o teste de completude.
const ROTAS_PUBLICAS = [
  "auth/[...nextauth]",
  "auth/confirmar",
  "auth/esqueci-senha",
  "auth/redefinir-senha",
  "auth/reenviar-confirmacao",
  "auth/registrar",
  // Coletor de violacoes CSP: recebe relatorios do navegador sem sessao e
  // nao le nem escreve dado de casa (so registra a violacao).
  "csp-report",
  // Contador anonimo agregado: sem sessao, sem dado de casa.
  "contador",
];

// A matriz: rota de dados -> operacoes cobertas pelas sondas abaixo.
const MATRIZ: Record<string, string[]> = {
  "auth/trocar-senha": ["editar (sessao)"],
  cartoes: ["ler", "criar (pagar fatura)"],
  casa: ["ler", "editar (pix/setup/convite)"],
  "casa/dados": ["ler (exportar)", "apagar (a propria casa, com trava)"],
  "casa/dados/preview": ["ler (contagens do apagar)"],
  "casa/restaurar": ["ler (estado da graca)", "criar (restaurar a propria casa)"],
  "exclusoes/[id]/restaurar": ["criar (desfazer exclusao da propria casa)"],
  categorias: ["ler"],
  "contas-a-pagar": ["ler", "criar", "editar", "apagar"],
  "contas-a-pagar/gerar": ["criar (materializar fixas)"],
  "contas-a-pagar/lancamento": ["editar", "apagar"],
  "contas-a-pagar/lista": ["ler", "editar (marcar pago)"],
  contas: ["ler", "criar", "editar", "apagar"],
  "contas/ajustar-saldo": ["criar (ajuste de saldo da propria casa)"],
  dashboard: ["ler"],
  dividir: ["ler", "editar (acerto)", "apagar"],
  entidades: ["ler", "criar", "editar", "apagar"],
  estornos: ["criar", "apagar"],
  "extrato/exportar": ["ler (json/pdf/csv)"],
  membros: ["ler"],
  metas: ["ler", "criar", "editar", "apagar"],
  bens: ["ler", "criar", "editar", "apagar"],
  "metas/aportes": ["ler", "criar", "apagar"],
  orcamentos: ["ler", "criar/editar (upsert)", "apagar"],
  regras: ["ler", "criar", "editar", "apagar"],
  relatorios: ["ler"],
  visoes: ["ler (dashboard, casa da sessao)"],
  "sino/receitas": ["ler (receitas fixas a receber da propria casa)"],
  "sino/parcelas": ["ler (parcelas nao pagas da propria casa)"],
  sync: ["criar (sync Pluggy, allowlist)"],
  transacoes: ["ler", "criar", "editar"],
  "transacoes/importar": ["criar"],
  "transacoes/importar/preview": ["ler (previa)"],
  transferencias: ["ler", "criar", "editar", "apagar"],
  reparo: ["ler", "criar (aplicar/recusar)", "editar (desfazer)"],
  cofrinho: ["ler (sincroniza)", "editar (config da propria casa)"],
  "dividir/contato": ["criar/editar (telefone e Pix da pessoa)"],
  "casa/backup/preview": ["ler (previa da restauracao)"],
  "casa/backup/restaurar": ["criar (restaurar na propria casa, com confirmacao)"],
};

function rotasDoDisco(): string[] {
  const base = join(process.cwd(), "src", "app", "api");
  const encontradas: string[] = [];
  const andar = (dir: string, prefixo: string) => {
    for (const entrada of readdirSync(dir, { withFileTypes: true })) {
      if (entrada.isDirectory()) {
        andar(join(dir, entrada.name), prefixo ? `${prefixo}/${entrada.name}` : entrada.name);
      } else if (entrada.name === "route.ts") {
        encontradas.push(prefixo);
      }
    }
  };
  andar(base, "");
  return encontradas.sort();
}

function req(metodo: string, caminho: string, body?: unknown) {
  return new NextRequest(`http://localhost/api/${caminho}`, {
    method: metodo,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function naoEncontrado() {
  return new ApiError("Recurso não encontrado", 404);
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.PLUGGY_SYNC_EMAILS;
  vi.mocked(getServerSession).mockResolvedValue(session as any);
  // Respostas genericas de sucesso; as sondas de 404 trocam a funcao
  // alvo por mockRejectedValue(404), como o repo real faz.
  for (const fn of Object.values(repo)) {
    if (typeof fn === "function") vi.mocked(fn as any).mockResolvedValue({} as any);
  }
  vi.mocked(repo.getHousehold).mockResolvedValue({
    id: CASA_A,
    name: "Casa A",
    inviteCode: "CODIGO-A",
    pixKey: null,
  } as any);
  vi.mocked(repo.listHouseholdMembers).mockResolvedValue([] as any);
  vi.mocked(repo.acertoDoMes).mockResolvedValue({ pessoas: [] } as any);
  vi.mocked(repo.listPessoasDivisao).mockResolvedValue([] as any);
  vi.mocked(repo.gerarContasFixasDoMes).mockResolvedValue({ criadas: 0, semConta: [] } as any);
  vi.mocked(repo.contasAPagarDoMes).mockResolvedValue({} as any);
  vi.mocked(repo.projecaoContasAPagar).mockResolvedValue([] as any);
  vi.mocked(repo.listTransfers).mockResolvedValue([] as any);
  vi.mocked(repo.listScheduledTransfers).mockResolvedValue([] as any);
  vi.mocked(repo.executarTransferenciasAgendadas).mockResolvedValue(undefined as any);
  vi.mocked(repo.countHouseholdMembers).mockResolvedValue(1 as any);
  vi.mocked(repo.regenerateInviteCode).mockResolvedValue("NOVO-CODIGO" as any);
  vi.mocked(repo.gerarConviteDaCasa).mockResolvedValue("NOVO-CODIGO" as any);
  vi.mocked(repo.updateHouseholdPixKey).mockResolvedValue({ pixKey: null } as any);
  vi.mocked(repo.extratoParaExportacao).mockResolvedValue({
    itensCents: [],
    totaisCents: {},
    fatura: null,
    escopoRotulo: "Geral",
    itens: [],
    totais: {},
  } as any);
  vi.mocked(repo.exportarDadosDaCasa).mockResolvedValue({ casa: CASA_A } as any);
  vi.mocked(repo.excluirCasaEDados).mockResolvedValue({} as any);
});

describe("@security matriz cross-household: completude", () => {
  it("toda rota de dados tem entrada na matriz (rota nova sem matriz quebra o CI)", () => {
    const doDisco = rotasDoDisco().filter((r) => !ROTAS_PUBLICAS.includes(r));
    expect(doDisco).toEqual(Object.keys(MATRIZ).sort());
  });

  it("toda rota de dados esta no matcher do middleware", () => {
    for (const rota of Object.keys(MATRIZ)) {
      const primeiroSegmento = rota.split("/")[0];
      // /api/auth/* fica fora do matcher por desenho: o middleware do
      // next-auth barraria o proprio login. A protecao dessas rotas e'
      // o requireSession no handler (conferido no teste seguinte) e a
      // tela /trocar-senha, que esta no matcher.
      if (primeiroSegmento === "auth") continue;
      expect(
        config.matcher,
        `rota /api/${rota} fora do matcher (segmento ${primeiroSegmento})`
      ).toContain(`/api/${primeiroSegmento}/:path*`);
    }
    expect(config.matcher).toContain("/trocar-senha/:path*");
  });

  it("toda rota de dados exige sessao/casa no handler", () => {
    for (const rota of Object.keys(MATRIZ)) {
      const conteudo = readFileSync(
        join(process.cwd(), "src", "app", "api", ...rota.split("/"), "route.ts"),
        "utf8"
      );
      expect(
        conteudo.includes("requireHousehold") || conteudo.includes("requireSession"),
        `rota /api/${rota} sem requireHousehold/requireSession`
      ).toBe(true);
    }
  });
});

describe("@security matriz cross-household: recurso da outra casa -> 404", () => {
  const apagadores: Array<[string, (r: NextRequest) => Promise<Response>, () => void]> = [
    ["DELETE /api/contas", DELETE_CONTAS, () => vi.mocked(repo.deleteAccount).mockRejectedValue(naoEncontrado())],
    ["DELETE /api/entidades", DELETE_ENTIDADES, () => vi.mocked(repo.deleteEntity).mockRejectedValue(naoEncontrado())],
    ["DELETE /api/metas", DELETE_METAS, () => vi.mocked(repo.deleteGoal).mockRejectedValue(naoEncontrado())],
    ["DELETE /api/bens", DELETE_BENS, () => vi.mocked(repo.deleteAsset).mockRejectedValue(naoEncontrado())],
    ["DELETE /api/metas/aportes", DELETE_APORTES, () => vi.mocked(repo.deleteGoalContribution).mockRejectedValue(naoEncontrado())],
    ["DELETE /api/orcamentos", DELETE_ORCAMENTOS, () => vi.mocked(repo.deleteBudget).mockRejectedValue(naoEncontrado())],
    ["DELETE /api/regras", DELETE_REGRAS, () => vi.mocked(repo.deleteRule).mockRejectedValue(naoEncontrado())],
    ["DELETE /api/dividir", DELETE_DIVIDIR, () => vi.mocked(repo.removerSplit).mockRejectedValue(naoEncontrado())],
    ["DELETE /api/estornos", DELETE_ESTORNOS, () => vi.mocked(repo.deleteEstorno).mockRejectedValue(naoEncontrado())],
    ["DELETE /api/contas-a-pagar", DELETE_CONTAS_PAGAR, () => vi.mocked(repo.deleteBill).mockRejectedValue(naoEncontrado())],
    ["DELETE /api/contas-a-pagar/lancamento", DELETE_LANCAMENTO, () => vi.mocked(repo.excluirLancamento).mockRejectedValue(naoEncontrado())],
  ];

  for (const [nome, handler, preparar] of apagadores) {
    it(`${nome}?id=<casa B> -> 404`, async () => {
      preparar();
      const caminho = nome.replace("DELETE /api/", "");
      const res = await handler(req("DELETE", `${caminho}?id=${RECURSO_B}`));
      expect(res.status).toBe(404);
      const corpo = await res.json();
      expect(corpo.code).toBe("NAO_ENCONTRADO");
    });
  }

  it("DELETE /api/transferencias?groupId=<casa B> -> 404", async () => {
    vi.mocked(repo.deleteTransfer).mockRejectedValue(naoEncontrado());
    const res = await DELETE_TRANSFERENCIAS(req("DELETE", `transferencias?groupId=${RECURSO_B}`));
    expect(res.status).toBe(404);
  });

  it("DELETE /api/transferencias?programadaId=<casa B> -> 404", async () => {
    vi.mocked(repo.cancelScheduledTransfer).mockRejectedValue(naoEncontrado());
    const res = await DELETE_TRANSFERENCIAS(
      req("DELETE", `transferencias?programadaId=${RECURSO_B}`)
    );
    expect(res.status).toBe(404);
  });

  it("GET /api/reparo le so a casa da sessao", async () => {
    vi.mocked(repo.detectarReparo).mockResolvedValue({ candidatos: [] });
    vi.mocked(repo.listarConversoesReparo).mockResolvedValue([]);
    const res = await GET_REPARO();
    expect(res.status).toBe(200);
    expect(repo.detectarReparo).toHaveBeenCalledWith(CASA_A);
    expect(repo.listarConversoesReparo).toHaveBeenCalledWith(CASA_A);
  });

  it("POST /api/reparo aplicar em lancamento da casa B -> 404", async () => {
    vi.mocked(repo.aplicarReparo).mockRejectedValue(naoEncontrado());
    const res = await POST_REPARO(
      req("POST", "reparo", {
        acao: "aplicar", tipo: "transferencia", chave: "transf:x:y",
        saidaId: RECURSO_B, entradaId: RECURSO_B,
      })
    );
    expect(res.status).toBe(404);
    expect(repo.aplicarReparo).toHaveBeenCalledWith(CASA_A, expect.anything(), "user-a");
  });

  it("POST /api/reparo desfazer conversao da casa B -> 404", async () => {
    vi.mocked(repo.desfazerReparo).mockRejectedValue(naoEncontrado());
    const res = await POST_REPARO(
      req("POST", "reparo", { acao: "desfazer", conversaoId: RECURSO_B })
    );
    expect(res.status).toBe(404);
    expect(repo.desfazerReparo).toHaveBeenCalledWith(CASA_A, RECURSO_B);
  });

  const editores: Array<[string, () => Promise<Response>, () => void]> = [
    [
      "POST /api/contas (editar conta da casa B)",
      () => POST_CONTAS(req("POST", "contas", { id: RECURSO_B, name: "Invadida" })),
      () => vi.mocked(repo.updateAccount).mockRejectedValue(naoEncontrado()),
    ],
    [
      "POST /api/contas/ajustar-saldo (ajustar conta da casa B)",
      () => POST_AJUSTAR_SALDO(req("POST", "contas/ajustar-saldo", { accountId: RECURSO_B, novoSaldo: 1 })),
      () => vi.mocked(repo.ajustarSaldo).mockRejectedValue(naoEncontrado()),
    ],
    [
      "POST /api/entidades (editar divisao da casa B)",
      () => POST_ENTIDADES(req("POST", "entidades", { id: RECURSO_B, name: "Invadida" })),
      () => vi.mocked(repo.updateEntity).mockRejectedValue(naoEncontrado()),
    ],
    [
      "POST /api/metas (editar meta da casa B)",
      () => POST_METAS(req("POST", "metas", { id: RECURSO_B, name: "Invadida" })),
      () => vi.mocked(repo.updateGoal).mockRejectedValue(naoEncontrado()),
    ],
    [
      "POST /api/bens (editar bem da casa B)",
      () => POST_BENS(req("POST", "bens", { id: RECURSO_B, name: "Invadido" })),
      () => vi.mocked(repo.updateAsset).mockRejectedValue(naoEncontrado()),
    ],
    [
      "POST /api/regras (editar regra da casa B)",
      () => POST_REGRAS(req("POST", "regras", { id: RECURSO_B, pattern: "x" })),
      () => vi.mocked(repo.updateRule).mockRejectedValue(naoEncontrado()),
    ],
    [
      "PATCH /api/regras (ligar regra da casa B)",
      () => PATCH_REGRAS(req("PATCH", "regras", { id: RECURSO_B, active: false })),
      () => vi.mocked(repo.setRuleActive).mockRejectedValue(naoEncontrado()),
    ],
    [
      "POST /api/transacoes (editar lancamento da casa B)",
      () => POST_TRANSACOES(req("POST", "transacoes", { id: RECURSO_B, amount: 1 })),
      () => vi.mocked(repo.updateTransaction).mockRejectedValue(naoEncontrado()),
    ],
    [
      "POST /api/contas-a-pagar (editar conta fixa da casa B)",
      () => POST_CONTAS_PAGAR(req("POST", "contas-a-pagar", { id: RECURSO_B, name: "Invadida" })),
      () => vi.mocked(repo.updateBill).mockRejectedValue(naoEncontrado()),
    ],
    [
      "POST /api/contas-a-pagar/lancamento (editar parcela da casa B)",
      () => POST_LANCAMENTO(req("POST", "contas-a-pagar/lancamento", { id: RECURSO_B, amount: 1 })),
      () => vi.mocked(repo.editarLancamento).mockRejectedValue(naoEncontrado()),
    ],
    [
      "POST /api/contas-a-pagar/lista (marcar pago lancamento da casa B)",
      () => POST_LISTA(req("POST", "contas-a-pagar/lista", { id: RECURSO_B, pago: true })),
      () => vi.mocked(repo.marcarPagamento).mockRejectedValue(naoEncontrado()),
    ],
    [
      "PATCH /api/transferencias (editar transferencia da casa B)",
      () => PATCH_TRANSFERENCIAS(req("PATCH", "transferencias", { groupId: RECURSO_B, amount: 1 })),
      () => vi.mocked(repo.updateTransfer).mockRejectedValue(naoEncontrado()),
    ],
    [
      "POST /api/dividir (marcar acerto de item da casa B)",
      () => POST_DIVIDIR(req("POST", "dividir", { ids: [RECURSO_B], acertado: true })),
      () => vi.mocked(repo.marcarAcertado).mockRejectedValue(naoEncontrado()),
    ],
  ];

  for (const [nome, sonda, preparar] of editores) {
    it(`${nome} -> 404`, async () => {
      preparar();
      const res = await sonda();
      expect(res.status).toBe(404);
    });
  }

  const criadores: Array<[string, () => Promise<Response>, () => void]> = [
    [
      "POST /api/transacoes (lancar na conta da casa B)",
      () =>
        POST_TRANSACOES(
          req("POST", "transacoes", {
            accountId: RECURSO_B,
            description: "Invasao",
            amount: 10,
            date: "2026-12-18",
          })
        ),
      () => vi.mocked(repo.createTransaction).mockRejectedValue(naoEncontrado()),
    ],
    [
      "POST /api/estornos (estornar compra da casa B)",
      () =>
        POST_ESTORNOS(
          req("POST", "estornos", { transactionId: RECURSO_B, amount: 10, date: "2026-12-18" })
        ),
      () => vi.mocked(repo.createEstorno).mockRejectedValue(naoEncontrado()),
    ],
    [
      "POST /api/cartoes (pagar fatura do cartao da casa B)",
      () =>
        POST_CARTOES(
          req("POST", "cartoes", {
            accountId: RECURSO_B,
            fromAccountId: "conta-a",
            faturaMonth: "2026-12",
            amount: 10,
            date: "2026-12-18",
          })
        ),
      () => vi.mocked(repo.pagarFatura).mockRejectedValue(naoEncontrado()),
    ],
    [
      "POST /api/metas/aportes (aportar na meta da casa B)",
      () =>
        POST_APORTES(
          req("POST", "metas/aportes", { goalId: RECURSO_B, amount: 10, date: "2026-12-18" })
        ),
      () => vi.mocked(repo.createGoalContribution).mockRejectedValue(naoEncontrado()),
    ],
    [
      "POST /api/orcamentos (orcamento na divisao da casa B)",
      () =>
        POST_ORCAMENTOS(
          req("POST", "orcamentos", {
            entityId: RECURSO_B,
            categoryId: "cat-1",
            month: 12,
            year: 2026,
            amount: 100,
          })
        ),
      () => vi.mocked(repo.upsertBudget).mockRejectedValue(naoEncontrado()),
    ],
    [
      "POST /api/transferencias (transferir da conta da casa B)",
      () =>
        POST_TRANSFERENCIAS(
          req("POST", "transferencias", {
            fromAccountId: RECURSO_B,
            toAccountId: "conta-a",
            amount: 10,
            date: "2026-12-18",
          })
        ),
      () => vi.mocked(repo.createTransfer).mockRejectedValue(naoEncontrado()),
    ],
    [
      "POST /api/transacoes/importar (importar na conta da casa B)",
      () =>
        POST_IMPORTAR(
          req("POST", "transacoes/importar", {
            accountId: RECURSO_B,
            rows: [{ date: "2026-12-18", description: "Invasao", amount: 10 }],
          })
        ),
      () => vi.mocked(repo.importTransactions).mockRejectedValue(naoEncontrado()),
    ],
    [
      "POST /api/transacoes/importar/preview (previa na conta da casa B)",
      () =>
        POST_PREVIEW(
          req("POST", "transacoes/importar/preview", {
            accountId: RECURSO_B,
            rows: [{ date: "2026-12-18", description: "Invasao", amount: 10 }],
          })
        ),
      () => vi.mocked(repo.previewImportacao).mockRejectedValue(naoEncontrado()),
    ],
  ];

  for (const [nome, sonda, preparar] of criadores) {
    it(`${nome} -> 404`, async () => {
      preparar();
      const res = await sonda();
      expect(res.status).toBe(404);
    });
  }

  it("GET /api/cartoes?accountId=<casa B> -> 404", async () => {
    vi.mocked(repo.getFaturasCartao).mockRejectedValue(naoEncontrado());
    const res = await GET_CARTOES(req("GET", `cartoes?accountId=${RECURSO_B}`));
    expect(res.status).toBe(404);
  });

  it("GET /api/metas/aportes?goalId=<casa B> -> 404", async () => {
    vi.mocked(repo.listGoalContributions).mockRejectedValue(naoEncontrado());
    const res = await GET_APORTES(req("GET", `metas/aportes?goalId=${RECURSO_B}`));
    expect(res.status).toBe(404);
  });

  it("GET /api/extrato/exportar?escopo=conta&contaId=<casa B> -> 404", async () => {
    vi.mocked(repo.extratoParaExportacao).mockRejectedValue(naoEncontrado());
    const res = await GET_EXTRATO(
      req("GET", `extrato/exportar?escopo=conta&contaId=${RECURSO_B}&formato=json`)
    );
    expect(res.status).toBe(404);
  });
});

describe("@security matriz cross-household: escopo sempre e' a casa da sessao", () => {
  it("GET /api/contas lista so a casa da sessao", async () => {
    const res = await GET_CONTAS();
    expect(res.status).toBe(200);
    expect(repo.listAccounts).toHaveBeenCalledWith(CASA_A);
  });

  it("GET /api/transacoes?accountId=<casa B> continua escopado na casa da sessao", async () => {
    vi.mocked(repo.listTransactions).mockResolvedValue([] as any);
    const res = await GET_TRANSACOES(req("GET", `transacoes?accountId=${RECURSO_B}`));
    expect(res.status).toBe(200);
    expect(repo.listTransactions).toHaveBeenCalledWith(
      CASA_A,
      expect.objectContaining({ accountId: RECURSO_B })
    );
  });

  it("GET /api/dashboard, /api/relatorios e /api/membros usam a casa da sessao", async () => {
    expect((await GET_DASHBOARD(req("GET", "dashboard?mes=2026-12"))).status).toBe(200);
    expect(repo.dashboardMonth).toHaveBeenCalledWith(CASA_A, "2026-12", "user-a");
    expect((await GET_RELATORIOS(req("GET", `relatorios?entityId=${RECURSO_B}`))).status).toBe(200);
    expect(repo.monthlySummary).toHaveBeenCalledWith(CASA_A, expect.anything(), RECURSO_B);
    expect((await GET_MEMBROS()).status).toBe(200);
    expect(repo.listHouseholdMembers).toHaveBeenCalledWith(CASA_A);
    expect((await GET_VISOES(req("GET", "visoes?mes=2026-12&meses=6"))).status).toBe(200);
    expect(visoesDashboard).toHaveBeenCalledWith(CASA_A, "2026-12", 6);
  });

  it("GET /api/casa e POST /api/casa (setup/pix) so mexem na casa da sessao", async () => {
    expect((await GET_CASA()).status).toBe(200);
    expect(repo.getHousehold).toHaveBeenCalledWith(CASA_A);
    const res = await POST_CASA(req("POST", "casa", { acao: "setup-concluir" }));
    expect(res.status).toBe(200);
    expect(repo.marcarSetup).toHaveBeenCalledWith(CASA_A, "concluir", "user-a");
    const resDiv = await POST_CASA(req("POST", "casa", { acao: "criar-divisoes-padrao" }));
    expect(resDiv.status).toBe(200);
    expect(repo.criarDivisoesPadrao).toHaveBeenCalledWith(CASA_A, "user-a");
  });

  it("GET /api/casa/dados exporta so a casa da sessao e registra o backup; DELETE idem", async () => {
    const res = await GET_CASA_DADOS();
    expect(res.status).toBe(200);
    expect(repo.exportarDadosDaCasa).toHaveBeenCalledWith(CASA_A);
    expect(repo.registrarBackupBaixado).toHaveBeenCalledWith(CASA_A);
    const del = await DELETE_CASA_DADOS(
      req("DELETE", "casa/dados", { nomeCasa: "Casa A", senha: "segredo" })
    );
    expect(del.status).toBe(200);
    expect(repo.apagarCasaComTrava).toHaveBeenCalledWith(CASA_A, "user-a", {
      nomeCasa: "Casa A",
      senha: "segredo",
    });
    // O contrato antigo (?confirmacao=APAGAR) nao existe mais.
    const antigo = await DELETE_CASA_DADOS(req("DELETE", "casa/dados?confirmacao=APAGAR"));
    expect(antigo.status).toBe(400);
  });

  it("GET /api/casa/dados/preview conta so a casa da sessao", async () => {
    const res = await GET_CASA_PREVIEW();
    expect(res.status).toBe(200);
    expect(repo.previewExclusaoCasa).toHaveBeenCalledWith(CASA_A, "user-a");
  });

  it("casa/restaurar resolve pelo usuario da sessao (casa apagada nao tem householdId)", async () => {
    vi.mocked(repo.estadoCasaApagada).mockResolvedValue({ apagada: false } as any);
    const res = await GET_CASA_RESTAURAR();
    expect(res.status).toBe(200);
    expect(repo.estadoCasaApagada).toHaveBeenCalledWith("user-a");
    const post = await POST_CASA_RESTAURAR(req("POST", "casa/restaurar", { senha: "segredo" }));
    expect(post.status).toBe(200);
    expect(repo.restaurarCasa).toHaveBeenCalledWith("user-a", "segredo");
  });

  it("POST /api/exclusoes/:id/restaurar de outra casa -> 404", async () => {
    vi.mocked(repo.restaurarExclusao).mockRejectedValue(naoEncontrado());
    const res = await POST_EXCLUSAO_RESTAURAR(req("POST", `exclusoes/${RECURSO_B}/restaurar`, {}), {
      params: Promise.resolve({ id: RECURSO_B }),
    });
    expect(res.status).toBe(404);
    expect(repo.restaurarExclusao).toHaveBeenCalledWith(CASA_A, RECURSO_B);
  });

  it("GET /api/categorias exige sessao com casa (categorias sao globais)", async () => {
    vi.mocked(repo.listCategories).mockResolvedValue([] as any);
    const res = await GET_CATEGORIAS();
    expect(res.status).toBe(200);
  });

  it("listas de entidades/metas/orcamentos/regras/dividir/contas-a-pagar/transferencias escopadas", async () => {
    expect((await GET_ENTIDADES()).status).toBe(200);
    expect(repo.listEntities).toHaveBeenCalledWith(CASA_A);
    expect((await GET_METAS()).status).toBe(200);
    expect(repo.listGoals).toHaveBeenCalledWith(CASA_A);
    expect((await GET_BENS()).status).toBe(200);
    expect(repo.listAssets).toHaveBeenCalledWith(CASA_A);
    expect((await GET_ORCAMENTOS(req("GET", "orcamentos?month=12&year=2026"))).status).toBe(200);
    expect(repo.listBudgets).toHaveBeenCalledWith(CASA_A, 12, 2026);
    expect((await GET_REGRAS()).status).toBe(200);
    expect(repo.listRules).toHaveBeenCalledWith(CASA_A);
    expect((await GET_DIVIDIR(req("GET", "dividir?mes=2026-12"))).status).toBe(200);
    expect(repo.acertoDoMes).toHaveBeenCalledWith(CASA_A, "2026-12");
    expect((await GET_CONTAS_PAGAR()).status).toBe(200);
    expect(repo.listBills).toHaveBeenCalledWith(CASA_A);
    expect((await GET_LISTA(req("GET", "contas-a-pagar/lista?mes=2026-12"))).status).toBe(200);
    expect(repo.contasAPagarDoMes).toHaveBeenCalledWith(CASA_A, "2026-12", expect.anything());
    expect((await POST_GERAR(req("POST", "contas-a-pagar/gerar?mes=2026-12"))).status).toBe(200);
    expect(repo.gerarContasFixasDoMes).toHaveBeenCalledWith(CASA_A, "2026-12");
    expect((await POST_SINO_RECEITAS()).status).toBe(200);
    expect(repo.receitasFixasParaSino).toHaveBeenCalledWith(CASA_A);
    expect((await GET_SINO_PARCELAS()).status).toBe(200);
    expect(repo.parcelasParaSino).toHaveBeenCalledWith(CASA_A);
    expect((await GET_TRANSFERENCIAS(req("GET", "transferencias?mes=2026-12"))).status).toBe(200);
    expect(repo.listTransfers).toHaveBeenCalledWith(CASA_A, expect.anything());
  });

  it("cofrinho, contato da divisao e backup so mexem na casa da sessao", async () => {
    vi.mocked(cofrinhoRepo.estadoCofrinhos).mockResolvedValue({ contas: [] } as any);
    vi.mocked(cofrinhoRepo.salvarConfigCofrinho).mockResolvedValue({} as any);
    vi.mocked(backupRestoreDb.previaRestauracaoBackup).mockResolvedValue({} as any);
    vi.mocked(backupRestoreDb.restaurarBackup).mockResolvedValue({} as any);
    expect((await GET_COFRINHO()).status).toBe(200);
    expect(cofrinhoRepo.estadoCofrinhos).toHaveBeenCalledWith(CASA_A, "user-a");
    const cfg = await POST_COFRINHO(
      req("POST", "cofrinho", { accountId: RECURSO_B, pctCdi: 130 })
    );
    expect(cfg.status).toBe(200);
    expect(cofrinhoRepo.salvarConfigCofrinho).toHaveBeenCalledWith(
      CASA_A,
      "user-a",
      expect.objectContaining({ accountId: RECURSO_B })
    );
    const contato = await POST_DIVIDIR_CONTATO(
      req("POST", "dividir/contato", { nome: "Ana Exemplo", telefone: "11 99999-0000" })
    );
    expect(contato.status).toBe(200);
    expect(repo.salvarContatoPessoa).toHaveBeenCalledWith(
      CASA_A,
      expect.objectContaining({ nome: "Ana Exemplo" })
    );
    const backup = {
      formato: "we-finance/v1",
      entidades: [
        { id: "e1", household_id: "casa-b", name: "Casa", type: "CASA", created_at: "2026-12-01T00:00:00.000Z" },
      ],
    };
    const previa = await POST_BACKUP_PREVIEW(req("POST", "casa/backup/preview", { backup }));
    expect(previa.status).toBe(200);
    expect(backupRestoreDb.previaRestauracaoBackup).toHaveBeenCalledWith(
      CASA_A,
      "user-a",
      expect.anything()
    );
    // Sem confirmar: true nada restaura.
    const semConfirmar = await POST_BACKUP_RESTAURAR(
      req("POST", "casa/backup/restaurar", { backup })
    );
    expect(semConfirmar.status).toBe(400);
    expect(backupRestoreDb.restaurarBackup).not.toHaveBeenCalled();
    const restaurado = await POST_BACKUP_RESTAURAR(
      req("POST", "casa/backup/restaurar", { backup, confirmar: true })
    );
    expect(restaurado.status).toBe(200);
    expect(backupRestoreDb.restaurarBackup).toHaveBeenCalledWith(
      CASA_A,
      "user-a",
      expect.anything()
    );
  });

  it("POST /api/sync sem e-mail na allowlist -> 403 (credenciais Pluggy sao globais)", async () => {
    const res = await POST_SYNC();
    expect(res.status).toBe(403);
    expect(repo.upsertPluggyAccount).not.toHaveBeenCalled();
  });
});

describe("@security matriz cross-household: sem sessao nao entra", () => {
  it("401 nas rotas de dados sem sessao (inclusive cartoes e estornos)", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);
    expect((await GET_CONTAS()).status).toBe(401);
    expect((await GET_CARTOES(req("GET", "cartoes"))).status).toBe(401);
    expect((await DELETE_ESTORNOS(req("DELETE", `estornos?id=${RECURSO_B}`))).status).toBe(401);
    expect((await GET_DASHBOARD(req("GET", "dashboard"))).status).toBe(401);
    expect(repo.listAccounts).not.toHaveBeenCalled();
  });
});
