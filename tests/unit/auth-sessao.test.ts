import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/repo", () => ({
  getUserByEmail: vi.fn(),
  sessaoDoUsuario: vi.fn(),
}));

import { authOptions } from "@/lib/auth";
import { sessaoDoUsuario } from "@/lib/repo";

const jwt = authOptions.callbacks!.jwt!;
const session = authOptions.callbacks!.session!;

beforeEach(() => {
  vi.mocked(sessaoDoUsuario).mockReset();
});

describe("revogacao de sessao (session_version)", () => {
  it("login novo grava a versao da sessao e a casa no token", async () => {
    vi.mocked(sessaoDoUsuario).mockResolvedValue({ sessionVersion: 3, mustChangePassword: false, householdId: "casa-1", casaApagada: false });
    const token = await jwt({
      token: {} as any,
      user: { id: "u1", mustChangePassword: false, sessionVersion: 3 } as any,
    } as any);
    expect(token.sv).toBe(3);
    expect(token.householdId).toBe("casa-1");
  });

  it("token emitido antes da troca de senha e recusado (versao mudou)", async () => {
    // Troca/reset/remocao incrementam session_version no banco: o
    // token antigo carrega sv=1, o banco ja esta em 2.
    vi.mocked(sessaoDoUsuario).mockResolvedValue({ sessionVersion: 2, mustChangePassword: false, householdId: "casa-1", casaApagada: false });
    const token = await jwt({ token: { id: "u1", sv: 1 } as any } as any);
    expect(token.id).toBeUndefined(); // claims vazios = token revogado
  });

  it("token sem a claim sv (emitido antes da 2.1.0) e recusado", async () => {
    vi.mocked(sessaoDoUsuario).mockResolvedValue({ sessionVersion: 1, mustChangePassword: false, householdId: "casa-1", casaApagada: false });
    const token = await jwt({ token: { id: "u1" } as any } as any);
    expect(token.id).toBeUndefined(); // claims vazios = token revogado
  });

  it("sessao nova (login depois da troca) funciona", async () => {
    vi.mocked(sessaoDoUsuario).mockResolvedValue({ sessionVersion: 2, mustChangePassword: false, householdId: "casa-1", casaApagada: false });
    const token = await jwt({ token: { id: "u1", sv: 2 } as any } as any);
    expect(token.id).toBeDefined();
    expect(token.householdId).toBe("casa-1");
  });

  it("membro removido perde a casa na leitura seguinte", async () => {
    vi.mocked(sessaoDoUsuario).mockResolvedValue({ sessionVersion: 5, mustChangePassword: false, householdId: null, casaApagada: false });
    const token = await jwt({ token: { id: "u2", sv: 5, householdId: "casa-1" } as any } as any);
    expect(token.householdId).toBeNull();
  });

  it("outro membro da mesma casa nao e afetado pela remocao", async () => {
    vi.mocked(sessaoDoUsuario).mockResolvedValue({ sessionVersion: 1, mustChangePassword: false, householdId: "casa-1", casaApagada: false });
    const token = await jwt({ token: { id: "u1", sv: 1 } as any } as any);
    expect(token.id).toBeDefined();
    expect(token.householdId).toBe("casa-1");
  });

  it("usuario apagado invalida o token", async () => {
    vi.mocked(sessaoDoUsuario).mockResolvedValue(null);
    const token = await jwt({ token: { id: "u9", sv: 1 } as any } as any);
    expect(token.id).toBeUndefined(); // claims vazios = token revogado
  });

  it("casa apagada: token sem householdId e com casaApagada (2.2.0 Fatia 3a)", async () => {
    vi.mocked(sessaoDoUsuario).mockResolvedValue({ sessionVersion: 2, mustChangePassword: false, householdId: null, casaApagada: true });
    const token = await jwt({ token: { id: "u1", sv: 2, householdId: "casa-1" } as any } as any);
    expect(token.householdId).toBeNull();
    expect(token.casaApagada).toBe(true);
  });

  it("sem casa e sem casa apagada: casaApagada fica falso", async () => {
    vi.mocked(sessaoDoUsuario).mockResolvedValue({ sessionVersion: 5, mustChangePassword: false, householdId: null, casaApagada: false });
    const token = await jwt({ token: { id: "u2", sv: 5 } as any } as any);
    expect(token.householdId).toBeNull();
    expect(token.casaApagada).toBe(false);
  });

  it("sessao de token revogado nao tem usuario (API responde 401)", async () => {
    const s = await session({
      session: { user: { name: "Ana" }, expires: "x" } as any,
      token: null as any,
    } as any);
    expect((s as any).user).toBeUndefined();
  });
});
