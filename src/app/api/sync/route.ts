import { NextResponse } from "next/server";
import { requireHousehold } from "@/lib/api";
import { ApiError, corpoDeErro } from "@/lib/errors";
import { sincronizarPluggy } from "@/lib/pluggySync";

// As credenciais da Pluggy sao GLOBAIS do deploy (um unico client id/secret),
// entao listItems() enxerga os bancos de todo mundo. Sem esta trava, qualquer
// usuario autenticado importaria contas e extratos das outras casas para a
// dele. So os emails em PLUGGY_SYNC_EMAILS podem sincronizar; vazio = ninguem.
//
// A orquestracao (com as travas de casa) vive em lib/pluggySync.ts e e
// testada com respostas gravadas, sem rede.
function podeSincronizar(email: string | null | undefined): boolean {
  if (!email) return false;
  return (process.env.PLUGGY_SYNC_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(email.toLowerCase());
}

export async function POST() {
  try {
    const { session, householdId } = await requireHousehold();
    if (!podeSincronizar(session.user.email)) {
      throw new ApiError("Sincronização não habilitada para este usuário.", 403);
    }

    const resultado = await sincronizarPluggy(householdId);
    return NextResponse.json({ ok: true, ...resultado });
  } catch (err) {
    // Mesmo shape { code, message } das demais rotas. Num 500 a mensagem crua
    // fica so no log - ela pode ecoar a resposta bruta da Pluggy.
    const { body, status } = corpoDeErro(err);
    if (status >= 500) console.error("[sync] erro não tratado:", err);
    return NextResponse.json(body, { status });
  }
}
