import { NextRequest } from "next/server";
import { handle, readJson, validate, ApiError } from "@/lib/api";
import { reenviarConfirmacaoSchema } from "@/lib/schemas";
import { getUserByEmail, createPasswordResetToken } from "@/lib/repo";
import { sendConviteDefinirSenhaEmail } from "@/lib/email";
import { rateLimitGlobal } from "@/lib/ratelimit";

// Reenvia o convite de primeiro acesso (link unico para definir a senha).
//
// Existe porque o envio pode falhar (Resend fora do ar, chave invalida)
// com a conta ja criada: sem reenvio, a pessoa ficava trancada fora -
// tentar cadastrar de novo so devolve "E-mail ja cadastrado".
//
// A resposta e' SEMPRE a mesma, exista o e-mail ou nao, esteja ele
// confirmado ou nao - igual ao esqueci-senha, para nao virar oraculo
// de quem tem conta aqui. Falha de envio tambem nao vaza.
export async function POST(req: NextRequest) {
  return handle(async () => {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "sem-ip";

    if (!(await rateLimitGlobal(`reenviar-ip:${ip}`, 10, 60 * 60 * 1000))) {
      throw new ApiError("Muitas tentativas. Tente daqui a pouco.", 429);
    }

    const body = validate(reenviarConfirmacaoSchema, await readJson(req));

    if (!(await rateLimitGlobal(`reenviar-email:${body.email}`, 3, 60 * 60 * 1000))) {
      throw new ApiError("Muitas tentativas. Tente daqui a pouco.", 429);
    }

    const user = await getUserByEmail(body.email);
    // Quem ainda nao definiu a senha (must_change_password) recebe um
    // convite novo - vale mesmo se o email ja foi confirmado pelo link
    // antigo. createPasswordResetToken invalida os tokens anteriores.
    if (user && user.mustChangePassword) {
      try {
        const token = await createPasswordResetToken(user.id, ip, 7 * 24 * 60 * 60 * 1000);
        await sendConviteDefinirSenhaEmail(user.email, user.name, token);
      } catch (err) {
        console.error("[reenviar-confirmacao] falha ao enviar:", err);
      }
    }

    return {
      ok: true,
      message:
        "Se este e-mail tiver uma conta aguardando a definição de senha, um novo link foi enviado. Confira sua caixa de entrada.",
    };
  });
}
