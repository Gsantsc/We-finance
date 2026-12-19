import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/repo", () => ({
  createPendingUser: vi.fn(),
  createHousehold: vi.fn(),
  addHouseholdMember: vi.fn(),
  createEmailVerificationToken: vi.fn(),
  getUserByEmail: vi.fn(),
  findHouseholdByInviteCode: vi.fn(),
  countHouseholdMembers: vi.fn(),
}));
vi.mock("@/lib/email", () => ({ sendVerificationEmail: vi.fn() }));

import {
  createPendingUser,
  addHouseholdMember,
  createEmailVerificationToken,
  getUserByEmail,
  findHouseholdByInviteCode,
  countHouseholdMembers,
} from "@/lib/repo";
import { POST } from "@/app/api/auth/registrar/route";

const URL = "http://localhost/api/auth/registrar";
const CONVITE = "aabbccddeeff0011";

function postRequest(body: unknown) {
  return new NextRequest(URL, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "1.2.3.4" },
    body: JSON.stringify(body),
  });
}

const cadastro = { tipo: "UNICA", name: "Bia", email: "bia@exemplo.com", inviteCode: CONVITE };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getUserByEmail).mockResolvedValue(undefined);
  vi.mocked(createPendingUser).mockResolvedValue({ id: "u-bia" } as any);
  vi.mocked(createEmailVerificationToken).mockResolvedValue("token");
});

describe("cadastro por convite de casa (com expiracao)", () => {
  it("convite expirado/regenerado: 404 e NENHUM usuario orfao e criado", async () => {
    // findHouseholdByInviteCode devolve undefined para codigo
    // expirado ou regenerado (o codigo antigo nao existe mais).
    vi.mocked(findHouseholdByInviteCode).mockResolvedValue(undefined);
    const res = await POST(postRequest(cadastro));
    expect(res.status).toBe(404);
    const corpo = await res.json();
    expect(corpo.message).toContain("Convite inválido ou expirado");
    expect(createPendingUser).not.toHaveBeenCalled();
    expect(addHouseholdMember).not.toHaveBeenCalled();
  });

  it("casa cheia: 409 sem criar usuario", async () => {
    vi.mocked(findHouseholdByInviteCode).mockResolvedValue({ id: "casa-1" } as any);
    vi.mocked(countHouseholdMembers).mockResolvedValue(2);
    const res = await POST(postRequest(cadastro));
    expect(res.status).toBe(409);
    expect(createPendingUser).not.toHaveBeenCalled();
  });

  it("convite valido: entra na casa que convidou", async () => {
    vi.mocked(findHouseholdByInviteCode).mockResolvedValue({ id: "casa-1" } as any);
    vi.mocked(countHouseholdMembers).mockResolvedValue(1);
    const res = await POST(postRequest(cadastro));
    expect(res.status).toBe(200);
    expect(createPendingUser).toHaveBeenCalledOnce();
    expect(addHouseholdMember).toHaveBeenCalledWith("casa-1", "u-bia");
  });
});
