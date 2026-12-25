// POST /api/casa/backup/restaurar - restaura o backup JSON na casa
// atual, numa transacao so. Nao confundir com /api/casa/restaurar
// (graca da casa apagada): aqui o arquivo exportado volta como copia
// mesclada - nada existente e' apagado ou sobrescrito, restaurar de
// novo nao duplica e membros do backup nao viram login (ver
// src/lib/backupRestore.ts para o desenho completo).
import { NextRequest } from "next/server";
import { handle, requireHousehold } from "@/lib/api";
import { restaurarBackup } from "@/lib/backupRestoreDb";
import { lerBackupDoCorpo } from "../corpo";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  return handle(async () => {
    const { session, householdId } = await requireHousehold();
    const backup = await lerBackupDoCorpo(req, true);
    return restaurarBackup(householdId, session.user.id, backup);
  });
}
