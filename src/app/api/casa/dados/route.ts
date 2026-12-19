import { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { requireHousehold, readJson, validate } from "@/lib/api";
import { corpoDeErro } from "@/lib/errors";
import { apagarCasaSchema } from "@/lib/schemas";
import {
  apagarCasaComTrava,
  exportarDadosDaCasa,
  registrarBackupBaixado,
} from "@/lib/repo";

// GET    -> baixa TUDO da casa em JSON (LGPD art. 18, V - portabilidade)
// DELETE -> apaga a casa com a trava da Fatia 3a (2.2.0): exige backup
//           baixado recente + nome da casa + senha, e entra na janela
//           de graca de 30 dias restauravel (a eliminacao definitiva,
//           LGPD art. 18 VI, acontece no purge pos-graca).
//
// Nao usa handle() porque a resposta do GET nao e' JSON de API e sim um arquivo
// para download, com Content-Disposition.
export async function GET() {
  try {
    const { householdId } = await requireHousehold();
    const dados = await exportarDadosDaCasa(householdId);
    // Baixar o backup e passo do fluxo de apagar: o carimbo destrava
    // o DELETE por 60 minutos (ver src/lib/apagarDados.ts).
    await registrarBackupBaixado(householdId);
    const nome = `we-finance-${new Date().toISOString().slice(0, 10)}.json`;

    return new NextResponse(JSON.stringify(dados, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${nome}"`,
        // Export tem dado financeiro: nao pode ficar em cache de proxy.
        "Cache-Control": "no-store, private",
      },
    });
  } catch (err) {
    const { body, status } = corpoDeErro(err);
    if (status >= 500) console.error("[exportar] erro nao tratado:", err);
    return NextResponse.json(body, { status });
  }
}

// O corpo traz { nomeCasa, senha }. Nome errado e senha errada
// respondem o mesmo erro generico (nada vaza sobre qual errou); sem
// backup recente, 400; membro nao-owner, 403. O antigo
// ?confirmacao=APAGAR nao existe mais.
export async function DELETE(req: NextRequest) {
  try {
    const { session, householdId } = await requireHousehold();
    const body = validate(apagarCasaSchema, await readJson(req));
    const resultado = await apagarCasaComTrava(
      householdId,
      session.user.id,
      body
    );
    return NextResponse.json(resultado);
  } catch (err) {
    const { body, status } = corpoDeErro(err);
    if (status >= 500) console.error("[excluir-casa] erro nao tratado:", err);
    return NextResponse.json(body, { status });
  }
}
