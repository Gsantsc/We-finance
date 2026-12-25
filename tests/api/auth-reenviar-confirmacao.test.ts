import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Reenvio do convite de definir senha (Pacote 1): sem ele, quem
// teve o envio falhado ficava trancado fora - cadastrar de novo so
// devolve "E-mail ja cadastrado". A resposta e' sempre a mesma para nao
// virar oraculo de quem tem conta.
vi.mock("@/lib/repo", () => ({
  getUserByEmail: vi.fn(),
  createPasswordResetToken: vi.fn(),
}));
vi.mock("@/lib/email", () => ({ sendConviteDefinirSenhaEmail: vi.fn() }));

import { getUserByEmail, createPasswordResetToken } from "@/lib/repo";
import { sendConviteDefinirSenhaEmail } from "@/lib/email";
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
  vi.mocked(createPasswordResetToken).mockReset().mockResolvedValue("token-novo");
  vi.mocked(sendConviteDefinirSenhaEmail).mockReset().mockResolvedValue(undefined);
});

describe("@regression POST /api/auth/reenviar-confirmacao", () => {
  it("e-mail desconhecido: mesma resposta generica, nada enviado", async () => {
    const res = await POST(postRequest({ email: "ninguem@ex.com" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(sendConviteDefinirSenhaEmail).not.toHaveBeenCalled();
  });

  it("conta com senha ja definida: nada enviado, mesma resposta", async () => {
    vi.mocked(getUserByEmail).mockResolvedValue({
      id: "u1",
      name: "Ana",
      email: "ana@ex.com",
      emailVerifiedAt: "2026-12-01T00:00:00Z",
      mustChangePassword: false,
    } as any);
    const res = await POST(postRequest({ email: "ana@ex.com" }));
    expect(res.status).toBe(200);
    expect(sendConviteDefinirSenhaEmail).not.toHaveBeenCalled();
  });

  it("conta aguardando definir senha: envia convite novo de 7 dias", async () => {
    vi.mocked(getUserByEmail).mockResolvedValue({
      id: "u1",
      name: "Ana",
      email: "ana@ex.com",
      emailVerifiedAt: null,
      mustChangePassword: true,
    } as any);
    const res = await POST(postRequest({ email: "ana@ex.com" }));
    expect(res.status).toBe(200);
    // createPasswordResetToken invalida os tokens anteriores do usuario.
    expect(createPasswordResetToken).toHaveBeenCalledWith(
      "u1",
      expect.anything(),
      7 * 24 * 60 * 60 * 1000
    );
    expect(sendConviteDefinirSenhaEmail).toHaveBeenCalledWith("ana@ex.com", "Ana", "token-novo");
  });

  it("falha no envio nao vaza: continua 200 generico", async () => {
    vi.mocked(getUserByEmail).mockResolvedValue({
      id: "u1",
      name: "Ana",
      email: "ana@ex.com",
      emailVerifiedAt: null,
      mustChangePassword: true,
    } as any);
    vi.mocked(sendConviteDefinirSenhaEmail).mockRejectedValue(new Error("Resend fora do ar"));
    const res = await POST(postRequest({ email: "ana@ex.com" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
  });
});
