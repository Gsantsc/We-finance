import { NextRequest } from "next/server";
import { handle, readJson, requireHousehold, validate, ApiError } from "@/lib/api";
import { reparoAplicarSchema, reparoDesfazerSchema, reparoRecusarSchema } from "@/lib/schemas";
import {
  aplicarReparo,
  desfazerReparo,
  detectarReparo,
  listarConversoesReparo,
  recusarCandidatoReparo,
} from "@/lib/repo";

// Reparo assistido (2.2.0 Fatia 2): GET detecta candidatos e devolve a
// previa antes/depois; POST aplica, recusa ou desfaz - sempre item a
// item, nunca em lote automatico.
export async function GET() {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    const [deteccao, conversoes] = await Promise.all([
      detectarReparo(householdId),
      listarConversoesReparo(householdId),
    ]);
    return { ...deteccao, conversoes };
  });
}

export async function POST(req: NextRequest) {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    const body = (await readJson(req)) as { acao?: string };
    if (body.acao === "aplicar") {
      const item = validate(reparoAplicarSchema, body);
      return aplicarReparo(
        householdId,
        {
          tipo: item.tipo,
          chave: item.chave,
          saidaId: item.saidaId,
          entradaId: item.entradaId ?? null,
          cartaoId: item.cartaoId ?? null,
          mesFatura: item.mesFatura ?? null,
        },
        session.user?.id ?? null
      );
    }
    if (body.acao === "recusar") {
      const item = validate(reparoRecusarSchema, body);
      return recusarCandidatoReparo(householdId, item.chave, session.user?.id ?? null);
    }
    if (body.acao === "desfazer") {
      const item = validate(reparoDesfazerSchema, body);
      return desfazerReparo(householdId, item.conversaoId);
    }
    throw new ApiError("Ação desconhecida.", 400, "VALIDACAO");
  });
}
