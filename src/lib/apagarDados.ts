// Regras puras da trava do "apagar dados" (2.2.0 Fatia 3a).
//
// Ficam fora do repo.ts para serem testaveis sem banco: janela do
// backup, janela de graca e a mensagem generica da confirmacao forte.
// O repo aplica estas regras; a tela usa os mesmos numeros para nao
// prometer o que o servidor nao cumpre.

// Backup baixado vale por 60 minutos: e a "mesma sessao" da decisao
// D-F3-3 em forma de relogio. Quem baixou ha mais tempo baixa de novo
// (o botao esta dentro do modal); apagar sem copia recente, nunca.
export const JANELA_BACKUP_MS = 60 * 60 * 1000;

// Janela de graca do apagar casa (D-F3-2) e dos retratos do dia a dia.
export const DIAS_GRACA = 30;
export const GRACA_MS = DIAS_GRACA * 24 * 60 * 60 * 1000;

// Nome errado e senha errada respondem EXATAMENTE isto: a resposta nao
// pode virar oraculo de qual dos dois errou.
export const MENSAGEM_CONFIRMACAO_INVALIDA =
  "Nome da casa ou senha não conferem. Nada foi apagado.";

export function backupValido(
  backupBaixadoEm: string | null | undefined,
  agoraMs: number = Date.now()
): boolean {
  if (!backupBaixadoEm) return false;
  const baixado = new Date(backupBaixadoEm).getTime();
  if (Number.isNaN(baixado)) return false;
  // Diferenca absoluta: carimbo alguns segundos "no futuro" e skew de
  // relogio entre instancias, nao backup velho. Fora da janela, nos
  // dois sentidos, nao vale.
  return Math.abs(agoraMs - baixado) <= JANELA_BACKUP_MS;
}

export function expiraEmGraca(apagadoEmMs: number): string {
  return new Date(apagadoEmMs + GRACA_MS).toISOString();
}

export function dentroDaGraca(
  expiraEm: string | null | undefined,
  agoraMs: number = Date.now()
): boolean {
  if (!expiraEm) return false;
  const expira = new Date(expiraEm).getTime();
  return !Number.isNaN(expira) && agoraMs < expira;
}
