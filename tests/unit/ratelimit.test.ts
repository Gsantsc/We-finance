import { describe, expect, it, vi } from "vitest";
import {
  createMemoryRateLimitStore,
  rateLimitExcedido,
  rateLimitGlobal,
  rateLimitLimpar,
  rateLimitRegistrarFalha,
  type RateLimitStore,
} from "@/lib/ratelimit";

describe("rate limit compartilhado", () => {
  it("fluxo do login: so falha conta; sucesso zera o contador", async () => {
    const store = createMemoryRateLimitStore();
    const JANELA = 15 * 60 * 1000;
    // 4 falhas: ainda nao excedeu
    for (let i = 0; i < 4; i++) await rateLimitRegistrarFalha("login:a@x.com", 5, JANELA, store);
    expect(await rateLimitExcedido("login:a@x.com", 5, store)).toBe(false);
    // sucesso (login certo) zera: as falhas anteriores somem
    await rateLimitLimpar("login:a@x.com", store);
    for (let i = 0; i < 5; i++) await rateLimitRegistrarFalha("login:a@x.com", 5, JANELA, store);
    // 5 falhas: a proxima tentativa e barrada ANTES de conferir a senha
    expect(await rateLimitExcedido("login:a@x.com", 5, store)).toBe(true);
    // conferir o teto nao consome tentativa
    expect(await rateLimitExcedido("login:a@x.com", 5, store)).toBe(true);
    // outra chave nao e afetada
    expect(await rateLimitExcedido("login:b@x.com", 5, store)).toBe(false);
  });

  it("segura o teto: 5 tentativas passam, a 6a e barrada", async () => {
    const store = createMemoryRateLimitStore();
    const resultados: boolean[] = [];
    for (let i = 0; i < 7; i++) {
      resultados.push(await rateLimitGlobal("login:a@x.com", 5, 15 * 60 * 1000, store));
    }
    expect(resultados).toEqual([true, true, true, true, true, false, false]);
  });

  it("a janela vira e o limite reseta", async () => {
    let agora = 1_000_000;
    const store = createMemoryRateLimitStore(new Map(), () => agora);
    expect(await rateLimitGlobal("login:a@x.com", 2, 1000, store)).toBe(true);
    expect(await rateLimitGlobal("login:a@x.com", 2, 1000, store)).toBe(true);
    expect(await rateLimitGlobal("login:a@x.com", 2, 1000, store)).toBe(false);
    agora += 1001;
    expect(await rateLimitGlobal("login:a@x.com", 2, 1000, store)).toBe(true);
  });

  it("chaves diferentes nao se misturam", async () => {
    const store = createMemoryRateLimitStore();
    await rateLimitGlobal("login:a@x.com", 1, 60_000, store);
    expect(await rateLimitGlobal("login:a@x.com", 1, 60_000, store)).toBe(false);
    expect(await rateLimitGlobal("login:b@x.com", 1, 60_000, store)).toBe(true);
  });

  it("multiplas instancias compartilham o mesmo teto (estado compartilhado)", async () => {
    // Duas "instancias serverless" = dois stores de memoria sobre o
    // MESMO armazenamento subjacente, como o Postgres e para as
    // instancias reais. O teto vale para a soma das duas.
    const compartilhado = new Map();
    const instancia1 = createMemoryRateLimitStore(compartilhado);
    const instancia2 = createMemoryRateLimitStore(compartilhado);

    expect(await rateLimitGlobal("login:a@x.com", 3, 60_000, instancia1)).toBe(true);
    expect(await rateLimitGlobal("login:a@x.com", 3, 60_000, instancia2)).toBe(true);
    expect(await rateLimitGlobal("login:a@x.com", 3, 60_000, instancia1)).toBe(true);
    // A 4a tentativa, venha de qualquer instancia, e barrada.
    expect(await rateLimitGlobal("login:a@x.com", 3, 60_000, instancia2)).toBe(false);
    expect(await rateLimitGlobal("login:a@x.com", 3, 60_000, instancia1)).toBe(false);
  });

  it("se o store compartilhado falhar, cai para a memoria em vez de abrir", async () => {
    const quebrado: RateLimitStore = {
      hit: vi.fn(async () => {
        throw new Error("banco fora do ar");
      }),
      excedido: vi.fn(async () => {
        throw new Error("banco fora do ar");
      }),
      limpar: vi.fn(async () => {
        throw new Error("banco fora do ar");
      }),
    };
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      // O fallback em memoria tambem impoe teto (nao e porteira aberta).
      const chave = `login:fallback-${Date.now()}@x.com`;
      expect(await rateLimitGlobal(chave, 1, 60_000, quebrado)).toBe(true);
      expect(await rateLimitGlobal(chave, 1, 60_000, quebrado)).toBe(false);
    } finally {
      erro.mockRestore();
    }
  });
});

describe("SEG-12: modo estrito recusa quando o contador (banco) falha", () => {
  const storeQuebrado: RateLimitStore = {
    async hit() { throw new Error("banco fora"); },
    async excedido() { throw new Error("banco fora"); },
    async limpar() { throw new Error("banco fora"); },
  };

  it("rateLimitGlobal estrito lanca RateLimitIndisponivelError", async () => {
    const { RateLimitIndisponivelError } = await import("@/lib/ratelimit");
    await expect(
      rateLimitGlobal("redefinir:1.2.3.4", 20, 60_000, storeQuebrado, { estrito: true })
    ).rejects.toBeInstanceOf(RateLimitIndisponivelError);
  });

  it("rateLimitExcedido estrito lanca (login nao cai para memoria)", async () => {
    const { RateLimitIndisponivelError } = await import("@/lib/ratelimit");
    await expect(
      rateLimitExcedido("login:a@x.com", 5, storeQuebrado, { estrito: true })
    ).rejects.toBeInstanceOf(RateLimitIndisponivelError);
  });

  it("sem modo estrito, o fallback de memoria continua valendo", async () => {
    await expect(rateLimitGlobal("outra:chave", 5, 60_000, storeQuebrado)).resolves.toBe(true);
    await expect(rateLimitExcedido("outra:chave", 5, storeQuebrado)).resolves.toBe(false);
  });
});
