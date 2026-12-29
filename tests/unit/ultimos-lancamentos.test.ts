import { describe, expect, it } from "vitest";
import { agruparParcelasUltimos, prepararUltimosLancamentos, rotuloParcela } from "@/lib/ultimosLancamentos";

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

describe("prepararUltimosLancamentos (NOVO-06)", () => {
  const parc = (n: number, criadoEm: string, grupo = "g-novo") => ({
    id: `${grupo}-p${n}`,
    installmentGroupId: grupo,
    installmentNumber: n,
    installmentTotal: 12,
    createdAt: criadoEm,
  });
  const solto = (id: string, criadoEm: string) => ({
    id,
    installmentGroupId: null,
    installmentNumber: null,
    installmentTotal: null,
    createdAt: criadoEm,
  });

  it("compra parcelada recém-lançada aparece no topo como um item só", () => {
    // 60 lançamentos avulsos ANTIGOS e uma compra de 12x criada agora:
    // com limite de 50 linhas cruas a compra sumia; agrupando antes do
    // limite e ordenando por created_at, ela é a primeira linha.
    const antigos = Array.from({ length: 60 }, (_, i) =>
      solto(`a${i}`, `2026-12-01T10:00:${String(i).padStart(2, "0")}.000Z`)
    );
    const compra = Array.from({ length: 12 }, (_, i) => parc(i + 1, "2026-12-27T15:30:00.000Z"));
    const linhas = prepararUltimosLancamentos([...antigos, ...compra], 50);
    expect(linhas[0].item.id).toBe("g-novo-p1");
    expect(linhas[0].parcelasDoGrupo).toBe(12);
    expect(linhas).toHaveLength(50); // 1 grupo + 49 avulsos
  });

  it("ordena por hora de criação, não pela data das parcelas", () => {
    const linhas = prepararUltimosLancamentos(
      [solto("velho", "2026-12-20T10:00:00.000Z"), solto("novo", "2026-12-27T10:00:00.000Z")],
      50
    );
    expect(linhas.map((l) => l.item.id)).toEqual(["novo", "velho"]);
  });

  it("o representativo do grupo é a parcela 1, mesmo criada depois das outras", () => {
    const linhas = prepararUltimosLancamentos(
      [parc(2, "2026-12-27T15:30:01.000Z"), parc(1, "2026-12-27T15:30:00.000Z"), parc(3, "2026-12-27T15:30:02.000Z")],
      50
    );
    expect(linhas).toHaveLength(1);
    expect(linhas[0].item.id).toBe("g-novo-p1");
    expect(linhas[0].parcelasDoGrupo).toBe(3);
  });

  it("sem created_at, mantém a ordem em que a lista chegou", () => {
    const semHora = (id: string) => ({ id, installmentGroupId: null, installmentNumber: null, installmentTotal: null });
    const linhas = prepararUltimosLancamentos([semHora("a"), semHora("b")], 50);
    expect(linhas.map((l) => l.item.id)).toEqual(["a", "b"]);
  });
});
