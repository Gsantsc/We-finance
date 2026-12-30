// Estrutura da navegacao (somente layout): quais telas moram nas abas,
// quais moram no "Mais" e como elas se agrupam. Nenhuma regra de negocio
// aqui - casa/divisao continuam nas telas de sempre, so mudam de gaveta.
//
// Abas do celular (5, com o "+ Lancar" central destacado no NavBar):
// Inicio, Extrato, Lancar, Contas e cartoes, Mais.
// "Vencimentos e recorrências" (um item só: o que vence no mês e os
// cadastros que se repetem) e "Dividir gastos" vao para o grupo
// "Dia a dia" do Mais (continuam a 2 toques, sem sumir).

import type { ChaveI18n } from "./i18n";

export type NomeIconeNav =
  | "inicio"
  | "dashboard"
  | "extrato"
  | "lancar"
  | "contas"
  | "mais"
  | "vencimentosRecorrencias"
  | "dividir"
  | "limites"
  | "metas"
  | "bens"
  | "casaPessoas"
  | "categorias"
  | "importar"
  | "reparar"
  | "pdf"
  | "minhaCasa";

export type ItemNav = {
  href: string;
  label: ChaveI18n;
  desc: ChaveI18n;
  icone: NomeIconeNav;
  /** Sinônimos para a busca do Mais (não aparecem na tela). */
  busca?: string;
  /** Rotas antigas da mesma tela: acendem o item como ativo. */
  aliases?: string[];
};

export type GrupoNav = { titulo: ChaveI18n; itens: ItemNav[] };

export const ITEM_INICIO: ItemNav = {
  href: "/inicio",
  label: "nav.inicio",
  desc: "nav.inicioDesc",
  icone: "inicio",
};
export const ITEM_EXTRATO: ItemNav = {
  href: "/extrato",
  label: "nav.extrato",
  desc: "nav.extratoDesc",
  icone: "extrato",
  aliases: ["/gerar-extrato", "/transacoes"],
  busca: "pdf csv imprimir exportar gerar extrato relatorio statement print export",
};
export const ITEM_LANCAR: ItemNav = {
  href: "/novo",
  label: "nav.lancarTab",
  desc: "nav.lancar",
  icone: "lancar",
};
export const ITEM_CONTAS: ItemNav = {
  href: "/contas",
  label: "nav.contasECartoes",
  desc: "nav.contasDesc",
  icone: "contas",
};

// Um item só: vencimentos do mês e recorrências cadastradas moram na
// mesma tela, em seções. /a-pagar e /recorrencias seguem como atalhos
// antigos para a mesma tela (a segunda abre focada nas recorrências).
const VENCIMENTOS_RECORRENCIAS: ItemNav = {
  href: "/vencimentos",
  label: "nav.vencimentosRecorrencias",
  desc: "nav.vencimentosRecorrenciasDesc",
  icone: "vencimentosRecorrencias",
  aliases: ["/a-pagar", "/recorrencias", "/contas-a-pagar"],
  busca: "vencimento vencimentos a pagar pagar recorrencia recorrencias fixa fixas salario assinatura aluguel mensalidade repetir repete todo mes due recurring fixed salary subscription",
};
export const ITEM_DASHBOARD: ItemNav = {
  href: "/dashboard",
  label: "nav.dashboard",
  desc: "nav.dashboardDesc",
  icone: "dashboard",
  busca: "dashboard visoes graficos relatorio evolucao comparativo categorias fluxo projecao charts report",
};
const DIVIDIR: ItemNav = {
  href: "/dividir",
  label: "nav.dividirGastos",
  desc: "nav.dividirDesc",
  icone: "dividir",
};

/** Abas laterais do celular; o centro (+ Lancar) e o "Mais" o NavBar monta. */
export const ABAS_MOBILE: ItemNav[] = [ITEM_INICIO, ITEM_EXTRATO, ITEM_CONTAS];

/**
 * Rotas pre-carregadas em idle (uma vez por sessao). De proposito SO as
 * abas + lancar: pre-carregar o menu inteiro disputa rede/servidor com os
 * dados da tela atual (Inicio lento nao pode piorar por causa do menu).
 * O resto pre-carrega no hover/foco/toque (ver NavBar).
 */
export const ROTAS_PREFETCH_IDLE: string[] = [
  ITEM_INICIO.href,
  ITEM_EXTRATO.href,
  ITEM_LANCAR.href,
  ITEM_CONTAS.href,
];

/** "Mais" do celular: agrupado, sem repetir o que ja esta nas abas. */
export const GRUPOS_MAIS: GrupoNav[] = [
  { titulo: "nav.grupoDiaADia", itens: [ITEM_DASHBOARD, VENCIMENTOS_RECORRENCIAS, DIVIDIR] },
  {
    titulo: "nav.grupoPlanejamento",
    itens: [
      { href: "/limites", label: "nav.limites", desc: "nav.limitesDesc", icone: "limites" },
      { href: "/metas", label: "nav.metas", desc: "nav.metasDesc", icone: "metas" },
      {
        href: "/bens",
        label: "nav.bens",
        desc: "nav.bensDesc",
        icone: "bens",
        busca: "bem bens patrimonio apartamento imovel casa carro veiculo financiamento saldo devedor asset property house car",
      },
    ],
  },
  {
    titulo: "nav.grupoOrganizacao",
    itens: [
      {
        href: "/casa-e-pessoas",
        label: "nav.casaEPessoas",
        desc: "nav.casaPessoasDesc",
        icone: "casaPessoas",
      },
      {
        href: "/categorias",
        label: "nav.categorias",
        desc: "nav.categoriasDesc",
        icone: "categorias",
      },
      {
        href: "/minha-casa",
        label: "nav.minhaCasa",
        desc: "nav.minhaCasaDesc",
        icone: "minhaCasa",
      },
    ],
  },
  {
    titulo: "nav.grupoFerramentas",
    itens: [
      {
        href: "/importar-extrato",
        label: "nav.importarExtrato",
        desc: "nav.importarDesc",
        icone: "importar",
      },
      {
        href: "/reparar",
        label: "nav.repararImportacoes",
        desc: "nav.repararDesc",
        icone: "reparar",
      },
    ],
  },
];

/** Sidebar do desktop: tudo aberto, nos mesmos grupos (+ abas no topo). */
export const GRUPOS_SIDEBAR: GrupoNav[] = [
  {
    titulo: "nav.grupoDiaADia",
    itens: [ITEM_INICIO, ITEM_DASHBOARD, ITEM_EXTRATO, ITEM_CONTAS, VENCIMENTOS_RECORRENCIAS, DIVIDIR],
  },
  ...GRUPOS_MAIS.slice(1),
];

export const ITENS_MAIS: ItemNav[] = GRUPOS_MAIS.flatMap((g) => g.itens);

/** Busca do "Mais": ignora acento/caixa ("cartao" acha "cartões"). */
export function normalizarBusca(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function filtrarGruposNav(
  grupos: GrupoNav[],
  termo: string,
  texto: (chave: ChaveI18n) => string,
): GrupoNav[] {
  const busca = normalizarBusca(termo);
  if (!busca) return grupos;
  return grupos
    .map((grupo) => ({
      ...grupo,
      itens: grupo.itens.filter((item) =>
        normalizarBusca(`${texto(item.label)} ${texto(item.desc)} ${item.busca ?? ""}`).includes(busca),
      ),
    }))
    .filter((grupo) => grupo.itens.length > 0);
}

/**
 * Estado inicial do Lancar vindo de deep link (Pacote 1):
 * /novo?modo=transferir abre ja em Transferencia (botao Transferir do
 * Extrato); /novo?dividir=1 abre despesa com a divisao ativa (botao
 * "+ Lancar dividido"). Antes os parametros eram ignorados e a tela
 * abria como lancamento comum.
 */
export function estadoInicialLancar(params: {
  get: (chave: string) => string | null;
}): { tipo: "despesa" | "transferencia"; dividir: boolean } {
  const modo = (params.get("modo") ?? "").toLowerCase();
  const dividirParam = (params.get("dividir") ?? "").toLowerCase();
  const dividir = dividirParam === "1" || dividirParam === "true" || dividirParam === "sim";
  return {
    tipo: !dividir && (modo === "transferir" || modo === "transferencia")
      ? "transferencia"
      : "despesa",
    dividir,
  };
}

/** Item ativo tambem pelas rotas antigas da mesma tela. */
export function itemNavAtivo(item: ItemNav, caminho: string | null | undefined): boolean {
  return caminho === item.href || (item.aliases?.includes(caminho ?? "") ?? false);
}
