import { describe, expect, it } from "vitest";
import { agruparParcelasUltimos, rotuloParcela } from "@/lib/ultimosLancamentos";

const parcela = (n: number) => ({
  id: `p${n}`,
  installmentGroupId: "grupo-1",
  installmentNumber: n,
  installmentTotal: 48,
});
const avulso = (id: string) => ({ id, installmentGroupId: null, installmentNumber: null, installmentTotal: null });

describe("agruparParcelasUltimos (UX-04)", () => {
  it("48 parcelas viram uma linha só", () => {
    const itens = Array.from({ length: 48 }, (_, i) => parcela(i + 1));
    const linhas = agruparParcelasUltimos(itens);
    expect(linhas).toHaveLength(1);
    expect(linhas[0].item.id).toBe("p1");
    expect(linhas[0].parcelasDoGrupo).toBe(48);
  });
  it("mantém avulsos e a ordem da lista", () => {
    const linhas = agruparParcelasUltimos([avulso("a"), parcela(1), parcela(2), avulso("b")]);
    expect(linhas.map((l) => l.item.id)).toEqual(["a", "p1", "b"]);
    expect(linhas[1].parcelasDoGrupo).toBe(2);
    expect(linhas[0].parcelasDoGrupo).toBe(0);
  });
  it("grupos diferentes não se misturam", () => {
    const outro = { id: "q1", installmentGroupId: "grupo-2", installmentNumber: 1, installmentTotal: 10 };
    const linhas = agruparParcelasUltimos([parcela(1), outro, parcela(2)]);
    expect(linhas.map((l) => l.item.id)).toEqual(["p1", "q1"]);
  });
  it("rótulo 1/48", () => {
    expect(rotuloParcela(parcela(1))).toBe("1/48");
    expect(rotuloParcela(avulso("x"))).toBeNull();
  });
});
