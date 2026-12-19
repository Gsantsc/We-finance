import { describe, expect, it } from "vitest";
import { executarRegexSegura, validarPadraoRegex } from "@/lib/regexSegura";

describe("regex segura - validacao na criacao (anti-ReDoS)", () => {
  it.each([
    "(a+)+$",
    "(a|aa)+$",
    "([a-zA-Z]+)*$",
    "(.*a)+$",
    "(\\w+\\s?)*$",
    "a*a*a*b",
    "\\w+\\w+",
    ".*.*.*b",
    "(x+x+)+y",
    "(a?)+$",
    "(foo|foobar)+",
    "(a)\\1",
    "(?<=pix)\\d+",
  ])("recusa padrao patologico %s com mensagem amigavel em portugues", (padrao) => {
    const v = validarPadraoRegex(padrao);
    expect(v.ok).toBe(false);
    if (!v.ok) {
      expect(v.motivo).toMatch(/travar|inválida/i);
      expect(v.motivo).not.toMatch(/Error|stack|undefined/i);
    }
  });

  it.each([
    "ifood",
    "^mercado.*pix$",
    "pix|ted",
    "^uber.*",
    "\\d{2}/\\d{2}",
    "(pix|ted)\\s*\\d+",
    "(a|b)*abb",
    "mercado|padaria",
    "(\\d+)-(\\d+)",
    "a{2,4}b",
    "(ab)+c",
    "\\bifood\\b",
    "[a-z]+@[a-z]+\\.com",
    "\\d+\\.\\d+",
    "^\\s*mercado",
  ])("aceita padrao legitimo %s", (padrao) => {
    expect(validarPadraoRegex(padrao).ok).toBe(true);
  });

  it("recusa sintaxe invalida", () => {
    expect(validarPadraoRegex("(a+").ok).toBe(false);
    expect(validarPadraoRegex("[a-").ok).toBe(false);
    expect(validarPadraoRegex("").ok).toBe(false);
  });
});

describe("regex segura - execucao com limite real de tempo", () => {
  it("regra legada patologica nao trava: responde dentro do limite", () => {
    const inicio = Date.now();
    const r = executarRegexSegura("(a+)+$", "a".repeat(60) + "!");
    const duracao = Date.now() - inicio;
    expect(r.estourouTempo).toBe(true);
    expect(r.casou).toBe(false);
    // Sem o limite, este caso leva segundos/minutos. Com o limite de
    // 50ms do vm, a resposta volta em bem menos de 1s mesmo em CI lenta.
    expect(duracao).toBeLessThan(1000);
  });

  it("casa normalmente nos casos legitimos (case-insensitive)", () => {
    expect(executarRegexSegura("^mercado.*pix$", "Mercado Livre pix").casou).toBe(true);
    expect(executarRegexSegura("ifood", "pedido IFOOD 123").casou).toBe(true);
    expect(executarRegexSegura("ifood", "mercado").casou).toBe(false);
  });

  it("regex invalida na execucao nao derruba nada", () => {
    expect(executarRegexSegura("(a+", "abc")).toEqual({ casou: false, estourouTempo: false });
  });
});
