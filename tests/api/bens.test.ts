import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Bens do patrimonio (0052): criar/editar/apagar pela rota, com a
// validacao do schema (tipo fechado, valores nao negativos, saldo
// devedor opcional = bem quitado).
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/repo", () => ({
  listAssets: vi.fn(),
  createAsset: vi.fn(),
  updateAsset: vi.fn(),
  deleteAsset: vi.fn(),
}));

import { getServerSession } from "next-auth";
import { createAsset, updateAsset, deleteAsset } from "@/lib/repo";
import { POST, DELETE } from "@/app/api/bens/route";

const session = { user: { id: "user-1", householdId: "house-1", mustChangePassword: false } };

function postRequest(body: unknown) {
  return new NextRequest("http://localhost/api/bens", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getServerSession).mockResolvedValue(session as any);
  vi.mocked(createAsset).mockResolvedValue({ id: "bem-1" } as any);
  vi.mocked(updateAsset).mockResolvedValue({ id: "bem-1" } as any);
  vi.mocked(deleteAsset).mockResolvedValue({ exclusaoId: "exc-1" } as any);
});

describe("POST /api/bens", () => {
  it("cria apartamento financiado repassando valor e saldo devedor", async () => {
    const res = await POST(
      postRequest({
        entityId: "ent-1",
        name: "Apartamento",
        kind: "IMOVEL",
        value: 400000,
        debt: 300000,
      })
    );
    expect(res.status).toBe(200);
    expect(createAsset).toHaveBeenCalledWith("house-1", {
      entityId: "ent-1",
      name: "Apartamento",
      kind: "IMOVEL",
      value: 400000,
      debt: 300000,
    });
  });

  it("bem quitado: sem debt vira null (sem divida no patrimonio)", async () => {
    const res = await POST(
      postRequest({ entityId: "ent-1", name: "Carro", kind: "VEICULO", value: 80000 })
    );
    expect(res.status).toBe(200);
    expect(createAsset).toHaveBeenCalledWith(
      "house-1",
      expect.objectContaining({ kind: "VEICULO", debt: null })
    );
  });

  it("com id edita - inclusive quitar (debt null explicito)", async () => {
    const res = await POST(postRequest({ id: "bem-1", value: 420000, debt: null }));
    expect(res.status).toBe(200);
    expect(updateAsset).toHaveBeenCalledWith(
      "house-1",
      "bem-1",
      expect.objectContaining({ value: 420000, debt: null })
    );
  });

  it("recusa tipo fora da lista e valor negativo", async () => {
    const tipoRuim = await POST(
      postRequest({ entityId: "ent-1", name: "Barco", kind: "BARCO", value: 1000 })
    );
    expect(tipoRuim.status).toBe(400);
    const negativo = await POST(
      postRequest({ entityId: "ent-1", name: "Carro", kind: "VEICULO", value: -1 })
    );
    expect(negativo.status).toBe(400);
    expect(createAsset).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/bens", () => {
  it("apaga com retrato (exclusaoId do Desfazer)", async () => {
    const res = await DELETE(
      new NextRequest("http://localhost/api/bens?id=bem-1", { method: "DELETE" })
    );
    expect(res.status).toBe(200);
    expect(deleteAsset).toHaveBeenCalledWith("house-1", "bem-1", "user-1");
  });
});
