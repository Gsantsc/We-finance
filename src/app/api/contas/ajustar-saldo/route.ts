import { NextRequest } from "next/server";
import { handle, readJson, requireHousehold, validate } from "@/lib/api";
import { ajustarSaldoSchema } from "@/lib/schemas";
import { ajustarSaldo } from "@/lib/repo";

// Ajuste de saldo (Fase B): a diferenca vira lancamento 'ajuste'
// identificado; o saldo nunca muda sem registro visivel.
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { householdId, session } = await requireHousehold();
    const body = validate(ajustarSaldoSchema, await readJson(req));
    return ajustarSaldo(householdId, body.accountId, body.novoSaldo, session.user.id);
  });
}
