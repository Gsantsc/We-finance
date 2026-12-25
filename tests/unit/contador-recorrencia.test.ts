import { describe, expect, it } from "vitest";
import { contadorRecorrencia } from "../../src/lib/contadorRecorrencia";

describe("contador de recorrencia com prazo", () => {
  it("T-Cross: 10 de 60 pagas em dez/2026, mesmo com 3 ocorrencias no app", () => {
    expect(
      contadorRecorrencia({
        inicio: "2026-03",
        fim: "2031-02",
        mesAtual: "2026-12",
        pagoEsteMes: true,
        ocorrenciasPagas: 3,
      })
    ).toEqual({ pagas: 10, total: 60, faltam: 50 });
  });

  it("mes atual ainda nao pago entra no faltam, nao nas pagas", () => {
    expect(
      contadorRecorrencia({
        inicio: "2026-03",
        fim: "2031-02",
        mesAtual: "2026-12",
        pagoEsteMes: false,
        ocorrenciasPagas: 2,
      })
    ).toEqual({ pagas: 9, total: 60, faltam: 51 });
  });

  it("cadastro no meio do contrato: ja pagas antes do inicio somam no total", () => {
    // Cadastrado em dez/2026 com 9 pagas antes; dezembro e a 10a.
    expect(
      contadorRecorrencia({
        inicio: "2026-12",
        fim: "2031-02",
        mesAtual: "2026-12",
        pagoEsteMes: true,
        parcelasPagasAntes: 9,
        ocorrenciasPagas: 1,
      })
    ).toEqual({ pagas: 10, total: 60, faltam: 50 });
  });

  it("sem fim: pagas decorridas, sem total", () => {
    expect(
      contadorRecorrencia({
        inicio: "2026-10",
        fim: null,
        mesAtual: "2026-12",
        pagoEsteMes: true,
      })
    ).toEqual({ pagas: 3, total: null, faltam: null });
  });

  it("encerrada: nao passa do total", () => {
    expect(
      contadorRecorrencia({
        inicio: "2026-01",
        fim: "2026-06",
        mesAtual: "2026-12",
        pagoEsteMes: false,
        ocorrenciasPagas: 6,
      })
    ).toEqual({ pagas: 6, total: 6, faltam: 0 });
  });

  it("ainda nao comecou: zero pagas", () => {
    expect(
      contadorRecorrencia({
        inicio: "2027-01",
        fim: "2027-12",
        mesAtual: "2026-12",
        pagoEsteMes: false,
      })
    ).toEqual({ pagas: 0, total: 12, faltam: 12 });
  });
});
