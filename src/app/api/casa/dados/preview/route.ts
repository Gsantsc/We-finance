import { handle, requireHousehold } from "@/lib/api";
import { previewExclusaoCasa } from "@/lib/repo";

// Previa somente leitura do apagar casa (2.2.0 Fatia 3a): as contagens
// reais que o modal mostra antes de qualquer confirmacao, o estado do
// backup e se quem pede pode apagar (so o criador da casa).
export async function GET() {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    return previewExclusaoCasa(householdId, session.user.id);
  });
}
