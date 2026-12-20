// Divisoes padrao (2.2.0 Fatia 6, decisoes D-F6): toda casa tem a
// divisao compartilhada "Casa" e cada pessoa tem a sua "Pessoal".
// Casa nova nasce com as duas; quem entra pelo convite ganha a sua
// Pessoal; casa antiga cria o que falta pelo botao do setup, sem
// duplicar. As regras de "ja existe?" moram aqui, puras e testaveis;
// quem grava e' o repo (criarDivisoesPadrao).

export type DivisaoResumo = {
  id: string;
  name: string;
  type: string;
  ownerId?: string | null;
};

// Comparacao de nome sem acento, caixa nem espacos sobrando:
// "CASA", " casa " e "Casa" sao a mesma divisao para efeito de
// nao duplicar.
export function normalizarNomeDivisao(nome: string): string {
  return nome
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

// A divisao de exemplo que casas novas recebiam antes da F6 nao conta
// como Casa nem como Pessoal: o botao do setup cria as duas de verdade
// e a de exemplo fica para apagar vazia depois (D-F6c).
const NOME_EXEMPLO = "familia exemplo";

// A Casa e' a divisao compartilhada: nome "Casa" ou, se a pessoa a
// renomeou, a divisao do tipo CASA sem dono (menos a de exemplo).
export function casaPresente(divisoes: DivisaoResumo[]): boolean {
  return divisoes.some((d) => {
    const nome = normalizarNomeDivisao(d.name);
    if (nome === "casa") return true;
    return d.type === "CASA" && !d.ownerId && nome !== NOME_EXEMPLO;
  });
}

// A Pessoal e' de cada pessoa: vale a divisao do tipo PESSOAL com o
// dono sendo a pessoa (renomear nao faz o botao criar outra), ou uma
// divisao dela chamada "Pessoal".
export function pessoalPresente(divisoes: DivisaoResumo[], userId: string): boolean {
  return divisoes.some(
    (d) =>
      d.ownerId === userId &&
      (d.type === "PESSOAL" || normalizarNomeDivisao(d.name) === "pessoal")
  );
}

export function oQueFaltaDivisoesPadrao(
  divisoes: DivisaoResumo[],
  userId: string
): { casa: boolean; pessoal: boolean } {
  return {
    casa: !casaPresente(divisoes),
    pessoal: !pessoalPresente(divisoes, userId),
  };
}

// Padrao da conta fixa criada pela frase (D-F6d): a Casa, quando
// existe; senao a primeira divisao. Nunca trava pedindo divisao -
// a escolha aparece no cartao "Entendi" e pode ser trocada.
export function divisaoPadraoFixa(divisoes: DivisaoResumo[]): DivisaoResumo | null {
  if (divisoes.length === 0) return null;
  const porNome = divisoes.find((d) => normalizarNomeDivisao(d.name) === "casa");
  if (porNome) return porNome;
  const compartilhada = divisoes.find(
    (d) => d.type === "CASA" && !d.ownerId && normalizarNomeDivisao(d.name) !== NOME_EXEMPLO
  );
  return compartilhada ?? divisoes[0];
}
