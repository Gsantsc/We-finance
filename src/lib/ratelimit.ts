// Rate limiting com armazenamento COMPARTILHADO (Versao 2.1.0, Fatia 2).
//
// Antes o limite vivia num Map em memoria: na Vercel cada instancia
// serverless tinha o seu, entao o teto de 5 tentativas/15min valia por
// instancia e um atacante distribuido passava do teto. Agora o estado
// mora na tabela rate_limit_buckets do Postgres (migration 0024), que
// todas as instancias enxergam: o teto e global de verdade.
//
// Semantica: janela fixa a partir da primeira tentativa; estourou o
// teto, espera a janela virar. A contagem e um upsert atomico, entao
// requisicoes simultaneas em instancias diferentes nao furam o teto.
//
// Se o banco falhar, o padrao e' cair para o limitador em memoria
// (defesa em profundidade) em vez de abrir a porteira. EXCECAO
// (SEG-12): nos fluxos sensiveis - login e redefinicao de senha - o
// chamador pede o modo ESTRITO e a falha do contador RECUSA a
// tentativa ("tente em instantes"): memoria por instancia na Vercel
// nao segura brute force distribuido, e era exatamente a brecha.
//
// A chave nunca expoe existencia de conta: o limite e conferido ANTES
// de procurar o usuario e a resposta de bloqueio e a mesma exista a
// conta ou nao (ver auth.ts, que mantem o hash dummy contra timing).

import { sql } from "./db";

export type RateLimitStore = {
  /** Registra uma tentativa; true = pode seguir, false = teto atingido. */
  hit(key: string, max: number, windowMs: number): Promise<boolean>;
  /** O teto ja foi atingido? (sem registrar tentativa nova) */
  excedido(key: string, max: number): Promise<boolean>;
  /** Zera o contador da chave (ex.: login bem-sucedido). */
  limpar(key: string): Promise<void>;
};

// ---------- store em memoria (fallback + testes) ----------

type Bucket = { count: number; resetAt: number };

export function createMemoryRateLimitStore(
  buckets: Map<string, Bucket> = new Map(),
  agora: () => number = Date.now
): RateLimitStore {
  return {
    async hit(key, max, windowMs) {
      const now = agora();
      if (buckets.size > 10_000) {
        for (const [k, b] of buckets) if (b.resetAt < now) buckets.delete(k);
      }
      const bucket = buckets.get(key);
      if (!bucket || bucket.resetAt <= now) {
        buckets.set(key, { count: 1, resetAt: now + windowMs });
        return true;
      }
      if (bucket.count >= max) return false;
      bucket.count += 1;
      return true;
    },
    async excedido(key, max) {
      const bucket = buckets.get(key);
      if (!bucket || bucket.resetAt <= agora()) return false;
      return bucket.count >= max;
    },
    async limpar(key) {
      buckets.delete(key);
    },
  };
}

// ---------- store no Postgres (producao) ----------

export function createPostgresRateLimitStore(
  client: typeof sql = sql
): RateLimitStore {
  return {
    async hit(key, max, windowMs) {
      const [row] = await client<{ count: number }[]>`
        INSERT INTO rate_limit_buckets (key, count, reset_at)
        VALUES (${key}, 1, now() + (${windowMs} * interval '1 millisecond'))
        ON CONFLICT (key) DO UPDATE SET
          count = CASE
            WHEN rate_limit_buckets.reset_at <= now() THEN 1
            ELSE rate_limit_buckets.count + 1
          END,
          reset_at = CASE
            WHEN rate_limit_buckets.reset_at <= now()
              THEN now() + (${windowMs} * interval '1 millisecond')
            ELSE rate_limit_buckets.reset_at
          END
        RETURNING count
      `;
      // Faxina oportunista e barata (1 em 100): buckets vencidos ha
      // mais de um dia nao servem para nada.
      if (Math.random() < 0.01) {
        void client`DELETE FROM rate_limit_buckets
                     WHERE reset_at < now() - interval '1 day'`.catch(() => {});
      }
      return Number(row.count) <= max;
    },
    async excedido(key, max) {
      const [row] = await client<{ count: number; reset_at: string }[]>`
        SELECT count, reset_at FROM rate_limit_buckets WHERE key = ${key}
      `;
      if (!row || new Date(row.reset_at).getTime() <= Date.now()) return false;
      return Number(row.count) >= max;
    },
    async limpar(key) {
      await client`DELETE FROM rate_limit_buckets WHERE key = ${key}`;
    },
  };
}

// ---------- fachada ----------

/** O contador compartilhado (banco) falhou no modo estrito (SEG-12). */
export class RateLimitIndisponivelError extends Error {
  constructor() {
    super("RATE_LIMIT_INDISPONIVEL");
    this.name = "RateLimitIndisponivelError";
  }
}

export type RateLimitOpcoes = {
  /** SEG-12: sem fallback de memoria - falhou o banco, recusa. */
  estrito?: boolean;
};

const storeMemoriaFallback = createMemoryRateLimitStore();
let storePadrao: RateLimitStore | null = null;

function store(): RateLimitStore {
  if (storePadrao) return storePadrao;
  // Em teste a suite inteira roda sem banco; o bypass historico fica so
  // aqui. Os testes do proprio rate limit injetam stores explicitos.
  if (process.env.NODE_ENV === "test") {
    storePadrao = {
      async hit() { return true; },
      async excedido() { return false; },
      async limpar() {},
    };
  } else {
    storePadrao = createPostgresRateLimitStore();
  }
  return storePadrao;
}

/**
 * true = pode seguir; false = estourou o limite na janela.
 * `storeInjetado` existe para os testes provarem teto/janela/estado
 * compartilhado sem depender do ambiente.
 */
export async function rateLimitGlobal(
  key: string,
  max: number,
  windowMs: number,
  storeInjetado?: RateLimitStore,
  opcoes?: RateLimitOpcoes
): Promise<boolean> {
  const s = storeInjetado ?? store();
  try {
    return await s.hit(key, max, windowMs);
  } catch (err) {
    if (opcoes?.estrito) {
      console.error("[ratelimit] store compartilhado falhou (modo estrito): recusando.", err);
      throw new RateLimitIndisponivelError();
    }
    console.error("[ratelimit] store compartilhado falhou, usando memoria:", err);
    return storeMemoriaFallback.hit(key, max, windowMs);
  }
}

/**
 * Fluxo do login: so FALHA conta para o teto (login bem-sucedido nao
 * consome tentativa e ainda zera o contador do email). `excedido`
 * confere sem registrar; `registrarFalha` conta a tentativa que
 * falhou; `limpar` zera apos o sucesso.
 */
export async function rateLimitExcedido(
  key: string,
  max: number,
  storeInjetado?: RateLimitStore,
  opcoes?: RateLimitOpcoes
): Promise<boolean> {
  const s = storeInjetado ?? store();
  try {
    return await s.excedido(key, max);
  } catch (err) {
    if (opcoes?.estrito) {
      console.error("[ratelimit] store compartilhado falhou (modo estrito): recusando.", err);
      throw new RateLimitIndisponivelError();
    }
    console.error("[ratelimit] store compartilhado falhou, usando memoria:", err);
    return storeMemoriaFallback.excedido(key, max);
  }
}

export async function rateLimitRegistrarFalha(
  key: string,
  max: number,
  windowMs: number,
  storeInjetado?: RateLimitStore,
  opcoes?: RateLimitOpcoes
): Promise<void> {
  await rateLimitGlobal(key, max, windowMs, storeInjetado, opcoes);
}

export async function rateLimitLimpar(
  key: string,
  storeInjetado?: RateLimitStore,
  opcoes?: RateLimitOpcoes
): Promise<void> {
  const s = storeInjetado ?? store();
  try {
    await s.limpar(key);
  } catch (err) {
    if (opcoes?.estrito) {
      console.error("[ratelimit] store compartilhado falhou (modo estrito): recusando.", err);
      throw new RateLimitIndisponivelError();
    }
    console.error("[ratelimit] store compartilhado falhou, usando memoria:", err);
    await storeMemoriaFallback.limpar(key);
  }
}
