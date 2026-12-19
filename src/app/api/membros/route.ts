import { NextRequest } from "next/server";
import { handle, requireHousehold, ApiError } from "@/lib/api";
import { listHouseholdMembers, removeHouseholdMember } from "@/lib/repo";

// Membros da casa. A tela de entidades usa para escolher o dono (owner_id).
export async function GET() {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    return listHouseholdMembers(householdId);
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
