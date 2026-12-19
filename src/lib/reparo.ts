// Regras puras da Fatia 2 da 2.2.0: reparo assistido dos pares ja
// importados. Sem I/O - a deteccao roda igual na tela (previa) e no
// servidor (conversao), para o candidato mostrado ser o candidato
// convertido.
//
// O problema: importacoes antigas gravaram transferencias internas como
// receita+despesa e pagamentos de fatura como despesa nova, inflando o
// Entrou/Saiu do mes. O reparo DETECTA candidatos e a pessoa confirma
// item a item - nada aqui converte sozinho.
//
// Niveis de confianca (provados no banco real em 19/12/2026):
// - transferencia: despesa x receita, mesmo valor, contas diferentes,
//   ate 2 dias (mesma janela da Fatia 1);
// - fatura exata: despesa em conta nao-cartao igual ao restante da
//   fatura, entre o fechamento e vencimento+10;
// - fatura provavel: valor menor que o restante mas perto dele (>= 80%
//   ou descricao falando de fatura) - a importacao parcial faz o
//   restante calculado divergir do pagamento real por pouco;
// - duplicado: fatura ja paga por pagamento registrado e uma despesa
//   importada de mesmo valor na janela - converter pagaria duas vezes,
//   entao e' revisao manual (excluir o duplicado ou manter).
//
// Precedencia: despesa que fecha par de transferencia E casa com uma
// fatura vira candidato AMBIGUO com as duas opcoes - a escolha e' da
// pessoa na previa, nunca do sistema.
//
// Fora do automatico (revisao manual): lancamento com divisao (split),
// estorno ou compra com estorno - converter quebraria o acerto.

export type LancamentoReparo = {
  id: string;
  accountId: string;
  type: string; // 'income' | 'expense' | 'transfer' | 'estorno'
  amountCents: number;
  date: string; // 'YYYY-MM-DD'
  description: string;
  paidAt: string | null;
  installmentGroupId: string | null;
  estornoOfId: string | null;
  transferGroupId: string | null;
  temSplit: boolean;
  temEstornoFilho: boolean;
};

export type ContaReparo = {
  id: string;
  name: string;
  type: string; // 'CARTAO' = cartao de credito
};

export type FaturaReparo = {
  accountId: string; // o cartao
  mesFatura: string; // 'YYYY-MM' (mes do vencimento)
  fechamento: string; // 'YYYY-MM-DD'
  vencimento: string; // 'YYYY-MM-DD'
  totalCents: number;
  pagoCents: number;
  restanteCents: number;
};

export type OpcaoFatura = {
  cartaoId: string;
  mesFatura: string;
  fechamento: string;
  vencimento: string;
  totalCents: number;
  restanteCents: number;
  confianca: "exata" | "provavel";
};

export type CandidatoReparo = {
  /** Chave estavel do candidato (recusa e conversao referenciam ela). */
  chave: string;
  tipo: "transferencia" | "fatura" | "ambiguo" | "duplicado";
  /** Despesa que sairia do resultado. */
  saidaId: string;
  /** Receita que fecha o par (transferencia/ambiguo). */
  entradaId: string | null;
  /** Fatura sugerida (fatura/ambiguo/duplicado). */
  fatura: OpcaoFatura | null;
  valorCents: number;
  diasDiferenca: number | null;
  motivo: string;
};

export type RevisaoManual = {
  lancamentoId: string;
  motivo: string;
};

export type ResultadoDeteccao = {
  candidatos: CandidatoReparo[];
  revisaoManual: RevisaoManual[];
};

export function chaveTransferencia(saidaId: string, entradaId: string): string {
  return `transf:${saidaId}:${entradaId}`;
}

export function chaveFatura(despesaId: string, cartaoId: string, mesFatura: string): string {
  return `fatura:${despesaId}:${cartaoId}:${mesFatura}`;
}

export function chaveDuplicado(despesaId: string, cartaoId: string, mesFatura: string): string {
  return `dup:${despesaId}:${cartaoId}:${mesFatura}`;
}

function diasEntre(a: string, b: string): number {
  const da = Date.parse(a.slice(0, 10) + "T00:00:00Z");
  const db = Date.parse(b.slice(0, 10) + "T00:00:00Z");
  return Math.abs(Math.round((da - db) / 86400000));
}

function somarDias(data: string, dias: number): string {
  const d = new Date(Date.parse(data.slice(0, 10) + "T00:00:00Z") + dias * 86400000);
  return d.toISOString().slice(0, 10);
}

function elegivel(l: LancamentoReparo): boolean {
  return (
    (l.type === "expense" || l.type === "income") &&
    !l.transferGroupId &&
    !l.estornoOfId &&
    !l.installmentGroupId &&
    l.amountCents > 0
  );
}

function bloqueioManual(l: LancamentoReparo): string | null {
  if (!elegivel(l)) return null;
  if (l.temSplit) return "tem divisão com outra pessoa — converter mudaria o acerto";
  if (l.temEstornoFilho) return "tem estorno vinculado — resolva o estorno antes";
  return null;
}

type ParBruto = { saida: LancamentoReparo; entrada: LancamentoReparo; dias: number };

function parearTransferencias(
  despesas: LancamentoReparo[],
  receitas: LancamentoReparo[]
): ParBruto[] {
  const brutos: ParBruto[] = [];
  for (const s of despesas) {
    for (const e of receitas) {
      if (s.amountCents !== e.amountCents) continue;
      if (s.accountId === e.accountId) continue;
      const dias = diasEntre(s.date, e.date);
      if (dias > 2) continue;
      brutos.push({ saida: s, entrada: e, dias });
    }
  }
  brutos.sort(
    (a, b) =>
      a.dias - b.dias ||
      a.saida.date.localeCompare(b.saida.date) ||
      a.saida.id.localeCompare(b.saida.id) ||
      a.entrada.id.localeCompare(b.entrada.id)
  );
  const pares: ParBruto[] = [];
  const usadas = new Set<string>();
  for (const p of brutos) {
    if (usadas.has(p.saida.id) || usadas.has(p.entrada.id)) continue;
    usadas.add(p.saida.id);
    usadas.add(p.entrada.id);
    pares.push(p);
  }
  return pares;
}

function faturaParaDespesa(
  despesa: LancamentoReparo,
  faturas: FaturaReparo[]
): { fatura: FaturaReparo; confianca: "exata" | "provavel" } | { duplicado: FaturaReparo } | null {
  const naJanela = faturas.filter(
    (f) => despesa.date >= f.fechamento && despesa.date <= somarDias(f.vencimento, 10)
  );
  // Exata: valor igual ao restante (ainda ha o que pagar).
  const exata = naJanela.find((f) => f.restanteCents > 0 && f.restanteCents === despesa.amountCents);
  if (exata) return { fatura: exata, confianca: "exata" };
  // Duplicado: fatura ja paga (restante 0 com pagamento registrado) e
  // despesa de mesmo valor do total na janela.
  const dup = naJanela.find(
    (f) => f.restanteCents === 0 && f.pagoCents > 0 && f.totalCents === despesa.amountCents
  );
  if (dup) return { duplicado: dup };
  // Provavel: perto do restante. Exige pista na descricao (fatura/
  // cartao) ou valor quase exato (>= 98%): sem isso, uma despesa
  // grande legitima (aluguel de 95% do restante) vira falso positivo.
  // E se outra despesa ja casa EXATAMENTE com esta fatura, ela e' o
  // pagamento - provaveis concorrentes somem (ver detectarCandidatos).
  const falaDeFatura = /fatura|cart[aã]o/i.test(despesa.description);
  const provaveis = naJanela
    .filter(
      (f) =>
        f.restanteCents > despesa.amountCents &&
        despesa.amountCents * 5 >= f.restanteCents * 4 &&
        (falaDeFatura || despesa.amountCents * 50 >= f.restanteCents * 49)
    )
    .sort((a, b) => a.restanteCents - b.restanteCents);
  if (provaveis.length > 0) return { fatura: provaveis[0], confianca: "provavel" };
  return null;
}

export function detectarCandidatosReparo(
  lancamentos: LancamentoReparo[],
  contas: ContaReparo[],
  faturas: FaturaReparo[],
  recusados: Set<string>
): ResultadoDeteccao {
  const tipoConta = new Map(contas.map((c) => [c.id, c.type]));
  const revisaoManual: RevisaoManual[] = [];
  const livres: LancamentoReparo[] = [];

  for (const l of lancamentos) {
    const bloqueio = bloqueioManual(l);
    if (bloqueio) {
      // So vira revisao manual se ele de fato parece par/fatura - nao
      // enche a tela com todo lancamento dividido da casa.
      revisaoManual.push({ lancamentoId: l.id, motivo: bloqueio });
      continue;
    }
    if (elegivel(l)) livres.push(l);
  }

  const despesas = livres.filter((l) => l.type === "expense");
  const receitas = livres.filter((l) => l.type === "income");
  const pares = parearTransferencias(despesas, receitas);
  const saidaComPar = new Map(pares.map((p) => [p.saida.id, p]));

  const candidatos: CandidatoReparo[] = [];

  // Primeira passada das faturas: se uma despesa casa EXATAMENTE com
  // uma fatura, ela e' o pagamento dela - provaveis concorrentes para
  // a mesma fatura nao sao sugeridos.
  const achados = new Map<string, ReturnType<typeof faturaParaDespesa>>();
  const faturasComExata = new Set<string>();
  for (const despesa of despesas) {
    if (tipoConta.get(despesa.accountId) === "CARTAO") continue;
    const achado = faturaParaDespesa(despesa, faturas);
    achados.set(despesa.id, achado);
    if (achado && "fatura" in achado && achado.confianca === "exata") {
      faturasComExata.add(`${achado.fatura.accountId}:${achado.fatura.mesFatura}`);
    }
  }

  for (const despesa of despesas) {
    const ehCartao = tipoConta.get(despesa.accountId) === "CARTAO";
    const par = saidaComPar.get(despesa.id);
    let achadoFatura = ehCartao ? null : achados.get(despesa.id) ?? null;
    if (
      achadoFatura && "fatura" in achadoFatura && achadoFatura.confianca === "provavel" &&
      faturasComExata.has(`${achadoFatura.fatura.accountId}:${achadoFatura.fatura.mesFatura}`)
    ) {
      achadoFatura = null;
    }

    if (par && achadoFatura && "fatura" in achadoFatura) {
      // Ambiguo: fecha par de transferencia e tambem casa com fatura.
      const chave = chaveTransferencia(par.saida.id, par.entrada.id);
      if (!recusados.has(chave) && !recusados.has(chaveFatura(despesa.id, achadoFatura.fatura.accountId, achadoFatura.fatura.mesFatura))) {
        candidatos.push({
          chave,
          tipo: "ambiguo",
          saidaId: par.saida.id,
          entradaId: par.entrada.id,
          fatura: { ...achadoFatura.fatura, cartaoId: achadoFatura.fatura.accountId, confianca: achadoFatura.confianca },
          valorCents: despesa.amountCents,
          diasDiferenca: par.dias,
          motivo:
            "fecha par com uma receita em outra conta e também casa com uma fatura — você escolhe o que é",
        });
      }
      continue;
    }

    if (par) {
      const chave = chaveTransferencia(par.saida.id, par.entrada.id);
      if (!recusados.has(chave)) {
        candidatos.push({
          chave,
          tipo: "transferencia",
          saidaId: par.saida.id,
          entradaId: par.entrada.id,
          fatura: null,
          valorCents: despesa.amountCents,
          diasDiferenca: par.dias,
          motivo:
            par.dias === 0
              ? "mesmo valor, contas diferentes, mesmo dia — parece transferência"
              : `mesmo valor, contas diferentes, ${par.dias} dia(s) de diferença — parece transferência`,
        });
      }
      continue;
    }

    if (achadoFatura && "duplicado" in achadoFatura) {
      const f = achadoFatura.duplicado;
      const chave = chaveDuplicado(despesa.id, f.accountId, f.mesFatura);
      if (!recusados.has(chave)) {
        candidatos.push({
          chave,
          tipo: "duplicado",
          saidaId: despesa.id,
          entradaId: null,
          fatura: { ...f, cartaoId: f.accountId, confianca: "exata" },
          valorCents: despesa.amountCents,
          diasDiferenca: null,
          motivo:
            "esta fatura já consta paga por um pagamento registrado — esta despesa parece o mesmo pagamento importado",
        });
      }
      continue;
    }

    if (achadoFatura && "fatura" in achadoFatura) {
      const f = achadoFatura.fatura;
      const chave = chaveFatura(despesa.id, f.accountId, f.mesFatura);
      if (!recusados.has(chave)) {
        candidatos.push({
          chave,
          tipo: "fatura",
          saidaId: despesa.id,
          entradaId: null,
          fatura: { ...f, cartaoId: f.accountId, confianca: achadoFatura.confianca },
          valorCents: despesa.amountCents,
          diasDiferenca: null,
          motivo:
            achadoFatura.confianca === "exata"
              ? "valor igual ao que falta pagar nesta fatura — parece pagamento de fatura"
              : "valor perto do que falta pagar nesta fatura — pode ser o pagamento dela",
        });
      }
    }
  }

  candidatos.sort(
    (a, b) => a.saidaId.localeCompare(b.saidaId) || a.chave.localeCompare(b.chave)
  );
  // Ordena pela data da saida (a tela mostra em ordem cronologica).
  const dataSaida = new Map(lancamentos.map((l) => [l.id, l.date]));
  candidatos.sort(
    (a, b) =>
      (dataSaida.get(a.saidaId) ?? "").localeCompare(dataSaida.get(b.saidaId) ?? "") ||
      b.valorCents - a.valorCents
  );

  // Revisao manual so para quem de fato casaria com algo: filtra os
  // bloqueados que nao tem par nem fatura compativel.
  const bloqueados = lancamentos.filter((l) => bloqueioManual(l));
  const revisaoFiltrada = revisaoManual.filter((r) => {
    const l = bloqueados.find((b) => b.id === r.lancamentoId);
    if (!l) return false;
    if (l.type === "expense") {
      const temPar = receitas.some(
        (e) => e.amountCents === l.amountCents && e.accountId !== l.accountId && diasEntre(l.date, e.date) <= 2
      );
      const temFatura =
        tipoConta.get(l.accountId) !== "CARTAO" && faturaParaDespesa(l, faturas) !== null;
      return temPar || temFatura;
    }
    return despesas.some(
      (s) => s.amountCents === l.amountCents && s.accountId !== l.accountId && diasEntre(s.date, l.date) <= 2
    );
  });

  return { candidatos, revisaoManual: revisaoFiltrada };
}

// ---------- Simulacao antes/depois por mes ----------

export type ResumoMesReparo = {
  mes: string; // 'YYYY-MM'
  entrouAntesCents: number;
  saiuAntesCents: number;
  entrouDepoisCents: number;
  saiuDepoisCents: number;
};

// Entrada/saida do mes pelas mesmas regras do painel (soma de
// income/expense por mes da data). A selecao e' o conjunto de chaves
// confirmadas; duplicado confirmado sai da despesa (exclusao).
export function simularReparo(
  lancamentos: LancamentoReparo[],
  candidatos: CandidatoReparo[],
  selecao: Set<string>
): ResumoMesReparo[] {
  const porMes = new Map<string, ResumoMesReparo>();
  const mesDe = (data: string) => data.slice(0, 7);
  const garante = (mes: string) => {
    const atual = porMes.get(mes) ?? {
      mes,
      entrouAntesCents: 0,
      saiuAntesCents: 0,
      entrouDepoisCents: 0,
      saiuDepoisCents: 0,
    };
    porMes.set(mes, atual);
    return atual;
  };

  for (const l of lancamentos) {
    if (l.type !== "income" && l.type !== "expense") continue;
    const r = garante(mesDe(l.date));
    if (l.type === "income") {
      r.entrouAntesCents += l.amountCents;
      r.entrouDepoisCents += l.amountCents;
    } else {
      r.saiuAntesCents += l.amountCents;
      r.saiuDepoisCents += l.amountCents;
    }
  }

  const porId = new Map(lancamentos.map((l) => [l.id, l]));
  for (const c of candidatos) {
    if (!selecao.has(c.chave)) continue;
    const saida = porId.get(c.saidaId);
    if (saida) garante(mesDe(saida.date)).saiuDepoisCents -= c.valorCents;
    if ((c.tipo === "transferencia" || c.tipo === "ambiguo") && c.entradaId) {
      const entrada = porId.get(c.entradaId);
      if (entrada) garante(mesDe(entrada.date)).entrouDepoisCents -= c.valorCents;
    }
  }

  return [...porMes.values()]
    .filter((r) => r.entrouAntesCents !== r.entrouDepoisCents || r.saiuAntesCents !== r.saiuDepoisCents)
    .sort((a, b) => a.mes.localeCompare(b.mes));
}
