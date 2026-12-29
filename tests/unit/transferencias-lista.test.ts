import { describe, expect, it } from "vitest";
import {
  tituloTransferencia,
  unificarTransferencias,
  type LinhaTransferivel,
} from "@/lib/transferenciasLista";

function linha(p: Partial<LinhaTransferivel> & { id: string }): LinhaTransferivel {
  return { description: "x", type: "expense", ...p };
}

describe("NOVO-15 tituloTransferencia", () => {
  it("monta Origem → Destino", () => {
    expect(tituloTransferencia("Conta corrente", "Poupança")).toBe(
      "Conta corrente → Poupança"
    );
  });
  it("sem um dos lados, devolve null", () => {
    expect(tituloTransferencia("Conta corrente", null)).toBeNull();
    expect(tituloTransferencia("", "Poupança")).toBeNull();
  });
});

describe("NOVO-15 unificarTransferencias", () => {
  it("par saida+entrada vira UMA linha 'Origem → Destino'", () => {
    const itens = [
      linha({
        id: "s1",
        type: "transfer",
        transferGroupId: "g1",
        transferDirection: "saida",
        description: "Transferência para Poupança",
        account: { name: "Conta corrente" },
      }),
      linha({
        id: "e1",
        type: "transfer",
        transferGroupId: "g1",
        transferDirection: "entrada",
        description: "Transferência de Conta corrente",
        account: { name: "Poupança" },
      }),
      linha({ id: "d1", description: "Mercado" }),
    ];
    const r = unificarTransferencias(itens);
    expect(r).toHaveLength(2);
    expect(r[0].id).toBe("s1");
    expect(r[0].description).toBe("Conta corrente → Poupança");
    expect(r[0].transferenciaUnificada).toBe(true);
  });

  it("so a saida visivel: titulo sai da descricao gravada", () => {
    const r = unificarTransferencias([
      linha({
        id: "s1",
        type: "transfer",
        transferGroupId: "g1",
        transferDirection: "saida",
        description: "Transferência para Poupança",
        account: { name: "Conta corrente" },
      }),
    ]);
    expect(r).toHaveLength(1);
    expect(r[0].description).toBe("Conta corrente → Poupança");
  });

  it("so a entrada visivel: origem vem da descricao, destino e' a conta", () => {
    const r = unificarTransferencias([
      linha({
        id: "e1",
        type: "transfer",
        transferGroupId: "g1",
        transferDirection: "entrada",
        description: "Transferência de Conta corrente",
        account: { name: "Poupança" },
      }),
    ]);
    expect(r[0].description).toBe("Conta corrente → Poupança");
  });

  it("descricao personalizada do par e' mantida, mas o par unifica", () => {
    const r = unificarTransferencias([
      linha({
        id: "s1",
        type: "transfer",
        transferGroupId: "g9",
        transferDirection: "saida",
        description: "Pagamento da fatura do cartão",
        account: { name: "Conta corrente" },
      }),
      linha({
        id: "e1",
        type: "transfer",
        transferGroupId: "g9",
        transferDirection: "entrada",
        description: "Pagamento da fatura do cartão",
        account: { name: "Cartão" },
      }),
    ]);
    expect(r).toHaveLength(1);
    expect(r[0].transferenciaUnificada).toBe(true);
    expect(r[0].description).toBe("Pagamento da fatura do cartão");
  });

  it("lancamentos comuns nao mudam", () => {
    const itens = [linha({ id: "a", description: "Salário", type: "income" })];
    expect(unificarTransferencias(itens)).toEqual(itens);
  });
});
