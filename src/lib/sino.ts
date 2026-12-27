// Regra do sininho (somente leitura/agrupamento): SO o que ja venceu ou
// vence nos proximos 7 dias, de verdade - conta nao paga e fatura com
// valor restante, numa secao "A pagar"; receita fixa/salario a receber na
// mesma janela, em secao SEPARADA "A receber" (nunca como conta a pagar).
// Nada de novidade/aviso generico aqui dentro.

export type ContaAlerta = {
  id: string;
  name: string;
  amount: number;
  pagoEsteMes: boolean;
  vencido: boolean;
  diasAteVencer: number | null;
  entity?: { name: string } | null;
  tipo?: string | null;
  /** Conta onde a fixa cai; CARTAO nunca alerta item solto (vai na fatura). */
  conta?: { type?: string | null } | null;
  /** BUG-03: item e' parcela (transacao), nao fixa (bill): o pagar rapido
   *  marca pelo endpoint de lancamentos, nao pelo de recorrencias. */
  parcela?: boolean;
  /** Molde sem origem: onde a geracao cai (fallback da API). */
  contaFallback?: { type?: string | null } | null;
  // Vigencia (quando a API manda): fixa futura/pre-D0, pausada ou
  // encerrada nunca alerta como vencida.
  ativa?: boolean;
  estado?: string;
  inicio?: string | null;
  fim?: string | null;
  gerarAPartirDe?: string | null;
};

export type FaturaAlerta = {
  accountId: string;
  cartao: string;
  mesFatura: string;
  valor: number;
  vencimento: string;
  vencida: boolean;
  diasAteVencer: number;
};

export type ItemSino =
  | { tipo: "conta"; conta: ContaAlerta; dias: number; valor: number }
  | { tipo: "fatura"; fatura: FaturaAlerta; dias: number; valor: number };

export type GrupoSino = {
  chave: "vencidos" | "hoje" | "proximos7";
  titulo: string;
  itens: ItemSino[];
  total: number;
};

export const JANELA_SINO_DIAS = 7;

/** Conta entra no sino: nao paga E (vencida OU vence em 0..7 dias). */
export function contaEhAlerta(b: ContaAlerta, mesAtualArg?: unknown): boolean {
  if (b.tipo === "receita") return false;
  // Regra: fixa atrelada a cartao nao e' conta a pagar solta; todo
  // lancamento de cartao entra na fatura, e o sino alerta a fatura.
  if ((b.conta ?? b.contaFallback)?.type === "CARTAO") return false;
  if (b.pagoEsteMes) return false;
  if (b.ativa === false || b.estado === "pausada" || b.estado === "encerrada") return false;
  const agora = new Date();
  // unknown: a funcao tambem e' usada direto no .filter (indice numerico).
  const mesAtual =
    typeof mesAtualArg === "string"
      ? mesAtualArg
      : `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, "0")}`;
  if (mesAtual) {
    if (b.inicio && b.inicio > mesAtual) return false;
    if (b.gerarAPartirDe && b.gerarAPartirDe > mesAtual) return false;
    if (b.fim && b.fim < mesAtual) return false;
  }
  if (b.vencido) return true;
  return (
    b.diasAteVencer !== null &&
    b.diasAteVencer >= 0 &&
    b.diasAteVencer <= JANELA_SINO_DIAS
  );
}

/**
 * Faturas alertaveis a partir de /api/cartoes: configurado, restante > 0 e
 * vencimento vencido ou em ate 7 dias. `hojeISO` (aaaa-mm-dd) injetavel
 * para teste; comparacao em UTC ao meio-dia para nao virar o dia no fuso.
 */
export function faturasAlerta(
  cartoes: Array<{
    id: string;
    name: string;
    configurado?: boolean;
    faturas?: Array<{
      restante: number;
      /** Restante sem legado importado futuro/pre-D0 (limpeza via restore). */
      restanteReal?: number;
      status?: string;
      vencimento: string;
      mesFatura: string;
    }>;
  }>,
  hojeISO: string,
): FaturaAlerta[] {
  const hoje = new Date(`${hojeISO}T12:00:00Z`).getTime();
  const lista: FaturaAlerta[] = [];
  for (const c of cartoes ?? []) {
    if (!c.configurado) continue;
    for (const f of c.faturas ?? []) {
      // Legado importado nao alerta como vencida: vale o restante real.
      const restanteReal = f.restanteReal ?? f.restante;
      if (!(restanteReal > 0)) continue;
      // Sino so fatura fechada/vencendo: aberta/futura ainda comprando
      // nao alerta (sem status no payload, vale a janela de dias).
      if (f.status && !["fechada", "vencida", "parcial"].includes(f.status)) continue;
      const dias = Math.round(
        (new Date(`${f.vencimento}T12:00:00Z`).getTime() - hoje) / 86_400_000,
      );
      if (dias <= JANELA_SINO_DIAS) {
        lista.push({
          accountId: c.id,
          cartao: c.name,
          mesFatura: f.mesFatura,
          valor: restanteReal,
          vencimento: f.vencimento,
          vencida: dias < 0,
          diasAteVencer: dias,
        });
      }
    }
  }
  return lista.sort((a, b) => a.vencimento.localeCompare(b.vencimento));
}

/**
 * Parcela avulsa de conta (emprestimo/financiamento) -> alerta do sino
 * (BUG-03). O sino lia so as contas fixas (bills) e as faturas: a parcela
 * de emprestimo vencendo HOJE aparecia no card Pendentes do Inicio (que
 * le as transacoes) mas o sino dizia "nada a pagar". Quem chama busca as
 * parcelas nao pagas de CONTA (cartao fica fora: alerta pela fatura) e
 * esta funcao monta o mesmo formato das fixas, para agrupar junto.
 */
export type ParcelaSino = {
  id: string;
  descricao: string;
  valor: number;
  vencimento: string; // 'YYYY-MM-DD'
};

export function alertasDeParcelas(parcelas: ParcelaSino[], hojeISO: string): ContaAlerta[] {
  return (parcelas ?? []).map((p) => {
    const dias = diasAte(p.vencimento, hojeISO);
    return {
      id: p.id,
      name: p.descricao,
      amount: Math.abs(p.valor),
      pagoEsteMes: false,
      vencido: dias < 0,
      diasAteVencer: dias,
      tipo: "despesa",
      conta: { type: "CORRENTE" },
      parcela: true,
    };
  });
}

/** Agrupa em Vencidos / Vence hoje / Proximos 7 dias, mais urgente primeiro. */
export function agruparSino(contas: ContaAlerta[], faturas: FaturaAlerta[]): GrupoSino[] {
  const itens: ItemSino[] = [
    ...contas.filter(contaEhAlerta).map(
      (conta): ItemSino => ({
        tipo: "conta",
        conta,
        // Vencida: diasAteVencer vem negativo; sem numero, trata como vencida.
        dias: conta.diasAteVencer ?? -1,
        valor: Math.abs(conta.amount),
      }),
    ),
    ...faturas
      .filter((f) => f.valor > 0 && f.diasAteVencer <= JANELA_SINO_DIAS)
      .map(
        (fatura): ItemSino => ({
          tipo: "fatura",
          fatura,
          dias: fatura.diasAteVencer,
          valor: fatura.valor,
        }),
      ),
  ].sort((a, b) => a.dias - b.dias);

  const definicoes: Array<Omit<GrupoSino, "itens" | "total"> & { entra: (i: ItemSino) => boolean }> = [
    { chave: "vencidos", titulo: "Vencidos", entra: (i) => i.dias < 0 },
    { chave: "hoje", titulo: "Vence hoje", entra: (i) => i.dias === 0 },
    { chave: "proximos7", titulo: "Próximos 7 dias", entra: (i) => i.dias > 0 },
  ];

  return definicoes
    .map(({ entra, ...grupo }) => {
      const doGrupo = itens.filter(entra);
      return {
        ...grupo,
        itens: doGrupo,
        total: doGrupo.reduce((soma, i) => soma + i.valor, 0),
      };
    })
    .filter((g) => g.itens.length > 0);
}

export function resumoSino(grupos: GrupoSino[]): {
  totalItens: number;
  vencidos: number;
  proximos: number;
  totalValor: number;
} {
  const vencidos = grupos.find((g) => g.chave === "vencidos")?.itens.length ?? 0;
  const totalItens = grupos.reduce((s, g) => s + g.itens.length, 0);
  return {
    totalItens,
    vencidos,
    proximos: totalItens - vencidos,
    totalValor: grupos.reduce((s, g) => s + g.total, 0),
  };
}


/** Ocorrencia de receita fixa (salario etc.) ainda nao recebida. */
export type ReceitaAlerta = {
  id: string;
  descricao: string;
  valor: number;
  vencimento: string;
  status: "recebida" | "a_receber" | "atrasada";
  conta?: string | null;
  categoria?: string | null;
  billId?: string | null;
};

export type ItemReceitaSino = { receita: ReceitaAlerta; dias: number; valor: number };

export type GrupoReceitasSino = {
  chave: "atrasadas" | "hoje" | "proximos7";
  titulo: string;
  itens: ItemReceitaSino[];
  total: number;
};

function diasAte(dataISO: string, hojeISO: string): number {
  return Math.round(
    (new Date(`${dataISO.slice(0, 10)}T12:00:00Z`).getTime() -
      new Date(`${hojeISO.slice(0, 10)}T12:00:00Z`).getTime()) /
      86_400_000,
  );
}

/** Receita entra no sino: nao recebida E (atrasada OU recebe em 0..7 dias). */
export function receitaEhAlerta(r: ReceitaAlerta, hojeISO: string): boolean {
  if (r.status === "recebida" || !(r.valor > 0)) return false;
  return diasAte(r.vencimento, hojeISO) <= JANELA_SINO_DIAS;
}

/** Agrupa as receitas em Atrasadas / Recebe hoje / Proximos 7 dias. */
export function agruparReceitasSino(
  receitas: ReceitaAlerta[],
  hojeISO: string,
): GrupoReceitasSino[] {
  const itens: ItemReceitaSino[] = (receitas ?? [])
    .filter((r) => receitaEhAlerta(r, hojeISO))
    .map((receita) => ({
      receita,
      dias: diasAte(receita.vencimento, hojeISO),
      valor: Math.abs(receita.valor),
    }))
    .sort((a, b) => a.dias - b.dias);

  const definicoes: Array<
    Omit<GrupoReceitasSino, "itens" | "total"> & { entra: (i: ItemReceitaSino) => boolean }
  > = [
    { chave: "atrasadas", titulo: "Atrasadas", entra: (i) => i.dias < 0 },
    { chave: "hoje", titulo: "Recebe hoje", entra: (i) => i.dias === 0 },
    { chave: "proximos7", titulo: "Próximos 7 dias", entra: (i) => i.dias > 0 },
  ];

  return definicoes
    .map(({ entra, ...grupo }) => {
      const doGrupo = itens.filter(entra);
      return {
        ...grupo,
        itens: doGrupo,
        total: doGrupo.reduce((soma, i) => soma + i.valor, 0),
      };
    })
    .filter((g) => g.itens.length > 0);
}

export function resumoReceitasSino(grupos: GrupoReceitasSino[]): {
  totalItens: number;
  atrasadas: number;
  proximas: number;
  totalValor: number;
} {
  const atrasadas = grupos.find((g) => g.chave === "atrasadas")?.itens.length ?? 0;
  const totalItens = grupos.reduce((s, g) => s + g.itens.length, 0);
  return {
    totalItens,
    atrasadas,
    proximas: totalItens - atrasadas,
    totalValor: grupos.reduce((s, g) => s + g.total, 0),
  };
}

/**
 * Chave do cache do sininho: usuario + casa (Pacote 1). Sem identidade
 * completa nao ha cache - trocar de conta no mesmo aparelho nunca mostra
 * os vencimentos da casa anterior, nem por 60s.
 */
export function chaveCacheSino(
  userId: string | null | undefined,
  householdId: string | null | undefined
): string | null {
  if (!userId || !householdId) return null;
  return `${userId}:${householdId}`;
}
