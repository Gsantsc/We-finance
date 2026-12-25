import { NextRequest } from "next/server";
import bcrypt from "bcryptjs";
import { handle, readJson, requireSession, validate, ApiError } from "@/lib/api";
import { changePasswordSchema, SENHA_PROIBIDA } from "@/lib/schemas";
import { setUserPassword } from "@/lib/repo";
import { rateLimitGlobal } from "@/lib/ratelimit";

// Troca a senha do usuario logado. Usa requireSession (nao requireHousehold)
// de proposito: quem esta na senha padrao precisa passar por aqui.
export async function POST(req: NextRequest) {
  return handle(async () => {
    const session = await requireSession();
    if (!(await rateLimitGlobal(`trocar-senha:${session.user.id}`, 5, 15 * 60 * 1000))) {
      throw new ApiError("Muitas tentativas. Aguarde alguns minutos.", 429);
    }
    const body = validate(changePasswordSchema, await readJson(req));

    if (body.newPassword === SENHA_PROIBIDA) {
      throw new ApiError("Essa senha era a temporária antiga e não pode ser usada. Escolha outra.");
    }

    await setUserPassword(session.user.id, await bcrypt.hash(body.newPassword, 10));
    return { ok: true };
  });
}
