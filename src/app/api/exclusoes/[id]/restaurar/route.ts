import { NextRequest } from "next/server";
import { handle, requireHousehold } from "@/lib/api";
import { restaurarExclusao } from "@/lib/repo";

// Desfazer das exclusoes do dia a dia (2.2.0 Fatia 3a): recria o item
// apagado com os mesmos ids e reaplica os deltas de saldo. Retrato de
// outra casa, ja restaurado ou fora da janela de 30 dias: 404.
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    const { id } = await params;
    return restaurarExclusao(householdId, id);
  });
}
