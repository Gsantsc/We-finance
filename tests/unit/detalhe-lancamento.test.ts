import { describe, expect, it } from "vitest";
import {
  consequenciaApagarLancamento,
  explicacaoLancamento,
  motivoNaoEditar,
  rotuloTipoLancamento,
  type LancamentoDetalheDados,
} from "@/lib/detalheLancamento";

const base: LancamentoDetalheDados = {
  id: "1",
  description: "Mercado",
  amount: -100,
  date: "2026-12-16",
  type: "expense",
};

describe("detalhe do lançamento (linha tocável)", () => {
  it("pagamento de fatura explica que não é gasto novo nem receita", () => {
    const saida = {
      ...base,
      description: "Pagamento da fatura ML - Card",
      type: "transfer",
      transferDirection: "saida",
    };
    expect(rotuloTipoLancamento(saida)).toBe("Pagamento de fatura");
    expect(explicacaoLancamento(saida)).toContain("Não é um gasto novo");
    const entrada = { ...saida, amount: 100, transferDirection: "entrada" };
    expect(explicacaoLancamento(entrada)).toContain("Não é receita");
    // Transferência edita na folha sobreposta: sem motivo de bloqueio.
    expect(motivoNaoEditar(saida)).toBeNull();
    expect(consequenciaApagarLancamento(saida)).toContain("fatura volta a ficar em aberto");
  });

  it("transferência comum explica que só mudou de lugar", () => {
    const t = { ...base, description: "Transferência Mercado Pago → Itaú", type: "transfer", transferDirection: "saida" };
    expect(rotuloTipoLancamento(t)).toBe("Transferência");
    expect(explicacaoLancamento(t)).toContain("só mudou de lugar");
    expect(motivoNaoEditar(t)).toBeNull();
  });

  it("estorno e ajuste explicam o porquê de não editar", () => {
    const estorno = { ...base, amount: 50, type: "estorno" };
    expect(explicacaoLancamento(estorno)).toContain("não conta como receita");
    expect(motivoNaoEditar(estorno)).toContain("apague e registre de novo");
    const ajuste = { ...base, type: "ajuste" };
    expect(motivoNaoEditar(ajuste)).toContain("novo ajuste");
  });

  it("legado pré-D0 não entra nos números e não edita", () => {
    const legado = { ...base, legado: true };
    expect(explicacaoLancamento(legado)).toContain("não entra no saldo");
    expect(motivoNaoEditar(legado)).toContain("importação antiga");
  });

  it("compra no cartão entra na fatura; receita entra no resultado", () => {
    expect(explicacaoLancamento({ ...base, accountType: "CARTAO" })).toContain("entra na fatura");
    const receita = { ...base, amount: 4000, type: "income", description: "Salário" };
    expect(rotuloTipoLancamento(receita)).toBe("Receita");
    expect(motivoNaoEditar(receita)).toBeNull();
  });

  it("parcelado avisa a escolha de escopo ao apagar", () => {
    const parcela = { ...base, installmentNumber: 2, installmentTotal: 3 };
    expect(consequenciaApagarLancamento(parcela)).toContain("parcela 2/3");
  });
});
