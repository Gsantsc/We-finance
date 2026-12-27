import { handle, requireHousehold } from "@/lib/api";
import { parcelasParaSino } from "@/lib/repo";

// Parcelas de conta (emprestimo/financiamento) nao pagas para o sininho
// (BUG-03): mesma populacao do card Pendentes do Inicio. O sino buscava
// so contas fixas e faturas, e a parcela vencendo hoje nao aparecia.
export async function GET() {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    return parcelasParaSino(householdId);
  });
}
