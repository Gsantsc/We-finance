import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));

import { getServerSession } from "next-auth";
import { GET, POST } from "@/app/api/csp-report/route";
import { NextRequest } from "next/server";

// SEG-14: POST segue aberto (o navegador reporta sem sessao);
// GET (a leitura do resumo) exige login.
describe("@critical /api/csp-report", () => {
  beforeEach(() => {
    vi.mocked(getServerSession).mockReset();
  });

  it("POST sem login aceita o report (204)", async () => {
    const req = new NextRequest("http://localhost/api/csp-report", {
      method: "POST",
      headers: { "content-type": "application/csp-report" },
      body: JSON.stringify({ "csp-report": { "violated-directive": "script-src 'self'" } }),
    });
    const res = await POST(req);
    expect(res.status).toBe(204);
  });

  it("GET sem login devolve 401 JSON", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(401);
    const corpo = await res.json();
    expect(corpo.code).toBe("NAO_AUTENTICADO");
  });

  it("GET com login devolve o resumo", async () => {
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: "u1" } } as any);
    const res = await GET();
    expect(res.status).toBe(200);
    const corpo = await res.json();
    expect(typeof corpo.total).toBe("number");
  });
});
