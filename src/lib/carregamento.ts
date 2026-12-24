// Estado de uma lista/tela de dados durante o carregamento (F5a).
//
// Regra da F5a: o estado vazio ("Nenhuma conta ainda") so pode aparecer
// DEPOIS que a resposta chegou. Antes disso, a tela mostra o esqueleto
// com a forma do conteudo - nunca um vazio falso que pisca e some.
//
// Recarga (trocar de mes, salvar algo) nao volta para o esqueleto: quem
// ja carregou uma vez mantem o conteudo na tela (esmaecido via
// <Recarregando>), para nao piscar esqueleto sobre dado que ja existe.

export type EstadoLista = "esqueleto" | "vazio" | "conteudo";

// Decide o que a tela mostra: esqueleto na primeira carga, vazio so
// pos-resposta com zero itens, conteudo quando ha itens.
export function estadoLista(carregandoInicial: boolean, quantidade: number): EstadoLista {
  if (carregandoInicial) return "esqueleto";
  return quantidade === 0 ? "vazio" : "conteudo";
}

// True apenas enquanto a primeira resposta nao chegou. Depois da
// primeira carga (sucesso ou erro), recargas nao mostram esqueleto.
export function ehPrimeiraCarga(carregando: boolean, jaCarregou: boolean): boolean {
  return carregando && !jaCarregou;
}
