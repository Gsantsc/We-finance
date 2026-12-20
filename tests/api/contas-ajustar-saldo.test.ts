import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({ ajustarSaldo: vi.fn() }));
vi.mock("@/lib/repo", () => repo);
const sessao = vi.hoisted(() => ({ atual: null as any }));
vi.mock("next-auth", () => ({ getServerSession: async () => sessao.atual }));

import { POST } from "@/app/api/contas/ajustar-saldo/route";

function req(body?: unknown) {
  return new Request("http://x/api/contas/ajustar-saldo", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }) as any;
}
const logado = { user: { id: "u1", householdId: "casa1", mustChangePassword: false } };

beforeEach(() => { vi.clearAllMocks(); sessao.atual = logado; });

describe("POST /api/contas/ajustar-saldo", () => {
  it("sem sessao responde 401 e nao chama o repo", async () => {
    sessao.atual = null;
    const res = await POST(req({ accountId: "a1", novoSaldo: 100 }));
    expect(res.status).toBe(401);
    expect(repo.ajustarSaldo).not.toHaveBeenCalled();
  });
  it("ajusta o saldo da conta da casa da sessao", async () => {
    repo.ajustarSaldo.mockResolvedValue({ id: "a1", balance: 100 });
    const res = await POST(req({ accountId: "a1", novoSaldo: 100 }));
    expect(res.status).toBe(200);
    expect(repo.ajustarSaldo).toHaveBeenCalledWith("casa1", "a1", 100, "u1");
  });
  it("corpo invalido responde 400", async () => {
    const res = await POST(req({ accountId: "a1" }));
    expect(res.status).toBe(400);
    expect(repo.ajustarSaldo).not.toHaveBeenCalled();
  });
});
