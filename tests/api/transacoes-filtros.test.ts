import { beforeEach, describe, expect, it, vi } from "vitest";

// GET /api/transacoes com busca/filtros do Extrato (Pacote 2). Repo
// mockado: aqui se testa o contrato da rota — repasse dos filtros,
// lista branca de tipo/status, faixa corrigida e o resumo=1 que devolve
// página + total do recorte. A regra do recorte mora em
// tests/unit/filtros-extrato.test.ts e o SQL em repo.ts.
const repo = vi.hoisted(() => ({
  listTransactions: vi.fn(),
  resumirTransacoes: vi.fn(),
  createTransaction: vi.fn(),
  updateTransaction: vi.fn(),
  createInstallmentPurchase: vi.fn(),
}));
vi.mock("@/lib/repo", () => repo);

const sessao = vi.hoisted(() => ({ atual: null as any }));
vi.mock("next-auth", () => ({
  getServerSession: async () => sessao.atual,
}));

import { GET } from "@/app/api/transacoes/route";

function req(url: string) {
  return new Request(url) as any;
}

const logado = { user: { id: "u1", householdId: "casa1", mustChangePassword: false } };

beforeEach(() => {
  vi.clearAllMocks();
  sessao.atual = logado;
  repo.listTransactions.mockResolvedValue([{ id: "t1", description: "Açaí" }]);
  repo.resumirTransacoes.mockResolvedValue({
    quantidade: 1,
    entrouCents: 0,
    saiuCents: 6490,
    resultadoCents: -6490,
    somaCents: -6490,
  });
});

describe("GET /api/transacoes (filtros do Extrato)", () => {
  it("sem sessão responde 401 e não chama o repo", async () => {
    sessao.atual = null;
    const res = await GET(req("http://x/api/transacoes?q=acai"));
    expect(res.status).toBe(401);
    expect(repo.listTransactions).not.toHaveBeenCalled();
  });

  it("sem resumo continua devolvendo a lista de sempre", async () => {
    const res = await GET(req("http://x/api/transacoes?limit=50&mes=2026-12"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body).toHaveLength(1);
    expect(repo.resumirTransacoes).not.toHaveBeenCalled();
  });

  it("resumo=1 devolve itens + total do recorte e repassa os filtros", async () => {
    const res = await GET(
      req(
        "http://x/api/transacoes?limit=50&resumo=1&mes=2026-12&q=acai&accountId=a2&categoryId=c1&tipo=despesa&status=pendente&valorMin=1000&valorMax=10000"
      )
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.itens).toHaveLength(1);
    expect(body.resumo.quantidade).toBe(1);
    expect(body.resumo.saiuCents).toBe(6490);

    const [casa, filtros] = repo.listTransactions.mock.calls[0];
    expect(casa).toBe("casa1");
    expect(filtros).toMatchObject({
      month: "2026-12",
      busca: "acai",
      accountId: "a2",
      categoryId: "c1",
      tipo: "despesa",
      status: "pendente",
      valorMinCents: 1000,
      valorMaxCents: 10000,
    });
    // Lista e resumo falam do mesmo recorte.
    expect(repo.resumirTransacoes.mock.calls[0][1]).toEqual(filtros);
  });

  it("tipo/status fora da lista branca são ignorados, faixa invertida é corrigida", async () => {
    await GET(
      req("http://x/api/transacoes?tipo=banana&status=talvez&valorMin=9000&valorMax=1000")
    );
    const [, filtros] = repo.listTransactions.mock.calls[0];
    expect(filtros.tipo).toBeNull();
    expect(filtros.status).toBeNull();
    expect(filtros.valorMinCents).toBe(1000);
    expect(filtros.valorMaxCents).toBe(9000);
  });
});
