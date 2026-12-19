import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/repo", () => ({
  listHouseholdMembers: vi.fn(),
  removeHouseholdMember: vi.fn(),
  listCategories: vi.fn(),
  createCategory: vi.fn(),
  updateCategory: vi.fn(),
  listRules: vi.fn(),
  createRule: vi.fn(),
  updateRule: vi.fn(),
  setRuleActive: vi.fn(),
  deleteRule: vi.fn(),
}));

import { getServerSession } from "next-auth";
import {
  removeHouseholdMember,
  listCategories,
  createCategory,
  updateCategory,
  createRule,
} from "@/lib/repo";
import { ApiError } from "@/lib/errors";
import { DELETE } from "@/app/api/membros/route";
import { GET as getCategorias, POST as postCategorias } from "@/app/api/categorias/route";
import { POST as postRegras } from "@/app/api/regras/route";

const sessao = { user: { id: "u-owner", householdId: "casa-1", mustChangePassword: false } };

function req(url: string, body?: unknown, method = "POST") {
  return new NextRequest(url, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getServerSession).mockResolvedValue(sessao as any);
});

describe("DELETE /api/membros (remover membro)", () => {
  it("remove chamando o repo com casa, alvo e solicitante", async () => {
    const res = await DELETE(req("http://localhost/api/membros?userId=u-parceiro", undefined, "DELETE"));
    expect(res.status).toBe(200);
    expect(removeHouseholdMember).toHaveBeenCalledWith("casa-1", "u-parceiro", "u-owner");
  });

  it("sem userId, 400", async () => {
    const res = await DELETE(req("http://localhost/api/membros", undefined, "DELETE"));
    expect(res.status).toBe(400);
    expect(removeHouseholdMember).not.toHaveBeenCalled();
  });

  it("sem sessao, 401", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);
    const res = await DELETE(req("http://localhost/api/membros?userId=u-x", undefined, "DELETE"));
    expect(res.status).toBe(401);
  });
});

describe("/api/categorias (por casa)", () => {
  it("lista so as categorias visiveis da casa da sessao", async () => {
    vi.mocked(listCategories).mockResolvedValue([{ id: "c1", name: "Mercado", padrao: true }] as any);
    const res = await getCategorias();
    expect(res.status).toBe(200);
    expect(listCategories).toHaveBeenCalledWith("casa-1");
  });

  it("cria categoria da casa com fatia do painel", async () => {
    vi.mocked(createCategory).mockResolvedValue({ id: "c9" } as any);
    const res = await postCategorias(
      req("http://localhost/api/categorias", { name: "Salário PJ", isIncome: true, painelFatia: "SALARIO" })
    );
    expect(res.status).toBe(200);
    expect(createCategory).toHaveBeenCalledWith(
      "casa-1",
      expect.objectContaining({ name: "Salário PJ", painelFatia: "SALARIO" })
    );
  });

  it("renomear padrao devolve o 403 amigavel do repo", async () => {
    vi.mocked(updateCategory).mockRejectedValue(
      new ApiError("Categorias padrão não podem ser alteradas. Crie uma categoria da sua casa com o nome que quiser.", 403)
    );
    const res = await postCategorias(req("http://localhost/api/categorias", { id: "cat-padrao", name: "Outro nome" }));
    expect(res.status).toBe(403);
    const corpo = await res.json();
    expect(corpo.message).toContain("não podem ser alteradas");
  });

  it("fatia invalida e recusada na validacao", async () => {
    const res = await postCategorias(
      req("http://localhost/api/categorias", { name: "X", painelFatia: "BONUS" })
    );
    expect(res.status).toBe(400);
    expect(createCategory).not.toHaveBeenCalled();
  });
});

describe("POST /api/regras (anti-ReDoS na borda)", () => {
  it("regex patologica: 400 com a mensagem amigavel em portugues", async () => {
    vi.mocked(createRule).mockRejectedValue(
      new ApiError(
        "Essa expressão pode travar o sistema com certas descrições (risco de lentidão extrema). Simplifique o padrão — por exemplo, use \"contem\" com um texto simples, ou um regex sem repetições dentro de repetições, como ^mercado.*pix$.",
        400,
        "VALIDACAO"
      )
    );
    const res = await postRegras(
      req("http://localhost/api/regras", { matchType: "regex", pattern: "(a+)+$", categoryId: "c1" })
    );
    expect(res.status).toBe(400);
    const corpo = await res.json();
    expect(corpo.message).toContain("pode travar o sistema");
  });
});
