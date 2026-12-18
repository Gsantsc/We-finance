import { NextRequest } from "next/server";
import { handle, readJson, requireHousehold, validate } from "@/lib/api";
import { importSchema } from "@/lib/schemas";
import { verificarDuplicadosImportacao } from "@/lib/repo";

// Prévia da importação (1.3.0): diz quais linhas já existem na conta
// (mesmo fingerprint — no OFX, mesmo FITID) para a tela marcar os
// duplicados ANTES de a pessoa confirmar. Nada é gravado aqui.
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    const body = validate(importSchema, await readJson(req));

    return verificarDuplicadosImportacao(
      householdId,
      body.accountId,
      body.rows.map((r) => ({
        date: r.date,
        description: r.description,
        amount: r.amount,
        fitid: r.fitid ?? null,
      }))
    );
  });
}
