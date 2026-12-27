import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { rateLimitGlobal } from "@/lib/ratelimit";

// Coletor de violacoes da CSP em report-only (2.1.0, Fatia 2).
//
// O navegador posta aqui cada violacao (report-uri). Guardamos so a
// contagem por diretiva - sem URL completa, sem dado do usuario - para
// o relatorio de promocao a bloqueio sair de evidencia, nao de chute.
// A contagem vive em memoria por instancia de proposito: e telemetria
// descartavel de observacao, nao estado de seguranca (o rate limit,
// esse sim, e compartilhado no Postgres).

const contagem = new Map<string, number>();

function registrar(diretiva: string) {
  const chave = diretiva.slice(0, 80) || "desconhecida";
  contagem.set(chave, (contagem.get(chave) ?? 0) + 1);
  console.warn(`[csp-report] violacao report-only: ${chave}`);
}

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "sem-ip";
  if (!(await rateLimitGlobal(`csp-report:${ip}`, 120, 60 * 1000))) {
    return new NextResponse(null, { status: 429 });
  }
  try {
    const texto = await req.text();
    if (texto.length > 16_384) return new NextResponse(null, { status: 413 });
    const corpo = JSON.parse(texto);
    // Formato classico (report-uri): { "csp-report": { "violated-directive": ... } }
    const classico = corpo?.["csp-report"]?.["violated-directive"];
    if (typeof classico === "string") registrar(classico.split(" ")[0]);
    // Formato Reporting API: [{ type: "csp-violation", body: { effectiveDirective } }]
    if (Array.isArray(corpo)) {
      for (const item of corpo) {
        const d = item?.body?.effectiveDirective ?? item?.body?.violatedDirective;
        if (typeof d === "string") registrar(d.split(" ")[0]);
      }
    }
  } catch {
    // Report malformado nao e erro do usuario: ignora em silencio.
  }
  return new NextResponse(null, { status: 204 });
}

// Resumo para o relatorio de promocao (contagens por diretiva).
// SEG-14: GET exige login - o POST continua aberto (o navegador posta
// a violacao sem sessao, e' o desenho do report-uri), mas a LEITURA do
// resumo nao e' publica.
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json(
      { code: "NAO_AUTENTICADO", message: "Não autenticado" },
      { status: 401 }
    );
  }
  return NextResponse.json({
    violacoesPorDiretiva: Object.fromEntries(contagem),
    total: [...contagem.values()].reduce((s, n) => s + n, 0),
  });
}
