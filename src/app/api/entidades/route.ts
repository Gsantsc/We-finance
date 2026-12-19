import { NextRequest } from "next/server";
import { handle, readJson, requireHousehold, validate, ApiError } from "@/lib/api";
import { entityCreateSchema, entityUpdateSchema } from "@/lib/schemas";
import { listEntities, createEntity, updateEntity, deleteEntity } from "@/lib/repo";

export async function GET() {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    return listEntities(householdId);
  });
}

// Cria uma entidade nova, ou atualiza uma existente se "id" vier no corpo.
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    const raw = (await readJson(req)) as any;

    if (raw?.id) {
      const body = validate(entityUpdateSchema, raw);
      return updateEntity(householdId, body.id, body);
    }

    const body = validate(entityCreateSchema, raw);
    return createEntity(householdId, {
      name: body.name,
      type: body.type,
      ownerId: body.ownerId ?? null,
      color: body.color ?? "#6366f1",
    });
  });
}

// Apagar. As regras de quando isso e seguro estao em src/lib/exclusao.ts, com
// teste - e a mensagem de recusa diz o que fazer, nao so que deu errado.
export async function DELETE(req: NextRequest) {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    const id = new URL(req.url).searchParams.get("id");
    if (!id) throw new ApiError("Informe o que apagar.");
    const { exclusaoId } = await deleteEntity(householdId, id, session.user.id);
    return { ok: true, exclusaoId };
  });
}
