import { describe, expect, it } from "vitest";
import {
  detectarParesNoArquivo,
  parseModeloMatriz,
  parsePago,
  parseParcela,
  resolverConta,
  resolverTipo,
  type ContaResolvivel,
  type LinhaResolvida,
} from "@/lib/importacao";
import { gerarModeloCSV, gerarModeloXLSX, lerCSVParaMatriz, lerXLSXParaMatriz } from "@/lib/modeloImportacao";

describe("resolverTipo", () => {
  it("sinal negativo é despesa, positivo é receita (sem Tipo)", () => {
    expect(resolverTipo(null, -10).tipo).toBe("despesa");
    expect(resolverTipo("", 10).tipo).toBe("receita");
  });
  it("Tipo explícito vence o sinal", () => {
    expect(resolverTipo("Transferência", -100)).toEqual({ tipo: "transferencia", explicito: true });
    expect(resolverTipo("Pagamento de fatura", -100).tipo).toBe("pagamento_fatura");
    expect(resolverTipo("Receita", -5).tipo).toBe("receita");
  });
  it("aceita os valores do enum da API (pagamento_fatura)", () => {
    expect(resolverTipo("pagamento_fatura", -100).tipo).toBe("pagamento_fatura");
    expect(resolverTipo("transferencia", -100).tipo).toBe("transferencia");
  });
  it("sinal sozinho nunca cria transferência", () => {
    expect(resolverTipo("qualquer coisa", -100).tipo).toBe("despesa");
  });
});

describe("parseParcela / parsePago", () => {
  it("lê 2/10 e recusa inválidas", () => {
    expect(parseParcela("2/10")).toEqual({ atual: 2, total: 10 });
    expect(parseParcela("11/10")).toBeNull();
    expect(parseParcela("1/1")).toBeNull();
    expect(parseParcela("")).toBeNull();
  });
  it("pendente não move saldo; vazio é pago", () => {
    expect(parsePago("Pendente")).toBe(false);
    expect(parsePago("Pago")).toBe(true);
    expect(parsePago("")).toBe(true);
  });
});

describe("parseModeloMatriz", () => {
  it("lê o modelo com data DD/MM/YYYY, valor com sinal e tipos", () => {
    const matriz = [
      ["Data", "Descrição", "Valor", "Tipo", "Categoria", "Conta/Cartão", "Conta destino", "Pago/Pendente", "Parcela", "Divisão"],
      ["05/12/2026", "Salário", "5.000,00", "Receita", "Salário", "Conta Corrente", "", "Pago", "", "Casa"],
      ["07/12/2026", "Reserva", "-1.000,00", "Transferência", "", "Conta Corrente", "Reserva CDI", "Pago", "", "Casa"],
      ["20/12/2026", "Internet", "-120,00", "", "Serviços", "Conta Corrente", "", "Pendente", "", "Casa"],
      ["12/12/2026", "TV", "-300,00", "Despesa", "Casa", "Cartão Azul", "", "Pago", "1/3", "Casa"],
    ];
    const { linhas, erros } = parseModeloMatriz(matriz);
    expect(erros).toEqual([]);
    expect(linhas).toHaveLength(4);
    expect(linhas[0]).toMatchObject({ date: "2026-12-05", amount: 5000, tipo: "receita" });
    expect(linhas[1]).toMatchObject({ tipo: "transferencia", contaDestinoNome: "Reserva CDI" });
    expect(linhas[2]).toMatchObject({ tipo: "despesa", pago: false }); // sinal decide
    expect(linhas[3].parcela).toEqual({ atual: 1, total: 3 });
  });
  it("linha com data ou valor inválido vira erro, não lançamento", () => {
    const matriz = [
      ["Data", "Descrição", "Valor", "Tipo", "Categoria", "Conta/Cartão", "Conta destino", "Pago/Pendente", "Parcela", "Divisão"],
      ["ontem", "X", "-10,00", "Despesa", "", "Conta", "", "Pago", "", ""],
      ["01/12/2026", "Y", "abc", "Despesa", "", "Conta", "", "Pago", "", ""],
    ];
    const { linhas, erros } = parseModeloMatriz(matriz);
    expect(linhas).toHaveLength(0);
    expect(erros).toHaveLength(2);
  });
});

const contas: ContaResolvivel[] = [
  { id: "c1", name: "Conta Corrente", type: "CONTA", entityName: "Casa" },
  { id: "c2", name: "Cartão Azul", type: "CARTAO", entityName: "Casa" },
  { id: "c3", name: "Conta Corrente", type: "CONTA", entityName: "PJ" },
];

describe("resolverConta", () => {
  it("resolve por nome ignorando acento e caixa", () => {
    expect(resolverConta("cartao azul", contas)).toMatchObject({ status: "ok" });
  });
  it("nome repetido sem divisão é ambíguo; com divisão resolve", () => {
    expect(resolverConta("Conta Corrente", contas).status).toBe("ambigua");
    const r = resolverConta("Conta Corrente", contas, "PJ");
    expect(r).toMatchObject({ status: "ok", conta: { id: "c3" } });
  });
  it("nome desconhecido não resolve", () => {
    expect(resolverConta("Banco X", contas).status).toBe("nao_reconhecida");
  });
});

function linha(parcial: Partial<LinhaResolvida> & { indice: number }): LinhaResolvida {
  return {
    date: "2026-12-10",
    description: "x",
    cents: 100000,
    tipo: "despesa",
    contaId: "c1",
    contaDestinoId: null,
    pago: true,
    ...parcial,
  };
}

describe("detectarParesNoArquivo", () => {
  it("sugere transferência: mesmo valor, contas diferentes, ±2 dias", () => {
    const pares = detectarParesNoArquivo([
      linha({ indice: 0, tipo: "despesa", contaId: "c1", date: "2026-12-10" }),
      linha({ indice: 1, tipo: "receita", contaId: "c2", date: "2026-12-11" }),
    ]);
    expect(pares).toHaveLength(1);
    expect(pares[0]).toMatchObject({ saidaIndice: 0, entradaIndice: 1, diasDiferenca: 1 });
  });
  it("não sugere na mesma conta nem fora da janela", () => {
    expect(detectarParesNoArquivo([
      linha({ indice: 0, tipo: "despesa", contaId: "c1" }),
      linha({ indice: 1, tipo: "receita", contaId: "c1" }),
    ])).toHaveLength(0);
    expect(detectarParesNoArquivo([
      linha({ indice: 0, tipo: "despesa", contaId: "c1", date: "2026-12-10" }),
      linha({ indice: 1, tipo: "receita", contaId: "c2", date: "2026-12-15" }),
    ])).toHaveLength(0);
  });
  it("cada linha entra em no máximo um par (vence a menor distância)", () => {
    const pares = detectarParesNoArquivo([
      linha({ indice: 0, tipo: "despesa", contaId: "c1", date: "2026-12-10" }),
      linha({ indice: 1, tipo: "receita", contaId: "c2", date: "2026-12-12" }),
      linha({ indice: 2, tipo: "receita", contaId: "c2", date: "2026-12-10" }),
    ]);
    expect(pares).toHaveLength(1);
    expect(pares[0].entradaIndice).toBe(2);
  });
});

describe("modelo baixável (roundtrip)", () => {
  it("CSV do modelo reimporta: exemplos viram linhas válidas", () => {
    const { linhas, erros } = parseModeloMatriz(lerCSVParaMatriz(gerarModeloCSV()));
    expect(erros).toEqual([]);
    expect(linhas.length).toBeGreaterThanOrEqual(6);
    expect(linhas.some((l) => l.tipo === "transferencia")).toBe(true);
    expect(linhas.some((l) => l.tipo === "pagamento_fatura")).toBe(true);
  });
  it("XLSX do modelo reimporta com os mesmos exemplos", () => {
    const { linhas, erros } = parseModeloMatriz(lerXLSXParaMatriz(gerarModeloXLSX()));
    expect(erros).toEqual([]);
    expect(linhas.length).toBeGreaterThanOrEqual(6);
    expect(linhas[0]).toMatchObject({ date: "2026-12-05", amount: 5000, tipo: "receita" });
  });
});
