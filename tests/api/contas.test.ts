import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Correcao da Fase 1 (achado alto 5): cartao criado pela tela nascia sem
// limite/fechamento/vencimento porque o POST validava os campos mas nao
// os repassava ao createAccount - sem fatura, sem limite disponivel.
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/repo", () => ({
  listAccounts: vi.fn(),
  createAccount: vi.fn(),
  updateAccount: vi.fn(),
  deleteAccount: vi.fn(),
  createTransaction: vi.fn(),
  createInstallmentPurchase: vi.fn(),
  listTransactions: vi.fn(),
  updateTransaction: vi.fn(),
  deleteTransaction: vi.fn(),
  criarLancamentoComDivisao: vi.fn(),
  transacaoPorId: vi.fn(),
}));

import { getServerSession } from "next-auth";
import { createAccount, createTransaction, updateAccount } from "@/lib/repo";
import { POST as POST_CONTAS } from "@/app/api/contas/route";
import { POST as POST_TRANSACOES } from "@/app/api/transacoes/route";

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
  vi.mocked(createAccount).mockResolvedValue({ id: "conta-1" } as any);
  vi.mocked(updateAccount).mockResolvedValue({ id: "conta-1" } as any);
  vi.mocked(createTransaction).mockResolvedValue({ id: "tx-1" } as any);
});

describe("@regression POST /api/contas (cartao nasce configurado)", () => {
  it("repassa limite, fechamento e vencimento ao createAccount", async () => {
    const res = await POST_CONTAS(
      postRequest("http://localhost/api/contas", {
        name: "Cartão da Lia",
        type: "CARTAO",
        division: "PESSOAL",
        initialBalance: 0,
        cardLimit: 5000,
        closingDay: 28,
        dueDay: 8,
      })
    );
    expect(res.status).toBe(200);
    expect(createAccount).toHaveBeenCalledWith(
      "house-1",
      expect.objectContaining({
        type: "CARTAO",
        cardLimit: 5000,
        closingDay: 28,
        dueDay: 8,
      })
    );
  });

  it("conta comum continua sem os campos de cartao", async () => {
    const res = await POST_CONTAS(
      postRequest("http://localhost/api/contas", {
        name: "Conta Corrente",
        type: "CORRENTE",
        division: "CASA",
        initialBalance: 3000,
      })
    );
    expect(res.status).toBe(200);
    const arg = vi.mocked(createAccount).mock.calls[0][1] as any;
    expect(arg.cardLimit ?? null).toBeNull();
    expect(arg.closingDay ?? null).toBeNull();
    expect(arg.dueDay ?? null).toBeNull();
  });

  it("NOVO-12: repassa entraNoDisponivel na criacao; sem o campo, padrao ligado", async () => {
    const res = await POST_CONTAS(
      postRequest("http://localhost/api/contas", {
        name: "Vale alimentação",
        type: "VALE_ALIMENTACAO",
        entraNoDisponivel: false,
      })
    );
    expect(res.status).toBe(200);
    expect(createAccount).toHaveBeenCalledWith(
      "house-1",
      expect.objectContaining({ entraNoDisponivel: false })
    );

    vi.mocked(createAccount).mockClear();
    const res2 = await POST_CONTAS(
      postRequest("http://localhost/api/contas", { name: "Poupança", type: "POUPANCA" })
    );
    expect(res2.status).toBe(200);
    expect(createAccount).toHaveBeenCalledWith(
      "house-1",
      expect.objectContaining({ entraNoDisponivel: true })
    );
  });

  it("NOVO-12: repassa entraNoDisponivel na edicao da conta", async () => {
    const res = await POST_CONTAS(
      postRequest("http://localhost/api/contas", {
        id: "conta-1",
        entraNoDisponivel: false,
      })
    );
    expect(res.status).toBe(200);
    expect(updateAccount).toHaveBeenCalledWith(
      "house-1",
      "conta-1",
      expect.objectContaining({ entraNoDisponivel: false })
    );
  });

  it("401 sem sessao", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);
    const res = await POST_CONTAS(
      postRequest("http://localhost/api/contas", {
        name: "Cartão",
        type: "CARTAO",
        division: "CASA",
        initialBalance: 0,
        cardLimit: 1000,
        closingDay: 10,
        dueDay: 20,
      })
    );
    expect(res.status).toBe(401);
    expect(createAccount).not.toHaveBeenCalled();
  });
});

describe("@regression POST /api/transacoes (boleto nasce pendente)", () => {
  it("repassa pago=false e dueDate ao createTransaction", async () => {
    const res = await POST_TRANSACOES(
      postRequest("http://localhost/api/transacoes", {
        accountId: "conta-1",
        categoryId: "cat-1",
        type: "expense",
        amount: 350,
        description: "Boleto da internet",
        date: "2026-12-18",
        pago: false,
        dueDate: "2026-12-25",
      })
    );
    expect(res.status).toBe(200);
    expect(createTransaction).toHaveBeenCalledWith(
      "house-1",
      expect.objectContaining({ pago: false, dueDate: "2026-12-25" })
    );
  });

  it("lancamento comum nao manda pago (nasce pago por padrao)", async () => {
    const res = await POST_TRANSACOES(
      postRequest("http://localhost/api/transacoes", {
        accountId: "conta-1",
        categoryId: "cat-1",
        type: "expense",
        amount: 80,
        description: "Mercado",
        date: "2026-12-18",
      })
    );
    expect(res.status).toBe(200);
    const arg = vi.mocked(createTransaction).mock.calls[0][1] as any;
    expect(arg.pago).toBeUndefined();
  });
});
