import { NextRequest } from "next/server";
import { handle, readJson, requireHousehold, validate } from "@/lib/api";
import { transactionCreateSchema, transactionUpdateSchema } from "@/lib/schemas";
import {
  listTransactions,
  resumirTransacoes,
  createTransaction,
  updateTransaction,
  createInstallmentPurchase,
  type FiltrosListagemTransacoes,
} from "@/lib/repo";
import { centsDoParametro, ehStatusFiltro, ehTipoFiltro, filtrosValidos } from "@/lib/filtrosExtrato";

export async function GET(req: NextRequest) {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    const { searchParams } = new URL(req.url);
    const limitParam = Number(searchParams.get("limit"));
    const offsetParam = Number(searchParams.get("offset"));

    // Busca/filtros do Extrato: valores fora da lista branca sao
    // ignorados (nunca viram SQL nem erro para a pessoa).
    const centsParam = (nome: string) => centsDoParametro(searchParams.get(nome));
    const faixa = filtrosValidos({
      busca: "",
      accountId: "",
      categoryId: "",
      tipo: "",
      status: "",
      valorMinCents: centsParam("valorMin"),
      valorMaxCents: centsParam("valorMax"),
    });
    const tipo = searchParams.get("tipo");
    const status = searchParams.get("status");
    const filtros: FiltrosListagemTransacoes = {
      entityId: searchParams.get("entityId"),
      accountId: searchParams.get("accountId"),
      categoryId: searchParams.get("categoryId"),
      month: searchParams.get("mes"),
      limit: Number.isFinite(limitParam) && limitParam > 0 ? limitParam : undefined,
      offset: Number.isFinite(offsetParam) && offsetParam > 0 ? offsetParam : undefined,
      busca: searchParams.get("q"),
      tipo: ehTipoFiltro(tipo) ? tipo : null,
      status: ehStatusFiltro(status) ? status : null,
      valorMinCents: faixa.valorMinCents,
      valorMaxCents: faixa.valorMaxCents,
    };
    // resumo=1 (Extrato): pagina + total do recorte inteiro, para o
    // total conferir com a busca mesmo com paginacao. Sem o parametro,
    // a resposta continua sendo a lista de sempre (outras telas).
    if (searchParams.get("resumo") === "1") {
      const [itens, resumo] = await Promise.all([
        listTransactions(householdId, filtros),
        resumirTransacoes(householdId, filtros),
      ]);
      return { itens, resumo };
    }
    return listTransactions(householdId, filtros);
  });
}

// Cria uma transacao manual, ou atualiza uma existente se "id" vier no corpo.
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    const raw = (await readJson(req)) as any;

    if (raw?.id) {
      const body = validate(transactionUpdateSchema, raw);
      return updateTransaction(householdId, body.id, body);
    }

    const body = validate(transactionCreateSchema, raw);

    // Parcelado: uma linha por mes. O modo diz se o amount e' o total da compra
    // ("split") ou o valor de cada parcela ("fixed", caso do emprestimo).
    if (body.installments && body.installments > 1) {
      return createInstallmentPurchase(householdId, {
        accountId: body.accountId,
        description: body.description,
        amount: body.amount,
        installments: body.installments,
        mode: body.installmentMode ?? "fixed",
        interestRateBps: body.interestRateBps ?? null,
        creditor: body.creditor ?? null,
        date: body.date,
        categoryId: body.categoryId ?? null,
        createdById: session.user?.id ?? null,
        divisao: body.divisao ?? null,
        // BUG-02: o "Ja pago" valia so para a avulsa e era descartado aqui.
        pago: body.pago,
      });
    }

    return createTransaction(householdId, {
      accountId: body.accountId,
      description: body.description,
      amount: body.amount,
      date: body.date,
      categoryId: body.categoryId ?? null,
      notes: body.notes ?? null,
      createdById: session.user?.id ?? null,
      divisao: body.divisao ?? null,
      pago: body.pago,
      dueDate: body.dueDate ?? null,
    });
  });
}
