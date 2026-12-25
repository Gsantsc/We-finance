// Motivo de um botao sem acao agora, em linguagem simples.
//
// Regra do Cleyton: botaozinho que nao faz nada nunca fica mudo - tocar
// nele abre um aviso explicando o porque (fatura ja paga, ja lancado,
// ja estornado, aguardando salvar...). O motivo especifico vem em
// data-motivo-sem-acao; sem ele, deduzimos do rotulo do botao.

export function motivoSemAcao(rotulo: string, motivoEspecifico?: string | null): string {
  const especifico = motivoEspecifico?.trim();
  if (especifico) return especifico;

  const texto = rotulo.replace(/\s+/g, " ").trim();
  const baixo = texto.toLocaleLowerCase("pt-BR");

  if (/salvando|carregando|pagando|restaurando|importando|enviando|apagando|registrando|gerando|processando|aguarde/.test(baixo)) {
    return "Aguarde um instante: isso já está em andamento. Não precisa tocar de novo.";
  }
  if (/restaurar agora/.test(baixo)) {
    return "Para restaurar, primeiro marque a caixa confirmando que você entendeu o que entra no backup.";
  }
  if (/nada novo para importar|tudo duplicado/.test(baixo)) {
    return "Nada novo para importar: esses lançamentos já existem ou estão repetidos no arquivo.";
  }
  if (/escolha a conta/.test(baixo)) {
    return "Escolha a conta acima primeiro; aí o botão libera.";
  }
  if (/baixar pdf|baixar csv|imprimir/.test(baixo)) {
    return "Faça a escolha acima primeiro (conta, cartão, fatura ou divisão); aí o arquivo libera.";
  }
  if (/encerrar/.test(baixo)) {
    return "Escolha o último mês acima primeiro; aí dá para encerrar.";
  }
  if (/mês anterior|mes anterior|próximo mês|proximo mes/.test(baixo)) {
    return "Você está vendo o histórico todo. Toque em “Ver por mês” para navegar mês a mês.";
  }
  if (/pagar fatura|pagar agora/.test(baixo)) {
    return "Esta fatura já está paga — não há nada para pagar aqui.";
  }
  if (/estornar/.test(baixo)) {
    return "Esta compra já foi estornada por completo — não há mais valor para devolver.";
  }
  if (/marcar pago|marcar recebida|acertado/.test(baixo)) {
    return "Isso já está marcado como resolvido — não precisa marcar de novo.";
  }
  if (/entrar|criar conta|redefinir|trocar senha/.test(baixo)) {
    return "Preencha os campos acima do jeito pedido; aí o botão libera.";
  }
  if (texto) {
    return `“${texto}” está indisponível agora. Complete o passo anterior nesta tela e tente de novo.`;
  }
  return "Este botão está indisponível agora. Complete o passo anterior nesta tela e tente de novo.";
}
