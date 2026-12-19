import { NextRequest } from "next/server";
import { handle, readJson, requireHousehold, validate } from "@/lib/api";
import { importSchema } from "@/lib/schemas";
import { previewImportacao } from "@/lib/repo";

// Prévia da importação (2.2.0): resolve conta e tipo de cada linha,
// marca duplicados, detecta pares prováveis de transferência e sugere
// a fatura dos pagamentos — tudo ANTES de a pessoa confirmar. Nada é
// gravado aqui. O campo `duplicados` mantém o formato da prévia da
// 1.3.0 para a tela antiga.
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    const body = validate(importSchema, await readJson(req));

    const preview = await previewImportacao(householdId, {
      accountId: body.accountId ?? null,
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
    return { ...preview, duplicados: preview.linhas.map((l) => l.duplicado) };
  });
}
