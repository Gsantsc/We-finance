import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Reenvio do e-mail de confirmacao (correcao da Fase 1): sem ele, quem
// teve o envio falhado ficava trancado fora - cadastrar de novo so
// devolve "E-mail ja cadastrado". A resposta e' sempre a mesma para nao
// virar oraculo de quem tem conta.
vi.mock("@/lib/repo", () => ({
  getUserByEmail: vi.fn(),
  createEmailVerificationToken: vi.fn(),
  invalidarTokensVerificacao: vi.fn(),
}));
vi.mock("@/lib/email", () => ({ sendVerificationEmail: vi.fn() }));

import {
  getUserByEmail,
  createEmailVerificationToken,
  invalidarTokensVerificacao,
} from "@/lib/repo";
import { sendVerificationEmail } from "@/lib/email";
import { POST } from "@/app/api/auth/reenviar-confirmacao/route";

function postRequest(body: unknown) {
  return new NextRequest("http://localhost/api/auth/reenviar-confirmacao", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.mocked(getUserByEmail).mockReset().mockResolvedValue(undefined);
  vi.mocked(createEmailVerificationToken).mockReset().mockResolvedValue("token-novo");
  vi.mocked(invalidarTokensVerificacao).mockReset().mockResolvedValue(undefined);
  vi.mocked(sendVerificationEmail).mockReset().mockResolvedValue(undefined);
});

describe("@regression POST /api/auth/reenviar-confirmacao", () => {
  it("e-mail desconhecido: mesma resposta generica, nada enviado", async () => {
    const res = await POST(postRequest({ email: "ninguem@ex.com" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(sendVerificationEmail).not.toHaveBeenCalled();
  });

  it("conta ja confirmada: nada enviado, mesma resposta", async () => {
    vi.mocked(getUserByEmail).mockResolvedValue({
      id: "u1",
      name: "Ana",
      email: "ana@ex.com",
      emailVerifiedAt: "2026-12-01T00:00:00Z",
    } as any);
    const res = await POST(postRequest({ email: "ana@ex.com" }));
    expect(res.status).toBe(200);
    expect(sendVerificationEmail).not.toHaveBeenCalled();
  });

  it("conta aguardando confirmacao: invalida o token antigo e envia um novo", async () => {
    vi.mocked(getUserByEmail).mockResolvedValue({
      id: "u1",
      name: "Ana",
      email: "ana@ex.com",
      emailVerifiedAt: null,
    } as any);
    const res = await POST(postRequest({ email: "ana@ex.com" }));
    expect(res.status).toBe(200);
    expect(invalidarTokensVerificacao).toHaveBeenCalledWith("u1");
    expect(createEmailVerificationToken).toHaveBeenCalledWith("u1");
    expect(sendVerificationEmail).toHaveBeenCalledWith("ana@ex.com", "Ana", "token-novo");
  });

  it("falha no envio nao vaza: continua 200 generico", async () => {
    vi.mocked(getUserByEmail).mockResolvedValue({
      id: "u1",
      name: "Ana",
      email: "ana@ex.com",
      emailVerifiedAt: null,
    } as any);
    vi.mocked(sendVerificationEmail).mockRejectedValue(new Error("Resend fora do ar"));
    const res = await POST(postRequest({ email: "ana@ex.com" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
  });
});
