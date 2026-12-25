import { describe, expect, it } from "vitest";
import { iconeCategoria, iconeGenerico, nomeCategoriaPt } from "@/lib/categorias";
import { converterBackupMeuControle } from "@/lib/meuControleBackup";

describe("categorias em inglês mesclam em português", () => {
  it("traduz as importadas conhecidas", () => {
    expect(nomeCategoriaPt("Health")).toBe("Saúde");
    expect(nomeCategoriaPt("Food")).toBe("Alimentação");
    expect(nomeCategoriaPt("Transport")).toBe("Transporte");
    expect(nomeCategoriaPt("  health ")).toBe("Saúde");
    expect(nomeCategoriaPt("Saúde")).toBe("Saúde");
    expect(nomeCategoriaPt("Categoria da casa")).toBe("Categoria da casa");
  });

  it("cada categoria conhecida tem ícone próprio", () => {
    const icones = ["Saúde", "Alimentação", "Transporte", "Compras", "Moradia"].map(iconeCategoria);
    expect(new Set(icones).size).toBe(icones.length);
    expect(iconeCategoria("Health")).toBe(iconeCategoria("Saúde"));
    expect(iconeGenerico("💸")).toBe(true);
    expect(iconeGenerico(iconeCategoria("Saúde"))).toBe(false);
  });

  it("backup com Health e Saúde vira uma categoria só, sem duplicar", () => {
    const convertido = converterBackupMeuControle({
      app: "meu-controle-financeiro",
      exportedAt: "2026-12-23T12:00:00.000Z",
      db: {
        contas: [{ id: "c1", nome: "Conta", tipo: "Corrente" }],
        cats: ["Health", "Saúde", "Food"],
        lanc: [
          { id: "l1", conta: "c1", cat: "Health", desc: "Farmácia", valor: -50, data: "2026-12-10", tipo: "D", pago: true },
          { id: "l2", conta: "c1", cat: "Saúde", desc: "Consulta", valor: -200, data: "2026-12-11", tipo: "D", pago: true },
          { id: "l3", conta: "c1", cat: "Food", desc: "Mercado", valor: -300, data: "2026-12-12", tipo: "D", pago: true },
        ],
        rec: [],
        metas: [],
        pag: [],
        orc: {},
      },
    }) as any;
    const nomes = convertido.categorias.map((c: any) => c.name).sort();
    expect(nomes).toEqual(["Alimentação", "Saúde"]);
    const saude = convertido.categorias.find((c: any) => c.name === "Saúde");
    expect(saude.icon).toBe(iconeCategoria("Saúde"));
    const ids = convertido.transacoes.map((t: any) => t.category_id);
    expect(ids[0]).toBe(saude.id);
    expect(ids[1]).toBe(saude.id);
    expect(convertido.transacoes).toHaveLength(3);
  });
});
