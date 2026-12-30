import { NextRequest } from "next/server";
import { handle, readJson, requireHousehold, validate, ApiError } from "@/lib/api";
import { assetCreateSchema, assetUpdateSchema } from "@/lib/schemas";
import { listAssets, createAsset, updateAsset, deleteAsset } from "@/lib/repo";

export async function GET() {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    return listAssets(householdId);
  });
}

// Cria um bem novo (apartamento, carro...), ou atualiza se "id" vier
// no corpo - mesmo padrao das metas.
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    const raw = (await readJson(req)) as any;

    if (raw?.id) {
      const body = validate(assetUpdateSchema, raw);
      return updateAsset(householdId, body.id, body);
    }

    const body = validate(assetCreateSchema, raw);
    return createAsset(householdId, {
      entityId: body.entityId,
      name: body.name,
      kind: body.kind,
      value: body.value,
      debt: body.debt ?? null,
    });
  });
}

export async function DELETE(req: NextRequest) {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    const id = new URL(req.url).searchParams.get("id");
    if (!id) throw new ApiError("Informe o id do bem a remover.");
    const { exclusaoId } = await deleteAsset(householdId, id, session.user.id);
    return { ok: true, exclusaoId };
  });
}
