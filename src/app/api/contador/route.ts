import { NextRequest, NextResponse } from "next/server";
// Contador anônimo agregado: só incrementa contadores em memória do processo
// por semana ISO, sem identificar pessoa/aparelho. Respeita DNT no cliente.
const contadores = new Map<string, number>();
export async function POST(req: NextRequest) {
  if (req.headers.get("dnt") === "1") return NextResponse.json({ ok: true, ignorado: true });
  const { tipo } = await req.json().catch(() => ({}));
  if (tipo !== "ativacao" && tipo !== "retorno") return NextResponse.json({ ok: false }, { status: 400 });
  const agora = new Date(); const inicio = new Date(Date.UTC(agora.getUTCFullYear(), 0, 1));
  const semana = Math.ceil((((agora.getTime() - inicio.getTime()) / 86400000) + inicio.getUTCDay() + 1) / 7);
  const chave = `${agora.getUTCFullYear()}-W${semana}:${tipo}`;
  contadores.set(chave, (contadores.get(chave) ?? 0) + 1);
  return NextResponse.json({ ok: true });
}
export async function GET() { return NextResponse.json(Object.fromEntries(contadores)); }
