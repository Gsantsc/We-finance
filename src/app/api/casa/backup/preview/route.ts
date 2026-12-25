// POST /api/casa/backup/preview - previa da restauracao do backup JSON
// na casa atual: valida o arquivo e conta, por secao, o que seria
// criado, o que ja existe e o que seria ignorado (com motivos e
// avisos). Somente leitura: nada grava sem a confirmacao explicita em
// POST /api/casa/backup/restaurar.
import { NextRequest } from "next/server";
import { handle, requireHousehold } from "@/lib/api";
import { previaRestauracaoBackup } from "@/lib/backupRestoreDb";
import { lerBackupDoCorpo } from "../corpo";

export async function POST(req: NextRequest) {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    const backup = await lerBackupDoCorpo(req, false);
    return previaRestauracaoBackup(householdId, session.user.id, backup);
  });
}
