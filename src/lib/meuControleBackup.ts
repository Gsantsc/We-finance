// Conversao do backup JSON do Meu Controle Financeiro para o formato
// interno de restauracao do WeFinance (we-finance/v1). A conversao e'
// pura e deterministica: restaurar o mesmo arquivo duas vezes nao
// duplica (ids mc-* estaveis + remapeamento da restauracao).
// A chave Pix do backup NUNCA e' lida nem copiada.

import {
  antesDoInicioControle,
  clampMesD0,
  ehCategoriaReceita,
  mesD0Valido,
  painelFatiaPorNome,
} from "./inicioControle";
import { faturaAtual, faturaDoLancamento } from "./cartao";
import { iconeCategoria, nomeCategoriaPt } from "./categorias";

type Obj = Record<string, any>;

const obj = (v: unknown): Obj => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const lista = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter((x) => typeof x === "object" && x !== null) : []);
const texto = (v: unknown, padrao = "") => (typeof v === "string" && v.trim() ? v.trim() : padrao);
const cents = (v: unknown) => Math.round((Number(v) || 0) * 100);
const dataOk = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const mesOk = (v: unknown) => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
const addMes = (mes: string, n: number) => {
  const [a, m] = mes.split("-").map(Number);
  const t = a * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};
const slug = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "outros";

export function ehBackupMeuControle(bruto: unknown): boolean {
  const b = obj(bruto);
  const db = obj(b.db);
  return (
    b.app === "meu-controle-financeiro" ||
    (Array.isArray(db.contas) && Array.isArray(db.lanc)) ||
    (Array.isArray(b.contas) && Array.isArray(b.lanc))
  );
}

export function converterBackupMeuControle(bruto: unknown): Obj {
  const b = obj(bruto);
  const db = Object.keys(obj(b.db)).length ? obj(b.db) : b;
  const exportadoEm = texto(b.exportedAt || b.exportadoEm, new Date().toISOString());
  // exportedAt e' UTC; "hoje" da origem e' America/Sao_Paulo (UTC-3).
  const hoje = new Date(new Date(exportadoEm).getTime() - 3 * 3600_000).toISOString().slice(0, 10);
  // Trava D0 da origem: lancamento de mes anterior ao inicio de uso nao
  // move saldo nem entra em pendente/resultado - nao carregar.
  const inicioUso = mesD0Valido(db.inicio) ? String(db.inicio) : null;
  const contasOrigem = lista(db.contas);
  const lancOrigem = lista(db.lanc);
  const recOrigem = lista(db.rec);
  const metasOrigem = lista(db.metas);
  const pagOrigem = lista(db.pag);
  const entidadeId = "mc-entidade-pessoal";

  const contaPorId = new Map(contasOrigem.map((c) => [String(c.id), c]));
  const contaId = (id: unknown) => `mc-conta-${String(id)}`;
  // Categoria em ingles (backup em outro idioma) mescla na equivalente
  // em portugues: Health e Saude viram uma categoria so, sem duplicar.
  const catId = (nome: string) => `mc-cat-${slug(nomeCategoriaPt(nome))}`;

  const nomesCategorias = new Set<string>();
  for (const c of Array.isArray(db.cats) ? db.cats : []) if (typeof c === "string" && c.trim()) nomesCategorias.add(nomeCategoriaPt(c.trim()));
  for (const l of [...lancOrigem, ...recOrigem]) if (texto(l.cat)) nomesCategorias.add(nomeCategoriaPt(texto(l.cat)));
  for (const nome of Object.keys(obj(db.orc))) nomesCategorias.add(nomeCategoriaPt(nome));
  const categorias = [...nomesCategorias].sort().map((nome) => ({
    id: catId(nome),
    name: nome,
    icon: iconeCategoria(nome),
    // Salario/vale e' receita por definicao, mesmo se so existe como
    // fixa futura (ocorrencia excluida) ou veio com valor negativo.
    is_income:
      ehCategoriaReceita(nome) ||
      lancOrigem.some((l) => nomeCategoriaPt(texto(l.cat)) === nome && l.tipo === "R") ||
      recOrigem.some((r) => nomeCategoriaPt(texto(r.cat)) === nome && r.tipo === "R"),
    household_id: null,
    // Sem a fatia, o salario importado caia em "outras entradas" e a
    // linha Salario do painel ficava zerada/negativa na leitura.
    painel_fatia: painelFatiaPorNome(nome),
  }));

  const contas = contasOrigem.map((c) => ({
    id: contaId(c.id),
    household_id: null,
    entity_id: entidadeId,
    name: texto(c.nome, "Conta"),
    // Tipos (regra Cleyton): cartao = credito, CDI/cofrinho = investimento,
    // todo o resto = conta corrente.
    type: c.tipo === "Cartão" ? "CARTAO" : c.tipo === "Investimento" || Number(c.cdiPct) > 0 ? "INVESTIMENTO" : "CORRENTE",
    institution: null,
    // saldoInicial e' o saldo NA data de corte (D0): o presente nasce
    // dele + movimentos >= D0. Pre-D0 nao entra de novo (ver lanc/pag).
    balance: String(cents(c.saldoInicial)),
    initial_balance_cents: String(cents(c.saldoInicial)),
    currency: "BRL",
    is_manual: true,
    archived: false,
    card_limit_cents: c.tipo === "Cartão" && Number(c.limite) > 0 ? String(cents(c.limite)) : null,
    closing_day: c.tipo === "Cartão" && Number(c.fech) >= 1 ? Math.min(31, Number(c.fech)) : null,
    due_day: c.tipo === "Cartão" && Number(c.venc) >= 1 ? Math.min(31, Number(c.venc)) : null,
  }));

  const contasAPagar = recOrigem.map((r) => {
    const fimRec = mesOk(r.fim) ? r.fim : mesOk(r.inicio) && Number(r.parcelas) > 0 ? addMes(r.inicio, Number(r.parcelas) - 1) : null;
    // Tipo define o sinal: R (ou categoria de receita sem tipo) e'
    // receita positiva, mesmo com valor negativo na origem.
    const ehReceita = r.tipo === "R" || (r.tipo !== "D" && ehCategoriaReceita(texto(r.cat)));
    return {
    id: `mc-fixa-${String(r.id)}`,
    household_id: null,
    entity_id: entidadeId,
    name: texto(r.desc, "Conta fixa"),
    amount: String(Math.abs(cents(r.valor))),
    due_day: Math.min(31, Math.max(1, Number(r.dia) || 1)),
    recurring: true,
    category_id: texto(r.cat) ? catId(texto(r.cat)) : null,
    account_id: contaPorId.has(String(r.conta)) ? contaId(r.conta) : null,
    inicio: mesOk(r.inicio) ? r.inicio : null,
    // Parcelas do modelo tem fim: sem isto o clone gera IPTU (10x) para sempre.
    fim: fimRec,
    // Fixa que ja encerrou antes do D0 e' passado: nao gera, nao
    // aparece vencida, nao suja pendente/fatura do presente.
    ativa: !(fimRec && antesDoInicioControle(fimRec, inicioUso)),
    tipo: ehReceita ? "receita" : "despesa",
    consumir_limite: r.consumirLimite !== false,
    // Clone so gera ocorrencia a partir da trava D0 (nunca retroativo).
    gerar_a_partir_de: clampMesD0(mesOk(r.inicio) ? r.inicio : null, inicioUso),
    };
  });

  const metas = metasOrigem.map((m) => ({
    id: `mc-meta-${String(m.id)}`,
    household_id: null,
    entity_id: entidadeId,
    name: texto(m.nome, "Meta"),
    target_amount: String(Math.abs(cents(m.alvo))),
    current_amount: String(cents(m.atual)),
    monthly_amount: Number(m.aporte) ? String(cents(m.aporte)) : null,
    target_date: mesOk(m.prazo) ? `${m.prazo}-01` : dataOk(m.prazo) ? m.prazo : null,
  }));
  const aportesDeMetas = metasOrigem
    .filter((m) => cents(m.atual) !== 0)
    .map((m) => ({
      id: `mc-aporte-${String(m.id)}`,
      goal_id: `mc-meta-${String(m.id)}`,
      household_id: null,
      amount_cents: String(cents(m.atual)),
      date: hoje,
      note: "Valor atual importado do Meu Controle Financeiro",
    }));

  const transacoes: Obj[] = [];
  const removerTransacoesMc: string[] = [];
  const divisoesDeGastos: Obj[] = [];
  const transferenciasProgramadas: Obj[] = [];

  const baseTx = (l: Obj, id: string) => ({
    id,
    category_id: texto(l.cat) ? catId(texto(l.cat)) : null,
    description: texto(l.desc, "Lançamento"),
    amount_cents: String(Math.abs(cents(l.valor))),
    date: dataOk(l.compraData) && contaPorId.get(String(l.conta))?.tipo !== "Cartão" ? l.compraData : l.data,
    source: l.rec ? "recurring" : "manual",
    is_manual: true,
    notes: [
      l.compraData && l.compraData !== l.data ? `Compra em ${l.compraData}` : "",
      Array.isArray(l.tags) && l.tags.length ? `Tags: ${l.tags.join(", ")}` : "",
    ].filter(Boolean).join(" · ") || null,
    bill_id: l.rec ? `mc-fixa-${String(l.rec)}` : null,
    // Competencia da ocorrencia: fixa antecipada (Meli+ de dez em 28/11)
    // nao pode ser gerada de novo em dezembro.
    occurrence_month: l.rec ? (mesOk(String(l.ref ?? "").split("|")[1]) ? String(l.ref).split("|")[1] : String(l.data).slice(0, 7)) : null,
    fingerprint: id,
    consumir_limite: l.consumirLimite !== false,
  });

  // Originais para vincular estornos (mesma conta, valor compativel).
  const despesas = lancOrigem.filter((l) => l.tipo === "D" && !l.fatK);
  const usadoEstorno = new Map<string, number>();

  for (const l of lancOrigem) {
    const marcarRemocao = () => {
      const base = `mc-lanc-${String(l.id)}`;
      removerTransacoesMc.push(base, `${base}-saida`, `${base}-entrada`, `${base}-original`);
    };
    if (!dataOk(l.data) || !contaPorId.has(String(l.conta)) || cents(l.valor) === 0) { marcarRemocao(); continue; }
    if (antesDoInicioControle(l.data, inicioUso)) { marcarRemocao(); continue; } // antes da trava D0: passado nao suja saldo/resultado/pendente/fatura
    if (l.fatK) { marcarRemocao(); continue; } // pagamento de fatura entra por db.pag
    // Regra do Cleyton: nao levar lancamento futuro (principalmente fixa),
    // senao duplica com a geracao do clone. So parcela de cartao ja assumida
    // (grupo de parcelamento) entra futura; fixa futura nasce do modelo.
    // Excecao: item da FATURA ABERTA com data futura (fixa do dia 23/5/10
    // que cai na fatura que fecha no mes seguinte). A geracao do clone so
    // materializa o mes corrente na abertura e a reconciliacao apagava a
    // ocorrencia futura ja gerada - a fatura aberta zerava (Uniclass so
    // tinha a fixa de janeiro; CredCard, 443,99 de 449,89). Preservar o
    // item importado nao duplica: o unique (bill_id, mes) barra a geracao
    // e a reconciliacao apaga a gerada duplicada. Alem da fatura aberta
    // (fatura futura), segue removendo.
    if (l.data > hoje) {
      const contaFut = contaPorId.get(String(l.conta))!;
      const parcelaCartao = contaFut.tipo === "Cartão" && l.tipo === "D" && !l.rec && (l.grp || /\(\d+\s*\/\s*\d+\)\s*$/.test(texto(l.desc)));
      const cfgCartao =
        contaFut.tipo === "Cartão" && Number(contaFut.fech) >= 1 && Number(contaFut.venc) >= 1
          ? { limiteCents: null, diaFechamento: Number(contaFut.fech), diaVencimento: Number(contaFut.venc) }
          : null;
      const itemFaturaAberta =
        cfgCartao !== null &&
        (l.tipo === "D" || (l.tipo === "R" && (l.estorno || l.cat === "Estorno"))) &&
        faturaDoLancamento(l.data, cfgCartao).mesFatura === faturaAtual(hoje, cfgCartao).mesFatura;
      if (!parcelaCartao && !itemFaturaAberta) { marcarRemocao(); continue; }
    }
    const conta = contaPorId.get(String(l.conta))!;
    const ehCartao = conta.tipo === "Cartão";
    const id = `mc-lanc-${String(l.id)}`;
    // Tipo define o sinal (magnitude em baseTx): R e' receita positiva
    // mesmo com valor negativo; sem tipo, categoria de receita
    // (Salario/vale/renda) tambem e' receita, nunca despesa negativa.
    const tipoEfetivo =
      l.tipo === "R" || l.tipo === "D" || l.tipo === "T"
        ? l.tipo
        : ehCategoriaReceita(texto(l.cat))
          ? "R"
          : "D";

    if (tipoEfetivo === "T") {
      if (!contaPorId.has(String(l.dest))) { marcarRemocao(); continue; }
      if (l.data > hoje) {
        transferenciasProgramadas.push({
          id: `mc-prog-${String(l.id)}`,
          household_id: null,
          from_account_id: contaId(l.conta),
          to_account_id: contaId(l.dest),
          amount_cents: String(Math.abs(cents(l.valor))),
          description: texto(l.desc, "Transferência"),
          scheduled_date: l.data,
          status: "pendente",
        });
        continue;
      }
      const grupo = `mc-transfer-${String(l.id)}`;
      transacoes.push({
        ...baseTx(l, `${id}-saida`), account_id: contaId(l.conta), type: "transfer",
        source: "transfer", transfer_group_id: grupo, transfer_direction: "saida", bill_id: null,
      });
      transacoes.push({
        ...baseTx(l, `${id}-entrada`), account_id: contaId(l.dest), type: "transfer",
        source: "transfer", transfer_group_id: grupo, transfer_direction: "entrada", bill_id: null,
      });
      continue;
    }

    const ehEstorno = tipoEfetivo === "R" && (l.estorno || l.cat === "Estorno");
    if (ehEstorno) {
      const candidatos = despesas
        .filter((d) => String(d.conta) === String(l.conta) && d.data <= l.data && Math.abs(cents(d.valor)) >= Math.abs(cents(l.valor)))
        .sort((a, b2) => Math.abs(cents(a.valor)) - Math.abs(cents(l.valor)) - (Math.abs(cents(b2.valor)) - Math.abs(cents(l.valor))) || String(b2.data).localeCompare(String(a.data)));
      let original = candidatos.find((d) => (usadoEstorno.get(String(d.id)) ?? 0) + Math.abs(cents(l.valor)) <= Math.abs(cents(d.valor)));
      if (!original) {
        // Sem compra correspondente no backup: cria a compra espelho para
        // o estorno abater a fatura certa sem virar receita.
        const espelhoId = `${id}-original`;
        transacoes.push({
          ...baseTx(l, espelhoId), account_id: contaId(l.conta), type: "expense",
          description: texto(l.desc, "Compra estornada"), paid_at: ehCartao ? null : l.data,
          due_date: ehCartao ? null : l.data, bill_id: null,
          notes: "Compra original não estava no backup; criada para vincular o estorno.",
        });
        original = { id: espelhoId.replace("mc-lanc-", "") };
        transacoes.push({
          ...baseTx(l, id), account_id: contaId(l.conta), type: "estorno",
          estorno_of_id: espelhoId, bill_id: null,
          paid_at: l.pago ? (dataOk(l.payData) ? l.payData : l.data) : null,
        });
      } else {
        usadoEstorno.set(String(original.id), (usadoEstorno.get(String(original.id)) ?? 0) + Math.abs(cents(l.valor)));
        transacoes.push({
          ...baseTx(l, id), account_id: contaId(l.conta), type: "estorno",
          estorno_of_id: `mc-lanc-${String(original.id)}`, bill_id: null,
          paid_at: l.pago ? (dataOk(l.payData) ? l.payData : l.data) : null,
        });
      }
      continue;
    }

    const parcela = /\((\d+)\s*\/\s*(\d+)\)\s*$/.exec(texto(l.desc));
    const tipo = l.ignorarNoDashboard ? "ajuste" : tipoEfetivo === "R" ? "income" : "expense";
    transacoes.push({
      ...baseTx(l, id),
      account_id: contaId(l.conta),
      type: tipo,
      // Item de cartao pago na origem = fatura quitada: paid_at marca isso
      // (fatura antiga nao vira vencida). Nao pago segue null (fatura paga).
      paid_at: l.pago ? (dataOk(l.payData) ? l.payData : l.data) : null,
      due_date: !l.pago && !ehCartao ? l.data : null,
      transfer_direction: tipo === "ajuste" ? (tipoEfetivo === "R" ? "entrada" : "saida") : null,
      installment_group_id: l.grp ? `mc-parcelas-${String(l.grp)}` : null,
      installment_number: parcela ? Number(parcela[1]) : null,
      installment_total: parcela ? Number(parcela[2]) : null,
    });

    if (l.div && texto(l.div.nome)) {
      const parte = l.div.fixo != null
        ? Math.min(Math.abs(cents(l.valor)), Math.abs(cents(l.div.fixo)))
        : Math.round(Math.abs(cents(l.valor)) * (Number(l.div.pct) || 50) / 100);
      divisoesDeGastos.push({
        id: `mc-div-${String(l.id)}`,
        household_id: null,
        transaction_id: id,
        person_name: texto(l.div.nome),
        share_cents: String(parte),
        status: l.div.acertado ? "acertado" : "pendente",
        settled_at: l.div.acertado ? l.data : null,
        month: String(l.data).slice(0, 7),
      });
    }
  }

  const pagamentosDeFatura: Obj[] = [];
  for (const p of pagOrigem) {
    // Pagamento pre-D0 ja esta refletido no saldoInicial da data de
    // corte e nos itens pagos da fatura: carregar de novo debitava a
    // conta e abatia a fatura duas vezes. Futuro idem (ainda nao saiu).
    if (dataOk(p.data) && (antesDoInicioControle(p.data, inicioUso) || p.data > hoje)) {
      const grupoRemover = `mc-pagfat-${String(p.id)}`;
      removerTransacoesMc.push(`${grupoRemover}-saida`, `${grupoRemover}-entrada`);
      continue;
    }
    if (!dataOk(p.data) || !contaPorId.has(String(p.cid)) || !contaPorId.has(String(p.conta)) || cents(p.valor) === 0) continue;
    const cartao = contaPorId.get(String(p.cid))!;
    const grupo = `mc-pagfat-${String(p.id)}`;
    const desc = `Pagamento da fatura ${texto(cartao.nome, "cartão")}`;
    const comum = {
      category_id: null, description: desc, type: "transfer",
      amount_cents: String(Math.abs(cents(p.valor))), date: p.data,
      source: "transfer", is_manual: true, transfer_group_id: grupo, fingerprint: grupo,
    };
    transacoes.push({ ...comum, id: `${grupo}-saida`, account_id: contaId(p.conta), transfer_direction: "saida" });
    transacoes.push({ ...comum, id: `${grupo}-entrada`, account_id: contaId(p.cid), transfer_direction: "entrada" });
    if (!p.parcial) continue;
    pagamentosDeFatura.push({
      id: `mc-pagamento-${String(p.id)}`,
      household_id: null,
      account_id: contaId(p.cid),
      from_account_id: contaId(p.conta),
      transfer_group_id: grupo,
      // Meu Controle: k = mes do fechamento. WeFinance: mes do vencimento.
      fatura_month: mesOk(p.k) ? (Number(cartao.venc) > Number(cartao.fech) ? p.k : addMes(p.k, 1)) : String(p.data).slice(0, 7),
      amount_cents: String(Math.abs(cents(p.valor))),
      date: p.data,
    });
  }

  // Cofrinho: rendimento acumulado vira ajuste exato; config nasce na
  // data da exportacao para nao render retroativo nem duplicar.
  const cofrinhoConfig: Obj[] = [];
  const cofrinhoLotes: Obj[] = [];
  const cofrinhoCreditos: Obj[] = [];
  for (const c of contasOrigem) {
    if (c.tipo !== "Investimento" || !(Number(c.cdiPct) > 0)) continue;
    // Guardado = saldoInicial (na data de corte) + movimentos >= D0.
    // Pre-D0 ja esta no saldoInicial; somar de novo duplicava o cofre.
    // Magnitude pelo tipo: receita entra +, despesa sai -, venha o
    // valor com o sinal que vier.
    const guardado = cents(c.saldoInicial) + lancOrigem.reduce((s, l) => {
      if (!dataOk(l.data) || l.data > hoje || antesDoInicioControle(l.data, inicioUso)) return s;
      const magnitude = Math.abs(cents(l.valor));
      if (l.tipo === "T") return s + (String(l.dest) === String(c.id) ? magnitude : 0) - (String(l.conta) === String(c.id) ? magnitude : 0);
      if (String(l.conta) === String(c.id) && l.pago && !l.fatK) return s + (l.tipo === "R" ? magnitude : -magnitude);
      return s;
    }, 0);
    const rendimento = cents(c.cdiAcum);
    cofrinhoConfig.push({
      id: `mc-cofrinho-${String(c.id)}`, household_id: null, account_id: contaId(c.id),
      pct_cdi: String(Number(c.cdiPct)), ativo: true, inicio: hoje,
      saldo_inicial_cents: String(guardado),
    });
    cofrinhoLotes.push({
      id: `mc-lote-${String(c.id)}`, household_id: null, account_id: contaId(c.id),
      chave: "inicial", valor_cents: String(Math.max(0, guardado)),
      data_aporte: dataOk(c.cdiLoteInicial) ? c.cdiLoteInicial : hoje,
    });
    if (rendimento !== 0) {
      const txId = `mc-rendimento-${String(c.id)}`;
      transacoes.push({
        id: txId, account_id: contaId(c.id), category_id: null,
        description: "Rendimento do cofrinho (importado)", type: "ajuste",
        amount_cents: String(Math.abs(rendimento)), date: hoje, paid_at: hoje,
        source: "cofrinho", is_manual: false,
        transfer_direction: rendimento >= 0 ? "entrada" : "saida",
      });
      cofrinhoCreditos.push({
        id: `mc-credito-${String(c.id)}`, household_id: null, account_id: contaId(c.id),
        lote_chave: "inicial", data_credito: hoje,
        base_cents: String(Math.max(0, guardado)), valor_cents: String(Math.abs(rendimento)),
        taxa_dia: Number(c.cdiTaxa) > 0 ? String(Number(c.cdiTaxa) / 100) : "0.000001",
        pct_cdi: String(Number(c.cdiPct)), status: "oficial", transaction_id: txId,
      });
    }
  }

  const orcamentos = Object.entries(obj(db.orc))
    .filter(([, v]) => cents(v) > 0)
    .map(([nome, v]) => ({
      id: `mc-orc-${slug(nome)}-${hoje.slice(0, 7)}`,
      household_id: null, entity_id: entidadeId, category_id: catId(nome),
      month: Number(hoje.slice(5, 7)), year: Number(hoje.slice(0, 4)),
      amount: String(cents(v)), alert_threshold_pct: 80, alert_enabled: true,
    }));

  return {
    formato: "we-finance/v1",
    exportadoEm,
    // D0 da origem: a casa de destino grava em households.inicio_controle
    // e todas as leituras (saldo/resultado/pendente/fatura) cortam nele.
    inicioControle: inicioUso,
    casa: { id: "meu-controle-financeiro", name: "Meu Controle Financeiro" },
    membros: [],
    categorias,
    entidades: [{ id: entidadeId, household_id: null, name: "Pessoal", type: "PESSOAL", archived: false }],
    contas,
    contasAPagar,
    metas,
    transacoes,
    aportesDeMetas,
    orcamentos,
    divisoesDeGastos,
    transferenciasProgramadas,
    pagamentosDeFatura,
    cofrinhoConfig,
    cofrinhoLotes,
    cofrinhoCreditos,
    removerTransacoesMc,
  };
}
