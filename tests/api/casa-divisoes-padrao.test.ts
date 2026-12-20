import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Divisoes padrao (2.2.0 Fatia 6) - contrato da acao
// "criar-divisoes-padrao" de POST /api/casa com o repo mockado: a
// casa e a pessoa saem sempre da sessao (nunca do corpo), e a
// resposta traz o que foi criado + o estado do setup para a tela
// marcar o passo feito sem outra chamada. A logica de nao duplicar
// e provada nas regras puras (tests/unit/divisoes.test.ts) e no
// banco descartavel (scripts/e2e-f6.mts).

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/repo", () => ({
  getHousehold: vi.fn(),
  listHouseholdMembers: vi.fn(),
  regenerateInviteCode: vi.fn(),
  countHouseholdMembers: vi.fn(),
  updateHouseholdPixKey: vi.fn(),
  marcarSetup: vi.fn(),
  criarDivisoesPadrao: vi.fn(),
  estadoSetup: vi.fn(),
}));

import { getServerSession } from "next-auth";
import * as repo from "@/lib/repo";
import { POST } from "@/app/api/casa/route";

const sessao = {
  user: { id: "user-dono", householdId: "house-1", mustChangePassword: false },
};

function req(body: unknown) {
  return new NextRequest("http://localhost/api/casa", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getServerSession).mockResolvedValue(sessao as any);
});

describe("POST /api/casa (criar-divisoes-padrao)", () => {
  it("cria na casa da sessao, para a pessoa da sessao, e devolve o setup atualizado", async () => {
    vi.mocked(repo.criarDivisoesPadrao).mockResolvedValue({
      criadas: [
        { id: "d1", name: "Casa", type: "CASA", ownerId: null },
        { id: "d2", name: "Pessoal", type: "PESSOAL", ownerId: "user-dono" },
      ],
      divisoes: [
        { id: "d1", name: "Casa", type: "CASA", ownerId: null },
        { id: "d2", name: "Pessoal", type: "PESSOAL", ownerId: "user-dono" },
      ],
    } as any);
    vi.mocked(repo.estadoSetup).mockResolvedValue({
      mostrar: true,
      divisoes: { casa: true, pessoal: true },
      passos: [{ id: "divisoes", feito: true }],
    } as any);

    // Corpo tentando apontar outra casa/pessoa: ignorado.
    const res = await POST(
      req({ acao: "criar-divisoes-padrao", householdId: "casa-alheia", userId: "outra-pessoa" })
    );
    expect(res.status).toBe(200);
    expect(repo.criarDivisoesPadrao).toHaveBeenCalledWith("house-1", "user-dono");
    expect(repo.estadoSetup).toHaveBeenCalledWith("house-1", "user-dono");
    const corpo = await res.json();
    expect(corpo.criadas.map((c: any) => c.name)).toEqual(["Casa", "Pessoal"]);
    expect(corpo.setup.passos[0]).toEqual({ id: "divisoes", feito: true });
  });

  it("segundo toque nao duplica: criadas vazias e setup feito", async () => {
    vi.mocked(repo.criarDivisoesPadrao).mockResolvedValue({
      criadas: [],
      divisoes: [{ id: "d1", name: "Casa", type: "CASA", ownerId: null }],
    } as any);
    vi.mocked(repo.estadoSetup).mockResolvedValue({
      mostrar: false,
      divisoes: { casa: true, pessoal: true },
      passos: [{ id: "divisoes", feito: true }],
    } as any);

    const res = await POST(req({ acao: "criar-divisoes-padrao" }));
    expect(res.status).toBe(200);
    const corpo = await res.json();
    expect(corpo.criadas).toEqual([]);
  });

  it("sem sessao, nao cria nada", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null as any);
    const res = await POST(req({ acao: "criar-divisoes-padrao" }));
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(repo.criarDivisoesPadrao).not.toHaveBeenCalled();
  });
});
