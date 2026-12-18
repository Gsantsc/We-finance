import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/repo", () => ({
  acertoDoMes: vi.fn(),
  marcarAcertado: vi.fn(),
  removerSplit: vi.fn(),
  listPessoasDivisao: vi.fn(),
  createTransfer: vi.fn(),
  updateTransfer: vi.fn(),
  deleteTransfer: vi.fn(),
  listTransfers: vi.fn(),
  createScheduledTransfer: vi.fn(),
  listScheduledTransfers: vi.fn(),
  cancelScheduledTransfer: vi.fn(),
  executarTransferenciasAgendadas: vi.fn(),
  getUserByEmail: vi.fn(),
}));

import { getServerSession } from "next-auth";
import {
  acertoDoMes,
  marcarAcertado,
  listPessoasDivisao,
  createTransfer,
  createScheduledTransfer,
  executarTransferenciasAgendadas,
  listTransfers,
  listScheduledTransfers,
  deleteTransfer,
} from "@/lib/repo";
import { GET as GET_DIVIDIR, POST as POST_DIVIDIR } from "@/app/api/dividir/route";
import { GET as GET_TRANSF, POST as POST_TRANSF, DELETE as DELETE_TRANSF } from "@/app/api/transferencias/route";

const session = { user: { id: "user-1", householdId: "house-1", mustChangePassword: false } };

function postRequest(url: string, body: unknown) {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getServerSession).mockResolvedValue(session as any);
});

describe("@smoke GET /api/dividir", () => {
  it("retorna 401 sem sessao", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);
    const res = await GET_DIVIDIR(new NextRequest("http://localhost/api/dividir"));
    expect(res.status).toBe(401);
    expect(acertoDoMes).not.toHaveBeenCalled();
  });

  it("devolve o acerto do mes pedido com as pessoas sugeridas", async () => {
    vi.mocked(acertoDoMes).mockResolvedValue({ month: "2026-12", pessoas: [] } as any);
    vi.mocked(listPessoasDivisao).mockResolvedValue([{ nome: "Ana" }] as any);
    const res = await GET_DIVIDIR(new NextRequest("http://localhost/api/dividir?mes=2026-12"));
    expect(res.status).toBe(200);
    expect(acertoDoMes).toHaveBeenCalledWith("house-1", "2026-12");
    const body = await res.json();
    expect(body.pessoas).toEqual([]);
    expect(body.pessoasSugeridas).toEqual([{ nome: "Ana" }]);
  });

  it("nao sobrescreve as pessoas do acerto com as sugestoes (regressao)", async () => {
    // Bug: `{ ...acerto, pessoas }` trocava as pessoas do acerto
    // (pessoa/aReceber/itens) pelas sugestoes (nome/userId/membro) e a
    // tela /dividir quebrava em `p.itens.filter`.
    const acerto = {
      month: "2026-12",
      pixKey: null,
      pessoas: [
        {
          pessoa: "Ana",
          aReceber: 7500,
          aPagar: 0,
          itens: [{ id: "split-1", valorCents: 7500, acertado: false }],
        },
      ],
    };
    vi.mocked(acertoDoMes).mockResolvedValue(acerto as any);
    vi.mocked(listPessoasDivisao).mockResolvedValue([
      { nome: "Ana", userId: null, membro: false },
    ] as any);
    const res = await GET_DIVIDIR(new NextRequest("http://localhost/api/dividir?mes=2026-12"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.pessoas).toEqual(acerto.pessoas);
    expect(body.pessoas[0].itens).toHaveLength(1);
    expect(body.pessoasSugeridas).toEqual([{ nome: "Ana", userId: null, membro: false }]);
  });
});

describe("@critical POST /api/dividir", () => {
  it("marca pessoa+mes como acertado", async () => {
    vi.mocked(marcarAcertado).mockResolvedValue({ alterados: 2 } as any);
    const res = await POST_DIVIDIR(
      postRequest("http://localhost/api/dividir", { pessoa: "Ana", month: "2026-12", acertado: true })
    );
    expect(res.status).toBe(200);
    expect(marcarAcertado).toHaveBeenCalledWith(
      "house-1",
      expect.objectContaining({ pessoa: "Ana", month: "2026-12" }),
      true
    );
  });

  it("recusa corpo sem ids e sem pessoa+mes", async () => {
    const res = await POST_DIVIDIR(
      postRequest("http://localhost/api/dividir", { acertado: true })
    );
    expect(res.status).toBe(400);
    expect(marcarAcertado).not.toHaveBeenCalled();
  });
});

describe("@critical POST /api/transferencias", () => {
  it("cria transferencia imediata", async () => {
    vi.mocked(createTransfer).mockResolvedValue({ groupId: "g1" } as any);
    const res = await POST_TRANSF(
      postRequest("http://localhost/api/transferencias", {
        fromAccountId: "a1",
        toAccountId: "a2",
        amount: 500,
        date: "2026-12-17",
      })
    );
    expect(res.status).toBe(200);
    expect(createTransfer).toHaveBeenCalledWith(
      "house-1",
      expect.objectContaining({ fromAccountId: "a1", toAccountId: "a2", amount: 500 })
    );
    expect(createScheduledTransfer).not.toHaveBeenCalled();
  });

  it("com scheduledDate cria programada, nao imediata", async () => {
    vi.mocked(createScheduledTransfer).mockResolvedValue({ id: "st1" } as any);
    const res = await POST_TRANSF(
      postRequest("http://localhost/api/transferencias", {
        fromAccountId: "a1",
        toAccountId: "a2",
        amount: 500,
        date: "2026-12-20",
        scheduledDate: "2026-12-20",
        billId: "b1",
      })
    );
    expect(res.status).toBe(200);
    expect(createScheduledTransfer).toHaveBeenCalledWith(
      "house-1",
      expect.objectContaining({ scheduledDate: "2026-12-20", billId: "b1" })
    );
    expect(createTransfer).not.toHaveBeenCalled();
  });

  it("recusa transferir para a mesma conta", async () => {
    const res = await POST_TRANSF(
      postRequest("http://localhost/api/transferencias", {
        fromAccountId: "a1",
        toAccountId: "a1",
        amount: 500,
        date: "2026-12-17",
      })
    );
    expect(res.status).toBe(400);
    expect(createTransfer).not.toHaveBeenCalled();
  });
});

describe("@smoke GET/DELETE /api/transferencias", () => {
  it("GET executa programadas vencidas antes de listar", async () => {
    vi.mocked(executarTransferenciasAgendadas).mockResolvedValue(1 as any);
    vi.mocked(listTransfers).mockResolvedValue([] as any);
    vi.mocked(listScheduledTransfers).mockResolvedValue([] as any);
    const res = await GET_TRANSF(new NextRequest("http://localhost/api/transferencias"));
    expect(res.status).toBe(200);
    expect(executarTransferenciasAgendadas).toHaveBeenCalledWith("house-1");
  });

  it("DELETE com groupId apaga o par", async () => {
    vi.mocked(deleteTransfer).mockResolvedValue(undefined as any);
    const res = await DELETE_TRANSF(
      new NextRequest("http://localhost/api/transferencias?groupId=g1", { method: "DELETE" })
    );
    expect(res.status).toBe(200);
    expect(deleteTransfer).toHaveBeenCalledWith("house-1", "g1");
  });
});
