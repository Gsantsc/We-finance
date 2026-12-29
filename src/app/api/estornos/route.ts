import { NextRequest } from "next/server";
import { handle, readJson, requireHousehold, validate, ApiError } from "@/lib/api";
import { estornoCreateSchema } from "@/lib/schemas";
import { createEstorno, deleteEstorno, estornarLancamento } from "@/lib/repo";

// Estorno ligado a compra original: reduz a fatura/despesa e
// recalcula o acerto - sem virar receita.
// - POST so com { transactionId }: estorno AUTOMATICO em 1 toque
//   (botao ↩ na despesa): valor integral, data de hoje, categoria
//   "Estorno" e retrato completo do original para o Desfazer
//   (devolve exclusaoId, o mesmo das exclusoes restauraveis).
// - POST com { transactionId, amount, date }: caminho legado de
//   valor/data digitados (importacao, voz e clientes antigos).
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    const body = validate(estornoCreateSchema, await readJson(req));
    if (body.amount == null && body.date == null) {
      return estornarLancamento(householdId, {
        transactionId: body.transactionId,
        createdById: session.user?.id ?? null,
        escopo: body.escopo,
      });
    }
    if (body.amount == null || body.date == null) {
      throw new ApiError("Informe valor e data do estorno, ou só o lançamento para o estorno automático.", 400, "VALIDACAO");
    }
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
