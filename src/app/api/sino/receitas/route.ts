import { handle, requireHousehold } from "@/lib/api";
import { receitasFixasParaSino } from "@/lib/repo";

// Receitas fixas/salário a receber para o sininho (seção separada dos
// vencimentos a pagar). POST porque materializa as ocorrências do mês
// atual e do seguinte antes de listar (idempotente, igual a A pagar).
export async function POST() {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    return receitasFixasParaSino(householdId);
  });
}
