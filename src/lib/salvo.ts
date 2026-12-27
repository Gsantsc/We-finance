// Selo "✓ Salvo" + atualizacao otimista (2.2.0 Fatia 5c).
//
// O problema: dezenas de salvamentos eram silenciosos - a tela recarregava
// e a pessoa nao sabia se gravou. A F5c centraliza a confirmacao num
// mecanismo unico: postJson/patchJson (src/lib/http.ts) disparam o evento
// "wefinance:salvo" apos qualquer salvamento bem-sucedido, e o componente
// SeloSalvo (montado no NavBar, como o AvisoDesfazer) mostra o selo curto
// com a hora por alguns segundos. Nenhuma tela repete a logica.
//
// O que NAO mostra selo (deveMostrarSelo):
// - auth (entrar, registrar, senha): tem feedback proprio e redireciona;
// - preview de importacao: nao salva nada, so confere;
// - /api/sino/receitas: e' CONSULTA via POST que o sininho dispara sozinho
//   ao montar (VIS-10, lista do Gabriel 27/12/2026) - o selo aparecia
//   "sem salvar" e cobria o conteudo; selo so depois de salvamento real
//   da pessoa, por ~3s (SeloSalvo);
// - gerar contas fixas do mes: POST automatico ao abrir o A pagar, nao e'
//   acao da pessoa - selo ali seria mentira ("salvei" sem ela tocar);
// - restaurar exclusao: ja mostra "Restaurado. Voltou como estava.";
// - regenerar convite / concluir-dispensar setup: nao e' salvamento de
//   dado da pessoa (o codigo novo / o fechamento ja sao o feedback).
// Apagar (DELETE) nunca mostra selo: tem o aviso "Apagado · Desfazer" e
// continua esperando o servidor (o Desfazer precisa do id real).
//
// Otimista: so criar/editar/marcar nas listas principais. As funcoes
// puras abaixo inserem/editam/removem na lista local e devolvem o que
// desfazer; em erro do servidor a tela reverte e mostra o aviso. Nenhum
// numero muda de fonte: a confirmacao recarrega do servidor como antes.

export const EVENTO_SALVO = "wefinance:salvo";

const ACOES_SEM_SELO = new Set(["regenerar", "setup-concluir", "setup-dispensar"]);

// Decide se um POST/PATCH bem-sucedido merece o selo. `corpo` e' o objeto
// enviado (quando houver) - so o campo `acao` de /api/casa importa aqui.
export function deveMostrarSelo(url: string, corpo?: unknown): boolean {
  const caminho = url.split("?")[0];
  if (caminho.startsWith("/api/auth/")) return false;
  if (caminho.endsWith("/preview")) return false;
  if (caminho === "/api/sino/receitas") return false;
  if (caminho === "/api/contas-a-pagar/gerar") return false;
  if (/^\/api\/exclusoes\/[^/]+\/restaurar$/.test(caminho)) return false;
  if (caminho === "/api/casa") {
    const acao = (corpo as { acao?: unknown } | null | undefined)?.acao;
    if (typeof acao === "string" && ACOES_SEM_SELO.has(acao)) return false;
  }
  return caminho.startsWith("/api/");
}

// "✓ Salvo às 14:32" - hora de Sao Paulo, o fuso do app (dataDeHojeSP).
export function rotuloSelo(quando: Date): string {
  const hora = quando.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "America/Sao_Paulo",
  });
  return `✓ Salvo às ${hora}`;
}

// Dispara o selo. Seguro fora do navegador (SSR/testes): nao faz nada.
export function avisarSalvo(quando: Date = new Date()): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(EVENTO_SALVO, { detail: { rotulo: rotuloSelo(quando) } })
  );
}

// ---- Otimista: operacoes puras sobre a lista da tela ----

// Insere o item recem-criado (id temporario) na posicao pela data,
// mais recente primeiro - a ordem do Extrato. Sem data comparavel,
// entra no topo.
export function inserirOtimista<T extends { id: string; date?: string }>(
  lista: T[],
  item: T
): T[] {
  if (!item.date) return [item, ...lista];
  const pos = lista.findIndex((i) => (i.date ?? "") < item.date!);
  if (pos === -1) return [...lista, item];
  return [...lista.slice(0, pos), item, ...lista.slice(pos)];
}

// Remove pelo id (reversao de uma criacao otimista que o servidor recusou).
export function removerOtimista<T extends { id: string }>(lista: T[], id: string): T[] {
  return lista.filter((i) => i.id !== id);
}

// Aplica a edicao otimista e devolve a lista nova + o item anterior
// (para reverter em erro). Item inexistente: lista intacta, anterior null.
export function editarOtimista<T extends { id: string }>(
  lista: T[],
  id: string,
  patch: Partial<T>
): { lista: T[]; anterior: T | null } {
  const anterior = lista.find((i) => i.id === id) ?? null;
  if (!anterior) return { lista, anterior: null };
  return {
    lista: lista.map((i) => (i.id === id ? { ...i, ...patch } : i)),
    anterior,
  };
}

// Desfaz uma edicao otimista restaurando o item anterior no lugar.
export function reverterEdicao<T extends { id: string }>(lista: T[], anterior: T): T[] {
  return lista.map((i) => (i.id === anterior.id ? anterior : i));
}
