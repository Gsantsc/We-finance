// Regras puras da Versao 1.1.0: divisao de gastos, acerto do mes e
// transferencia programada. Sem I/O - as mesmas funcoes rodam na tela
// (previa ao vivo) e no servidor (gravacao), para a previa nunca mentir.

import { addMonths } from "./rules";
import { normalizarTelefoneWhatsApp, pixDaMensagem } from "./pessoasContato";

// Quem participa da divisao alem de quem lancou. valorCents ausente =
// parte automatica (divide o que sobra igualmente); presente = parte
// fixa combinada ("o seu e' 30 reais").
export type ParticipanteDivisao = {
  nome: string;
  valorCents?: number | null;
};

export type ParteCalculada = {
  nome: string;
  shareCents: number;
};

// Divide o total entre quem lancou + participantes.
//
// - Participante com valor fixo recebe exatamente esse valor.
// - O restante (total - fixos) e' dividido igualmente entre quem lancou
//   e os participantes sem valor fixo; os centavos de resto ficam com
//   quem lancou, para a parte de cada pessoa ser um numero redondo de
//   conferir ("metade de 13,50 = 6,75" nao pode virar 6,76).
// - A soma das partes + a parte de quem lancou = total, sempre.
export function dividirValorCents(
  totalCents: number,
  participantes: ParticipanteDivisao[]
): { partes: ParteCalculada[]; minhaParteCents: number } {
  const total = Math.max(0, Math.trunc(totalCents));
  const fixos = participantes.filter((p) => p.valorCents != null);
  const automaticos = participantes.filter((p) => p.valorCents == null);
  const somaFixos = fixos.reduce((s, p) => s + Math.max(0, Math.trunc(p.valorCents!)), 0);
  if (somaFixos > total) {
    throw new Error("A soma das partes fixas passa do valor do lançamento.");
  }
  const restante = total - somaFixos;
  const cabecas = automaticos.length + 1; // + quem lancou
  const base = Math.floor(restante / cabecas);
  const minhaParteCents = restante - base * automaticos.length;

  const partes = participantes.map((p) => ({
    nome: p.nome,
    shareCents: p.valorCents != null ? Math.max(0, Math.trunc(p.valorCents)) : base,
  }));
  return { partes, minhaParteCents };
}

// Parte de cada pessoa em CADA parcela de uma compra parcelada.
//
// A regra do Meu Controle: divide-se o valor de cada parcela, nao o
// total - a fatura nao muda, so o acerto de cada mes. Parte fixa e'
// combinada sobre o TOTAL da compra e rateada proporcionalmente entre
// as parcelas, com a ultima absorvendo os centavos de resto para a
// soma das parcelas bater com o combinado.
export function partesPorParcela(
  parcelasCents: number[],
  participantes: ParticipanteDivisao[]
): { partes: ParteCalculada[]; minhaParteCents: number }[] {
  const total = parcelasCents.reduce((s, x) => s + x, 0);
  if (total <= 0) return parcelasCents.map(() => ({ partes: [], minhaParteCents: 0 }));

  // Parte fixa de cada pessoa, rateada parcela a parcela.
  const fixoPorParcela = new Map<string, number[]>();
  for (const p of participantes) {
    if (p.valorCents == null) continue;
    const alvo = Math.max(0, Math.trunc(p.valorCents));
    const rateio = parcelasCents.map((parcela) => Math.floor((alvo * parcela) / total));
    rateio[rateio.length - 1] += alvo - rateio.reduce((s, x) => s + x, 0);
    fixoPorParcela.set(p.nome, rateio);
  }

  return parcelasCents.map((parcela, i) => {
    const nestaParcela: ParticipanteDivisao[] = participantes.map((p) => ({
      nome: p.nome,
      valorCents: p.valorCents == null ? null : fixoPorParcela.get(p.nome)![i],
    }));
    return dividirValorCents(parcela, nestaParcela);
  });
}

// ---------- Acerto do mes ----------

export type ItemAcerto = {
  id: string;
  pessoa: string;
  descricao: string;
  data: string; // YYYY-MM-DD
  totalCents: number;
  parteCents: number;
  status: "pendente" | "acertado";
  // Gasto dividido: a pessoa deve a parte (a receber).
  // Receita dividida: a parte e' da pessoa, entao eu devo (a pagar).
  direcao: "a_receber" | "a_pagar";
};

export type ResumoPessoa = {
  pessoa: string;
  aReceberCents: number; // pendente
  aPagarCents: number; // pendente
  saldoCents: number; // aReceber - aPagar (positivo = pessoa me deve)
  acertadoCents: number;
  itens: ItemAcerto[];
};

export function resumirAcerto(itens: ItemAcerto[]): ResumoPessoa[] {
  const porPessoa = new Map<string, ResumoPessoa>();
  for (const item of itens) {
    const chave = item.pessoa.trim().toLowerCase();
    const atual =
      porPessoa.get(chave) ??
      ({
        pessoa: item.pessoa,
        aReceberCents: 0,
        aPagarCents: 0,
        saldoCents: 0,
        acertadoCents: 0,
        itens: [],
      } as ResumoPessoa);
    atual.itens.push(item);
    if (item.status === "acertado") {
      atual.acertadoCents += item.parteCents;
    } else if (item.direcao === "a_receber") {
      atual.aReceberCents += item.parteCents;
    } else {
      atual.aPagarCents += item.parteCents;
    }
    atual.saldoCents = atual.aReceberCents - atual.aPagarCents;
    porPessoa.set(chave, atual);
  }
  return [...porPessoa.values()].sort((a, b) => a.pessoa.localeCompare(b.pessoa, "pt-BR"));
}

// ---------- Acerto no payload do Inicio (F5b) ----------

// Resumo do acerto que o card do Inicio mostra: quanto falta receber,
// quanto falta pagar e quantas pessoas estao no rateio. E' a MESMA soma
// que o navegador fazia sobre a resposta de /api/dividir (reduce na
// mesma ordem), agora calculada no servidor - nenhum numero muda de
// fonte nem de valor. Sem pendencia (ninguem no rateio ou tudo ja
// acertado) devolve null: o card nao aparece, como antes.
export type ResumoAcertoMes = {
  receber: number;
  pagar: number;
  pessoas: number;
};

export function resumoAcertoDoMes(
  pessoas: { aReceber: number; aPagar: number }[]
): ResumoAcertoMes | null {
  const receber = pessoas.reduce((s, p) => s + p.aReceber, 0);
  const pagar = pessoas.reduce((s, p) => s + p.aPagar, 0);
  return receber + pagar > 0 ? { receber, pagar, pessoas: pessoas.length } : null;
}

// O acerto entra no payload do dashboard com falha ISOLADA: se a busca
// do acerto quebrar no servidor, os numeros do mes carregam do mesmo
// jeito e o payload devolve acertoErro para a tela mostrar o banner
// com "Tentar de novo" (F5a) - nunca a tela inteira cai, nunca o erro
// some em silencio.
export async function acertoDoDashboard(
  buscar: () => Promise<{ pessoas: { aReceber: number; aPagar: number }[] }>
): Promise<{ acerto: ResumoAcertoMes | null; acertoErro: boolean }> {
  try {
    const r = await buscar();
    return { acerto: resumoAcertoDoMes(r.pessoas ?? []), acertoErro: false };
  } catch {
    return { acerto: null, acertoErro: true };
  }
}

// ---------- Mensagem de WhatsApp ----------

function brl(cents: number, opcoes: OpcoesMensagem = {}): string {
  // Moeda escolhida na tela, sem converter o valor. Intl usa espaco
  // nao-quebravel (U+00A0) apos o simbolo; na mensagem de WhatsApp e
  // nos testes o espaco comum e' o esperado.
  return (cents / 100)
    .toLocaleString(opcoes.idioma ?? "pt-BR", {
      style: "currency",
      currency: opcoes.moeda ?? "BRL",
    })
    .replace(/\u00a0/g, " ");
}

function dataBR(data: string): string {
  const [a, m, d] = data.slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
}

function nomeMes(chave: string): string {
  const meses = [
    "janeiro", "fevereiro", "março", "abril", "maio", "junho",
    "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
  ];
  const [ano, mes] = chave.split("-");
  return `${meses[Number(mes) - 1]}/${ano}`;
}

export type OpcoesMensagem = {
  incluirPix?: boolean;
  // Meu Pix (o da casa): entra quando a pessoa me deve.
  pixKey?: string | null;
  // Pix da pessoa: entra quando eu devo para ela.
  pixKeyPessoa?: string | null;
  linkAcompanhamento?: string | null;
  // Moeda/idioma escolhidos na tela (exibicao, sem converter valores).
  moeda?: string;
  idioma?: string;
};

// Mensagem agregada do mes para uma pessoa. So pendentes entram - o que
// ja foi acertado nao volta para a cobranca.
export function mensagemAcertoMes(
  resumo: ResumoPessoa,
  mes: string,
  opcoes: OpcoesMensagem = {}
): string {
  const pendentes = resumo.itens.filter((i) => i.status === "pendente");
  const linhas: string[] = [
    `Oi, ${resumo.pessoa}! Acerto de ${nomeMes(mes)} no WeFinance:`,
    "",
  ];
  for (const item of pendentes) {
    const sinal = item.direcao === "a_receber" ? "sua parte" : "parte sua comigo";
    linhas.push(
      `• ${item.descricao} (${dataBR(item.data)}) — total ${brl(item.totalCents, opcoes)}, ${sinal}: ${brl(item.parteCents, opcoes)}`
    );
  }
  linhas.push("");
  if (resumo.saldoCents > 0) {
    linhas.push(`Saldo do mês: ${brl(resumo.saldoCents, opcoes)} para você me passar.`);
  } else if (resumo.saldoCents < 0) {
    linhas.push(`Saldo do mês: ${brl(-resumo.saldoCents, opcoes)} para eu te passar.`);
  } else {
    linhas.push("Saldo do mês: zerado, ninguém deve nada. 🙌");
  }
  const pix = opcoes.incluirPix
    ? pixDaMensagem(resumo.saldoCents, opcoes.pixKey, opcoes.pixKeyPessoa)
    : null;
  if (pix) {
    linhas.push(resumo.saldoCents < 0 ? `Seu Pix: ${pix}` : `Pix: ${pix}`);
  }
  if (opcoes.linkAcompanhamento) {
    linhas.push(`Acompanhar: ${opcoes.linkAcompanhamento}`);
  }
  return linhas.join("\n");
}

// Mensagem de um item so (avisar na hora do gasto). Em receita dividida
// (a_pagar) quem lancou deve a parte da pessoa - o texto muda junto.
export function mensagemAcertoItem(item: ItemAcerto, opcoes: OpcoesMensagem = {}): string {
  const abertura =
    item.direcao === "a_pagar"
      ? `Oi, ${item.pessoa}! Dividi uma entrada com você no WeFinance — a sua parte fica comigo por enquanto:`
      : `Oi, ${item.pessoa}! Dividi um gasto com você no WeFinance:`;
  const linhas = [
    abertura,
    "",
    `• ${item.descricao} (${dataBR(item.data)}) — total ${brl(item.totalCents, opcoes)}, sua parte: ${brl(item.parteCents, opcoes)}`,
  ];
  const pix = opcoes.incluirPix
    ? pixDaMensagem(
        item.direcao === "a_receber" ? item.parteCents : -item.parteCents,
        opcoes.pixKey,
        opcoes.pixKeyPessoa
      )
    : null;
  if (pix) {
    linhas.push(item.direcao === "a_pagar" ? `Seu Pix: ${pix}` : `Pix: ${pix}`);
  }
  if (opcoes.linkAcompanhamento) {
    linhas.push(`Acompanhar: ${opcoes.linkAcompanhamento}`);
  }
  return linhas.join("\n");
}

// Link wa.me com a mensagem pronta. Com o telefone da pessoa, abre
// direto na conversa dela; sem telefone (ou invalido), o WhatsApp abre
// o seletor de conversa - quem envia escolhe e confirma o envio.
export function linkWhatsApp(mensagem: string, telefone?: string | null): string {
  const texto = encodeURIComponent(mensagem);
  const numero = normalizarTelefoneWhatsApp(telefone);
  return numero ? `https://wa.me/${numero}?text=${texto}` : `https://wa.me/?text=${texto}`;
}

// ---------- Estorno em compra dividida (1.2.0) ----------

// Recalcula as partes quando um estorno abate parte da compra: cada
// pessoa passa a dever proporcionalmente menos. Ex.: compra de 300
// dividida em 150/150, estorno de 100 -> cada parte vira 100. Os
// centavos de resto ficam na maior parte, para a soma das partes
// continuar batendo com o valor que sobrou da compra.
//
// Devolve, para cada split, a nova parte e o delta (negativo) aplicado
// - o delta e' o que permite desfazer o estorno depois.
export function reduzirSplitsPorEstorno(
  splits: { id: string; shareCents: number }[],
  valorOriginalCents: number,
  estornoCents: number
): { id: string; novaParteCents: number; deltaCents: number }[] {
  const original = Math.abs(Math.trunc(valorOriginalCents));
  const estorno = Math.min(original, Math.abs(Math.trunc(estornoCents)));
  if (original <= 0 || estorno <= 0 || splits.length === 0) {
    return splits.map((s) => ({ id: s.id, novaParteCents: s.shareCents, deltaCents: 0 }));
  }
  const restante = original - estorno;
  const novas = splits.map((s) => ({
    id: s.id,
    novaParteCents: Math.floor((s.shareCents * restante) / original),
  }));
  // A soma das partes novas tem que ser a fracao restante da soma
  // original das partes (quem lancou absorve a parte dele fora daqui).
  const somaOriginal = splits.reduce((s, x) => s + x.shareCents, 0);
  const somaAlvo = Math.floor((somaOriginal * restante) / original);
  let diferenca = somaAlvo - novas.reduce((s, x) => s + x.novaParteCents, 0);
  if (diferenca !== 0 && novas.length > 0) {
    const maior = novas.reduce((a, b) => (b.novaParteCents > a.novaParteCents ? b : a));
    maior.novaParteCents += diferenca;
  }
  return novas.map((n, i) => ({
    id: n.id,
    novaParteCents: n.novaParteCents,
    deltaCents: n.novaParteCents - splits[i].shareCents,
  }));
}

// ---------- Transferencia programada ----------

// Proxima data de vencimento (dia do mes) a partir de hoje, menos os
// dias de antecedencia. Ex.: conta vence dia 10, antecedencia 1, hoje
// 03/12 -> programa para 09/12. Se o vencimento deste mes ja passou,
// vai para o mes seguinte.
export function dataTransferenciaAntesDoVencimento(
  diaVencimento: number,
  diasAntes: number,
  hoje: string
): string {
  const dia = Math.min(31, Math.max(1, Math.trunc(diaVencimento)));
  const antes = Math.max(0, Math.trunc(diasAntes));
  const mesAtual = hoje.slice(0, 7);
  const ultimoDia = (chave: string) => {
    const [a, m] = chave.split("-").map(Number);
    return new Date(a, m, 0).getDate();
  };
  const vencimento = (chave: string) =>
    `${chave}-${String(Math.min(dia, ultimoDia(chave))).padStart(2, "0")}`;

  let alvo = vencimento(mesAtual);
  if (alvo <= hoje) alvo = vencimento(addMonths(`${mesAtual}-01`, 1).slice(0, 7));
  // Subtrai os dias de antecedencia sem sair do calendario.
  const d = new Date(`${alvo}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - antes);
  const programada = d.toISOString().slice(0, 10);
  // Nunca programa para o passado: se a antecedencia empurrar para tras
  // de hoje, executa hoje mesmo.
  return programada < hoje ? hoje : programada;
}
