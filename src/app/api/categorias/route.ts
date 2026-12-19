import { NextRequest } from "next/server";
import { handle, readJson, requireHousehold, validate } from "@/lib/api";
import { categoryCreateSchema, categoryUpdateSchema } from "@/lib/schemas";
import { createCategory, listCategories, updateCategory } from "@/lib/repo";

// Categorias visiveis para a casa: as padrao (de todas as casas,
// somente leitura) + as da propria casa (2.1.0, Fatia 2). Categoria
// de outra casa nunca aparece aqui.
export async function GET() {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    return listCategories(householdId);
  });
}

// Cria categoria da casa, ou edita quando vem "id" (mesmo padrao das
// outras rotas). Editar padrao devolve 403 com o caminho; categoria de
// outra casa devolve 404.
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    const raw = (await readJson(req)) as any;

    if (raw?.id) {
      const body = validate(categoryUpdateSchema, raw);
      return updateCategory(householdId, body.id, body);
    }
    const body = validate(categoryCreateSchema, raw);
    return createCategory(householdId, body);
  });
}
