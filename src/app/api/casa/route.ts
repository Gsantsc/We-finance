import { NextRequest } from "next/server";
import { handle, readJson, requireHousehold, validate, ApiError } from "@/lib/api";
import { pixKeySchema } from "@/lib/schemas";
import {
  getHousehold,
  listHouseholdMembers,
  gerarConviteDaCasa,
  entradaPendenteDaCasa,
  countHouseholdMembers,
  updateHouseholdPixKey,
  updateHouseholdContadorAnonimo,
  marcarSetup,
  criarDivisoesPadrao,
  estadoSetup,
} from "@/lib/repo";

const MAX_MEMBROS = 2;

// Dados da casa + o codigo de convite. So membros enxergam: o codigo e'
// credencial de entrada, nao identificador publico.
export async function GET() {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    const [casa, membros] = await Promise.all([
      getHousehold(householdId),
      listHouseholdMembers(householdId),
    ]);
    if (!casa) throw new ApiError("Casa não encontrada", 404);
    return {
      id: casa.id,
      name: casa.name,
      // SEG-05: sem convite gerado, inviteCode volta null - a tela
      // mostra "gerar convite" em vez de um link que ja nasce valido.
      inviteCode: casa.inviteCode ?? null,
      inviteExpiresAt: casa.inviteExpiresAt ?? null,
      // SEG-05: alguem entrou pelo convite e espera a aprovacao do dono.
      entradaPendente: await entradaPendenteDaCasa(householdId).catch(() => null),
      pixKey: casa.pixKey ?? null,
      contadorAnonimoAtivo: casa.contadorAnonimoAtivo !== false,
      membros,
      vagas: Math.max(0, MAX_MEMBROS - membros.length),
    };
  });
}

// Gera um codigo novo e invalida o anterior na hora. Serve para quando o link
// foi parar no grupo errado.
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    const raw = (await readJson(req)) as { acao?: string };
    // Chave Pix da casa: entra na mensagem de acerto quando a pessoa
    // marca "incluir Pix". Nao e' credencial de acesso, so dado de
    // recebimento - membros podem ver e trocar.
    if (raw?.acao === "pix") {
      const body = validate(pixKeySchema, raw);
      const casa = await updateHouseholdPixKey(householdId, body.pixKey ?? null);
      return { pixKey: casa.pixKey ?? null };
    }
    // Primeiros passos (1.4.0): concluir ou dispensar o assistente.
    // Qualquer uma das duas faz ele nao aparecer mais nesta casa.
    if (raw?.acao === "setup-concluir") {
      return marcarSetup(householdId, "concluir", session.user.id);
    }
    if (raw?.acao === "setup-dispensar") {
      return marcarSetup(householdId, "dispensar", session.user.id);
    }
    // Divisoes padrao (Fatia 6): o botao "Suas divisoes" do setup cria
    // Casa + a Pessoal de quem tocou, so o que falta, sem duplicar.
    if (raw?.acao === "criar-divisoes-padrao") {
      const { criadas, divisoes } = await criarDivisoesPadrao(householdId, session.user.id);
      return { criadas, divisoes, setup: await estadoSetup(householdId, session.user.id) };
    }
    // Interruptor do contador anonimo (Minha casa > Privacidade):
    // persistido na casa, vale para os dois membros.
    if (raw?.acao === "contador") {
      const ativo = (raw as { ativo?: unknown }).ativo;
      if (typeof ativo !== "boolean") {
        throw new ApiError("Informe se o contador fica ligado ou desligado.", 400);
      }
      const casa = await updateHouseholdContadorAnonimo(householdId, ativo);
      return { contadorAnonimoAtivo: casa.contadorAnonimoAtivo !== false };
    }
    // SEG-05: "gerar" e' o pedido explicito do dono - so agora o codigo
    // nasce (vale 7 dias, um uso). "regenerar" continua aceito como
    // apelido historico e tem o mesmo efeito: invalida o anterior.
    if (raw?.acao !== "regenerar" && raw?.acao !== "gerar-convite") {
      throw new ApiError("Ação desconhecida.", 400);
    }
    const inviteCode = await gerarConviteDaCasa(householdId);
    const casa = await getHousehold(householdId);
    return {
      inviteCode,
      inviteExpiresAt: casa?.inviteExpiresAt ?? null,
      vagas: Math.max(0, MAX_MEMBROS - (await countHouseholdMembers(householdId))),
    };
  });
}
