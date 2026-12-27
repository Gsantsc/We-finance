import { NextRequest } from "next/server";
import bcrypt from "bcryptjs";
import { handle, readJson, requireSession, validate, ApiError } from "@/lib/api";
import { changePasswordSchema, SENHA_PROIBIDA } from "@/lib/schemas";
import { getUserById, setUserPassword } from "@/lib/repo";
import { rateLimitGlobal } from "@/lib/ratelimit";

// Troca a senha do usuario logado. Usa requireSession (nao requireHousehold)
// de proposito: quem esta na senha padrao precisa passar por aqui.
//
// SEG-03: a troca exige a senha ATUAL, conferida no servidor contra o
// hash gravado. A unica dispensa e' mustChangePassword (primeiro
// acesso: a conta ainda nao tem senha propria, o hash e' marcador ou
// temporario) - e quem decide e' o servidor, pelo estado da conta,
// nunca um campo que o cliente mande.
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

    if (!session.user.mustChangePassword) {
      if (!body.currentPassword) {
        throw new ApiError("Informe a sua senha atual para trocar a senha.", 400, "SENHA_ATUAL_OBRIGATORIA");
      }
      const user = await getUserById(session.user.id);
      const hashValido = /^\$2[aby]\$/.test(user?.passwordHash ?? "");
      const atualConfere = hashValido
        ? await bcrypt.compare(body.currentPassword, user!.passwordHash)
        : false;
      if (!atualConfere) {
        throw new ApiError("A senha atual não confere.", 403, "SENHA_ATUAL_INVALIDA");
      }
    }

    await setUserPassword(session.user.id, await bcrypt.hash(body.newPassword, 10));
    return { ok: true };
  });
}
