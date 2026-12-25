// Envio de email transacional via Resend (RESEND_API_KEY).
//
// EMAIL_FROM precisa ser um remetente verificado no painel do Resend. Sem
// dominio proprio, "onboarding@resend.dev" funciona para testes (so entrega
// para o email do dono da conta Resend).

import { Resend } from "resend";

function getResend(): Resend {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error("RESEND_API_KEY não definida.");
  return new Resend(key);
}

// Base absoluta para os links dos e-mails.
//
// NEXTAUTH_URL as vezes e' configurada sem protocolo ("meuapp.vercel.app"). O
// NextAuth tolera e assume https, mas num e-mail o href sai relativo e o link
// simplesmente nao abre. localhost vira http; o resto, https.
export function baseUrl(): string {
  const bruto = (process.env.NEXTAUTH_URL ?? "http://localhost:3000").trim().replace(/\/+$/, "");
  if (/^https?:\/\//i.test(bruto)) return bruto;
  return `${bruto.startsWith("localhost") || bruto.startsWith("127.0.0.1") ? "http" : "https"}://${bruto}`;
}

// Convite de primeiro acesso (Pacote 1): link UNICO por pessoa para
// definir a propria senha - sem senha temporaria compartilhada exibida
// na tela. O token cru so existe neste email; no banco fica o hash, com
// expiracao e uso unico (password_reset_tokens, padrao da migration 0041).
// Ao usar, o email tambem fica confirmado (consumePasswordResetToken).
export async function sendConviteDefinirSenhaEmail(to: string, name: string, rawToken: string) {
  const base = baseUrl();
  const link = `${base}/redefinir-senha?token=${rawToken}`;
  const from = process.env.EMAIL_FROM ?? "We Finance <onboarding@resend.dev>";

  const { error } = await getResend().emails.send({
    from,
    to,
    subject: "Defina sua senha - We Finance",
    html: `
      <div style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px">
        <h2 style="color:#0f172a">Bem-vindo(a) ao We Finance, ${name}!</h2>
        <p style="color:#475569;line-height:1.6">
          Sua conta foi criada. Para ativar, clique no botao abaixo e defina
          a sua senha - so voce vai saber qual e.
        </p>
        <p style="color:#475569;line-height:1.6">
          Este link e unico, vale por 7 dias e so pode ser usado uma vez.
          Nao compartilhe: quem tiver o link define a senha da conta.
        </p>
        <a href="${link}"
           style="display:inline-block;background:#4f46e5;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:500;margin:16px 0">
          Definir minha senha
        </a>
        <p style="color:#94a3b8;font-size:13px">
          Se voce nao esperava este email, ignore - sem o link, ninguem entra na conta.
        </p>
      </div>
    `,
  });
  if (error) throw new Error(`Falha ao enviar e-mail de convite: ${error.message}`);
}

export async function sendPasswordResetEmail(to: string, name: string, rawToken: string) {
  const base = baseUrl();
  const link = `${base}/redefinir-senha?token=${rawToken}`;
  const from = process.env.EMAIL_FROM ?? "We Finance <onboarding@resend.dev>";

  const { error } = await getResend().emails.send({
    from,
    to,
    subject: "Redefinir sua senha - We Finance",
    html: `
      <div style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px">
        <h2 style="color:#1C3A31">Redefinir senha</h2>
        <p style="color:#475569;line-height:1.6">
          Olá, ${name}. Recebemos um pedido para redefinir a senha da sua conta no
          We Finance. Clique no botão abaixo para escolher uma nova.
        </p>
        <a href="${link}"
           style="display:inline-block;background:#1C3A31;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:500;margin:16px 0">
          Escolher nova senha
        </a>
        <p style="color:#94a3b8;font-size:13px;line-height:1.6">
          O link vale por 1 hora e só pode ser usado uma vez.<br />
          <strong>Se não foi você que pediu, ignore este e-mail</strong> — sua senha
          continua a mesma e ninguém teve acesso à sua conta.
        </p>
      </div>
    `,
  });
  if (error) throw new Error(`Falha ao enviar e-mail de redefinição: ${error.message}`);
}
