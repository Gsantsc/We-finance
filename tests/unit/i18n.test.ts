import { describe, expect, it } from "vitest";
import {
  DICIONARIOS,
  mesPorExtenso,
  rotuloMesCurtoI18n,
  t,
  tituloDoMes,
  traduzir,
  type ChaveI18n,
} from "@/lib/i18n";

const chaves = Object.keys(DICIONARIOS["pt-BR"]) as ChaveI18n[];

describe("i18n - dicionario", () => {
  it("pt-BR e a fonte: tem as chaves das telas principais", () => {
    expect(chaves.length).toBeGreaterThan(150);
    for (const chave of [
      "nav.inicio",
      "nav.extrato",
      "nav.lancar",
      "inicio.entrou",
      "lancar.despesa",
      "lancar.receita",
      "lancar.transferencia",
      "lancar.estorno",
      "contas.contas",
      "extrato.novoLancamento",
      "casa.idiomaMoeda",
    ] as ChaveI18n[]) {
      expect(chaves).toContain(chave);
    }
  });

  it("toda chave tem en-US e es-ES nao vazios (e sem chave sobrando)", () => {
    for (const idioma of ["en-US", "es-ES"] as const) {
      expect(Object.keys(DICIONARIOS[idioma]).sort()).toEqual([...chaves].sort());
      for (const chave of chaves) {
        expect(DICIONARIOS[idioma][chave].trim().length).toBeGreaterThan(0);
        expect(DICIONARIOS["pt-BR"][chave].trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("placeholders {var} batem entre pt, en e es", () => {
    const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const chave of chaves) {
      expect(vars(DICIONARIOS["en-US"][chave])).toEqual(vars(DICIONARIOS["pt-BR"][chave]));
      expect(vars(DICIONARIOS["es-ES"][chave])).toEqual(vars(DICIONARIOS["pt-BR"][chave]));
    }
  });

  it("pt renderiza o texto atual exato (fonte, sem retraducao)", () => {
    expect(traduzir("nav.inicio", "pt-BR")).toBe("Início");
    expect(traduzir("nav.lancar", "pt-BR")).toBe("+ Lançar");
    expect(traduzir("inicio.buscarNumerosTitle", "pt-BR")).toBe(
      "Buscar os numeros deste mês de novo",
    );
    expect(traduzir("extrato.lancamentosCarregados", "pt-BR", { n: 50 })).toBe(
      "50 lancamento(s) carregado(s)",
    );
  });

  it("en/es traduzem os rotulos principais", () => {
    expect(traduzir("nav.inicio", "en-US")).toBe("Home");
    expect(traduzir("nav.inicio", "es-ES")).toBe("Inicio");
    expect(traduzir("lancar.despesa", "en-US")).toBe("Expense");
    expect(traduzir("lancar.despesa", "es-ES")).toBe("Gasto");
    expect(traduzir("nav.ola", "en-US", { nome: "Ana" })).toBe("Hi, Ana");
    expect(traduzir("nav.ola", "es-ES", { nome: "Ana" })).toBe("Hola, Ana");
  });
});

describe("i18n - fallback", () => {
  it("idioma desconhecido ou ausente cai na fonte pt-BR", () => {
    expect(traduzir("nav.extrato", "fr-FR")).toBe("Extrato");
    expect(traduzir("nav.extrato", null)).toBe("Extrato");
    expect(traduzir("nav.extrato", undefined)).toBe("Extrato");
    expect(traduzir("nav.extrato", "")).toBe("Extrato");
  });

  it("aceita prefixo de idioma (en, es) como o seletor grava en-US/es-ES", () => {
    expect(traduzir("nav.extrato", "en")).toBe("Statement");
    expect(traduzir("nav.extrato", "es")).toBe("Extracto");
  });

  it("chave faltando no idioma cai no texto pt-BR da fonte", () => {
    const en = DICIONARIOS["en-US"] as Record<string, string>;
    const original = en["nav.inicio"];
    delete en["nav.inicio"];
    try {
      expect(traduzir("nav.inicio", "en-US")).toBe("Início");
    } finally {
      en["nav.inicio"] = original;
    }
  });

  it("chave inexistente devolve a propria chave, nunca vazio", () => {
    expect(traduzir("nao.existe" as ChaveI18n, "en-US")).toBe("nao.existe");
  });

  it("t() no servidor (sem window/localStorage) e pt-BR", () => {
    expect(t("nav.minhaCasa")).toBe("Minha casa");
    expect(t("inicio.contasCadastradas", { n: 3 })).toBe("3 conta(s) cadastrada(s).");
  });
});

describe("i18n - meses", () => {
  it("titulo do mes em pt e identico ao formato antigo", () => {
    expect(tituloDoMes("2026-07", "pt-BR")).toBe("Julho de 2026");
    expect(tituloDoMes("2026-01", "pt-BR")).toBe("Janeiro de 2026");
    expect(tituloDoMes("2026-07", "en-US")).toBe("July 2026");
    expect(tituloDoMes("2026-07", "es-ES")).toBe("Julio de 2026");
  });

  it("rotulo curto em pt e identico ao rotuloMesCurto antigo", () => {
    expect(rotuloMesCurtoI18n("2026-03", "pt-BR")).toBe("Mar/26");
    expect(rotuloMesCurtoI18n("2026-05", "pt-BR")).toBe("Mai/26");
    expect(rotuloMesCurtoI18n("2026-12", "pt-BR")).toBe("Dez/26");
    expect(rotuloMesCurtoI18n("2026-12", "en-US")).toBe("Dec/26");
  });

  it("mes por extenso segue o idioma, pt vem da fonte", () => {
    expect(mesPorExtenso(3, "pt-BR")).toBe("Março");
    expect(mesPorExtenso(3, "en-US")).toBe("March");
    expect(mesPorExtenso(3, "es-ES")).toBe("Marzo");
  });
});
