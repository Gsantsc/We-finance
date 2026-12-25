import { NextRequest } from "next/server";
import { handle, readJson, requireHousehold, validate } from "@/lib/api";
import { pagarFaturaSchema } from "@/lib/schemas";
import { getFaturasCartao, listCartoes, pagarFatura } from "@/lib/repo";

// Cartoes da casa com resumo de fatura (1.2.0). Com ?accountId=,
// devolve o detalhe de um cartao (todas as faturas e itens).
export async function GET(req: NextRequest) {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    const accountId = new URL(req.url).searchParams.get("accountId");
    if (accountId) return getFaturasCartao(householdId, accountId);
    // ?leve=1 (sino): sem composicao de saldo nem itens de fatura -
    // o payload cai de dezenas de KB para poucos e some a varredura
    // de historico por cartao. Resumo/faturas identicos.
    if (new URL(req.url).searchParams.get("leve") === "1") {
      return { cartoes: await listCartoes(householdId, { leve: true }) };
    }
    return { cartoes: await listCartoes(householdId) };
  });
}

// Paga a fatura de um mes a partir de uma conta escolhida. O pagamento
// e' transferencia (movimento), nao despesa nova.
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    const body = validate(pagarFaturaSchema, await readJson(req));
    return pagarFatura(householdId, {
      accountId: body.accountId,
      fromAccountId: body.fromAccountId,
      faturaMonth: body.faturaMonth,
      amount: body.amount,
      date: body.date,
      createdById: session.user?.id ?? null,
    });
  });
}
