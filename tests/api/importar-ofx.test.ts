import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/repo", () => ({
  importTransactions: vi.fn(),
  previewImportacao: vi.fn(),
  verificarDuplicadosImportacao: vi.fn(),
  getUserByEmail: vi.fn(),
}));

import { getServerSession } from "next-auth";
import { importTransactions, previewImportacao } from "@/lib/repo";
import { POST as POST_IMPORTAR } from "@/app/api/transacoes/importar/route";
import { POST as POST_PREVIEW } from "@/app/api/transacoes/importar/preview/route";

const session = { user: { id: "user-1", householdId: "house-1", mustChangePassword: false } };

function postRequest(url: string, body: unknown) {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const linhasOfx = [
  { date: "2026-12-17", description: "PASTELARIA DO ZE", amount: -13.5, fitid: "abc123" },
  { date: "2026-12-18", description: "SALARIO EMPRESA", amount: 5000, fitid: "sal001" },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getServerSession).mockResolvedValue(session as any);
});

describe("POST /api/transacoes/importar (OFX)", () => {
  it("repassa formato e FITIDs para o repo", async () => {
    vi.mocked(importTransactions).mockResolvedValue({ batchId: "b1", created: 2, skipped: 0 } as any);
    const res = await POST_IMPORTAR(
      postRequest("http://localhost/api/transacoes/importar", {
        accountId: "acc-1",
        filename: "extrato.ofx",
        format: "ofx",
        rows: linhasOfx,
      })
    );
    expect(res.status).toBe(200);
    expect(importTransactions).toHaveBeenCalledWith(
      "house-1",
      expect.objectContaining({
        accountId: "acc-1",
        format: "ofx",
        rows: expect.arrayContaining([
          expect.objectContaining({ fitid: "abc123", amount: -13.5 }),
        ]),
      })
    );
  });

  it("CSV sem formato continua csv (compatibilidade)", async () => {
    vi.mocked(importTransactions).mockResolvedValue({ batchId: "b1", created: 1, skipped: 0 } as any);
    const res = await POST_IMPORTAR(
      postRequest("http://localhost/api/transacoes/importar", {
        accountId: "acc-1",
        rows: [{ date: "2026-12-17", description: "Mercado", amount: -10 }],
      })
    );
    expect(res.status).toBe(200);
    expect(importTransactions).toHaveBeenCalledWith(
      "house-1",
      expect.objectContaining({ format: "csv" })
    );
  });

  it("recusa formato desconhecido", async () => {
    const res = await POST_IMPORTAR(
      postRequest("http://localhost/api/transacoes/importar", {
        accountId: "acc-1",
        format: "pdf",
        rows: linhasOfx,
      })
    );
    expect(res.status).toBe(400);
    expect(importTransactions).not.toHaveBeenCalled();
  });
});

describe("POST /api/transacoes/importar/preview", () => {
  it("devolve os duplicados por linha sem gravar nada", async () => {
    vi.mocked(previewImportacao).mockResolvedValue({
      linhas: [{ indice: 0, duplicado: true }, { indice: 1, duplicado: false }],
      pares: [],
      contas: [],
    } as any);
    const res = await POST_PREVIEW(
      postRequest("http://localhost/api/transacoes/importar/preview", {
        accountId: "acc-1",
        format: "ofx",
        rows: linhasOfx,
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.duplicados).toEqual([true, false]);
    expect(previewImportacao).toHaveBeenCalledWith(
      "house-1",
      expect.objectContaining({
        accountId: "acc-1",
        rows: expect.arrayContaining([expect.objectContaining({ fitid: "sal001" })]),
      })
    );
    expect(importTransactions).not.toHaveBeenCalled();
  });

  it("retorna 401 sem sessão", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);
    const res = await POST_PREVIEW(
      postRequest("http://localhost/api/transacoes/importar/preview", {
        accountId: "acc-1",
        rows: linhasOfx,
      })
    );
    expect(res.status).toBe(401);
    expect(previewImportacao).not.toHaveBeenCalled();
  });
});
