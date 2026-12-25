import { describe, expect, it } from "vitest";
import { previaSaldosTransferencia } from "@/lib/previaTransferencia";

describe("prévia de saldos da transferência", () => {
  it("nova: origem perde, destino ganha", () => {
    const p = previaSaldosTransferencia({ saldoOrigem: 4392.58, saldoDestino: 0, valor: 500 });
    expect(p.origemFicaraCents).toBe(389258);
    expect(p.destinoFicaraCents).toBe(50000);
    expect(p.insuficiente).toBe(false);
  });
  it("insuficiente alerta com a falta exata", () => {
    const p = previaSaldosTransferencia({ saldoOrigem: 100, saldoDestino: 50, valor: 130.25 });
    expect(p.insuficiente).toBe(true);
    expect(p.faltaCents).toBe(3025);
    expect(p.origemFicaraCents).toBe(-3025);
  });
  it("edição: só a diferença mexe nos saldos atuais", () => {
    // Saldos já incluem a transferência antiga de 500.
    const p = previaSaldosTransferencia({ saldoOrigem: 3892.58, saldoDestino: 500, valor: 300, valorAnterior: 500 });
    expect(p.origemFicaraCents).toBe(409258);
    expect(p.destinoFicaraCents).toBe(30000);
  });
  it("edição sem mudar o valor mantém os saldos", () => {
    const p = previaSaldosTransferencia({ saldoOrigem: 10, saldoDestino: 90, valor: 90, valorAnterior: 90 });
    expect(p.origemFicaraCents).toBe(1000);
    expect(p.insuficiente).toBe(false);
  });
});
