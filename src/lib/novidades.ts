// Novidades por versao mostradas no sininho DEPOIS dos vencimentos:
// vencido/proximos 7 dias sempre vem primeiro (prioridade do Cleyton,
// regra do Meu Controle). O badge do sino continua contando so
// vencimentos; novidade nao lida ganha um pontinho discreto.

export const VERSAO_ATUAL = "3.0.0";

export type Novidade = { titulo: string; texto: string };

export const NOVIDADES_3_0: Novidade[] = [
  {
    titulo: "Início prático no celular",
    texto:
      "Saldo disponível em destaque e tocável, cofrinho acima de Entrou/Saiu/Resultado, pendentes e faturas separados, pode gastar por dia, atalhos e últimos lançamentos agrupados por Hoje/Ontem/dia da semana.",
  },
  {
    titulo: "Abas com ícones e + Lançar central",
    texto:
      "Início, Extrato, Lançar, Contas e cartões e Mais com ícones lineares, troca de tela rápida com prefetch/cache e tela sem sambando nem zoom acidental (a pinça continua livre).",
  },
  {
    titulo: "Contas e cartões em cards",
    texto:
      "Cards compactos agrupados, + discreto que abre o lançamento por cima da tela já naquela conta/cartão e volta com o valor atualizado. No Início, carrossel de cartões abaixo de Faturas do cartão: Ver fatura abre as faturas por mês (A pagar/Pagos/Todas) com a composição completa.",
  },
  {
    titulo: "Detalhe sobreposto de tudo",
    texto:
      "Tocar em conta, cartão, cofrinho ou em qualquer linha do extrato abre a folha de detalhe por cima, explicando onde o valor entra nos números. Editar também abre sobreposto no local — nada volta para o topo da página.",
  },
  {
    titulo: "Cálculos espelho do Meu Controle",
    texto:
      "Disponível = contas sem cofrinho − pendentes − faturas; cofrinho fora do disponível e dentro do patrimônio; transferência e pagamento de fatura fora do resultado do mês; fatura completa sempre; compra no dia do fechamento cai na fatura seguinte; resto do parcelado nas primeiras parcelas.",
  },
  {
    titulo: "Start de controle (D0)",
    texto:
      "O passado anterior ao início do controle não suja o presente: saldo inicial é o da data de corte e resultado/pendentes/faturas/acerto só contam a partir dela. Lançamento futuro e fixa gerada não são importados — só o modelo, que o app gera sem duplicar.",
  },
  {
    titulo: "Sinal pelo tipo, sem digitar menos",
    texto:
      "Despesa, Receita e Transferência são os tipos visíveis no Lançar; salário e receita fixa entram positivos. Estorno não é tipo do Lançar: nasce do botão ↩ numa despesa já lançada, com o valor integral e a data do dia, abate a despesa original e não vira receita comum — e dá para desfazer pelo aviso que aparece em seguida. Todo lançamento em cartão entra na fatura — fixa de cartão não aparece solta no A pagar nem no sininho.",
  },
  {
    titulo: "Sininho só com o que vence",
    texto:
      "A pagar: vencidos primeiro e próximos 7 dias reais, com Pagar agora. A receber, separado: receita fixa e salário atrasados ou recebendo em até 7 dias, com botão Recebi que credita a conta. Novidades de versão vêm depois, como esta.",
  },
  {
    titulo: "Dividir e cobrar no WhatsApp",
    texto:
      "Ao lançar despesa dividida, sobe na hora o pop-up de cobrança: prévia editável, chave Pix liga/desliga (se não houver nenhuma, cadastra na hora no próprio pop-up, salva em Minha casa e a mensagem regenera) e envio direto para a conversa da pessoa. No Acerto dá para excluir o lançamento dividido e excluir o acerto/pagamento, com Desfazer.",
  },
  {
    titulo: "Transferência com prévia de saldos",
    texto:
      "Origem e destino mostram saldo atual → como ficará ao digitar, com alerta de saldo insuficiente. Seletores segregam Contas, Cartões de crédito e Cofrinhos em todos os formulários.",
  },
  {
    titulo: "Botão sem ação explica o porquê",
    texto:
      "Fatura já paga, já estornado, já lançado: tocar num botão sem ação abre um pop-up dizendo o motivo. Nenhum clique fica mudo.",
  },
  {
    titulo: "Valores na moeda escolhida",
    texto:
      "Todo campo de valor já nasce formatado na moeda e no idioma escolhidos, com máscara em centavos ao digitar e sem converter valores ao trocar a moeda. Idiomas PT/EN/ES nas telas principais e datas no padrão brasileiro.",
  },
  {
    titulo: "Cofrinho CDI de verdade",
    texto:
      "% do CDI com taxa oficial do Banco Central, crédito por dia útil líquido de IR regressivo por lote de aporte, IOF só como simulação de retirada antes de 30 dias e projeções líquidas.",
  },
  {
    titulo: "Captura e importação completas",
    texto:
      "Frase e voz em linguagem natural com cartão de confirmação, Boleto/Cupom por câmera e QR só na página oficial da SEFAZ, OCR da foto do cupom no aparelho, importação OFX/CSV/XLSX com prévia e dedup, e restaurar backup JSON com prévia, sem apagar nem duplicar.",
  },
  {
    titulo: "Extrato, PDF e organização",
    texto:
      "Extrato em grade fixa compacta sem campo sobrepondo outro, agrupado por dia e decrescente; fatura completa no Extrato/PDF/CSV; PDF profissional de extrato/fatura com cabeçalho, cards, composição conferida, gráfico de categorias, segregação por contas/cartões, pagos/pendentes e dias, fontes embutidas e compartilhamento pelo celular; Mais agrupado com busca e ícones; Ajustes em grupos recolhidos com +; tema claro/escuro/automático; PIN/Face ID; tour de primeiro acesso; Adicionar app no fim do Mais e da barra lateral.",
  },
  {
    titulo: "Base WeFinance mantida",
    texto:
      "Casa e divisões (Casa/Pessoal/PJ), colaboração com convite, isolamento entre casas (RLS), metas, limites, regras de categorização, reparo assistido de importação e contador anônimo de ativação desligável seguem como estavam — a 3.0 junta as ideias do Meu Controle com as do WeFinance.",
  },
];

export const CHAVE_NOVIDADES_LIDAS = "wefinance-novidades-lidas";

export function novidadesNaoLidas(
  lidas: string | null,
  versao: string = VERSAO_ATUAL,
): boolean {
  return lidas !== versao;
}

/**
 * Novidade ainda nao lida comeca expandida para a pessoa ver; depois de
 * lida, a secao nasce recolhida e o +/- do cabecalho reabre quando quiser.
 */
export function novidadesComecamAbertas(
  lidas: string | null,
  versao: string = VERSAO_ATUAL,
): boolean {
  return novidadesNaoLidas(lidas, versao);
}
