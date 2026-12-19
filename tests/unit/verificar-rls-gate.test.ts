import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Regressao da validacao da Fatia 1 (2.1.0): o gate verificar-rls
// montava as linhas extras da Casa B com valores que as check
// constraints do schema recusam (tax_profiles.regime 'simples' e
// installment_plans.modo 'parcelado'), e o gate morria antes de
// provar isolamento. Este teste cruza os valores literais que o
// script insere com os conjuntos permitidos nas migrations, para
// o gate nunca mais nascer quebrado contra o proprio schema.

const raiz = process.cwd();
const gate = readFileSync(join(raiz, "scripts", "verificar-rls.mjs"), "utf8");

function permitidos(arquivoMigration: string, constraint: string): string[] {
  const sql = readFileSync(join(raiz, "supabase", "migrations", arquivoMigration), "utf8");
  const bloco = sql.match(new RegExp(`${constraint}[\\s\\S]*?check \\(([^)]*)\\)`));
  if (!bloco) throw new Error(`constraint ${constraint} nao encontrada em ${arquivoMigration}`);
  return [...bloco[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

function valorInserido(padrao: RegExp, rotulo: string): string {
  const m = gate.match(padrao);
  if (!m) throw new Error(`insert de ${rotulo} nao encontrado no gate`);
  return m[1];
}

describe("@regression gate verificar-rls: linhas extras respeitam o schema", () => {
  it("regime da linha extra de tax_profiles esta na constraint da 0005", () => {
    const regime = valorInserido(
      /insert into public\.tax_profiles[\s\S]*?'seed-ent-b-caio',\s*'([^']+)'/,
      "tax_profiles"
    );
    expect(permitidos("0005_fase5_pj_nf.sql", "tax_profiles_regime_check")).toContain(regime);
  });

  it("modo da linha extra de installment_plans esta na constraint da 0010", () => {
    const modo = valorInserido(
      /insert into public\.installment_plans[\s\S]*?'Geladeira',\s*'([^']+)'/,
      "installment_plans"
    );
    expect(permitidos("0010_emprestimos.sql", "installment_plans_modo_check")).toContain(modo);
  });
});
