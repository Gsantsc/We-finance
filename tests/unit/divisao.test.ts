import { describe, expect, it } from "vitest";
import {
  acertoDoDashboard,
  dividirValorCents,
  partesPorParcela,
  resumirAcerto,
  resumoAcertoDoMes,
  mensagemAcertoMes,
  mensagemAcertoItem,
  linkWhatsApp,
  dataTransferenciaAntesDoVencimento,
  type ItemAcerto,
} from "@/lib/divisao";
import { splitInstallmentCents } from "@/lib/rules";
import { divisaoSchema, transferCreateSchema, acertoMarcarSchema } from "@/lib/schemas";

describe("@critical dividirValorCents", () => {
  it("metade automatica: pastel de 13,50 dividido com uma pessoa", () => {
    const { partes, minhaParteCents } = dividirValorCents(1350, [{ nome: "Ana" }]);
    expect(partes).toEqual([{ nome: "Ana", shareCents: 675 }]);
    expect(minhaParteCents).toBe(675);
  });

  it("centavo de resto fica com quem lancou (parte da pessoa redonda)", () => {
    const { partes, minhaParteCents } = dividirValorCents(1001, [{ nome: "Ana" }]);
    expect(partes[0].shareCents).toBe(500);
    expect(minhaParteCents).toBe(501);
    expect(partes[0].shareCents + minhaParteCents).toBe(1001);
  });

  it("tres pessoas alem de quem lancou: soma fecha com o total", () => {
    const { partes, minhaParteCents } = dividirValorCents(10000, [
      { nome: "Ana" },
      { nome: "Beto" },
      { nome: "Caio" },
    ]);
    expect(partes.map((p) => p.shareCents)).toEqual([2500, 2500, 2500]);
    expect(minhaParteCents).toBe(2500);
  });

  it("parte fixa combinada: o resto divide entre os demais", () => {
    const { partes, minhaParteCents } = dividirValorCents(10000, [
      { nome: "Ana", valorCents: 3000 },
      { nome: "Beto" },
    ]);
    expect(partes[0].shareCents).toBe(3000);
    expect(partes[1].shareCents).toBe(3500);
    expect(minhaParteCents).toBe(3500);
  });

  it("parte fixa maior que o total e' recusada", () => {
    expect(() => dividirValorCents(1000, [{ nome: "Ana", valorCents: 1500 }])).toThrow();
  });
});

describe("@critical partesPorParcela", () => {
  it("divide o valor de CADA parcela, nao o total (regra do Meu Controle)", () => {
    const parcelas = splitInstallmentCents(30000, 2); // TV de 300 em 2x
    const resultado = partesPorParcela(parcelas, [{ nome: "Ana" }]);
    expect(resultado).toHaveLength(2);
    expect(resultado[0].partes[0].shareCents).toBe(7500);
    expect(resultado[1].partes[0].shareCents).toBe(7500);
    // A fatura continua 300: divisao so alimenta o acerto.
    expect(parcelas.reduce((s, x) => s + x, 0)).toBe(30000);
  });

  it("parte fixa do total e' rateada e a soma bate com o combinado", () => {
    const parcelas = splitInstallmentCents(10000, 3); // 3334, 3333, 3333
    const resultado = partesPorParcela(parcelas, [{ nome: "Ana", valorCents: 5000 }]);
    const somaAna = resultado.reduce((s, r) => s + r.partes[0].shareCents, 0);
    expect(somaAna).toBe(5000);
    for (let i = 0; i < 3; i++) {
      expect(resultado[i].partes[0].shareCents + resultado[i].minhaParteCents).toBe(parcelas[i]);
    }
  });
});

const item = (patch: Partial<ItemAcerto>): ItemAcerto => ({
  id: "s1",
  pessoa: "Ana",
  descricao: "Pastel",
  data: "2026-12-16",
  totalCents: 1350,
  parteCents: 675,
  status: "pendente",
  direcao: "a_receber",
  ...patch,
});

describe("@critical resumirAcerto", () => {
  it("soma pendentes por pessoa e separa acertados", () => {
    const resumo = resumirAcerto([
      item({ id: "1" }),
      item({ id: "2", descricao: "Uber", parteCents: 1000 }),
      item({ id: "3", descricao: "Cinema", parteCents: 2000, status: "acertado" }),
      item({ id: "4", pessoa: "Beto", parteCents: 500 }),
    ]);
    const ana = resumo.find((r) => r.pessoa === "Ana")!;
    expect(ana.aReceberCents).toBe(1675);
    expect(ana.saldoCents).toBe(1675);
    expect(ana.acertadoCents).toBe(2000);
    expect(resumo.find((r) => r.pessoa === "Beto")!.saldoCents).toBe(500);
  });

  it("receita dividida vira a_pagar e abate do saldo", () => {
    const resumo = resumirAcerto([
      item({ id: "1", parteCents: 1000 }),
      item({ id: "2", direcao: "a_pagar", parteCents: 400 }),
    ]);
    expect(resumo[0].aPagarCents).toBe(400);
    expect(resumo[0].saldoCents).toBe(600);
  });

  it("marcar tudo como acertado zera o saldo", () => {
    const resumo = resumirAcerto([item({ status: "acertado" })]);
    expect(resumo[0].saldoCents).toBe(0);
    expect(resumo[0].aReceberCents).toBe(0);
  });
});

describe("@critical mensagem de WhatsApp", () => {
  it("mensagem do mes confere item, total, parte e saldo; ignora acertados", () => {
    const [ana] = resumirAcerto([
      item({ id: "1" }),
      item({ id: "2", descricao: "Cinema", parteCents: 2000, status: "acertado" }),
    ]);
    const msg = mensagemAcertoMes(ana, "2026-12", { incluirPix: true, pixKey: "ana@pix" });
    expect(msg).toContain("Pastel (16/12/2026)");
    expect(msg).toContain("R$ 13,50");
    expect(msg).toContain("R$ 6,75");
    expect(msg).not.toContain("Cinema");
    expect(msg).toContain("Pix: ana@pix");
  });

  it("sem o checkbox, a chave Pix nao entra", () => {
    const [ana] = resumirAcerto([item({})]);
    const msg = mensagemAcertoMes(ana, "2026-12", { incluirPix: false, pixKey: "ana@pix" });
    expect(msg).not.toContain("ana@pix");
  });

  it("receita dividida muda o texto: quem lancou deve a parte", () => {
    const msg = mensagemAcertoItem(item({ direcao: "a_pagar", descricao: "Freela" }));
    expect(msg).toContain("Dividi uma entrada com você");
    expect(msg).not.toContain("Pix:");
  });

  it("mensagem de item e link wa.me com texto codificado", () => {
    const msg = mensagemAcertoItem(item({}));
    expect(msg).toContain("sua parte: R$ 6,75");
    const link = linkWhatsApp(msg);
    expect(link.startsWith("https://wa.me/?text=")).toBe(true);
    expect(decodeURIComponent(link.split("text=")[1])).toBe(msg);
    expect(linkWhatsApp(msg, "+55 11 99999-0000")).toContain("wa.me/5511999990000");
  });
});

describe("@critical transferencia programada", () => {
  it("um dia antes do vencimento deste mes", () => {
    expect(dataTransferenciaAntesDoVencimento(10, 1, "2026-12-03")).toBe("2026-12-09");
  });

  it("vencimento ja passou: vai para o mes seguinte", () => {
    expect(dataTransferenciaAntesDoVencimento(10, 1, "2026-12-15")).toBe("2027-01-09");
  });

  it("dia 31 em fevereiro usa o ultimo dia do mes", () => {
    expect(dataTransferenciaAntesDoVencimento(31, 1, "2027-02-01")).toBe("2027-02-27");
  });

  it("antecedencia nao programa para o passado", () => {
    expect(dataTransferenciaAntesDoVencimento(5, 10, "2026-12-03")).toBe("2026-12-03");
  });
});

describe("@smoke schemas da 1.1.0", () => {
  it("divisao aceita ate 3 participantes e recusa 4", () => {
    expect(
      divisaoSchema.safeParse({ participantes: [{ nome: "Ana" }, { nome: "Beto" }] }).success
    ).toBe(true);
    expect(
      divisaoSchema.safeParse({
        participantes: [{ nome: "A" }, { nome: "B" }, { nome: "C" }, { nome: "D" }],
      }).success
    ).toBe(false);
  });

  it("transferencia recusa mesma conta dos dois lados", () => {
    const r = transferCreateSchema.safeParse({
      fromAccountId: "a1",
      toAccountId: "a1",
      amount: 100,
      date: "2026-12-17",
    });
    expect(r.success).toBe(false);
  });

  it("acerto exige ids ou pessoa+mes", () => {
    expect(acertoMarcarSchema.safeParse({ acertado: true }).success).toBe(false);
    expect(
      acertoMarcarSchema.safeParse({ pessoa: "Ana", month: "2026-12", acertado: true }).success
    ).toBe(true);
  });
});

// F5b (Inicio em uma resposta): o acerto viaja no payload do dashboard,
// somado no servidor com a mesma conta que o navegador fazia sobre
// /api/dividir. Sonda 37: identico ao centavo; falha isolada vira
// acertoErro sem derrubar os numeros do mes.
describe("@critical resumoAcertoDoMes (F5b)", () => {
  it("ninguem no rateio: null (card nao aparece)", () => {
    expect(resumoAcertoDoMes([])).toBeNull();
  });

  it("tudo ja acertado: null, como o card de antes", () => {
    expect(resumoAcertoDoMes([{ aReceber: 0, aPagar: 0 }])).toBeNull();
  });

  it("uma pessoa so: receber, pagar e contagem", () => {
    expect(resumoAcertoDoMes([{ aReceber: 120, aPagar: 0 }])).toEqual({
      receber: 120,
      pagar: 0,
      pessoas: 1,
    });
  });

  it("varias pessoas: soma ao centavo dos dois lados", () => {
    const r = resumoAcertoDoMes([
      { aReceber: 33.33, aPagar: 10.1 },
      { aReceber: 66.67, aPagar: 0 },
      { aReceber: 0, aPagar: 25.25 },
    ])!;
    expect(Math.round(r.receber * 100)).toBe(10000);
    expect(Math.round(r.pagar * 100)).toBe(3535);
    expect(r.pessoas).toBe(3);
  });

  it("so a pagar tambem mostra o card", () => {
    expect(resumoAcertoDoMes([{ aReceber: 0, aPagar: 45.5 }])).toEqual({
      receber: 0,
      pagar: 45.5,
      pessoas: 1,
    });
  });
});

describe("@critical acertoDoDashboard (F5b)", () => {
  it("sucesso: acerto no payload, sem erro", async () => {
    const r = await acertoDoDashboard(async () => ({
      pessoas: [{ aReceber: 120, aPagar: 30 }],
    }));
    expect(r).toEqual({ acerto: { receber: 120, pagar: 30, pessoas: 1 }, acertoErro: false });
  });

  it("sem pendencia: acerto null e nenhum erro", async () => {
    const r = await acertoDoDashboard(async () => ({ pessoas: [] }));
    expect(r).toEqual({ acerto: null, acertoErro: false });
  });

  it("falha do acerto no servidor: acertoErro, sem lancar (numeros carregam)", async () => {
    const r = await acertoDoDashboard(async () => {
      throw new Error("banco fora do ar");
    });
    expect(r).toEqual({ acerto: null, acertoErro: true });
  });
});
