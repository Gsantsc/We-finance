import { NextRequest } from "next/server";
import { handle, readJson, requireHousehold, validate, ApiError } from "@/lib/api";
import { acertoMarcarSchema } from "@/lib/schemas";
import { acertoDoMes, marcarAcertado, removerSplit, listPessoasDivisao } from "@/lib/repo";
import { mesDeHojeSP } from "@/lib/rules";

// Acerto do mes: quem deve quem, agrupado por pessoa.
export async function GET(req: NextRequest) {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    const mes = new URL(req.url).searchParams.get("mes") || mesDeHojeSP();
    const [acerto, pessoasSugeridas] = await Promise.all([
      acertoDoMes(householdId, mes),
      listPessoasDivisao(householdId),
    ]);
    // As sugestoes vao numa chave propria: com o nome "pessoas" elas
    // sobrescreviam as pessoas do acerto no spread e a tela quebrava.
    return { ...acerto, pessoasSugeridas };
  });
}

// Marca/desmarca itens como acertados (por ids ou pessoa+mes).
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    const body = validate(acertoMarcarSchema, await readJson(req));
    return marcarAcertado(
      householdId,
      { ids: body.ids, pessoa: body.pessoa, month: body.month },
      body.acertado
    );
  });
}

// Remove uma divisao (a pessoa saiu do rateio).
export async function DELETE(req: NextRequest) {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    const id = new URL(req.url).searchParams.get("id");
    if (!id) throw new ApiError("Informe o id da divisão.", 400, "VALIDACAO");
    const { exclusaoId } = await removerSplit(householdId, id, session.user.id);
    return { ok: true, exclusaoId };
  });
}
