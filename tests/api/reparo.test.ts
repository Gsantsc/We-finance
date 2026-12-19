import { beforeEach, describe, expect, it, vi } from "vitest";

// Rota do reparo assistido (2.2.0 Fatia 2): contrato da rota com repo
// mockado - auth, validacao e repasse. As regras puras moram em
// tests/unit/reparo.test.ts e a integracao com banco descartavel roda
// no QA da fatia.
const repo = vi.hoisted(() => ({
  detectarReparo: vi.fn(),
  listarConversoesReparo: vi.fn(),
  aplicarReparo: vi.fn(),
  recusarCandidatoReparo: vi.fn(),
  desfazerReparo: vi.fn(),
}));

vi.mock("@/lib/repo", () => repo);

const sessao = vi.hoisted(() => ({ atual: null as any }));
vi.mock("next-auth", () => ({
  getServerSession: async () => sessao.atual,
}));

import { GET, POST } from "@/app/api/reparo/route";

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

describe("GET /api/reparo", () => {
  it("sem sessao responde 401 e nao chama o repo", async () => {
    sessao.atual = null;
    const res = await GET();
    expect(res.status).toBe(401);
    expect(repo.detectarReparo).not.toHaveBeenCalled();
  });

  it("devolve candidatos, resumo e conversoes da casa da sessao", async () => {
    repo.detectarReparo.mockResolvedValue({ candidatos: [{ chave: "transf:s1:e1" }], resumoMeses: [], revisaoManual: [], recusados: 0 });
    repo.listarConversoesReparo.mockResolvedValue([{ id: "c1" }]);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(repo.detectarReparo).toHaveBeenCalledWith("casa1");
    const body = await res.json();
    expect(body.candidatos).toHaveLength(1);
    expect(body.conversoes).toHaveLength(1);
  });
});

describe("POST /api/reparo", () => {
  it("aplicar repassa o item com a casa e o usuario da sessao", async () => {
    repo.aplicarReparo.mockResolvedValue({ ok: true, conversaoId: "cv1" });
    const res = await POST(req("http://x/api/reparo", {
      acao: "aplicar", tipo: "transferencia", chave: "transf:s1:e1", saidaId: "s1", entradaId: "e1",
    }, "POST"));
    expect(res.status).toBe(200);
    expect(repo.aplicarReparo).toHaveBeenCalledWith(
      "casa1",
      expect.objectContaining({ tipo: "transferencia", saidaId: "s1", entradaId: "e1" }),
      "u1"
    );
  });

  it("recusar persiste a chave", async () => {
    repo.recusarCandidatoReparo.mockResolvedValue({ ok: true });
    const res = await POST(req("http://x/api/reparo", { acao: "recusar", chave: "transf:s1:e1" }, "POST"));
    expect(res.status).toBe(200);
    expect(repo.recusarCandidatoReparo).toHaveBeenCalledWith("casa1", "transf:s1:e1", "u1");
  });

  it("desfazer repassa o id da conversao", async () => {
    repo.desfazerReparo.mockResolvedValue({ ok: true });
    const res = await POST(req("http://x/api/reparo", { acao: "desfazer", conversaoId: "cv1" }, "POST"));
    expect(res.status).toBe(200);
    expect(repo.desfazerReparo).toHaveBeenCalledWith("casa1", "cv1");
  });

  it("acao desconhecida e 400 sem chamar o repo", async () => {
    const res = await POST(req("http://x/api/reparo", { acao: "apagar-tudo" }, "POST"));
    expect(res.status).toBe(400);
    expect(repo.aplicarReparo).not.toHaveBeenCalled();
  });

  it("mes de fatura malformado e 400", async () => {
    const res = await POST(req("http://x/api/reparo", {
      acao: "aplicar", tipo: "pagamento_fatura", chave: "fatura:p1:cartao1:2026-12",
      saidaId: "p1", cartaoId: "cartao1", mesFatura: "12/2026",
    }, "POST"));
    expect(res.status).toBe(400);
    expect(repo.aplicarReparo).not.toHaveBeenCalled();
  });

  it("sem sessao responde 401", async () => {
    sessao.atual = null;
    const res = await POST(req("http://x/api/reparo", { acao: "recusar", chave: "x" }, "POST"));
    expect(res.status).toBe(401);
    expect(repo.recusarCandidatoReparo).not.toHaveBeenCalled();
  });
});
