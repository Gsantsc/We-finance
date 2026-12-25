import { beforeEach, describe, expect, it, vi } from "vitest";

// Rota de exportacao do extrato (1.4.0). O repo e' mockado - aqui se
// testa o contrato da rota: auth, validacao dos parametros, repasse
// dos filtros e o formato da resposta (json/pdf/csv). As regras de
// filtro/total moram em tests/unit/extrato.test.ts.
const repo = vi.hoisted(() => ({
  extratoParaExportacao: vi.fn(),
  getHousehold: vi.fn(),
}));

vi.mock("@/lib/repo", () => repo);

const sessao = vi.hoisted(() => ({ atual: null as any }));
vi.mock("next-auth", () => ({
  getServerSession: async () => sessao.atual,
}));

import { GET } from "@/app/api/extrato/exportar/route";
import { ApiError } from "@/lib/errors";

function req(url: string) {
  return new Request(url) as any;
}

const logado = { user: { id: "u1", householdId: "casa1", mustChangePassword: false } };

const item = {
  id: "1",
  data: "2026-12-10",
  descricao: "Mercado",
  tipo: "gasto",
  natureza: "avulso",
  status: "pago",
  valorCents: 30000,
  contaId: "conta1",
  contaNome: "Banco",
  contaTipo: "CORRENTE",
  divisaoId: null,
  divisaoNome: null,
  categoriaId: null,
  categoriaNome: "Alimentação",
};

beforeEach(() => {
  vi.clearAllMocks();
  sessao.atual = logado;
  repo.extratoParaExportacao.mockResolvedValue({
    escopoRotulo: "Geral do período",
    fatura: null,
    itens: [{ ...item, valor: 300 }],
    totais: {
      receitas: 0,
      gastos: 300,
      gastosLiquidos: 300,
      estornos: 0,
      transferencias: 0,
      saldoPeriodo: -300,
      quantidade: 1,
    },
    itensCents: [item],
    totaisCents: {
      receitasCents: 0,
      gastosCents: 30000,
      gastosLiquidosCents: 30000,
      estornosCents: 0,
      transferenciasCents: 0,
      saldoPeriodoCents: -30000,
      quantidade: 1,
    },
  });
  repo.getHousehold.mockResolvedValue({ id: "casa1", name: "Casa Teste" });
});

describe("GET /api/extrato/exportar", () => {
  it("sem sessao responde 401 e nao chama o repo", async () => {
    sessao.atual = null;
    const res = await GET(req("http://x/api/extrato/exportar"));
    expect(res.status).toBe(401);
    expect(repo.extratoParaExportacao).not.toHaveBeenCalled();
  });

  it("json devolve a previa com escopo, itens e totais", async () => {
    const res = await GET(req("http://x/api/extrato/exportar?formato=json&atalho=este-mes"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.escopoRotulo).toBe("Geral do período");
    expect(body.itens).toHaveLength(1);
    expect(body.totais.quantidade).toBe(1);
    const [casa, filtros] = repo.extratoParaExportacao.mock.calls[0];
    expect(casa).toBe("casa1");
    expect(filtros.escopo).toBe("geral");
    expect(filtros.de).toMatch(/^\d{4}-\d{2}-01$/);
  });

  it("pdf responde inline p/ abrir/compartilhar no celular, com tamanho e sem cache", async () => {
    const res = await GET(req("http://x/api/extrato/exportar?formato=pdf&moeda=USD&idioma=en-US"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toContain("inline");
    expect(res.headers.get("content-disposition")).toContain(".pdf");
    expect(res.headers.get("cache-control")).toContain("no-store");
    const buf = Buffer.from(await res.arrayBuffer());
    expect(Number(res.headers.get("content-length"))).toBe(buf.length);
    expect(buf.toString("latin1").startsWith("%PDF-1.7")).toBe(true);
    expect(buf.toString("latin1")).toContain("/FontFile2");
  });

  it("csv responde text/csv com os totais", async () => {
    const res = await GET(req("http://x/api/extrato/exportar?formato=csv"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    const texto = await res.text();
    expect(texto).toContain("Mercado");
    expect(texto).toContain("-300,00");
  });

  it("repassa escopo fatura com conta e mes", async () => {
    await GET(
      req("http://x/api/extrato/exportar?escopo=fatura&contaId=cartao1&mesFatura=2026-12")
    );
    const [, filtros] = repo.extratoParaExportacao.mock.calls[0];
    expect(filtros).toMatchObject({ escopo: "fatura", contaId: "cartao1", mesFatura: "2026-12" });
  });

  it("parametro invalido responde 400 sem chamar o repo", async () => {
    for (const url of [
      "http://x/api/extrato/exportar?formato=xml",
      "http://x/api/extrato/exportar?escopo=banana",
      "http://x/api/extrato/exportar?tipo=banana",
      "http://x/api/extrato/exportar?de=18/12/2026",
      "http://x/api/extrato/exportar?de=2026-12-31&ate=2026-12-01",
      "http://x/api/extrato/exportar?mesFatura=dezembro",
    ]) {
      const res = await GET(req(url));
      expect(res.status).toBe(400);
    }
    expect(repo.extratoParaExportacao).not.toHaveBeenCalled();
  });

  it("conta de outra casa vira 404 vindo do repo", async () => {
    repo.extratoParaExportacao.mockRejectedValue(new ApiError("Conta não encontrada", 404));
    const res = await GET(req("http://x/api/extrato/exportar?escopo=conta&contaId=alheia"));
    expect(res.status).toBe(404);
  });
});
