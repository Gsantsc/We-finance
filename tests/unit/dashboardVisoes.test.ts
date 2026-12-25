import { describe, expect, it } from "vitest";
import { janelaPeriodo, variacaoPct } from "@/lib/dashboardVisoesCalc";
describe("dashboard visoes", () => {
  it("janela atual e anterior de mesmo tamanho", () => {
    expect(janelaPeriodo("2026-12", 6)).toEqual({ meses: 6, inicio: "2026-07", fim: "2026-12", inicioAnterior: "2026-01", fimAnterior: "2026-06" });
    expect(janelaPeriodo("2026-01", 3).inicio).toBe("2025-11");
    expect(janelaPeriodo("2026-12", 99).meses).toBe(6);
  });
  it("variacao", () => {
    expect(variacaoPct(150, 100)).toBe(50);
    expect(variacaoPct(50, 100)).toBe(-50);
    expect(variacaoPct(10, 0)).toBeNull();
    expect(variacaoPct(0, 0)).toBe(0);
  });
});
