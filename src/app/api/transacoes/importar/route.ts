import { NextRequest } from "next/server";
import { handle, readJson, requireHousehold, validate } from "@/lib/api";
import { importSchema } from "@/lib/schemas";
import { importTransactions } from "@/lib/repo";

// Recebe as linhas ja parseadas pela tela /importar (o arquivo nunca
// sai do navegador): CSV mapeado, OFX (dedup por FITID) ou o modelo
// de importação (2.2.0 — multi-conta, com tipo, destino, parcela e
// pago/pendente). Revalida tudo com zod e grava com dedup por
// fingerprint. Devolve quantas entraram / repetiram / viraram
// transferência ou pagamento de fatura.
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    const body = validate(importSchema, await readJson(req));

    return importTransactions(householdId, {
      accountId: body.accountId ?? null,
      filename: body.filename ?? null,
      format: body.format ?? "csv",
      createdById: session.user?.id ?? null,
      rows: body.rows.map((r) => ({
        date: r.date,
        description: r.description,
        amount: r.amount,
        categoryName: r.categoryName ?? null,
        fitid: r.fitid ?? null,
        tipo: r.tipo ?? null,
        contaNome: r.contaNome ?? null,
        contaDestinoNome: r.contaDestinoNome ?? null,
        faturaMonth: r.faturaMonth ?? null,
        pago: r.pago,
        parcela: r.parcela ?? null,
        divisaoNome: r.divisaoNome ?? null,
      })),
    });
  });
}
