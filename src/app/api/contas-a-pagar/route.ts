import { NextRequest } from "next/server";
import { handle, readJson, requireHousehold, validate, ApiError } from "@/lib/api";
import { billCreateSchema, billUpdateSchema } from "@/lib/schemas";
import { listBills, createBill, updateBill, deleteBill, executarTransferenciasAgendadas } from "@/lib/repo";

export async function GET() {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    // Transferencias programadas vencidas executam ao abrir A pagar
    // (e' aqui que a pessoa confere o que vence); idempotente.
    await executarTransferenciasAgendadas(householdId);
    return listBills(householdId);
  });
}

// Cria uma conta a pagar, ou atualiza/marca como paga se "id" vier no corpo.
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    const raw = (await readJson(req)) as any;

    if (raw?.id) {
      const body = validate(billUpdateSchema, raw);
      return updateBill(householdId, body.id, body);
    }

    const body = validate(billCreateSchema, raw);
    return createBill(householdId, body);
  });
}

export async function DELETE(req: NextRequest) {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    const id = new URL(req.url).searchParams.get("id");
    if (!id) throw new ApiError("Informe o id da conta a remover.");
    const { exclusaoId } = await deleteBill(householdId, id, session.user.id);
    return { ok: true, exclusaoId };
  });
}
