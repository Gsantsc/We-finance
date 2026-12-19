import { describe, expect, it } from "vitest";
import { avaliarSenhasSeed } from "../../scripts/seed";
import { avaliarSenhaSeedStaging } from "../../scripts/seed-staging";

describe("seed sem fallback de senha fraca", () => {
  it("sem USER1_PASSWORD, o seed falha alto", () => {
    const r = avaliarSenhasSeed({ USER2_PASSWORD: "SenhaForte123!" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toContain("USER1_PASSWORD");
  });

  it("sem USER2_PASSWORD, o seed falha alto", () => {
    const r = avaliarSenhasSeed({ USER1_PASSWORD: "SenhaForte123!" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toContain("USER2_PASSWORD");
  });

  it("a antiga senha padrao do seed e recusada", () => {
    expect(avaliarSenhasSeed({ USER1_PASSWORD: "mude-esta-senha", USER2_PASSWORD: "SenhaForte123!" }).ok).toBe(false);
  });

  it("senha curta e recusada", () => {
    expect(avaliarSenhasSeed({ USER1_PASSWORD: "curta1", USER2_PASSWORD: "SenhaForte123!" }).ok).toBe(false);
  });

  it("senhas fortes passam", () => {
    expect(avaliarSenhasSeed({ USER1_PASSWORD: "SenhaForte123!", USER2_PASSWORD: "OutraSenha456!" }).ok).toBe(true);
  });
});

describe("seed de staging sem fallback de senha", () => {
  it("sem SEED_STAGING_PASSWORD, recusa", () => {
    const r = avaliarSenhaSeedStaging(undefined);
    expect(r.permitido).toBe(false);
    if (!r.permitido) expect(r.motivo).toContain("SEED_STAGING_PASSWORD");
  });

  it("a antiga senha padrao de staging e recusada", () => {
    expect(avaliarSenhaSeedStaging("staging-apenas").permitido).toBe(false);
  });

  it("senha curta e recusada; forte passa", () => {
    expect(avaliarSenhaSeedStaging("curta").permitido).toBe(false);
    expect(avaliarSenhaSeedStaging("SenhaStaging123!").permitido).toBe(true);
  });
});
