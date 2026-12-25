import { describe, expect, it } from "vitest";
import { estadoInicialLancar } from "@/lib/navegacao";
import { chaveCacheSino } from "@/lib/sino";
import { budgetUpsertSchema, goalUpdateSchema } from "@/lib/schemas";

const params = (qs: string) => new URLSearchParams(qs);

describe("Pacote 1 - deep links do Lancar", () => {
  it("Transferir do Extrato abre ja em transferencia", () => {
    expect(estadoInicialLancar(params("modo=transferir"))).toEqual({
      tipo: "transferencia",
      dividir: false,
    });
    expect(estadoInicialLancar(params("modo=transferencia")).tipo).toBe("transferencia");
  });

  it("+ Lancar dividido abre despesa com divisao ativa", () => {
    expect(estadoInicialLancar(params("dividir=1"))).toEqual({
      tipo: "despesa",
      dividir: true,
    });
  });

  it("sem parametro (ou lixo) abre lancamento comum", () => {
    expect(estadoInicialLancar(params(""))).toEqual({ tipo: "despesa", dividir: false });
    expect(estadoInicialLancar(params("modo=banana&dividir=0"))).toEqual({
      tipo: "despesa",
      dividir: false,
    });
  });
});

describe("Pacote 1 - cache do sininho por usuario+casa", () => {
  it("identidades diferentes tem chaves diferentes", () => {
    expect(chaveCacheSino("u1", "casa-a")).toBe("u1:casa-a");
    expect(chaveCacheSino("u2", "casa-a")).not.toBe(chaveCacheSino("u1", "casa-a"));
    expect(chaveCacheSino("u1", "casa-b")).not.toBe(chaveCacheSino("u1", "casa-a"));
  });

  it("sem identidade completa nao ha cache", () => {
    expect(chaveCacheSino(null, "casa-a")).toBeNull();
    expect(chaveCacheSino("u1", null)).toBeNull();
    expect(chaveCacheSino(undefined, undefined)).toBeNull();
    expect(chaveCacheSino("", "")).toBeNull();
  });
});

describe("Pacote 1 - campos que pareciam salvar", () => {
  it("editar meta aceita divisao e ja guardado (nao descarta em silencio)", () => {
    const parsed = goalUpdateSchema.parse({
      id: "g1",
      entityId: "e2",
      name: "Viagem",
      currentAmount: 1500,
    });
    expect(parsed.entityId).toBe("e2");
    expect(parsed.currentAmount).toBe(1500);
  });

  it("editar limite carrega o id para mover, nao duplicar", () => {
    const parsed = budgetUpsertSchema.parse({
      id: "b1",
      entityId: "e2",
      categoryId: "c2",
      month: 12,
      year: 2026,
      amount: 500,
    });
    expect(parsed.id).toBe("b1");
    expect(parsed.entityId).toBe("e2");
    expect(parsed.categoryId).toBe("c2");
  });
});
