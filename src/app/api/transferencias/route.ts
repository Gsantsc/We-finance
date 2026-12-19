import { NextRequest } from "next/server";
import { handle, readJson, requireHousehold, validate, ApiError } from "@/lib/api";
import { transferCreateSchema, transferUpdateSchema } from "@/lib/schemas";
import {
  createTransfer,
  updateTransfer,
  deleteTransfer,
  listTransfers,
  createScheduledTransfer,
  listScheduledTransfers,
  cancelScheduledTransfer,
  executarTransferenciasAgendadas,
} from "@/lib/repo";

// Lista transferencias feitas e programadas. Abrir a lista executa as
// programadas vencidas (idempotente no repo).
export async function GET(req: NextRequest) {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    await executarTransferenciasAgendadas(householdId);
    const mes = new URL(req.url).searchParams.get("mes");
    const [transferencias, programadas] = await Promise.all([
      listTransfers(householdId, mes),
      listScheduledTransfers(householdId),
    ]);
    return { transferencias, programadas };
  });
}

// Cria transferencia imediata ou programada (scheduledDate futura).
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    const body = validate(transferCreateSchema, await readJson(req));
    if (body.scheduledDate) {
      return createScheduledTransfer(householdId, {
        fromAccountId: body.fromAccountId,
        toAccountId: body.toAccountId,
        amount: body.amount,
        description: body.description ?? null,
        scheduledDate: body.scheduledDate,
        billId: body.billId ?? null,
        createdById: session.user?.id ?? null,
      });
    }
    return createTransfer(householdId, {
      fromAccountId: body.fromAccountId,
      toAccountId: body.toAccountId,
      amount: body.amount,
      description: body.description ?? null,
      date: body.date,
      createdById: session.user?.id ?? null,
    });
  });
}

export async function PATCH(req: NextRequest) {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    const body = validate(transferUpdateSchema, await readJson(req));
    return updateTransfer(householdId, body.groupId, {
      amount: body.amount,
      date: body.date,
      description: body.description,
    });
  });
}

// Apaga transferencia feita (?groupId=) ou cancela programada (?programadaId=).
export async function DELETE(req: NextRequest) {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    const params = new URL(req.url).searchParams;
    const groupId = params.get("groupId");
    const programadaId = params.get("programadaId");
    if (groupId) {
      const { exclusaoId } = await deleteTransfer(householdId, groupId, session.user.id);
      return { ok: true, exclusaoId };
    }
    if (programadaId) {
      await cancelScheduledTransfer(householdId, programadaId);
      return { ok: true };
    }
    throw new ApiError("Informe groupId ou programadaId.", 400, "VALIDACAO");
  });
}
