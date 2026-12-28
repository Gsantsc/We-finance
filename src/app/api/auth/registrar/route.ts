import { NextRequest } from "next/server";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { handle, readJson, validate, ApiError } from "@/lib/api";
import { registerSchema, SENHA_PROIBIDA } from "@/lib/schemas";
import {
  createPendingUser,
  createHousehold,
  addHouseholdMember,
  createPasswordResetToken,
  getUserByEmail,
  findHouseholdByInviteCode,
  consumirConviteDaCasa,
  registrarEntradaPendente,
  countHouseholdMembers,
} from "@/lib/repo";

// Teto de pessoas por casa. O produto e' para um casal; sem limite, um convite
// vazado viraria porta aberta para entrar na casa de alguem.
const MAX_MEMBROS = 2;
import { sendConviteDefinirSenhaEmail } from "@/lib/email";
import { rateLimitGlobal } from "@/lib/ratelimit";

// Allowlist opcional de admin (VENDA-03): se ALLOWED_SIGNUP_EMAILS estiver
// definida com e-mails (separados por virgula), so esses e-mails conseguem
// se cadastrar (modo beta fechado). Vazia, so com espacos/virgulas ou
// AUSENTE = cadastro ABERTO para qualquer e-mail - e' o modo de vender:
// para liberar os clientes que compraram, basta esvaziar/remover a variavel
// em producao e fazer redeploy (ver .env.example). Nao inverta esta regra:
// lista vazia NUNCA pode bloquear cadastro.
function emailPermitido(email: string): boolean {
  const lista = (process.env.ALLOWED_SIGNUP_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (lista.length === 0) return true;
  return lista.includes(email);
}

// Cadastro de conta CASAL (titular + parceiro(a)) ou UNICA (so o titular).
// Ninguem nasce com senha conhecida de terceiros: sem convite, cada pessoa
// recebe no proprio email um link unico (hash no banco, 7 dias, uso unico)
// para definir a sua. Com convite valido da casa, a pessoa define a senha
// na propria tela do cadastro - o link do dono (uso unico, expira, entrada
// pendente ate o dono aprovar) e' a credencial, e o email deixa de ser o
// gargalo de quem foi convidado. Antes era uma senha temporaria unica
// exibida na tela - quem soubesse o email confirmado entrava primeiro e
// trocava a senha (Pacote 1).
export async function POST(req: NextRequest) {
  return handle(async () => {
    // Cadastro dispara emails - sem limite viraria ferramenta de spam.
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "sem-ip";
    if (!(await rateLimitGlobal(`registrar:${ip}`, 5, 60 * 60 * 1000))) {
      throw new ApiError("Muitas tentativas de cadastro. Tente mais tarde.", 429);
    }

    const body = validate(registerSchema, await readJson(req));

    if (body.password && body.password === SENHA_PROIBIDA) {
      throw new ApiError("Escolha outra senha.", 400);
    }

    // Convite e' autorizacao por si so: quem ja esta dentro chamou. Sem esta
    // excecao, a allowlist de beta fechado mataria o convite de parceiro, que e'
    // justamente como a segunda pessoa da casa entra.
    if (body.inviteCode) {
      // O codigo e' um segredo de 64 bits; o limite existe para nao dar
      // tentativas baratas de adivinhacao a partir de um mesmo IP.
      if (!(await rateLimitGlobal(`convite:${ip}`, 10, 60 * 60 * 1000))) {
        throw new ApiError("Muitas tentativas. Tente daqui a pouco.", 429);
      }
    } else if (!emailPermitido(body.email)) {
      throw new ApiError("Este e-mail não está autorizado a se cadastrar.", 403);
    }

    if (body.tipo === "CASAL" && !emailPermitido(body.partnerEmail!)) {
      throw new ApiError("O e-mail do(a) parceiro(a) não está autorizado a se cadastrar.", 403);
    }

    if (await getUserByEmail(body.email)) throw new ApiError("E-mail já cadastrado.", 409);
    if (body.tipo === "CASAL" && (await getUserByEmail(body.partnerEmail!))) {
      throw new ApiError("O e-mail do(a) parceiro(a) já está cadastrado.", 409);
    }

    // O convite e validado ANTES de criar o usuario: convite expirado,
    // regenerado ou de casa cheia recusa o cadastro sem deixar usuario
    // orfao (sem casa) para tras.
    let casaDoConvite;
    if (body.inviteCode) {
      // SEG-05: validar e CONTAR antes de criar o usuario (convite de
      // casa cheia nao consome o codigo nem deixa usuario orfao).
      casaDoConvite = await findHouseholdByInviteCode(body.inviteCode);
      if (!casaDoConvite) {
        throw new ApiError("Convite inválido ou expirado. Peça um link novo.", 404);
      }
      if ((await countHouseholdMembers(casaDoConvite.id)) >= MAX_MEMBROS) {
        throw new ApiError(`Esta casa já tem ${MAX_MEMBROS} pessoas.`, 409);
      }
    }

    // Hash de um segredo aleatorio POR PESSOA: nao existe senha que
    // confira ate a pessoa definir a dela pelo link do email.
    const hashSemSenha = () => bcrypt.hash(randomBytes(32).toString("hex"), 10);

    // Com convite, o hash e' da senha que a pessoa acabou de definir na
    // tela (schema garante password presente e forte nesse caminho) e nao
    // ha troca forcada. Sem convite, segue o segredo aleatorio + email.
    const titular = await createPendingUser({
      name: body.name,
      email: body.email,
      passwordHash: body.inviteCode
        ? await bcrypt.hash(body.password!, 10)
        : await hashSemSenha(),
      mustChangePassword: !body.inviteCode,
    });

    // Com convite valido, entra na casa que ja existe. Sem convite, cria a dela.
    const household =
      casaDoConvite ??
      (await createHousehold(
        body.tipo === "CASAL" ? `Casa de ${body.name} e ${body.partnerName}` : `Casa de ${body.name}`
      ));
    await addHouseholdMember(household.id, titular.id);
    if (casaDoConvite) {
      // SEG-05: primeiro uso CONSOME o convite (o codigo morre aqui e
      // nao serve para mais ninguem) e a entrada fica pendente ate o
      // dono aprovar - ate la, requireHousehold barra os dados da casa.
      await consumirConviteDaCasa(body.inviteCode!);
      await registrarEntradaPendente(household.id, titular.id);
    }

    const pessoas = [{ user: titular, name: body.name, email: body.email }];

    if (body.tipo === "CASAL") {
      const parceiro = await createPendingUser({
        name: body.partnerName!,
        email: body.partnerEmail!,
        passwordHash: await hashSemSenha(),
      });
      await addHouseholdMember(household.id, parceiro.id);
      pessoas.push({ user: parceiro, name: body.partnerName!, email: body.partnerEmail! });
    }

    // Falha de envio NAO derruba o cadastro: a conta ja existe, e
    // responder erro fazia a pessoa tentar de novo e receber "E-mail ja
    // cadastrado". O token fica gravado e a tela de entrada oferece
    // reenviar a confirmacao.
    // Quem entrou por convite ja tem senha: nenhum token/email para ela.
    // A conta ativa quando o dono aprovar (decidirEntradaPendente marca
    // email_verified_at); ate la o login recusa e a casa nao aparece.
    const pessoasSemSenha = body.inviteCode ? [] : pessoas;
    let emailEnviado = true;
    for (const p of pessoasSemSenha) {
      // Convite unico por pessoa (7 dias, como o da migration 0041).
      const token = await createPasswordResetToken(p.user.id, ip, 7 * 24 * 60 * 60 * 1000);
      try {
        await sendConviteDefinirSenhaEmail(p.email, p.name, token);
      } catch {
        emailEnviado = false;
      }
    }

    return {
      ok: true,
      emailEnviado,
      message: !emailEnviado
        ? "Conta criada. Não conseguimos enviar o e-mail agora — na tela de entrada, use \"Reenviar link para definir a senha\"."
        : body.inviteCode
        ? "Conta criada com a sua senha. Sua entrada na casa fica ativa quando quem te convidou aprovar — aí é só entrar com seu e-mail e senha."
        : body.tipo === "CASAL"
        ? "Contas criadas. Cada um de vocês recebe no próprio e-mail um link único para definir a sua senha."
        : "Conta criada. Você recebe no seu e-mail um link único para definir sua senha.",
    };
  });
}
