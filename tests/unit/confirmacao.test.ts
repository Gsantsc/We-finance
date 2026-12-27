import { describe, expect, it } from "vitest";
import { textoConfirmacaoLancamento } from "@/lib/confirmacao";

describe("textoConfirmacaoLancamento (UX-06)", () => {
  it("diz o que foi lançado, com valor", () => {
    expect(textoConfirmacaoLancamento("despesa", "R$ 715,00")).toBe("Despesa de R$ 715,00 lançada.");
    expect(textoConfirmacaoLancamento("receita", "R$ 3.000,00")).toBe("Receita de R$ 3.000,00 lançada.");
    expect(textoConfirmacaoLancamento("estorno", "R$ 50,00")).toBe("Estorno de R$ 50,00 lançado.");
  });
  it("parcelado menciona as parcelas", () => {
    expect(textoConfirmacaoLancamento("despesa", "R$ 34.320,00", 48)).toBe(
      "Despesa de R$ 34.320,00 em 48x lançada.",
    );
  });
});
