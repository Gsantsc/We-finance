import { describe, expect, it } from "vitest";
import { frasePrevisaoMeta, previsaoMeta, ritmoMensalMeta } from "@/lib/metaPrevisao";

describe("ritmoMensalMeta (UX-13)", () => {
  it("usa o planejado quando existe", () => {
    expect(ritmoMensalMeta(300, 999)).toBe(300);
  });
  it("sem planejado, usa o aporte deste mês", () => {
    expect(ritmoMensalMeta(0, 150)).toBe(150);
  });
  it("sem nenhum dos dois, ritmo zero (sem previsão)", () => {
    expect(ritmoMensalMeta(0, 0)).toBe(0);
  });
});

describe("previsaoMeta (UX-13)", () => {
  it("calcula os meses arredondando para cima", () => {
    const p = previsaoMeta({ restante: 1000, ritmoMensal: 300, prazo: null, hoje: "2026-12-27" });
    expect(p?.meses).toBe(4);
    expect(p?.alcancaNoPrazo).toBeNull();
  });
  it("avisa quando o prazo não fecha e quanto faltaria", () => {
    const p = previsaoMeta({ restante: 1200, ritmoMensal: 100, prazo: "2027-06-30", hoje: "2026-12-27" });
    expect(p?.meses).toBe(12);
    expect(p?.mesesAtePrazo).toBe(6);
    expect(p?.alcancaNoPrazo).toBe(false);
    expect(p?.faltaNoPrazo).toBe(600);
  });
  it("prazo folgado alcança", () => {
    const p = previsaoMeta({ restante: 600, ritmoMensal: 100, prazo: "2027-12-31", hoje: "2026-12-27" });
    expect(p?.alcancaNoPrazo).toBe(true);
    expect(p?.faltaNoPrazo).toBe(0);
  });
  it("sem ritmo ou sem restante, não há previsão", () => {
    expect(previsaoMeta({ restante: 500, ritmoMensal: 0, prazo: null, hoje: "2026-12-27" })).toBeNull();
    expect(previsaoMeta({ restante: 0, ritmoMensal: 100, prazo: null, hoje: "2026-12-27" })).toBeNull();
  });
  it("frase no singular/plural", () => {
    const p1 = previsaoMeta({ restante: 100, ritmoMensal: 100, prazo: null, hoje: "2026-12-27" })!;
    expect(frasePrevisaoMeta(p1, 100)).toContain("mês que vem");
    const p2 = previsaoMeta({ restante: 1000, ritmoMensal: 300, prazo: null, hoje: "2026-12-27" })!;
    expect(frasePrevisaoMeta(p2, 300)).toContain("em 4 meses");
    expect(frasePrevisaoMeta(p2, 300)).toContain("R$");
  });
});
