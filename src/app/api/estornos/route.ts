import { NextRequest } from "next/server";
import { handle, readJson, requireHousehold, validate, ApiError } from "@/lib/api";
import { estornoCreateSchema } from "@/lib/schemas";
import { createEstorno, deleteEstorno } from "@/lib/repo";

// Estorno no cartao (1.2.0): credito ligado a compra original, reduz a
// fatura e recalcula o acerto - sem virar receita.
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    const body = validate(estornoCreateSchema, await readJson(req));
    return createEstorno(householdId, {
      transactionId: body.transactionId,
      amount: body.amount,
      date: body.date,
      description: body.description ?? null,
      createdById: session.user?.id ?? null,
    });
  });
}

// Desfaz um estorno (devolve o acerto ao combinado original).
export async function DELETE(req: NextRequest) {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    const id = new URL(req.url).searchParams.get("id");
    if (!id) throw new ApiError("Informe o estorno a apagar.", 400, "VALIDACAO");
    await deleteEstorno(householdId, id);
    return { ok: true };
  });
}
