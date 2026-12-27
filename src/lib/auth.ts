import { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { getUserByEmail, sessaoDoUsuario } from "./repo";
import {
  RateLimitIndisponivelError,
  rateLimitExcedido,
  rateLimitLimpar,
  rateLimitRegistrarFalha,
} from "./ratelimit";

// Hash de senha inexistente: comparado quando o email nao esta cadastrado,
// para o tempo de resposta nao entregar se o email existe ou nao.
const HASH_DUMMY = "$2a$10$XKPYdKY0jXCLl0M6t0iC/uXNvxU3AcXo8W4W6FZ35cW0eLROOMEim";

// Revogacao de sessao (2.1.0, Fatia 2): o JWT carrega a claim `sv`
// (session_version do usuario no banco). A cada leitura de sessao o
// callback jwt reconfere o banco: se a versao mudou (troca/reset de
// senha, remocao da casa) o token morre na hora - devolver null
// invalida a sessao. Tokens emitidos antes desta versao nao tem `sv`
// e tambem sao recusados (logout unico no deploy, documentado).
//
// A casa tambem e resolvida de novo a cada leitura: quem foi removido
// da casa perde o householdId mesmo que o token ainda fosse valido.

export const authOptions: NextAuthOptions = {
  // 7 dias (em vez dos 30 padrao): app financeiro, sessao mais curta.
  session: { strategy: "jwt", maxAge: 7 * 24 * 60 * 60 },
  pages: { signIn: "/login" },
  providers: [
    CredentialsProvider({
      name: "Credenciais",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Senha", type: "password" },
      },
      async authorize(credentials, req) {
        if (!credentials?.email || !credentials?.password) return null;
        const email = credentials.email.trim().toLowerCase();

        // Brute force de login e o caminho obvio de sequestro de conta
        // financeira. Limites GLOBAIS (Postgres, 0024):
        // 5 FALHAS por email a cada 15 min + 20 por IP (impede varrer
        // muitos emails de uma origem). So falha conta: login
        // bem-sucedido nao consome tentativa e zera o contador do
        // email. O teto e conferido ANTES de procurar o usuario: o
        // bloqueio nao entrega se a conta existe.
        const ip =
          (req?.headers?.["x-forwarded-for"] as string | undefined)
            ?.split(",")[0]
            ?.trim() || "sem-ip";
        const JANELA = 15 * 60 * 1000;
        // SEG-12: login e' fluxo sensivel - se o contador (banco)
        // falhar, RECUSA ("tente em instantes") em vez de cair para o
        // limitador em memoria, que por instancia nao segura brute
        // force distribuido.
        let excedido: boolean;
        try {
          excedido =
            (await rateLimitExcedido(`login:${email}`, 5, undefined, { estrito: true })) ||
            (await rateLimitExcedido(`login-ip:${ip}`, 20, undefined, { estrito: true }));
        } catch (err) {
          if (err instanceof RateLimitIndisponivelError) throw new Error("TENTE_EM_INSTANTES");
          throw err;
        }
        if (excedido) {
          throw new Error("MUITAS_TENTATIVAS");
        }
        const falhou = async () => {
          try {
            await rateLimitRegistrarFalha(`login:${email}`, 5, JANELA, undefined, { estrito: true });
            await rateLimitRegistrarFalha(`login-ip:${ip}`, 20, JANELA, undefined, { estrito: true });
          } catch (err) {
            if (err instanceof RateLimitIndisponivelError) throw new Error("TENTE_EM_INSTANTES");
            throw err;
          }
        };

        const user = await getUserByEmail(email);
        if (!user) {
          await bcrypt.compare(credentials.password, HASH_DUMMY);
          await falhou();
          return null;
        }

        // Conta aguardando definir a senha tem marcador invalido no
        // lugar do hash (migration 0047): nenhuma senha confere, e o
        // compare roda contra o dummy para nao vazar pelo tempo.
        const hashValido = /^\$2[aby]\$/.test(user.passwordHash ?? "");
        const valid = await bcrypt.compare(
          credentials.password,
          hashValido ? user.passwordHash : HASH_DUMMY
        );
        if (!valid) {
          await falhou();
          return null;
        }

        // Sem email confirmado nao entra: definir a senha pelo link
        // unico do email e o que confirma o endereco.
        if (!user.emailVerifiedAt) {
          await falhou();
          throw new Error("EMAIL_NAO_VERIFICADO");
        }

        await rateLimitLimpar(`login:${email}`);

        return {
          id: user.id,
          name: user.name,
          email: user.email,
          mustChangePassword: !!user.mustChangePassword,
          sessionVersion: Number(user.sessionVersion ?? 1),
        } as any;
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = (user as any).id;
        token.mustChangePassword = (user as any).mustChangePassword;
        token.sv = (user as any).sessionVersion;
        // Casa apagada na graca (2.2.0 Fatia 3a): sem householdId, mas
        // com a marca que faz o requireHousehold responder 404 e a
        // tela de entrada oferecer o Restaurar.
        const sessao = await sessaoDoUsuario((user as any).id);
        token.householdId = sessao?.householdId ?? null;
        token.casaApagada = sessao?.casaApagada ?? false;
        return token;
      }
      if (!token.id) return token;

      // Uma consulta so (usuario + casa + casa apagada): eram 2-3
      // sequenciais em toda leitura de sessao.
      const fresh = await sessaoDoUsuario(token.id as string);
      // Usuario sumiu ou a versao da sessao mudou: token revogado.
      // Devolver claims vazios (nunca null: o NextAuth v4 lanca
      // JWT_SESSION_ERROR com null) faz o cookie ser regravado sem
      // identidade; o callback de sessao entao nao expoe usuario e as
      // rotas respondem 401.
      if (!fresh || Number(fresh.sessionVersion ?? 1) !== Number(token.sv)) {
        return {};
      }
      token.mustChangePassword = !!fresh.mustChangePassword;
      token.householdId = fresh.householdId;
      token.casaApagada = fresh.casaApagada;
      return token;
    },
    async session({ session, token }) {
      if (!token?.id) {
        // Token revogado: sessao sem usuario (requireSession devolve 401).
        (session as any).user = undefined;
        return session;
      }
      if (session.user) {
        (session.user as any).id = token.id as string;
        (session.user as any).householdId = token.householdId as string | null;
        (session.user as any).mustChangePassword = !!token.mustChangePassword;
        (session.user as any).casaApagada = !!token.casaApagada;
      }
      return session;
    },
  },
  secret: process.env.NEXTAUTH_SECRET,
};
