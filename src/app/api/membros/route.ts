import { NextRequest } from "next/server";
import { handle, readJson, requireHousehold, ApiError } from "@/lib/api";
import {
  decidirEntradaPendente,
  listHouseholdMembers,
  removeHouseholdMember,
} from "@/lib/repo";

// Membros da casa. A tela de entidades usa para escolher o dono (owner_id).
export async function GET() {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    return listHouseholdMembers(householdId);
  });
}

// SEG-05: o dono aprova ou recusa quem entrou pelo convite.
// So o dono (role owner) decide; a checagem do papel e' no servidor.
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    const body = (await readJson(req)) as { acao?: string };
    if (body?.acao !== "aprovar-entrada" && body?.acao !== "recusar-entrada") {
      throw new ApiError("Ação desconhecida.", 400);
    }
    const membros = await listHouseholdMembers(householdId);
    const eu = membros.find((m) => m.id === session.user.id);
    if (eu?.role !== "owner") {
      throw new ApiError("Só quem criou a casa aprova a entrada de alguém.", 403);
    }
    const resultado = await decidirEntradaPendente(
      householdId,
      body.acao === "aprovar-entrada",
      session.user.id
    );
    if (!resultado) throw new ApiError("Não há entrada aguardando aprovação.", 404);
    return { ok: true, aprovado: body.acao === "aprovar-entrada" };
  });
}

// Remove uma pessoa da casa (2.1.0, Fatia 2): quem criou a casa remove
// a outra pessoa; qualquer membro pode sair removendo a si mesmo. A
// sessao da pessoa removida cai na hora e o convite e regenerado.
export async function DELETE(req: NextRequest) {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    const userId = new URL(req.url).searchParams.get("userId");
    if (!userId) throw new ApiError("Informe quem deve sair da casa.");
    await removeHouseholdMember(householdId, userId, session.user.id);
    return { ok: true };
  });
}
