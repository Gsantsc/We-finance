import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Trava do "apagar dados" (2.2.0 Fatia 3a) - contrato das rotas com o
// repo mockado: cada recusa do repo (sem backup, nao-owner, nome ou
// senha errados, fora da graca) chega na tela com o status e a
// mensagem certos, e nada vaza sobre qual parte da confirmacao
// errou. A logica de verdade (contagens = banco, restaurar identico
// ao centavo, purge) e provada no banco descartavel
// (scripts/prova-3a-descartavel.mjs).

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/repo", () => ({
  exportarDadosDaCasa: vi.fn(),
  registrarBackupBaixado: vi.fn(),
  previewExclusaoCasa: vi.fn(),
  apagarCasaComTrava: vi.fn(),
  estadoCasaApagada: vi.fn(),
  restaurarCasa: vi.fn(),
  restaurarExclusao: vi.fn(),
  listBills: vi.fn(),
}));

import { getServerSession } from "next-auth";
import { ApiError } from "@/lib/errors";
import { MENSAGEM_CONFIRMACAO_INVALIDA } from "@/lib/apagarDados";
import * as repo from "@/lib/repo";
import { DELETE as DELETE_DADOS, GET as GET_DADOS } from "@/app/api/casa/dados/route";
import { GET as GET_PREVIEW } from "@/app/api/casa/dados/preview/route";
import { GET as GET_RESTAURAR, POST as POST_RESTAURAR } from "@/app/api/casa/restaurar/route";
import { POST as POST_DESFAZER } from "@/app/api/exclusoes/[id]/restaurar/route";
import { GET as GET_CONTAS_PAGAR } from "@/app/api/contas-a-pagar/route";

const sessaoOwner = {
  user: { id: "user-dono", householdId: "house-1", mustChangePassword: false },
};

function req(metodo: string, caminho: string, body?: unknown) {
  return new NextRequest(`http://localhost/api/${caminho}`, {
    method: metodo,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getServerSession).mockResolvedValue(sessaoOwner as any);
});

describe("GET /api/casa/dados/preview", () => {
  it("devolve as contagens da casa da sessao", async () => {
    vi.mocked(repo.previewExclusaoCasa).mockResolvedValue({
      casa: { nome: "Casa Um" },
      contagens: { lancamentos: 19, contasECartoes: 3, membros: 2 },
      backupValido: false,
      podeApagar: true,
    } as any);
    const res = await GET_PREVIEW();
    expect(res.status).toBe(200);
    const corpo = await res.json();
    expect(corpo.contagens.lancamentos).toBe(19);
    expect(repo.previewExclusaoCasa).toHaveBeenCalledWith("house-1", "user-dono");
  });

  it("sem sessao -> 401", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null as any);
    const res = await GET_PREVIEW();
    expect(res.status).toBe(401);
  });
});

describe("GET /api/casa/dados (backup)", () => {
  it("baixa o JSON e registra o backup baixado", async () => {
    vi.mocked(repo.exportarDadosDaCasa).mockResolvedValue({ casa: { id: "house-1" } } as any);
    const res = await GET_DADOS();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("attachment");
    expect(repo.registrarBackupBaixado).toHaveBeenCalledWith("house-1");
  });
});

describe("DELETE /api/casa/dados (apagar com trava)", () => {
  const corpo = { nomeCasa: "Casa Um", senha: "segredo" };

  it("sem backup recente -> 400 e nada apaga", async () => {
    vi.mocked(repo.apagarCasaComTrava).mockRejectedValue(
      new ApiError("Baixe o backup da casa antes de apagar. Ele é a sua cópia dos dados.", 400, "VALIDACAO")
    );
    const res = await DELETE_DADOS(req("DELETE", "casa/dados", corpo));
    expect(res.status).toBe(400);
    expect((await res.json()).message).toContain("backup");
  });

  it("membro nao-owner -> 403", async () => {
    vi.mocked(repo.apagarCasaComTrava).mockRejectedValue(
      new ApiError("Só quem criou a casa pode apagar a casa.", 403)
    );
    const res = await DELETE_DADOS(req("DELETE", "casa/dados", corpo));
    expect(res.status).toBe(403);
  });

  it("nome errado e senha errada -> o MESMO erro generico", async () => {
    vi.mocked(repo.apagarCasaComTrava).mockRejectedValue(
      new ApiError(MENSAGEM_CONFIRMACAO_INVALIDA, 400, "VALIDACAO")
    );
    const nomeErrado = await DELETE_DADOS(
      req("DELETE", "casa/dados", { nomeCasa: "Outra Casa", senha: "segredo" })
    );
    const senhaErrada = await DELETE_DADOS(
      req("DELETE", "casa/dados", { nomeCasa: "Casa Um", senha: "errada" })
    );
    expect(nomeErrado.status).toBe(400);
    expect(senhaErrada.status).toBe(400);
    expect(await nomeErrado.json()).toEqual(await senhaErrada.json());
  });

  it("corpo sem nome/senha -> 400 de validacao, repo nem e chamado", async () => {
    const res = await DELETE_DADOS(req("DELETE", "casa/dados", {}));
    expect(res.status).toBe(400);
    expect(repo.apagarCasaComTrava).not.toHaveBeenCalled();
  });

  it("confirmacao certa -> 200 com a data em que a graca expira", async () => {
    vi.mocked(repo.apagarCasaComTrava).mockResolvedValue({
      ok: true,
      apagadoEm: "2026-12-19T20:00:00.000Z",
      expiraEm: "2027-01-18T20:00:00.000Z",
      contagens: { lancamentos: 19 },
    } as any);
    const res = await DELETE_DADOS(req("DELETE", "casa/dados", corpo));
    expect(res.status).toBe(200);
    expect((await res.json()).expiraEm).toBe("2027-01-18T20:00:00.000Z");
    expect(repo.apagarCasaComTrava).toHaveBeenCalledWith("house-1", "user-dono", corpo);
  });
});

describe("casa apagada nao entra no app", () => {
  it("sessao com casaApagada -> 404 nas rotas de dados", async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: "user-dono", householdId: null, casaApagada: true, mustChangePassword: false },
    } as any);
    const res = await GET_CONTAS_PAGAR();
    expect(res.status).toBe(404);
    expect(repo.listBills).not.toHaveBeenCalled();
  });
});

describe("restaurar a casa", () => {
  it("GET mostra o estado da graca para quem esta logado", async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: "user-dono", householdId: null, casaApagada: true, mustChangePassword: false },
    } as any);
    vi.mocked(repo.estadoCasaApagada).mockResolvedValue({
      apagada: true,
      nomeCasa: "Casa Um",
      apagadoEm: "2026-12-19T20:00:00.000Z",
      expiraEm: "2027-01-18T20:00:00.000Z",
      podeRestaurar: true,
    } as any);
    const res = await GET_RESTAURAR();
    expect(res.status).toBe(200);
    expect((await res.json()).podeRestaurar).toBe(true);
  });

  it("POST com senha certa restaura", async () => {
    vi.mocked(repo.restaurarCasa).mockResolvedValue({ ok: true } as any);
    const res = await POST_RESTAURAR(req("POST", "casa/restaurar", { senha: "segredo" }));
    expect(res.status).toBe(200);
    expect(repo.restaurarCasa).toHaveBeenCalledWith("user-dono", "segredo");
  });

  it("fora da graca (ou nao foi quem apagou) -> 404", async () => {
    vi.mocked(repo.restaurarCasa).mockRejectedValue(new ApiError("Casa não encontrada", 404));
    const res = await POST_RESTAURAR(req("POST", "casa/restaurar", { senha: "segredo" }));
    expect(res.status).toBe(404);
  });
});

describe("desfazer exclusao do dia a dia", () => {
  it("restaura o retrato da propria casa", async () => {
    vi.mocked(repo.restaurarExclusao).mockResolvedValue({ ok: true, tipo: "lancamento" } as any);
    const res = await POST_DESFAZER(req("POST", "exclusoes/exc-1/restaurar", {}), {
      params: Promise.resolve({ id: "exc-1" }),
    });
    expect(res.status).toBe(200);
    expect(repo.restaurarExclusao).toHaveBeenCalledWith("house-1", "exc-1");
  });

  it("retrato de outra casa -> 404", async () => {
    vi.mocked(repo.restaurarExclusao).mockRejectedValue(new ApiError("Exclusão não encontrada", 404));
    const res = await POST_DESFAZER(req("POST", "exclusoes/exc-b/restaurar", {}), {
      params: Promise.resolve({ id: "exc-b" }),
    });
    expect(res.status).toBe(404);
  });
});
