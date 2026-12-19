import { NextRequest } from "next/server";
import { handle, readJson, requireSession, validate } from "@/lib/api";
import { restaurarCasaSchema } from "@/lib/schemas";
import { estadoCasaApagada, restaurarCasa } from "@/lib/repo";

// Casa apagada na graca (2.2.0 Fatia 3a). Estas rotas usam
// requireSession, NAO requireHousehold: a casa apagada nao entra no
// app, e e justamente quem esta fora que precisa restaurar.
//
// GET  -> a casa de quem esta logado esta apagada? ate quando? quem
//         pode restaurar? (a tela de entrada mostra o aviso daqui)
// POST -> { senha } restaura, so quem apagou, dentro dos 30 dias.
export async function GET() {
  return handle(async () => {
    const session = await requireSession();
    return estadoCasaApagada(session.user.id);
  });
}

export async function POST(req: NextRequest) {
  return handle(async () => {
    const session = await requireSession();
    const body = validate(restaurarCasaSchema, await readJson(req));
    return restaurarCasa(session.user.id, body.senha);
  });
}
