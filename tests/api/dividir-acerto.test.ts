import { beforeEach, describe, expect, it, vi } from "vitest";

// GET /api/dividir: o acerto e as sugestoes de pessoa viajam juntos,
// mas em chaves diferentes. Regressao: as sugestoes ja sobrescreveram
// as pessoas do acerto (mesma chave "pessoas" no spread) e a tela
// /dividir quebrava ao somar aReceber/aPagar de quem nao tinha.
const repo = vi.hoisted(() => ({
  acertoDoMes: vi.fn(),
  marcarAcertado: vi.fn(),
  removerSplit: vi.fn(),
  listPessoasDivisao: vi.fn(),
}));

vi.mock("@/lib/repo", () => repo);

const sessao = vi.hoisted(() => ({ atual: null as any }));
vi.mock("next-auth", () => ({
  getServerSession: async () => sessao.atual,
}));

import { GET } from "@/app/api/dividir/route";

function req(url: string) {
  return new Request(url) as any;
}

const logado = { user: { id: "u1", householdId: "casa1", mustChangePassword: false } };

beforeEach(() => {
  vi.clearAllMocks();
  sessao.atual = logado;
  repo.acertoDoMes.mockResolvedValue({
    month: "2026-12",
    pixKey: null,
    pessoas: [{ pessoa: "Ana", aReceber: 75, aPagar: 0, itens: [] }],
  });
  repo.listPessoasDivisao.mockResolvedValue([{ nome: "Ana", userId: null, membro: false }]);
});

describe("GET /api/dividir", () => {
  it("pessoas do acerto e sugestoes nao se sobrescrevem", async () => {
    const res = await GET(req("http://x/api/dividir?mes=2026-12"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.pessoas).toEqual([{ pessoa: "Ana", aReceber: 75, aPagar: 0, itens: [] }]);
    expect(body.pessoasSugeridas).toEqual([{ nome: "Ana", userId: null, membro: false }]);
    expect(repo.acertoDoMes).toHaveBeenCalledWith("casa1", "2026-12");
  });

  it("sem sessao responde 401", async () => {
    sessao.atual = null;
    const res = await GET(req("http://x/api/dividir"));
    expect(res.status).toBe(401);
    expect(repo.acertoDoMes).not.toHaveBeenCalled();
  });
});
