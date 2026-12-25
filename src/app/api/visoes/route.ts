import { NextRequest } from "next/server";
import { handle, requireHousehold, ApiError } from "@/lib/api";
import { visoesDashboard } from "@/lib/dashboardVisoes";
import { mesDeHojeSP } from "@/lib/rules";
const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
export async function GET(req: NextRequest) {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    const q = new URL(req.url).searchParams;
    const mes = q.get("mes") ?? mesDeHojeSP();
    if (!MES.test(mes)) throw new ApiError("Mês inválido: use AAAA-MM.");
    return visoesDashboard(householdId, mes, Number(q.get("meses")) || 6);
  });
}
