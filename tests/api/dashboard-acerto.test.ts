import { beforeEach, describe, expect, it, vi } from "vitest";

// GET /api/dashboard (F5b): o acerto do mes viaja no mesmo payload do
// Inicio - uma resposta so, sem a segunda chamada a /api/dividir. Se o
// acerto falhar no servidor, o payload devolve acertoErro e os numeros
// do mes carregam do mesmo jeito (banner + Tentar de novo na tela).
const repo = vi.hoisted(() => ({
  dashboardMonth: vi.fn(),
}));

vi.mock("@/lib/repo", () => repo);

const sessao = vi.hoisted(() => ({ atual: null as any }));
vi.mock("next-auth", () => ({
  getServerSession: async () => sessao.atual,
}));

import { GET } from "@/app/api/dashboard/route";

function req(url: string) {
  return new Request(url) as any;
}

const logado = { user: { id: "u1", householdId: "casa1", mustChangePassword: false } };

beforeEach(() => {
  vi.clearAllMocks();
  sessao.atual = logado;
});

describe("GET /api/dashboard (F5b)", () => {
  it("acerto vem no payload do mes, numa resposta so", async () => {
    repo.dashboardMonth.mockResolvedValue({
      month: "2026-12",
      colunas: [{ key: "casal", entrou: 1000, saiu: 400, sobra: 600 }],
      acerto: { receber: 120, pagar: 30, pessoas: 2 },
      acertoErro: false,
    });
    const res = await GET(req("http://x/api/dashboard?mes=2026-12"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.acerto).toEqual({ receber: 120, pagar: 30, pessoas: 2 });
    expect(body.acertoErro).toBe(false);
    expect(repo.dashboardMonth).toHaveBeenCalledWith("casa1", "2026-12", "u1");
  });

  it("acertoErro: numeros do mes carregam, acerto null, sem derrubar a resposta", async () => {
    repo.dashboardMonth.mockResolvedValue({
      month: "2026-12",
      colunas: [{ key: "casal", entrou: 1000, saiu: 400, sobra: 600 }],
      acerto: null,
      acertoErro: true,
    });
    const res = await GET(req("http://x/api/dashboard?mes=2026-12"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.colunas[0].entrou).toBe(1000);
    expect(body.acerto).toBeNull();
    expect(body.acertoErro).toBe(true);
  });

  it("sem sessao responde 401 e nao busca o mes", async () => {
    sessao.atual = null;
    const res = await GET(req("http://x/api/dashboard?mes=2026-12"));
    expect(res.status).toBe(401);
    expect(repo.dashboardMonth).not.toHaveBeenCalled();
  });
});
