import { describe, expect, it } from "vitest";
import { billCreateSchema, billUpdateSchema, pagamentoSchema } from "@/lib/schemas";
import { projetarSaldo } from "@/lib/saldo";

describe("Fatia 4 — schemas de fixas e receita recorrente", () => {
  it("molde aceita tipo receita com origem, categoria, início e fim", () => {
    const r = billCreateSchema.parse({
      entityId: "ent-1",
      tipo: "receita",
      accountId: "acc-1",
      categoryId: "cat-1",
      name: "Salário",
      amount: 7500,
      dueDay: 5,
      inicio: "2027-01",
      fim: "2027-04",
      recurring: true,
    });
    expect(r.tipo).toBe("receita");
    expect(r.inicio).toBe("2027-01");
    expect(r.fim).toBe("2027-04");
  });

  it("molde antigo sem tipo continua válido (despesa implícita)", () => {
    const r = billCreateSchema.parse({
      entityId: "ent-1",
      name: "Aluguel",
      amount: 1800,
      dueDay: 10,
      recurring: true,
    });
    expect(r.tipo).toBeUndefined();
    expect(r.accountId).toBeUndefined();
  });

  it("mês inválido é recusado", () => {
    expect(() =>
      billCreateSchema.parse({
        entityId: "ent-1",
        name: "X",
        amount: 10,
        dueDay: 5,
        inicio: "2027-13",
        recurring: true,
      })
    ).toThrow();
  });

  it("update aceita pausar (ativa=false) e encerrar (fim)", () => {
    const pausa = billUpdateSchema.parse({ id: "b1", ativa: false });
    expect(pausa.ativa).toBe(false);
    const fim = billUpdateSchema.parse({ id: "b1", fim: "2027-04" });
    expect(fim.fim).toBe("2027-04");
  });

  it("pagamento aceita divisão opcional ao marcar recebida", () => {
    const r = pagamentoSchema.parse({
      id: "t1",
      pago: true,
      data: "2027-01-05",
      divisao: { participantes: [{ nome: "Ana" }] },
    });
    expect(r.divisao?.participantes).toHaveLength(1);
    const sem = pagamentoSchema.parse({ id: "t1", pago: true, data: "2027-01-05" });
    expect(sem.divisao ?? null).toBeNull();
  });
});

describe("Fatia 4 — projeção com receita conhecida", () => {
  it("receita conhecida entra no líquido do mês projetado", () => {
    const p = projetarSaldo(100000, [
      { month: "2027-02", comprometidoCents: 20000, receitaConhecidaCents: 75000 },
      { month: "2027-03", comprometidoCents: 20000, receitaConhecidaCents: 0 },
    ]);
    expect(p[0].receitaConhecidaCents).toBe(75000);
    expect(p[0].saldoProjetadoCents).toBe(100000 + 75000 - 20000);
    expect(p[1].saldoProjetadoCents).toBe(100000 + 75000 - 40000);
  });

  it("sem receita conhecida, projeção antiga não muda", () => {
    const p = projetarSaldo(100000, [{ month: "2027-02", comprometidoCents: 20000 }]);
    expect(p[0].receitaConhecidaCents).toBe(0);
    expect(p[0].saldoProjetadoCents).toBe(80000);
  });
});
