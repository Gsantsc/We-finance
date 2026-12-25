import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getHousehold } from "@/lib/repo";

// Contador anônimo agregado: só incrementa contadores em memória do processo
// por semana ISO, sem identificar pessoa/aparelho. Respeita DNT no cliente
// E o interruptor de Minha casa > Privacidade (persistido por casa): se a
// casa de quem está logado desligou, o servidor ignora mesmo que algum
// aparelho antigo ainda tente contar.
const contadores = new Map<string, number>();

async function contadorDesligadoNaCasa(): Promise<boolean> {
  try {
    const session = await getServerSession(authOptions);
    const householdId = (session?.user as { householdId?: string | null } | undefined)
      ?.householdId;
    if (!householdId) return false;
    const casa = await getHousehold(householdId);
    return casa?.contadorAnonimoAtivo === false;
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  if (req.headers.get("dnt") === "1") return NextResponse.json({ ok: true, ignorado: true });
  const { tipo } = await req.json().catch(() => ({}));
  if (tipo !== "ativacao" && tipo !== "retorno") return NextResponse.json({ ok: false }, { status: 400 });
  if (await contadorDesligadoNaCasa()) {
    return NextResponse.json({ ok: true, ignorado: true });
  }
  const agora = new Date(); const inicio = new Date(Date.UTC(agora.getUTCFullYear(), 0, 1));
  const semana = Math.ceil((((agora.getTime() - inicio.getTime()) / 86400000) + inicio.getUTCDay() + 1) / 7);
  const chave = `${agora.getUTCFullYear()}-W${semana}:${tipo}`;
  contadores.set(chave, (contadores.get(chave) ?? 0) + 1);
  return NextResponse.json({ ok: true });
}

// GET simples: agregados da semana (leitura de ativacao/retorno).
// GET ?preferencia=1: o interruptor da casa de quem esta logado, para o
// aparelho espelhar antes de contar (TravaApp).
export async function GET(req: NextRequest) {
  if (new URL(req.url).searchParams.get("preferencia") === "1") {
    const session = await getServerSession(authOptions);
    const householdId = (session?.user as { householdId?: string | null } | undefined)
      ?.householdId;
    if (!householdId) return NextResponse.json({ ok: false }, { status: 401 });
    const casa = await getHousehold(householdId);
    return NextResponse.json({ contadorAnonimoAtivo: casa?.contadorAnonimoAtivo !== false });
  }
  return NextResponse.json(Object.fromEntries(contadores));
}
