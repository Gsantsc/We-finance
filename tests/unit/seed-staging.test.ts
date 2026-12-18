import { describe, expect, it } from "vitest";
import {
  avaliarAmbienteSeed,
  REF_PRODUCAO_BLOQUEADO,
} from "../../scripts/seed-staging";

describe("seed de staging - travas de ambiente", () => {
  const urlStaging =
    "postgresql://postgres:segredo@db.projetostaging.supabase.co:5432/postgres";
  const urlProducao = `postgresql://postgres:segredo@db.${REF_PRODUCAO_BLOQUEADO}.supabase.co:5432/postgres`;

  it("sem DATABASE_URL, recusa", () => {
    const r = avaliarAmbienteSeed(undefined, "1");
    expect(r.permitido).toBe(false);
  });

  it("sem a confirmacao explicita, recusa", () => {
    const r = avaliarAmbienteSeed(urlStaging, undefined);
    expect(r.permitido).toBe(false);
    if (!r.permitido) expect(r.motivo).toContain("ALLOW_STAGING_SEED=1");
  });

  it("confirmacao diferente de 1 nao libera", () => {
    expect(avaliarAmbienteSeed(urlStaging, "sim").permitido).toBe(false);
  });

  it("URL de producao e recusada mesmo com confirmacao", () => {
    const r = avaliarAmbienteSeed(urlProducao, "1");
    expect(r.permitido).toBe(false);
    if (!r.permitido) expect(r.motivo).toContain("producao");
  });

  it("URL de staging com confirmacao e permitida", () => {
    expect(avaliarAmbienteSeed(urlStaging, "1").permitido).toBe(true);
  });
});
