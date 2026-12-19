import { NextRequest } from "next/server";
import { handle, readJson, validate, ApiError } from "@/lib/api";
import { reenviarConfirmacaoSchema } from "@/lib/schemas";
import {
  getUserByEmail,
  createEmailVerificationToken,
  invalidarTokensVerificacao,
} from "@/lib/repo";
import { sendVerificationEmail } from "@/lib/email";
import { rateLimitGlobal } from "@/lib/ratelimit";

// Reenvia o e-mail de confirmacao de cadastro.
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
    if (user && !user.emailVerifiedAt) {
      try {
        await invalidarTokensVerificacao(user.id);
        const token = await createEmailVerificationToken(user.id);
        await sendVerificationEmail(user.email, user.name, token);
      } catch (err) {
        console.error("[reenviar-confirmacao] falha ao enviar:", err);
      }
    }

    return {
      ok: true,
      message:
        "Se este e-mail tiver uma conta aguardando confirmação, um novo link foi enviado. Confira sua caixa de entrada.",
    };
  });
}
