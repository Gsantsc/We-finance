// Modelo base de importação (2.2.0 Fatia 1): fonte única das colunas e
// exemplos — a tela, o CSV baixável e o XLSX nascem daqui, então modelo
// e leitura nunca divergem. Funções puras (sem I/O): gerar e ler o
// arquivo acontece no navegador; o servidor revalida tudo.

import * as XLSX from "xlsx";
import { parseCSV } from "./csv";

export const COLUNAS_MODELO = [
  "Data",
  "Descrição",
  "Valor",
  "Tipo",
  "Categoria",
  "Conta/Cartão",
  "Conta destino",
  "Pago/Pendente",
  "Parcela",
  "Divisão",
] as const;

export const LIMITE_LINHAS_IMPORTACAO = 5000;

// Exemplos preenchidos: um de cada tipo, para a pessoa copiar o jeito.
export const EXEMPLOS_MODELO: string[][] = [
  ["05/12/2026", "Salário", "5.000,00", "Receita", "Salário", "Conta Corrente", "", "Pago", "", "Casa"],
  ["06/12/2026", "Mercado", "-350,90", "Despesa", "Alimentação", "Cartão Azul", "", "Pago", "", "Casa"],
  ["07/12/2026", "Transferência para a reserva", "-1.000,00", "Transferência", "", "Conta Corrente", "Reserva CDI", "Pago", "", "Casa"],
  ["10/12/2026", "Pagamento da fatura", "-1.250,00", "Pagamento de fatura", "", "Conta Corrente", "Cartão Azul", "Pago", "", "Casa"],
  ["12/12/2026", "TV", "-300,00", "Despesa", "Casa", "Cartão Azul", "", "Pago", "1/3", "Casa"],
  ["20/12/2026", "Internet", "-120,00", "Despesa", "Serviços", "Conta Corrente", "", "Pendente", "", "Casa"],
];

export const EXPLICACAO_COLUNAS: [string, string][] = [
  ["Data", "Dia do lançamento em DD/MM/YYYY (ex.: 05/12/2026). Também aceitamos YYYY-MM-DD."],
  ["Descrição", "O que foi (ex.: Mercado, Salário, Netflix)."],
  ["Valor", "Com sinal: negativo é despesa, positivo é receita (ex.: -350,90). Para Transferência e Pagamento de fatura, use o valor que saiu da conta (negativo)."],
  ["Tipo", "Receita, Despesa, Transferência ou Pagamento de fatura. Se deixar vazio, o sinal do Valor decide (negativo = despesa)."],
  ["Categoria", "Nome da categoria (ex.: Alimentação). Pode deixar vazio: tentamos reconhecer pela descrição."],
  ["Conta/Cartão", "Nome exato da conta ou cartão como está no WeFinance (ex.: Conta Corrente, Cartão Azul). É de onde o dinheiro saiu (ou onde entrou, na receita)."],
  ["Conta destino", "Só para Transferência e Pagamento de fatura: a conta ou cartão que recebeu o dinheiro."],
  ["Pago/Pendente", "Pago = o dinheiro já moveu (mexe no saldo). Pendente = ainda vai acontecer (não mexe no saldo até você marcar pago)."],
  ["Parcela", "Para compra parcelada: parcela atual/total (ex.: 1/3, 2/3, 3/3 — uma linha por parcela, cada uma na sua data)."],
  ["Divisão", "Casa, Pessoal ou PJ. Ajuda a escolher quando duas contas têm o mesmo nome."],
];

function escaparCsv(celula: string): string {
  return /[";\n]/.test(celula) ? `"${celula.replace(/"/g, '""')}"` : celula;
}

// CSV do modelo: ";" e vírgula decimal — o formato que o Excel
// brasileiro abre sem tropeçar.
export function gerarModeloCSV(): string {
  const linhas = [
    COLUNAS_MODELO.join(";"),
    ...EXEMPLOS_MODELO.map((l) => l.map(escaparCsv).join(";")),
  ];
  return "﻿" + linhas.join("\r\n") + "\r\n";
}

// XLSX do modelo: aba "Lançamentos" (colunas + exemplos) e aba
// "Como preencher" (explicação de cada coluna).
export function gerarModeloXLSX(): Uint8Array {
  const wb = XLSX.utils.book_new();
  const wsLanc = XLSX.utils.aoa_to_sheet([[...COLUNAS_MODELO], ...EXEMPLOS_MODELO]);
  wsLanc["!cols"] = COLUNAS_MODELO.map((c) => ({ wch: Math.max(14, c.length + 4) }));
  XLSX.utils.book_append_sheet(wb, wsLanc, "Lançamentos");
  const wsAjuda = XLSX.utils.aoa_to_sheet([
    ["Coluna", "Como preencher"],
    ...EXPLICACAO_COLUNAS.map(([c, e]) => [c, e]),
    ["", ""],
    ["Limite", `Até ${LIMITE_LINHAS_IMPORTACAO.toLocaleString("pt-BR")} linhas por arquivo. Arquivos maiores: divida por mês ou por conta.`],
    ["Várias contas", "Um arquivo pode misturar contas e cartões: a coluna Conta/Cartão diz o destino de cada linha."],
    ["Transferência", "Use Tipo=Transferência com Conta/Cartão (de onde saiu) e Conta destino (para onde foi). Transferência não entra no resultado do mês."],
    ["Pagamento de fatura", "Use Tipo=Pagamento de fatura com Conta/Cartão = conta que pagou e Conta destino = cartão. Pagar a fatura não soma despesa de novo."],
  ]);
  wsAjuda["!cols"] = [{ wch: 22 }, { wch: 110 }];
  XLSX.utils.book_append_sheet(wb, wsAjuda, "Como preencher");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}

// Lê um XLSX enviado pela pessoa e devolve a matriz de células (texto),
// pronta para o mesmo caminho de leitura do CSV. Datas viram DD/MM/YYYY
// e números viram texto com vírgula decimal, como no CSV brasileiro.
export function lerXLSXParaMatriz(dados: ArrayBuffer | Uint8Array): string[][] {
  const wb = XLSX.read(dados, { type: "array", cellDates: true });
  const nomeAba = wb.SheetNames.includes("Lançamentos") ? "Lançamentos" : wb.SheetNames[0];
  const ws = wb.Sheets[nomeAba];
  if (!ws) return [];
  const matriz = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "" });
  return matriz.map((linha) =>
    (linha as unknown[]).map((celula) => {
      if (celula instanceof Date) {
        const d = String(celula.getUTCDate()).padStart(2, "0");
        const m = String(celula.getUTCMonth() + 1).padStart(2, "0");
        return `${d}/${m}/${celula.getUTCFullYear()}`;
      }
      if (typeof celula === "number") return String(celula).replace(".", ",");
      return String(celula ?? "").trim();
    })
  ).filter((l) => l.some((c) => c !== ""));
}

// CSV (texto) -> matriz, reaproveitando o parser existente.
export function lerCSVParaMatriz(texto: string): string[][] {
  return parseCSV(texto);
}
