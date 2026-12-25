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
import { marcasEixo, preencherFluxoDiario, valorCurtoGrafico } from "@/lib/dashboardVisoesCalc";
describe("rotulos dos graficos", () => {
  it("valor curto de eixo", () => {
    expect(valorCurtoGrafico(16422.49)).toBe("16,4 mil");
    expect(valorCurtoGrafico(250)).toBe("250");
    expect(valorCurtoGrafico(-1500)).toBe("−1,5 mil");
    expect(valorCurtoGrafico(2_500_000)).toBe("2,5 mi");
  });
  it("marcas do eixo incluem zero e extremos", () => {
    expect(marcasEixo(1000)).toEqual([1000, 750, 500, 250, 0]);
    expect(marcasEixo(800, -200)).toEqual([800, 550, 300, 50, -200]);
  });
  it("fluxo completa dias sem movimento carregando o acumulado", () => {
    const f = preencherFluxoDiario("2026-12", [
      { date: "2026-12-02", entradas: 100, saidas: 0, acumulado: 100 },
      { date: "2026-12-05", entradas: 0, saidas: 40, acumulado: 60 },
    ], 6);
    expect(f).toHaveLength(6);
    expect(f[0]).toEqual({ date: "2026-12-01", entradas: 0, saidas: 0, acumulado: 0 });
    expect(f[3].acumulado).toBe(100);
    expect(f[5].acumulado).toBe(60);
  });
});
