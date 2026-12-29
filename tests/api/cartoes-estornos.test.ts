import { beforeEach, describe, expect, it, vi } from "vitest";

// Rotas de cartao (1.2.0): faturas, pagamento e estorno. O repo e'
// mockado - aqui se testa contrato da rota (auth, validacao, repasse);
// as regras puras moram em tests/unit/cartao.test.ts e a integracao com
// banco descartavel roda no QA da versao.
const repo = vi.hoisted(() => ({
  listCartoes: vi.fn(),
  getFaturasCartao: vi.fn(),
  pagarFatura: vi.fn(),
  createEstorno: vi.fn(),
  deleteEstorno: vi.fn(),
  estornarLancamento: vi.fn(),
}));

vi.mock("@/lib/repo", () => repo);

const sessao = vi.hoisted(() => ({ atual: null as any }));
vi.mock("next-auth", () => ({
  getServerSession: async () => sessao.atual,
}));

import { GET as getCartoes, POST as postPagarFatura } from "@/app/api/cartoes/route";
import { POST as postEstorno, DELETE as deleteEstornoRoute } from "@/app/api/estornos/route";

function req(url: string, body?: unknown, method = "GET") {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }) as any;
}

const logado = { user: { id: "u1", householdId: "casa1", mustChangePassword: false } };

beforeEach(() => {
  vi.clearAllMocks();
  sessao.atual = logado;
});

describe("GET /api/cartoes", () => {
  it("sem sessao responde 401 e nao chama o repo", async () => {
    sessao.atual = null;
    const res = await getCartoes(req("http://x/api/cartoes"));
    expect(res.status).toBe(401);
    expect(repo.listCartoes).not.toHaveBeenCalled();
  });

  it("lista os cartoes da casa da sessao", async () => {
    repo.listCartoes.mockResolvedValue([{ id: "cartao1", configurado: true }]);
    const res = await getCartoes(req("http://x/api/cartoes"));
    expect(res.status).toBe(200);
    expect(repo.listCartoes).toHaveBeenCalledWith("casa1");
    const body = await res.json();
    expect(body.cartoes).toHaveLength(1);
  });

  it("com accountId devolve o detalhe daquele cartao", async () => {
    repo.getFaturasCartao.mockResolvedValue({ id: "cartao1", faturas: [] });
    const res = await getCartoes(req("http://x/api/cartoes?accountId=cartao1"));
    expect(res.status).toBe(200);
    expect(repo.getFaturasCartao).toHaveBeenCalledWith("casa1", "cartao1");
  });
});

describe("POST /api/cartoes (pagar fatura)", () => {
  const corpo = {
    accountId: "cartao1",
    fromAccountId: "conta1",
    faturaMonth: "2026-08",
    amount: 150.5,
    date: "2026-08-10",
  };

  it("paga repassando casa, usuario e valores validados", async () => {
    repo.pagarFatura.mockResolvedValue({ id: "pag1" });
    const res = await postPagarFatura(req("http://x/api/cartoes", corpo, "POST"));
    expect(res.status).toBe(200);
    expect(repo.pagarFatura).toHaveBeenCalledWith("casa1", {
      accountId: "cartao1",
      fromAccountId: "conta1",
      faturaMonth: "2026-08",
      amount: 150.5,
      date: "2026-08-10",
      createdById: "u1",
    });
  });

  it("mes da fatura fora do formato AAAA-MM e' recusado", async () => {
    const res = await postPagarFatura(
      req("http://x/api/cartoes", { ...corpo, faturaMonth: "08/2026" }, "POST")
    );
    expect(res.status).toBe(400);
    expect(repo.pagarFatura).not.toHaveBeenCalled();
  });

  it("valor zero ou negativo e' recusado", async () => {
    const res = await postPagarFatura(req("http://x/api/cartoes", { ...corpo, amount: 0 }, "POST"));
    expect(res.status).toBe(400);
    expect(repo.pagarFatura).not.toHaveBeenCalled();
  });
});

describe("POST /api/estornos", () => {
  const corpo = { transactionId: "tx1", amount: 75, date: "2026-08-12" };

  it("cria o estorno repassando casa e usuario", async () => {
    repo.createEstorno.mockResolvedValue({ id: "est1", type: "estorno" });
    const res = await postEstorno(req("http://x/api/estornos", corpo, "POST"));
    expect(res.status).toBe(200);
    expect(repo.createEstorno).toHaveBeenCalledWith("casa1", {
      transactionId: "tx1",
      amount: 75,
      date: "2026-08-12",
      description: null,
      createdById: "u1",
    });
  });

  it("sem transactionId e' recusado", async () => {
    const res = await postEstorno(req("http://x/api/estornos", { amount: 75, date: "2026-08-12" }, "POST"));
    expect(res.status).toBe(400);
    expect(repo.createEstorno).not.toHaveBeenCalled();
  });

  it("so com transactionId faz o estorno AUTOMATICO em 1 toque", async () => {
    repo.estornarLancamento.mockResolvedValue({ estorno: { id: "est9" }, exclusaoId: "exc9" });
    const res = await postEstorno(req("http://x/api/estornos", { transactionId: "tx1" }, "POST"));
    expect(res.status).toBe(200);
    expect(repo.estornarLancamento).toHaveBeenCalledWith("casa1", {
      transactionId: "tx1",
      createdById: "u1",
    });
    expect(repo.createEstorno).not.toHaveBeenCalled();
    const body = await res.json();
    expect(body.exclusaoId).toBe("exc9");
  });

  it("valor sem data (ou o contrario) e' recusado", async () => {
    const res = await postEstorno(req("http://x/api/estornos", { transactionId: "tx1", amount: 75 }, "POST"));
    expect(res.status).toBe(400);
    expect(repo.createEstorno).not.toHaveBeenCalled();
    expect(repo.estornarLancamento).not.toHaveBeenCalled();
  });

  it("sem sessao responde 401", async () => {
    sessao.atual = null;
    const res = await postEstorno(req("http://x/api/estornos", corpo, "POST"));
    expect(res.status).toBe(401);
    expect(repo.createEstorno).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/estornos", () => {
  it("desfaz o estorno informado", async () => {
    repo.deleteEstorno.mockResolvedValue(undefined);
    const res = await deleteEstornoRoute(req("http://x/api/estornos?id=est1", undefined, "DELETE"));
    expect(res.status).toBe(200);
    expect(repo.deleteEstorno).toHaveBeenCalledWith("casa1", "est1");
  });

  it("sem id e' recusado", async () => {
    const res = await deleteEstornoRoute(req("http://x/api/estornos", undefined, "DELETE"));
    expect(res.status).toBe(400);
    expect(repo.deleteEstorno).not.toHaveBeenCalled();
  });
});

describe("POST /api/estornos - escopo da compra parcelada (NOVO-07)", () => {
  it("escopo compra é repassado ao estorno automático", async () => {
    repo.estornarLancamento.mockResolvedValue({ estorno: { id: "est9" }, exclusaoId: "exc9", estornados: 12 });
    const res = await postEstorno(req("http://x/api/estornos", { transactionId: "tx1", escopo: "compra" }, "POST"));
    expect(res.status).toBe(200);
    expect(repo.estornarLancamento).toHaveBeenCalledWith("casa1", {
      transactionId: "tx1",
      createdById: "u1",
      escopo: "compra",
    });
    const body = await res.json();
    expect(body.estornados).toBe(12);
  });

  it("escopo fora da lista é recusado", async () => {
    const res = await postEstorno(req("http://x/api/estornos", { transactionId: "tx1", escopo: "tudo" }, "POST"));
    expect(res.status).toBe(400);
    expect(repo.estornarLancamento).not.toHaveBeenCalled();
  });
});
