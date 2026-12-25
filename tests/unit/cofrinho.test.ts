import { describe, expect, it } from "vitest";
import { aliquotaIOF, aliquotaIR, iofRetiradaCents, projetarCofrinhoCents, rendimentoDiaCents } from "@/lib/cofrinho";

describe("cofrinho CDI (paridade Meu Controle)", () => {
  it("IR regressivo por idade do aporte", () => {
    expect(aliquotaIR(30)).toBe(0.225); expect(aliquotaIR(200)).toBe(0.2);
    expect(aliquotaIR(400)).toBe(0.175); expect(aliquotaIR(800)).toBe(0.15);
  });
  it("dia útil líquido: R$ 5.007,55 a 130% CDI, taxa 0,050788% => ~R$ 2,56", () => {
    expect(rendimentoDiaCents(500755, 130, 0.00050788, 2)).toBe(256);
  });
  it("IOF zera aos 30 dias e não entra na projeção", () => {
    expect(aliquotaIOF(2)).toBe(0.93); expect(aliquotaIOF(30)).toBe(0);
    expect(projetarCofrinhoCents(500000, 130, 0.00050788, 21)).toBeGreaterThan(5000);
  });
  it("IOF de retirada parcial no dia 2", () => {
    const iof = iofRetiradaCents([{ valorCents: 500755, dataAporte: "2026-12-19" }], 331, 100000, "2026-12-21");
    expect(iof).toBe(61);
  });
});

import {
  ehDiaUtil,
  feriadosNacionais,
  montarLotes,
  planejarCreditos,
  reconciliarCredito,
} from "@/lib/cofrinho";

describe("cofrinho persistido: lotes, plano de credito e reconciliacao", () => {
  const TAXA = 0.00050788;
  const lote = { chave: "inicial", valorCents: 500755, dataAporte: "2026-12-18" }; // sexta

  it("credita so dia util decorrido com taxa oficial; fds fora da serie nao rende", () => {
    const plano = planejarCreditos({
      lotes: [lote], pctCDI: 130, inicio: "2026-12-18", hoje: "2026-12-23",
      jaCreditados: new Set(),
      taxaOficialPorData: new Map([["2026-12-21", TAXA], ["2026-12-22", TAXA]]),
      ultimaDataOficial: "2026-12-22", ultimaTaxaOficial: TAXA,
    });
    expect(plano.semTaxa).toBe(false);
    expect(plano.creditos.map((c) => [c.data, c.valorCents, c.status])).toEqual([
      ["2026-12-21", 256, "oficial"],
      ["2026-12-22", 256, "oficial"],
    ]);
    // Juros compostos: a base do segundo dia inclui o credito do primeiro.
    expect(plano.creditos[1].baseCents).toBe(501011);
  });

  it("idempotente: dia ja creditado nao entra de novo no plano", () => {
    const args = {
      lotes: [lote], pctCDI: 130, inicio: "2026-12-18", hoje: "2026-12-23",
      taxaOficialPorData: new Map([["2026-12-21", TAXA], ["2026-12-22", TAXA]]),
      ultimaDataOficial: "2026-12-22", ultimaTaxaOficial: TAXA,
    };
    const primeiro = planejarCreditos({ ...args, jaCreditados: new Set() });
    const feitos = new Set(primeiro.creditos.map((c) => `${c.chave}|${c.data}`));
    // Sincronizar de novo (abrir a tela outra vez) nao credita nada.
    expect(planejarCreditos({ ...args, jaCreditados: feitos }).creditos).toEqual([]);
    // So um dia feito: falta exatamente o outro.
    const parcial = planejarCreditos({ ...args, jaCreditados: new Set(["inicial|2026-12-21"]) });
    expect(parcial.creditos.map((c) => c.data)).toEqual(["2026-12-22"]);
  });

  it("dia decorrido sem taxa publicada entra provisorio; feriado e fds nao", () => {
    // Hoje quarta 30/12; serie oficial so ate 22/12. 23,24,28,29 sao
    // dias uteis decorridos -> provisorios. 25/12 Natal e 26-27 fds fora.
    const plano = planejarCreditos({
      lotes: [{ ...lote, valorCents: 501267 }], pctCDI: 130,
      inicio: "2026-12-18", hoje: "2026-12-30",
      jaCreditados: new Set(["inicial|2026-12-21", "inicial|2026-12-22"]),
      taxaOficialPorData: new Map([["2026-12-21", TAXA], ["2026-12-22", TAXA]]),
      ultimaDataOficial: "2026-12-22", ultimaTaxaOficial: TAXA,
    });
    expect(plano.creditos.map((c) => c.data)).toEqual([
      "2026-12-23", "2026-12-24", "2026-12-28", "2026-12-29",
    ]);
    expect(plano.creditos.every((c) => c.status === "provisorio")).toBe(true);
  });

  it("sem taxa manual e sem serie oficial: nao inventa taxa nem credita", () => {
    const plano = planejarCreditos({
      lotes: [lote], pctCDI: 130, inicio: "2026-12-18", hoje: "2026-12-23",
      jaCreditados: new Set(),
    });
    expect(plano).toEqual({ creditos: [], semTaxa: true });
  });

  it("taxa manual usa calendario de dias uteis e nao rende no dia do aporte", () => {
    const plano = planejarCreditos({
      lotes: [{ chave: "a1", valorCents: 100000, dataAporte: "2026-12-21" }], // segunda
      pctCDI: 100, inicio: "2026-12-21", hoje: "2026-12-24",
      jaCreditados: new Set(), taxaManual: 0.0005,
    });
    expect(plano.creditos.map((c) => [c.data, c.valorCents, c.status])).toEqual([
      ["2026-12-22", 39, "manual"],
      ["2026-12-23", 39, "manual"],
    ]);
  });

  it("feriados moveis e fixos fora do dia util", () => {
    expect(ehDiaUtil("2026-12-25")).toBe(false); // Natal (sexta)
    expect(ehDiaUtil("2026-12-24")).toBe(true);
    expect(ehDiaUtil("2026-12-26")).toBe(false); // sabado
    expect(feriadosNacionais(2026).has("2026-04-03")).toBe(true); // Sexta-feira Santa
    expect(feriadosNacionais(2026).has("2026-06-04")).toBe(true); // Corpus Christi
    expect(feriadosNacionais(2026).has("2026-02-17")).toBe(true); // Carnaval (terca)
  });

  it("montarLotes: retirada consome FIFO e rendimento fica no lote", () => {
    const lotes = montarLotes(
      [
        { chave: "inicial", data: "2026-12-01", deltaCents: 100000 },
        { chave: "aporte2", data: "2026-12-10", deltaCents: 50000 },
        { chave: "retirada", data: "2026-12-15", deltaCents: -120000 },
      ],
      new Map([["inicial", 1000], ["aporte2", 200]])
    );
    // Inicial (100000+1000) sai inteiro; sobram 31200 do segundo lote.
    expect(lotes).toEqual([
      { chave: "inicial", valorCents: 0, dataAporte: "2026-12-01" },
      { chave: "aporte2", valorCents: 31200, dataAporte: "2026-12-10" },
    ]);
    // Deterministico: mesmos dados, mesmos lotes.
    expect(montarLotes(
      [{ chave: "inicial", data: "2026-12-01", deltaCents: 100000 }],
      new Map([["inicial", 1000]])
    )).toEqual([{ chave: "inicial", valorCents: 101000, dataAporte: "2026-12-01" }]);
  });

  it("reconciliacao: taxa oficial menor devolve a diferenca; feriado estorna tudo", () => {
    const menor = reconciliarCredito({
      baseCents: 501267, pctCDI: 130, idadeDias: 10, valorAtualCents: 256, taxaOficial: 0.0004,
    });
    expect(menor).toEqual({ novoValorCents: 202, deltaCents: -54 });
    const feriado = reconciliarCredito({
      baseCents: 501267, pctCDI: 130, idadeDias: 10, valorAtualCents: 256, taxaOficial: null,
    });
    expect(feriado).toEqual({ novoValorCents: 0, deltaCents: -256 });
    const igual = reconciliarCredito({
      baseCents: 501267, pctCDI: 130, idadeDias: 10, valorAtualCents: 256, taxaOficial: TAXA,
    });
    expect(igual.deltaCents).toBe(0);
  });
});

import { parseSerieCDI, projetarLotesCents } from "@/lib/cofrinho";

describe("cofrinho: serie oficial do BCB validada", () => {
  it("aceita a resposta normal e devolve ultima taxa/data", () => {
    const serie = parseSerieCDI(
      [
        { data: "21/12/2026", valor: "0.050788" },
        { data: "22/12/2026", valor: "0,050900" },
      ],
      "2026-12-18",
      "2026-12-23"
    );
    expect(serie?.ultimaData).toBe("2026-12-22");
    expect(serie?.ultimaTaxa).toBeCloseTo(0.000509);
    expect(serie?.desde).toBe("2026-12-18");
  });

  it("linha podre nao vira ultima taxa: futura, inexistente, absurda e fora da janela caem", () => {
    const serie = parseSerieCDI(
      [
        { data: "22/12/2026", valor: "0.050788" },
        { data: "23/12/2026", valor: "9.99" }, // absurda (>= 1% ao dia)
        { data: "31/02/2027", valor: "0.05" }, // data inexistente
        { data: "10/01/2027", valor: "0.05" }, // futura
        { data: "01/12/2026", valor: "0.05" }, // antes da janela
        { data: "lixo", valor: "0.05" },
      ],
      "2026-12-18",
      "2026-12-23"
    );
    expect(serie?.ultimaData).toBe("2026-12-22");
    expect(serie?.porData.size).toBe(1);
  });

  it("sem nenhuma taxa valida devolve null (nao inventa taxa)", () => {
    expect(parseSerieCDI([], "2026-12-18", "2026-12-23")).toBeNull();
    expect(parseSerieCDI(null, "2026-12-18", "2026-12-23")).toBeNull();
    expect(parseSerieCDI([{ data: "22/12/2026", valor: "0" }], "2026-12-18", "2026-12-23")).toBeNull();
  });
});

describe("cofrinho: projecao por lote", () => {
  it("lote antigo projeta com IR menor que lote novo de mesmo valor", () => {
    const hoje = "2026-12-23";
    const novo = projetarLotesCents({
      lotes: [{ valorCents: 500000, dataAporte: "2026-12-20" }],
      pctCDI: 130, taxaDiaCDI: 0.00050788, diasUteis: 126, hoje,
    });
    const antigo = projetarLotesCents({
      lotes: [{ valorCents: 500000, dataAporte: "2024-01-02" }],
      pctCDI: 130, taxaDiaCDI: 0.00050788, diasUteis: 126, hoje,
    });
    expect(antigo).toBeGreaterThan(novo);
  });

  it("soma os lotes e o residual; saldo zero projeta zero", () => {
    const args = { pctCDI: 100, taxaDiaCDI: 0.0005, diasUteis: 21, hoje: "2026-12-23" };
    const junto = projetarLotesCents({
      ...args,
      lotes: [{ valorCents: 100000, dataAporte: "2026-12-01" }],
      residualCents: 100000, idadeResidualDias: 22,
    });
    const separado = projetarLotesCents({
      ...args,
      lotes: [
        { valorCents: 100000, dataAporte: "2026-12-01" },
        { valorCents: 100000, dataAporte: "2026-12-01" },
      ],
    });
    expect(junto).toBe(separado);
    expect(projetarLotesCents({ ...args, lotes: [] })).toBe(0);
  });
});
