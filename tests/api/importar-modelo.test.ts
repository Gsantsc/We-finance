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

// Arquivo multi-conta do modelo: receita numa conta, transferência
// para outra e pagamento de fatura — sem accountId (cada linha
// resolve a sua conta pelo nome).
const linhasModelo = [
  { date: "2026-12-05", description: "Salário", amount: 5000, tipo: "receita", contaNome: "Conta Corrente", pago: true },
  { date: "2026-12-07", description: "Reserva", amount: -1000, tipo: "transferencia", contaNome: "Conta Corrente", contaDestinoNome: "Reserva CDI", pago: true },
  { date: "2026-12-10", description: "Fatura", amount: -1250, tipo: "pagamento_fatura", contaNome: "Conta Corrente", contaDestinoNome: "Cartão Azul", faturaMonth: "2026-11", pago: true },
  { date: "2026-12-12", description: "TV", amount: -300, tipo: "despesa", contaNome: "Cartão Azul", parcela: { atual: 1, total: 3 }, pago: true },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getServerSession).mockResolvedValue(session as any);
});

describe("POST /api/transacoes/importar (modelo multi-conta)", () => {
  it("aceita arquivo sem accountId e repassa tipo/destino/parcela", async () => {
    vi.mocked(importTransactions).mockResolvedValue({
      batchId: "b1", created: 4, skipped: 0, transferencias: 1, pagamentosFatura: 1, pendentes: 0,
    } as any);
    const res = await POST_IMPORTAR(
      postRequest("http://localhost/api/transacoes/importar", { format: "xlsx", filename: "modelo.xlsx", rows: linhasModelo })
    );
    expect(res.status).toBe(200);
    expect(importTransactions).toHaveBeenCalledWith(
      "house-1",
      expect.objectContaining({
        accountId: null,
        format: "xlsx",
        rows: expect.arrayContaining([
          expect.objectContaining({ tipo: "transferencia", contaDestinoNome: "Reserva CDI" }),
          expect.objectContaining({ tipo: "pagamento_fatura", faturaMonth: "2026-11" }),
          expect.objectContaining({ parcela: { atual: 1, total: 3 } }),
        ]),
      })
    );
  });

  it("recusa tipo desconhecido", async () => {
    const res = await POST_IMPORTAR(
      postRequest("http://localhost/api/transacoes/importar", {
        rows: [{ date: "2026-12-05", description: "X", amount: -10, tipo: "emprestimo" }],
      })
    );
    expect(res.status).toBe(400);
    expect(importTransactions).not.toHaveBeenCalled();
  });

  it("recusa mês de fatura malformado", async () => {
    const res = await POST_IMPORTAR(
      postRequest("http://localhost/api/transacoes/importar", {
        rows: [{ date: "2026-12-05", description: "X", amount: -10, tipo: "pagamento_fatura", faturaMonth: "11/2026" }],
      })
    );
    expect(res.status).toBe(400);
  });
});

describe("POST /api/transacoes/importar/preview (modelo)", () => {
  it("devolve linhas resolvidas, pares e duplicados compatíveis", async () => {
    vi.mocked(previewImportacao).mockResolvedValue({
      linhas: [
        { indice: 0, duplicado: false },
        { indice: 1, duplicado: true },
      ],
      pares: [{ tipo: "transferencia", saidaIndice: 0, entradaIndice: 1, existenteId: null, diasDiferenca: 0, motivo: "x" }],
      contas: [],
    } as any);
    const res = await POST_PREVIEW(
      postRequest("http://localhost/api/transacoes/importar/preview", { rows: linhasModelo })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.pares).toHaveLength(1);
    expect(body.duplicados).toEqual([false, true]);
    expect(previewImportacao).toHaveBeenCalledWith(
      "house-1",
      expect.objectContaining({ accountId: null })
    );
  });
});
