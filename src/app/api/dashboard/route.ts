import { NextRequest, after } from "next/server";
import { handle, requireHousehold, ApiError } from "@/lib/api";
import { dashboardMonth } from "@/lib/repo";
import { sincronizarCofrinhos } from "@/lib/cofrinhoRepo";
import { mesDeHojeSP } from "@/lib/rules";

const MES = /^\d{4}-(0[1-9]|1[0-2])$/;

// Tudo do mes num request so, ja agregado pelas views. O cliente nao soma nada.
export async function GET(req: NextRequest) {
  return handle(async () => {
    const inicio = performance.now();
    const { session, householdId } = await requireHousehold();
    const pedido = new URL(req.url).searchParams.get("mes");
    const mes = pedido ?? mesDeHojeSP();
    if (!MES.test(mes)) throw new ApiError("Mês inválido: use o formato AAAA-MM.");
    // Abrir o Inicio sincroniza o cofrinho CDI (credita dias uteis
    // decorridos, idempotente), mas DEPOIS da resposta: antes ele
    // segurava o hero por ate 1,2s (race com timeout) em toda
    // abertura. O credito aparece na proxima leitura; Contas tambem
    // sincroniza ao abrir. Best-effort: taxa fora do ar ou migration
    // ainda nao aplicada nao derrubam o Inicio.
    try {
      after(async () => {
        try {
          await sincronizarCofrinhos(householdId, session.user.id);
        } catch {
          // segue sem creditar nesta abertura; Contas tenta de novo
        }
      });
    } catch {
      // fora de request Next (teste): sem sincronizar nesta abertura
    }
    const dados = await dashboardMonth(householdId, mes, session.user.id);
    // Tempo real no log do servidor para conferir o "<3s percebido"
    // em producao sem adivinhar: grep "[inicio]" nos logs da Vercel.
    console.info(
      `[inicio] dashboard mes=${mes} ${Math.round(performance.now() - inicio)}ms`
    );
    return dados;
  });
}
