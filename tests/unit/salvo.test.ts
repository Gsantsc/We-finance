import { describe, expect, it } from "vitest";
import {
  deveMostrarSelo,
  editarOtimista,
  inserirOtimista,
  removerOtimista,
  reverterEdicao,
  rotuloSelo,
} from "@/lib/salvo";

// F5c: selo "✓ Salvo" central (postJson/patchJson) + otimista
// criar/editar/marcar com reversao em erro. Apagar nao tem selo nem
// otimista - espera o servidor (Desfazer precisa do id real).
describe("deveMostrarSelo (F5c)", () => {
  it("salvamentos do dia a dia mostram o selo", () => {
    expect(deveMostrarSelo("/api/transacoes", {})).toBe(true);
    expect(deveMostrarSelo("/api/contas-a-pagar/lista", { id: "1", pago: true })).toBe(true);
    expect(deveMostrarSelo("/api/dividir", { ids: ["1"], acertado: true })).toBe(true);
    expect(deveMostrarSelo("/api/metas/aportes", {})).toBe(true);
    expect(deveMostrarSelo("/api/regras", { id: "1", active: false })).toBe(true);
    expect(deveMostrarSelo("/api/transacoes/importar", {})).toBe(true);
    expect(deveMostrarSelo("/api/casa", { acao: "pix", pixKey: "x" })).toBe(true);
    expect(deveMostrarSelo("/api/casa", { acao: "criar-divisoes-padrao" })).toBe(true);
  });

  it("auth nao mostra selo (feedback proprio + redireciona)", () => {
    expect(deveMostrarSelo("/api/auth/registrar", {})).toBe(false);
    expect(deveMostrarSelo("/api/auth/esqueci-senha", {})).toBe(false);
    expect(deveMostrarSelo("/api/auth/redefinir-senha", {})).toBe(false);
    expect(deveMostrarSelo("/api/auth/trocar-senha", {})).toBe(false);
  });

  it("preview nao salva nada: sem selo", () => {
    expect(deveMostrarSelo("/api/transacoes/importar/preview", {})).toBe(false);
  });

  it("consulta de receitas do sininho (POST automatico ao montar): sem selo (VIS-10)", () => {
    expect(deveMostrarSelo("/api/sino/receitas", {})).toBe(false);
  });

  it("gerar fixas do mes e automatico ao abrir a tela: sem selo", () => {
    expect(deveMostrarSelo("/api/contas-a-pagar/gerar?mes=2026-12", {})).toBe(false);
  });

  it("restaurar exclusao ja tem o aviso proprio: sem selo", () => {
    expect(deveMostrarSelo("/api/exclusoes/abc-123/restaurar", {})).toBe(false);
  });

  it("regenerar convite e setup nao sao salvamento: sem selo", () => {
    expect(deveMostrarSelo("/api/casa", { acao: "regenerar" })).toBe(false);
    expect(deveMostrarSelo("/api/casa", { acao: "setup-concluir" })).toBe(false);
    expect(deveMostrarSelo("/api/casa", { acao: "setup-dispensar" })).toBe(false);
  });

  it("fora da API nao mostra selo", () => {
    expect(deveMostrarSelo("https://exemplo.com/hook", {})).toBe(false);
  });
});

describe("rotuloSelo (F5c)", () => {
  it("mostra a hora de Sao Paulo no formato HH:MM", () => {
    // 17:32 UTC = 14:32 em America/Sao_Paulo (UTC-3).
    expect(rotuloSelo(new Date("2026-12-25T17:32:00Z"))).toBe("✓ Salvo às 14:32");
  });

  it("hora com zero a esquerda", () => {
    expect(rotuloSelo(new Date("2026-12-25T12:05:00Z"))).toBe("✓ Salvo às 09:05");
  });
});

describe("otimista (F5c)", () => {
  const lista = [
    { id: "a", date: "2026-12-20", description: "Mercado", amount: -240 },
    { id: "b", date: "2026-12-10", description: "Cinema", amount: -60 },
  ];

  it("inserirOtimista entra na posicao pela data (recente primeiro)", () => {
    const nova = inserirOtimista(lista, {
      id: "otimista-1",
      date: "2026-12-15",
      description: "Padaria",
      amount: -30,
    });
    expect(nova.map((i) => i.id)).toEqual(["a", "otimista-1", "b"]);
    expect(lista).toHaveLength(2); // nao muta a lista original
  });

  it("inserirOtimista no topo e no fim", () => {
    expect(
      inserirOtimista(lista, { id: "x", date: "2026-12-25", description: "", amount: 1 })[0].id
    ).toBe("x");
    expect(
      inserirOtimista(lista, { id: "y", date: "2026-12-01", description: "", amount: 1 }).at(-1)?.id
    ).toBe("y");
  });

  it("removerOtimista desfaz a criacao recusada pelo servidor", () => {
    const comOtimista = inserirOtimista(lista, {
      id: "otimista-1",
      date: "2026-12-15",
      description: "Padaria",
      amount: -30,
    });
    expect(removerOtimista(comOtimista, "otimista-1")).toEqual(lista);
  });

  it("editarOtimista aplica e guarda o anterior; reverterEdicao restaura", () => {
    const { lista: editada, anterior } = editarOtimista(lista, "a", {
      description: "Mercado grande",
      amount: -300,
    });
    expect(editada[0]).toMatchObject({ description: "Mercado grande", amount: -300 });
    expect(anterior).toEqual(lista[0]);
    expect(reverterEdicao(editada, anterior!)).toEqual(lista);
  });

  it("editarOtimista em item inexistente nao mexe na lista", () => {
    const { lista: mesma, anterior } = editarOtimista(lista, "zzz", { amount: 1 });
    expect(mesma).toBe(lista);
    expect(anterior).toBeNull();
  });
});
