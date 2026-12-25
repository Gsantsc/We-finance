import { describe, expect, it } from "vitest";
import {
  forgotPasswordSchema,
  resetPasswordSchema,
  accountCreateSchema,
  estornoCreateSchema,
  pagarFaturaSchema,
  importSchema,
} from "@/lib/schemas";

describe("@regression recuperacao de senha", () => {
  const tokenOk = "a".repeat(64);

  it("aceita um pedido valido", () => {
    expect(forgotPasswordSchema.safeParse({ email: "Ana@Exemplo.COM " }).success).toBe(true);
  });

  it("normaliza o email (trim + minusculas) para casar com o cadastro", () => {
    const r = forgotPasswordSchema.parse({ email: "  Ana@Exemplo.COM " });
    expect(r.email).toBe("ana@exemplo.com");
  });

  it("recusa email invalido", () => {
    expect(forgotPasswordSchema.safeParse({ email: "nao-e-email" }).success).toBe(false);
  });

  it("token precisa ter o formato exato de 64 hex", () => {
    const senha = "Senha123";
    expect(resetPasswordSchema.safeParse({ token: tokenOk, newPassword: senha }).success).toBe(true);
    expect(resetPasswordSchema.safeParse({ token: "curto", newPassword: senha }).success).toBe(false);
    expect(resetPasswordSchema.safeParse({ token: "z".repeat(64), newPassword: senha }).success).toBe(false);
    // Nao deixa passar tentativa de injecao pelo token.
    expect(resetPasswordSchema.safeParse({ token: "' OR 1=1 --", newPassword: senha }).success).toBe(false);
  });

  it("exige senha forte na redefinicao", () => {
    const fracas = ["curta1A", "semmaiuscula1", "SEMMINUSCULA1", "SemNumeroAqui"];
    for (const p of fracas) {
      expect(resetPasswordSchema.safeParse({ token: tokenOk, newPassword: p }).success).toBe(false);
    }
    expect(resetPasswordSchema.safeParse({ token: tokenOk, newPassword: "Senha123" }).success).toBe(true);
  });
});
import {
  billCreateSchema,
  budgetUpsertSchema,
  goalCreateSchema,
  goalUpdateSchema,
  transactionUpdateSchema,
} from "@/lib/schemas";

const entityId = "entity-1";
const categoryId = "cat-1";

describe("@regression billCreateSchema", () => {
  const base = { entityId, name: "Aluguel", amount: 100, dueDay: 15 };

  it("aceita dueDay nos limites 1 e 31", () => {
    expect(billCreateSchema.safeParse({ ...base, dueDay: 1 }).success).toBe(true);
    expect(billCreateSchema.safeParse({ ...base, dueDay: 31 }).success).toBe(true);
  });

  it("rejeita dueDay fora dos limites", () => {
    expect(billCreateSchema.safeParse({ ...base, dueDay: 0 }).success).toBe(false);
    expect(billCreateSchema.safeParse({ ...base, dueDay: 32 }).success).toBe(false);
  });

  it("amount negativo vira magnitude (tipo define o sinal; salario receita +)", () => {
    const r = billCreateSchema.safeParse({ ...base, tipo: "receita", name: "Salário", amount: -4000 });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.amount).toBe(4000);
    expect(billCreateSchema.safeParse({ ...base, amount: 0 }).success).toBe(false);
  });

  it("rejeita amount nao finito (NaN/Infinity)", () => {
    expect(billCreateSchema.safeParse({ ...base, amount: NaN }).success).toBe(false);
    expect(billCreateSchema.safeParse({ ...base, amount: Infinity }).success).toBe(false);
  });

  it("rejeita nome vazio", () => {
    expect(billCreateSchema.safeParse({ ...base, name: "" }).success).toBe(false);
  });
});

describe("@regression budgetUpsertSchema", () => {
  const base = { entityId, categoryId, month: 6, year: 2026, amount: 500 };

  it("aceita mes nos limites 1 e 12", () => {
    expect(budgetUpsertSchema.safeParse({ ...base, month: 1 }).success).toBe(true);
    expect(budgetUpsertSchema.safeParse({ ...base, month: 12 }).success).toBe(true);
  });

  it("rejeita mes fora dos limites", () => {
    expect(budgetUpsertSchema.safeParse({ ...base, month: 0 }).success).toBe(false);
    expect(budgetUpsertSchema.safeParse({ ...base, month: 13 }).success).toBe(false);
  });

  it("rejeita ano fora do range 2000-2100", () => {
    expect(budgetUpsertSchema.safeParse({ ...base, year: 1999 }).success).toBe(false);
    expect(budgetUpsertSchema.safeParse({ ...base, year: 2101 }).success).toBe(false);
  });

  it("aceita ano nos limites 2000 e 2100", () => {
    expect(budgetUpsertSchema.safeParse({ ...base, year: 2000 }).success).toBe(true);
    expect(budgetUpsertSchema.safeParse({ ...base, year: 2100 }).success).toBe(true);
  });

  it("rejeita amount negativo", () => {
    expect(budgetUpsertSchema.safeParse({ ...base, amount: -0.01 }).success).toBe(false);
  });
});

describe("@regression goalCreateSchema", () => {
  it("rejeita targetAmount negativo", () => {
    const r = goalCreateSchema.safeParse({ entityId, name: "Viagem", targetAmount: -1 });
    expect(r.success).toBe(false);
  });

  it("aceita sem currentAmount nem targetDate (opcionais)", () => {
    const r = goalCreateSchema.safeParse({ entityId, name: "Viagem", targetAmount: 1000 });
    expect(r.success).toBe(true);
  });

  it("aceita monthlyAmount positivo opcional", () => {
    const r = goalCreateSchema.safeParse({
      entityId,
      name: "Reserva",
      targetAmount: 5000,
      monthlyAmount: 300,
    });
    expect(r.success).toBe(true);
  });
});

describe("@regression goalUpdateSchema", () => {
  it("aceita deposito negativo (correcao de saldo)", () => {
    const r = goalUpdateSchema.safeParse({ id: "goal-1", deposito: -50 });
    expect(r.success).toBe(true);
  });

  it("rejeita deposito nao finito", () => {
    const r = goalUpdateSchema.safeParse({ id: "goal-1", deposito: NaN });
    expect(r.success).toBe(false);
  });

  it("exige id", () => {
    const r = goalUpdateSchema.safeParse({ deposito: 10 });
    expect(r.success).toBe(false);
  });
});

describe("@regression transactionUpdateSchema", () => {
  it("aceita troca de conta no lancamento", () => {
    const r = transactionUpdateSchema.safeParse({ id: "tx-1", accountId: "acc-2" });
    expect(r.success).toBe(true);
  });
});

describe("cartao: schemas da 1.2.0", () => {
  it("conta CARTAO aceita limite, fechamento e vencimento", () => {
    const r = accountCreateSchema.safeParse({
      name: "Cartão BV",
      type: "CARTAO",
      cardLimit: 5000,
      closingDay: 28,
      dueDay: 5,
    });
    expect(r.success).toBe(true);
  });

  it("dia fora de 1..31 e' recusado", () => {
    expect(
      accountCreateSchema.safeParse({ name: "X", type: "CARTAO", closingDay: 32 }).success
    ).toBe(false);
    expect(
      accountCreateSchema.safeParse({ name: "X", type: "CARTAO", dueDay: 0 }).success
    ).toBe(false);
  });

  it("limite negativo e' recusado", () => {
    expect(
      accountCreateSchema.safeParse({ name: "X", type: "CARTAO", cardLimit: -1 }).success
    ).toBe(false);
  });

  it("estorno exige compra, valor positivo e data", () => {
    expect(
      estornoCreateSchema.safeParse({ transactionId: "tx1", amount: 10, date: "2026-08-01" }).success
    ).toBe(true);
    expect(
      estornoCreateSchema.safeParse({ transactionId: "tx1", amount: 0, date: "2026-08-01" }).success
    ).toBe(false);
    expect(estornoCreateSchema.safeParse({ amount: 10, date: "2026-08-01" }).success).toBe(false);
  });

  it("pagar fatura exige mes AAAA-MM e valor positivo", () => {
    const ok = {
      accountId: "c1",
      fromAccountId: "a1",
      faturaMonth: "2026-08",
      amount: 100,
      date: "2026-08-10",
    };
    expect(pagarFaturaSchema.safeParse(ok).success).toBe(true);
    expect(pagarFaturaSchema.safeParse({ ...ok, faturaMonth: "2026-13" }).success).toBe(false);
    expect(pagarFaturaSchema.safeParse({ ...ok, amount: -5 }).success).toBe(false);
  });
});

describe("importSchema (OFX, 1.3.0)", () => {
  const linha = { date: "2026-12-17", description: "Pastel", amount: -13.5 };

  it("aceita OFX com FITID e CSV sem formato", () => {
    expect(
      importSchema.safeParse({ accountId: "a1", format: "ofx", rows: [{ ...linha, fitid: "abc123" }] }).success
    ).toBe(true);
    expect(importSchema.safeParse({ accountId: "a1", rows: [linha] }).success).toBe(true);
  });

  it("recusa formato desconhecido e FITID vazio", () => {
    expect(importSchema.safeParse({ accountId: "a1", format: "pdf", rows: [linha] }).success).toBe(false);
    expect(
      importSchema.safeParse({ accountId: "a1", format: "ofx", rows: [{ ...linha, fitid: " " }] }).success
    ).toBe(false);
  });
});

import {
  transactionCreateSchema,
  transferCreateSchema,
  transferUpdateSchema,
} from "@/lib/schemas";

describe("@regression valores de lancamento/transferencia", () => {
  const tx = { accountId: "a1", description: "Mercado", date: "2026-12-23" };
  it("lancamento zero ou sub-centavo e' recusado", () => {
    expect(transactionCreateSchema.safeParse({ ...tx, amount: 0 }).success).toBe(false);
    expect(transactionCreateSchema.safeParse({ ...tx, amount: -0.001 }).success).toBe(false);
    expect(transactionCreateSchema.safeParse({ ...tx, amount: -0.01 }).success).toBe(true);
  });
  it("receita parcelada nao vira despesa: parcelado so' com amount negativo", () => {
    expect(
      transactionCreateSchema.safeParse({ ...tx, amount: 1200, installments: 12, installmentMode: "split" }).success
    ).toBe(false);
    expect(
      transactionCreateSchema.safeParse({ ...tx, amount: -1200, installments: 12, installmentMode: "split" }).success
    ).toBe(true);
  });
  it("split menor que o numero de parcelas nao gera parcela de R$ 0,00", () => {
    expect(
      transactionCreateSchema.safeParse({ ...tx, amount: -0.02, installments: 3, installmentMode: "split" }).success
    ).toBe(false);
    expect(
      transactionCreateSchema.safeParse({ ...tx, amount: -0.03, installments: 3, installmentMode: "split" }).success
    ).toBe(true);
  });
  it("transferencia exige pelo menos 1 centavo", () => {
    const tr = { fromAccountId: "a1", toAccountId: "a2", date: "2026-12-23" };
    expect(transferCreateSchema.safeParse({ ...tr, amount: 0 }).success).toBe(false);
    expect(transferCreateSchema.safeParse({ ...tr, amount: 0.001 }).success).toBe(false);
    expect(transferCreateSchema.safeParse({ ...tr, amount: -10 }).success).toBe(false);
    expect(transferCreateSchema.safeParse({ ...tr, amount: 0.01 }).success).toBe(true);
    expect(transferUpdateSchema.safeParse({ groupId: "g1", amount: 0 }).success).toBe(false);
  });
});
