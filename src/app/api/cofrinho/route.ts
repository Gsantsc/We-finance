import { NextRequest } from "next/server";
import { z } from "zod";
import { handle, readJson, requireHousehold, validate } from "@/lib/api";
import { ajustarRendimentoCofrinho, estadoCofrinhos, salvarConfigCofrinho } from "@/lib/cofrinhoRepo";

// GET sincroniza antes de responder: abrir a tela credita os dias
// uteis decorridos ainda nao creditados (idempotente, ver
// cofrinhoRepo). E' o "ao abrir/sincronizar" do cofrinho.
export async function GET() {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    return estadoCofrinhos(householdId, session.user.id);
  });
}

const configSchema = z.object({
  accountId: z.string().min(1, "obrigatorio"),
  pctCdi: z.number().finite().gt(0, "precisa ser maior que zero").max(1000, "no máximo 1000% do CDI"),
  // Taxa CDI do dia em % ao dia (ex.: 0,0508). Vazia = taxa oficial do BCB.
  taxaDiaManualPct: z.number().finite().gt(0).lt(1).nullable().optional(),
  // Teto opcional da taxa promocional, em centavos (ex.: 500000 =
  // "ate R$ 5.000 rendem o %CDI"); o excedente rende pctCdiAcimaTeto.
  tetoCents: z.number().int().positive().nullable().optional(),
  pctCdiAcimaTeto: z.number().finite().gt(0).max(1000).nullable().optional(),
  ativo: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    const body = validate(configSchema, await readJson(req));
    return salvarConfigCofrinho(householdId, session.user.id, body);
  });
}


const ajusteSchema = z.object({
  accountId: z.string().min(1, "obrigatorio"),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "data invalida"),
  valorRealCents: z.number().int().min(0).max(100_000_000_00).nullable().optional(),
  desfazer: z.boolean().optional(),
});

// PUT ajusta o rendimento de um dia pelo valor real do banco (ou
// desfaz, voltando ao calculado preservado).
export async function PUT(req: NextRequest) {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    const body = validate(ajusteSchema, await readJson(req));
    return ajustarRendimentoCofrinho(householdId, session.user.id, body);
  });
}
