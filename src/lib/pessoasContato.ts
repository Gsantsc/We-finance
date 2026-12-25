// Contato da pessoa da divisao (paridade Meu Controle): telefone para o
// WhatsApp do acerto abrir direto nela e Pix proprio dela para quando
// EU devo. Funcoes puras, sem I/O - a gravacao fica em repo.ts.

// A pessoa e' identificada pelo nome na divisao; a chave de casamento e'
// o nome sem espacos sobrando e em minusculas (" Ana " casa com "ana").
export function normalizarNomePessoa(nome: string): string {
  return (nome || "").trim().replace(/\s+/g, " ").toLowerCase();
}

// Telefone como o wa.me espera: so digitos, com codigo do pais.
// Numero brasileiro digitado sem DDI (10-11 digitos: DDD + numero)
// ganha o 55. Fora disso, mantem os digitos como vieram (outro pais
// com DDI). Curto demais nao e' telefone: devolve null e o link volta
// a abrir o seletor de conversa, como antes.
export function normalizarTelefoneWhatsApp(
  telefone: string | null | undefined
): string | null {
  const digitos = (telefone ?? "").replace(/\D/g, "");
  if (digitos.length >= 12 && digitos.length <= 15) return digitos;
  if (digitos.length === 10 || digitos.length === 11) return `55${digitos}`;
  return null;
}

export type ContatoPessoa = {
  nome: string;
  telefone: string | null;
  pixKey: string | null;
};

// Qual Pix entra na mensagem depende de quem deve:
// - pessoa me deve (saldo > 0): o MEU Pix (o da casa), para ela pagar;
// - eu devo para a pessoa (saldo < 0): o Pix DELA, para eu pagar.
// Sem o Pix certo cadastrado, nenhum Pix entra (nunca o errado).
export function pixDaMensagem(
  saldoCents: number,
  pixDaCasa: string | null | undefined,
  pixDaPessoa: string | null | undefined
): string | null {
  if (saldoCents > 0) return pixDaCasa?.trim() ? pixDaCasa.trim() : null;
  if (saldoCents < 0) return pixDaPessoa?.trim() ? pixDaPessoa.trim() : null;
  return null;
}
