// Leitura do corpo das rotas de restauracao de backup: o arquivo JSON
// inteiro vem no corpo ({ backup } na previa, { backup, confirmar: true }
// na restauracao). Teto de tamanho antes de parsear - backup legitimo
// de anos de lancamentos fica bem abaixo disso.
import { ApiError } from "@/lib/api";
import {
  BackupInvalidoError,
  validarBackup,
  type BackupValidado,
} from "@/lib/backupRestore";

const MAX_BYTES = 30 * 1024 * 1024;

export async function lerBackupDoCorpo(
  req: Request,
  exigirConfirmacao: boolean
): Promise<BackupValidado> {
  const declarado = Number(req.headers.get("content-length") ?? 0);
  if (declarado > MAX_BYTES) {
    throw new ApiError("Arquivo de backup grande demais (limite de 30 MB).", 413);
  }
  const texto = await req.text();
  if (texto.length > MAX_BYTES) {
    throw new ApiError("Arquivo de backup grande demais (limite de 30 MB).", 413);
  }
  let corpo: unknown;
  try {
    corpo = JSON.parse(texto);
  } catch {
    throw new ApiError("O arquivo não é um JSON válido.", 400);
  }
  const embrulho =
    typeof corpo === "object" && corpo !== null && !Array.isArray(corpo)
      ? (corpo as Record<string, unknown>)
      : null;
  if (exigirConfirmacao && embrulho?.confirmar !== true) {
    // Sem confirmacao explicita, nada grava - a previa e' o caminho.
    throw new ApiError(
      "Confirme a restauração depois de ver a prévia. Nada foi gravado.",
      400
    );
  }
  const backupBruto = embrulho && "backup" in embrulho ? embrulho.backup : corpo;
  try {
    return validarBackup(backupBruto);
  } catch (err) {
    if (err instanceof BackupInvalidoError) throw new ApiError(err.message, 400);
    throw err;
  }
}
