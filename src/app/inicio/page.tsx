"use client";

// Inicio espelho Meu Controle: a resposta primeiro, compacto no celular.
//
// Ordem: saldo disponivel (hero tocavel, abre a composicao) ->
// atalhos -> entrou/saiu/resultado (tocaveis, composicao no lugar,
// sem tabela de desktop) -> pendentes e faturas SEPARADOS ->
// cofrinho -> acerto (se houver) -> ultimos lancamentos decrescentes
// -> patrimonio compacto. Linguagem do dia a dia, nenhum numero e'
// somado aqui alem de juntar os baldes que o servidor ja manda.
//
// Um request por mes (/api/dashboard?mes=AAAA-MM). Ao voltar para a
// tela, o ultimo payload do mes (sessionStorage) pinta o hero na
// hora e revalida em segundo plano - skeleton so na primeira vez.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import NavBar from "@/components/NavBar";
import ErroBanner from "@/components/ErroBanner";
import SetupGuiado, { type SetupDados } from "@/components/SetupGuiado";
import { Recarregando, SkeletonLinha } from "@/components/Skeleton";
import { getJson, mensagemDeErro } from "@/lib/http";
import { formatDateBR } from "@/lib/formato";
import { t, tituloDoMes, rotuloMesCurtoI18n, type ChaveI18n } from "@/lib/i18n";
import Money from "@/components/Money";
import { FolhaCofrinho } from "@/components/CofrinhoCard";
import CartoesInicio, { type CartaoLeveInicio } from "@/components/CartoesInicio";
import type { Fluxo } from "@/lib/dinheiro";
import { addMonthKey, dataDeHojeSP, mesDeHojeSP } from "@/lib/rules";
import { idiomaAtual } from "@/lib/dinheiro";
import { FolhaLancamento, type LancamentoDetalheDados } from "@/components/DetalheLancamento";
import { apagarLancamento } from "@/lib/apagarLancamento";
import BotaoEstorno from "@/components/BotaoEstorno";
import { motivoNaoEstornar, podeEstornar } from "@/lib/estorno";
import { estornarLancamentoCliente } from "@/lib/estornarLancamento";
import EditarLancamentoFolha from "@/components/EditarLancamento";
import {
  cacheFresco,
  gravarCacheInicio,
  lerCacheInicio,
  agruparLancamentosPorDia,
  separarVencendo,
  totalFaturasReservado,
  type VencendoItem,
} from "@/lib/inicio";
import { unificarTransferencias } from "@/lib/transferenciasLista";

type Coluna = {
  key: string;
  nome: string;
  isTotal: boolean;
  salario: number;
  va: number;
  vr: number;
  outrasEntradas: number;
  parcelas: number;
  contasFixas: number;
  outrosGastos: number;
  investido: number;
  aportes: number;
  entrou: number;
  saiu: number;
  guardado: number;
  sobra: number;
};

type ItemPatrimonio = { rotulo: string; valor: number; detalhe: string | null };

type FaturaResumo = {
  mesFatura: string;
  fechamento: string;
  vencimento: string;
  total: number;
  restante: number;
  status: string;
};

type CartaoLeve = CartaoLeveInicio & {
  resumo: {
    faturaAberta: FaturaResumo | null;
    faturaAPagar: FaturaResumo | null;
    limiteDisponivel?: number | null;
    usoLimitePct?: number | null;
  } | null;
};

type SaldoDados = {
  saldoContas: number;
  pendentes: number;
  faturasFechadas: number;
  faturaAberta: number;
  disponivel: number;
  cofrinho?: number;
  podeGastarPorDia: number;
  diasRestantes: number;
  basePodeGastar?: "proximo_recebimento" | "fim_do_mes";
  proximaReceitaEm?: string | null;
  comprometidoPct: number;
  vencendoEm7Dias: VencendoItem[];
};

type Lancamento = {
  id: string;
  accountId?: string | null;
  categoryId?: string | null;
  description: string;
  amount: number;
  date: string;
  type?: string | null;
  transferGroupId?: string | null;
  transferDirection?: string | null;
  estornoOfId?: string | null;
  temEstorno?: boolean;
  installmentNumber?: number | null;
  installmentTotal?: number | null;
  installmentGroupId?: string | null;
  category?: { icon?: string | null; name?: string | null } | null;
  account?: { name?: string | null; type?: string | null; entity?: { name?: string | null } | null } | null;
};

type Dados = {
  month: string;
  mesesDisponiveis: string[];
  colunas: Coluna[];
  contas: { saldoEmContas: number; investimentos: number; total: number; semEntidade: number };
  // F5b: acerto do mes no mesmo payload; acertoErro preserva banner.
  acerto?: { receber: number; pagar: number; pessoas: number } | null;
  acertoErro?: boolean;
  patrimonio: {
    ativos: number;
    passivos: number;
    liquido: number;
    itensAtivos: ItemPatrimonio[];
    itensPassivos: ItemPatrimonio[];
  };
  ultimosLancamentos: Lancamento[];
  cartoes?: CartaoLeve[];
  saldo?: SaldoDados;
  setup?: SetupDados;
};

const mesAtual = mesDeHojeSP;

// ---------- Atalhos com icone (renderizam na hora, sem esperar dado) ----------

function Icone({ tracos }: { tracos: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-6 w-6"
      aria-hidden
    >
      {tracos}
    </svg>
  );
}

const ATALHOS: { href: string; rotulo: ChaveI18n; tracos: React.ReactNode }[] = [
  {
    href: "/novo",
    rotulo: "nav.lancar",
    tracos: <path d="M12 5v14M5 12h14" />,
  },
  {
    href: "/extrato",
    rotulo: "nav.extrato",
    tracos: (
      <>
        <path d="M6 3h9l3 3v15H6z" />
        <path d="M15 3v3h3" />
        <path d="M9 10h6M9 14h6M9 18h4" />
      </>
    ),
  },
  {
    href: "/vencimentos",
    rotulo: "nav.vencimentosRecorrencias",
    tracos: (
      <>
        <rect x="4" y="6" width="16" height="14" rx="2.5" />
        <path d="M4 10.5h16M8.5 4v4M15.5 4v4" />
        <path d="M9.7 13.8a2.9 2.9 0 0 1 4.6-1" />
        <path d="M14.7 10.9v2.1h-2.1" />
        <path d="M14.3 16.2a2.9 2.9 0 0 1-4.6 1" />
        <path d="M9.3 19.1v-2.1h2.1" />
      </>
    ),
  },
  {
    href: "/dividir",
    rotulo: "nav.dividirGastos",
    tracos: (
      <>
        <circle cx="7" cy="8" r="3" />
        <path d="M2.5 20c.6-3 2.3-4.5 4.5-4.5s3.9 1.5 4.5 4.5" />
        <circle cx="17" cy="8" r="3" />
        <path d="M12.5 20c.6-3 2.3-4.5 4.5-4.5s3.9 1.5 4.5 4.5" />
      </>
    ),
  },
  {
    href: "/metas",
    rotulo: "nav.metas",
    tracos: (
      <>
        <circle cx="12" cy="12" r="8.5" />
        <circle cx="12" cy="12" r="4.5" />
        <circle cx="12" cy="12" r="0.5" fill="currentColor" />
      </>
    ),
  },
  {
    href: "/contas",
    rotulo: "nav.contasECartoes",
    tracos: (
      <>
        <rect x="3" y="6" width="18" height="13" rx="2.5" />
        <path d="M3 10h18" />
        <path d="M7 15h4" />
      </>
    ),
  },
];

function Atalhos() {
  return (
    <nav aria-label={t("inicio.atalhos")} className="grid grid-cols-3 gap-2 sm:grid-cols-6">
      {ATALHOS.map((a) => (
        <Link
          key={a.href}
          href={a.href}
          className="card flex flex-col items-center gap-1.5 px-2 py-3 text-center text-pine transition-colors hover:bg-pine/[0.03] active:scale-[0.98]"
        >
          <Icone tracos={a.tracos} />
          <span className="text-xs font-semibold leading-tight text-ink">{t(a.rotulo)}</span>
        </Link>
      ))}
    </nav>
  );
}

// ---------- Hero: saldo disponivel tocavel ----------

function LinhaConta({
  rotulo,
  valor,
  sinal,
  href,
}: {
  rotulo: string;
  valor: number;
  sinal: "+" | "−" | "=";
  href?: string;
}) {
  const conteudo = (
    <>
      <span className="min-w-0">
        <span className="mr-1.5 text-sage">{sinal}</span>
        {rotulo}
        {href && <span className="ml-1 text-honey-deep" aria-hidden>›</span>}
      </span>
      <Money valor={valor} fluxo="neutro" semCor />
    </>
  );
  return (
    <li>
      {href ? (
        <Link href={href} className="flex items-baseline justify-between gap-3 py-1">
          {conteudo}
        </Link>
      ) : (
        <span className="flex items-baseline justify-between gap-3 py-1">{conteudo}</span>
      )}
    </li>
  );
}

function HeroSaldo({ saldo }: { saldo?: SaldoDados }) {
  const [aberto, setAberto] = useState(false);
  if (!saldo) return null;
  const negativo = saldo.disponivel < 0;
  const pctBarra = Math.min(100, Math.max(0, saldo.comprometidoPct));

  return (
    <section className="card p-5">
      <button
        onClick={() => setAberto((v) => !v)}
        aria-expanded={aberto}
        aria-label={t("inicio.verComposicaoAria", { rotulo: t("inicio.saldoDisponivel") })}
        className="block w-full text-left"
      >
        <span className="flex items-start justify-between gap-3">
          <span>
            <span className="eyebrow block">{t("inicio.saldoDisponivel")}</span>
            <span className={`mt-1 block font-serif text-4xl leading-none ${negativo ? "text-clay" : "text-ink"}`}>
              <Money valor={saldo.disponivel} fluxo="auto" />
            </span>
          </span>
          <span className="shrink-0 text-right">
            <span className="eyebrow block">{t("inicio.podeGastarDia")}</span>
            <span className="mt-1 block font-serif text-2xl leading-none text-ink">
              <Money valor={saldo.podeGastarPorDia} fluxo="neutro" semCor />
            </span>
          </span>
        </span>
        <span className="mt-2 block text-sm text-sage">
          {negativo ? t("inicio.saldoNegativo") : t("inicio.saldoDetalhe")}
        </span>
        <span className="mt-1 block text-xs text-sage">
          {saldo.basePodeGastar === "proximo_recebimento" && saldo.proximaReceitaEm
            ? t("inicio.podeGastarDetalheReceita", { n: saldo.diasRestantes, data: formatDateBR(saldo.proximaReceitaEm) })
            : t("inicio.podeGastarDetalhe", { n: saldo.diasRestantes })}
        </span>
        <span className="mt-3 block">
          <span
            className="block h-2 w-full overflow-hidden rounded-full bg-pine/10"
            role="progressbar"
            aria-valuenow={pctBarra}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={t("inicio.comprometidoPct", { pct: saldo.comprometidoPct })}
          >
            <span
              className={`block h-full ${negativo ? "bg-clay" : "bg-honey"}`}
              style={{ width: `${pctBarra}%` }}
            />
          </span>
          <span className="mt-1.5 flex items-baseline justify-between gap-3 text-xs text-sage">
            <span>{t("inicio.comprometidoPct", { pct: saldo.comprometidoPct })}</span>
            <span className="font-semibold text-honey-deep">
              {aberto ? t("inicio.esconderConta") : t("inicio.verComposicao")}
            </span>
          </span>
        </span>
      </button>

      {aberto && (
        <ul className="mt-3 border-t border-pine/10 pt-2 text-sm">
          <LinhaConta rotulo={t("inicio.saldoNasContas")} valor={saldo.saldoContas} sinal="+" />
          <LinhaConta rotulo={t("inicio.pendentesMes")} valor={saldo.pendentes} sinal="−" href="/vencimentos" />
          <LinhaConta rotulo={t("inicio.faturasFechadas")} valor={saldo.faturasFechadas} sinal="−" href="/contas#cartoes" />
          <LinhaConta rotulo={t("inicio.faturaAbertaReserva")} valor={saldo.faturaAberta} sinal="−" href="/contas#cartoes" />
          <li className="mt-1 flex items-baseline justify-between gap-3 border-t border-pine/15 pt-2 font-semibold">
            <span>
              <span className="mr-1.5 text-sage">=</span>
              {t("inicio.saldoDisponivel")}
            </span>
            <Money valor={saldo.disponivel} fluxo="auto" />
          </li>
        </ul>
      )}
    </section>
  );
}

// ---------- Entrou / Saiu / Resultado tocaveis ----------

type BlocoMes = "entrou" | "saiu" | "resultado";

function ComposicaoMes({
  bloco,
  casal,
  pessoas,
  mes,
}: {
  bloco: BlocoMes;
  casal?: Coluna;
  pessoas: Coluna[];
  mes: string;
}) {
  const linhas: { rotulo: ChaveI18n; campo: keyof Coluna; fluxo: Fluxo }[] =
    bloco === "entrou"
      ? [
          { rotulo: "inicio.salario", campo: "salario", fluxo: "entrada" },
          { rotulo: "inicio.va", campo: "va", fluxo: "entrada" },
          { rotulo: "inicio.vr", campo: "vr", fluxo: "entrada" },
          { rotulo: "inicio.investimentos", campo: "investido", fluxo: "entrada" },
          { rotulo: "inicio.outrasEntradas", campo: "outrasEntradas", fluxo: "entrada" },
        ]
      : bloco === "saiu"
        ? [
            { rotulo: "inicio.parcelas", campo: "parcelas", fluxo: "saida" },
            { rotulo: "inicio.contasFixas", campo: "contasFixas", fluxo: "saida" },
            { rotulo: "inicio.outrosGastos", campo: "outrosGastos", fluxo: "saida" },
          ]
        : [
            { rotulo: "inicio.entrou", campo: "entrou", fluxo: "entrada" },
            { rotulo: "inicio.saiu", campo: "saiu", fluxo: "saida" },
            { rotulo: "inicio.guardado", campo: "guardado", fluxo: "saida" },
          ];
  const totalCampo: keyof Coluna =
    bloco === "entrou" ? "entrou" : bloco === "saiu" ? "saiu" : "sobra";
  const totalRotulo: ChaveI18n =
    bloco === "entrou"
      ? "inicio.totalEntrou"
      : bloco === "saiu"
        ? "inicio.totalSaiu"
        : "inicio.sobra";

  return (
    <div className="card p-4 text-sm">
      <ul>
        {linhas.map((l) => (
          <li key={l.campo} className="flex items-baseline justify-between gap-3 py-1">
            <span className="min-w-0">
              {bloco === "resultado" && l.campo !== "entrou" && (
                <span className="mr-1.5 text-sage">−</span>
              )}
              {t(l.rotulo)}
            </span>
            <Money valor={(casal?.[l.campo] as number) ?? 0} fluxo={l.fluxo} />
          </li>
        ))}
        <li className="mt-1 flex items-baseline justify-between gap-3 border-t border-pine/15 pt-2 font-semibold">
          <span>{t(totalRotulo)}</span>
          <Money valor={(casal?.[totalCampo] as number) ?? 0} fluxo="auto" />
        </li>
      </ul>

      {pessoas.length > 0 && (
        <div className="mt-3 border-t border-pine/10 pt-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-sage">
            {t("inicio.porPessoa")}
          </p>
          <ul>
            {pessoas.map((p) => (
              <li key={p.key} className="flex items-baseline justify-between gap-3 py-1">
                <span className="truncate">{p.nome}</span>
                <Money valor={p[totalCampo] as number} fluxo="auto" />
              </li>
            ))}
          </ul>
        </div>
      )}

      <Link href={`/extrato?mes=${mes}`} className="link-honey mt-2 inline-block text-xs">
        {t("inicio.verExtratoMes")} ›
      </Link>
    </div>
  );
}

function EntrouSaiuResultado({
  casal,
  pessoas,
  mes,
}: {
  casal?: Coluna;
  pessoas: Coluna[];
  mes: string;
}) {
  const [aberto, setAberto] = useState<BlocoMes | null>(null);
  const cards: { bloco: BlocoMes; rotulo: ChaveI18n; valor: number; detalhe: ChaveI18n; fluxo: Fluxo }[] = [
    { bloco: "entrou", rotulo: "inicio.entrou", valor: casal?.entrou ?? 0, detalhe: "inicio.detalheEntrou", fluxo: "entrada" },
    { bloco: "saiu", rotulo: "inicio.saiu", valor: casal?.saiu ?? 0, detalhe: "inicio.detalheSaiu", fluxo: "saida" },
    { bloco: "resultado", rotulo: "inicio.resultadoMes", valor: casal?.sobra ?? 0, detalhe: "inicio.detalheResultado", fluxo: "auto" },
  ];
  return (
    <section className="space-y-2">
      <div className="grid grid-cols-3 gap-2">
        {cards.map((c) => (
          <button
            key={c.bloco}
            onClick={() => setAberto((v) => (v === c.bloco ? null : c.bloco))}
            aria-expanded={aberto === c.bloco}
            aria-label={t("inicio.verComposicaoAria", { rotulo: t(c.rotulo) })}
            className={`card min-w-0 p-3 text-left transition-colors hover:bg-pine/[0.03] active:scale-[0.98] sm:p-4 ${
              aberto === c.bloco ? "ring-2 ring-honey/50" : ""
            }`}
          >
            <span className="eyebrow block truncate">{t(c.rotulo)}</span>
            <span className="mt-1 block truncate font-serif text-lg leading-tight sm:text-2xl">
              <Money valor={c.valor} fluxo={c.fluxo} />
            </span>
            <span className="mt-1 hidden text-xs text-sage sm:block">{t(c.detalhe)}</span>
            {/* VIS-15: no card pequeno do celular "Ver composição ›"
                quebrava/cortava - so a seta; o texto inteiro volta no sm+. */}
            <span className="mt-1 block text-xs font-semibold text-honey-deep">
              <span aria-hidden className="sm:hidden">›</span>
              <span className="hidden sm:inline">{t("inicio.verComposicao")}</span>
            </span>
          </button>
        ))}
      </div>
      {aberto && <ComposicaoMes bloco={aberto} casal={casal} pessoas={pessoas} mes={mes} />}
    </section>
  );
}

// ---------- Pendentes e faturas separados ----------

function ListaVencendo({ itens }: { itens: VencendoItem[] }) {
  if (itens.length === 0) return null;
  return (
    <div className="mt-3 border-t border-pine/10 pt-2">
      <p className="text-xs font-semibold uppercase tracking-wider text-sage">
        {t("inicio.vencendo7Dias")}
      </p>
      <ul className="mt-1 text-sm">
        {itens.map((v, i) => (
          <li key={`${v.descricao}-${i}`} className="flex items-baseline justify-between gap-3 py-1">
            <span className="min-w-0 flex-1 truncate">
              {v.descricao}
              <span className="ml-1.5 text-xs text-sage">
                {t("inicio.venceEm", { data: formatDateBR(v.vencimento) })}
              </span>
            </span>
            <Money valor={v.valor} fluxo="saida" />
          </li>
        ))}
      </ul>
    </div>
  );
}

function PendentesEFaturas({ saldo, cartoes }: { saldo?: SaldoDados; cartoes?: CartaoLeve[] }) {
  if (!saldo) return null;
  const { pendentes, faturas } = separarVencendo(saldo.vencendoEm7Dias ?? []);
  const totalFaturas = totalFaturasReservado(saldo.faturasFechadas, saldo.faturaAberta);
  const linhasCartao = (cartoes ?? []).flatMap((c) => {
    if (!c.configurado || !c.resumo) return [];
    const linhas: { chave: string; nome: string; detalhe: string; valor: number }[] = [];
    const aPagar = c.resumo.faturaAPagar;
    if (aPagar && aPagar.restante > 0) {
      linhas.push({
        chave: `${c.id}-fechada`,
        nome: c.name,
        detalhe: t("inicio.fechadaVence", { data: formatDateBR(aPagar.vencimento) }),
        valor: aPagar.restante,
      });
    }
    const aberta = c.resumo.faturaAberta;
    if (aberta && aberta.restante > 0) {
      linhas.push({
        chave: `${c.id}-aberta`,
        nome: c.name,
        detalhe: t("inicio.abertaFecha", { data: formatDateBR(aberta.fechamento) }),
        valor: aberta.restante,
      });
    }
    return linhas;
  });

  return (
    <section className="grid h-full items-stretch gap-2 sm:grid-cols-2 lg:gap-3">
      <div className="card flex h-full flex-col p-4">
        <p className="eyebrow">{t("inicio.pendentes")}</p>
        <p className="mt-1 font-serif text-2xl leading-tight">
          <Money valor={saldo.pendentes} fluxo={saldo.pendentes > 0 ? "saida" : "auto"} />
        </p>
        <p className="mt-1 text-xs text-sage">
          {saldo.pendentes > 0 ? t("inicio.pendentesDetalhe") : t("inicio.nadaPendente")}
        </p>
        <ListaVencendo itens={pendentes} />
        <Link href="/vencimentos" className="link-honey mt-auto inline-block pt-2 text-xs">
          {t("inicio.verAPagar")} ›
        </Link>
      </div>

      <div className="card flex h-full flex-col p-4">
        <p className="eyebrow">{t("inicio.faturas")}</p>
        <p className="mt-1 font-serif text-2xl leading-tight">
          <Money valor={totalFaturas} fluxo={totalFaturas > 0 ? "saida" : "auto"} />
        </p>
        <p className="mt-1 text-xs text-sage">
          {totalFaturas > 0 ? t("inicio.faturasDetalhe") : t("inicio.nenhumaFatura")}
        </p>
        {totalFaturas > 0 && (
          <ul className="mt-2 text-sm">
            <li className="flex items-baseline justify-between gap-3 py-1">
              <span>{t("inicio.faturasFechadas")}</span>
              <Money valor={saldo.faturasFechadas} fluxo="neutro" semCor />
            </li>
            <li className="flex items-baseline justify-between gap-3 py-1">
              <span>{t("inicio.faturaAbertaReserva")}</span>
              <Money valor={saldo.faturaAberta} fluxo="neutro" semCor />
            </li>
          </ul>
        )}
        {linhasCartao.length > 0 && (
          <ul className="mt-2 border-t border-pine/10 pt-1 text-sm">
            {linhasCartao.map((l) => (
              <li key={l.chave} className="flex items-baseline justify-between gap-3 py-1">
                <span className="min-w-0 flex-1 truncate">
                  {l.nome}
                  <span className="ml-1.5 text-xs text-sage">{l.detalhe}</span>
                </span>
                <Money valor={l.valor} fluxo="saida" />
              </li>
            ))}
          </ul>
        )}
        <ListaVencendo itens={faturas} />
        <Link href="/contas#cartoes" className="link-honey mt-auto inline-block pt-2 text-xs">
          {t("inicio.verFaturas")} ›
        </Link>
      </div>
    </section>
  );
}

// ---------- Cofrinho ----------

function Cofrinho({ saldo }: { saldo?: SaldoDados }) {
  const [aberto, setAberto] = useState(false);
  if (!saldo) return null;
  const valor = saldo.cofrinho ?? 0;
  return (
    <>
    <button
      type="button"
      onClick={() => setAberto(true)}
      aria-label="Cofrinho: tocar para ver o rendimento"
      className="card flex h-full w-full items-center justify-between gap-3 p-4 text-left transition-colors hover:bg-pine/[0.03] active:scale-[0.99]"
    >
      <span className="min-w-0">
        <span className="eyebrow block">{t("inicio.cofrinho")}</span>
        <span className="mt-1 block font-serif text-2xl leading-tight">
          <Money valor={valor} fluxo="auto" />
        </span>
        <span className="mt-1 block text-xs text-sage">
          {valor > 0 ? t("inicio.cofrinhoDetalhe") : t("inicio.cofrinhoVazio")}
        </span>
      </span>
      <span className="shrink-0 text-xs font-semibold text-honey-deep">
        {t("inicio.verCofrinho")} ›
      </span>
    </button>
    {aberto && <FolhaCofrinho aoFechar={() => setAberto(false)} />}
    </>
  );
}

// ---------- Patrimonio compacto (tocavel, no fim) ----------

function Patrimonio({ patrimonio }: { patrimonio?: Dados["patrimonio"] }) {
  const [aberto, setAberto] = useState(false);
  if (!patrimonio) return null;
  const lados: { titulo: ChaveI18n; itens: ItemPatrimonio[]; total: number; fluxo: Fluxo }[] = [
    { titulo: "inicio.ativos", itens: patrimonio.itensAtivos, total: patrimonio.ativos, fluxo: "entrada" },
    { titulo: "inicio.dividas", itens: patrimonio.itensPassivos, total: patrimonio.passivos, fluxo: "saida" },
  ];
  return (
    <section className="card h-full p-4">
      <button
        onClick={() => setAberto((v) => !v)}
        aria-expanded={aberto}
        className="block w-full text-left"
      >
        <span className="flex items-baseline justify-between gap-3">
          <span className="eyebrow">{t("inicio.patrimonioLiquido")}</span>
          <span className="text-xs font-semibold text-honey-deep">
            {aberto ? t("inicio.esconderConta") : t("inicio.verDeOndeVem")}
          </span>
        </span>
        <span className="mt-1 block font-serif text-2xl leading-tight">
          <Money valor={patrimonio.liquido} fluxo="auto" />
        </span>
        <span className="mt-1 block text-xs text-sage">
          <Money valor={patrimonio.ativos} fluxo="neutro" semCor /> {t("inicio.emAtivos")} −{" "}
          <Money valor={patrimonio.passivos} fluxo="neutro" semCor /> {t("inicio.emDividas")}
        </span>
      </button>
      {aberto && (
        <div className="mt-3 space-y-3 border-t border-pine/10 pt-3 text-sm">
          <p className="text-xs text-sage">
            Apartamento e carro entram aqui pelo cadastro de{" "}
            <Link href="/bens" className="font-semibold text-honey-deep underline">
              Bens
            </Link>
            .
          </p>
          {lados.map((lado) => (
            <div key={lado.titulo}>
              <p className="text-xs font-semibold uppercase tracking-wider text-sage">
                {t(lado.titulo)}
              </p>
              {lado.itens.length === 0 ? (
                <p className="mt-1 text-xs text-sage">{t("inicio.nadaAqui")}</p>
              ) : (
                <ul className="mt-1">
                  {lado.itens.map((i, idx) => (
                    <li key={`${i.rotulo}-${idx}`} className="flex items-baseline justify-between gap-3 py-0.5">
                      <span className="min-w-0 flex-1 truncate">
                        {i.rotulo}
                        {i.detalhe && <span className="ml-1.5 text-xs text-sage">{i.detalhe}</span>}
                      </span>
                      <Money valor={i.valor} fluxo={lado.fluxo} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

// ---------- Skeleton curto (so primeira vez, sem cache) ----------

function SkeletonInicio() {
  return (
    <div className="space-y-2" aria-busy="true">
      <div className="card p-5">
        <SkeletonLinha className="h-3 w-32" />
        <SkeletonLinha className="mt-3 h-10 w-44" />
        <SkeletonLinha className="mt-3 h-3 w-56" />
      </div>
      <div className="grid grid-cols-3 gap-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="card p-3">
            <SkeletonLinha className="h-3 w-14" />
            <SkeletonLinha className="mt-2 h-6 w-20" />
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------- Tela ----------

export default function DashboardPage() {
  const [mes, setMes] = useState(mesAtual);
  const [dados, setDados] = useState<Dados | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const cache = useRef(new Map<string, { dados: Dados; em: number }>());
  const [revalidacao, setRevalidacao] = useState(0);
  // Ultimo lancamento tocado: folha de detalhe sobreposta.
  const [detalhe, setDetalhe] = useState<Lancamento | null>(null);
  const [editando, setEditando] = useState<Lancamento | null>(null);
  const pedidoAtual = useRef(mes);

  // Voltar para a aba revalida so o que venceu - nao pisca nem busca
  // de novo a cada foco com dado fresco.
  useEffect(() => {
    function aoVoltar() {
      if (document.visibilityState !== "visible") return;
      setRevalidacao((n) => n + 1);
    }
    document.addEventListener("visibilitychange", aoVoltar);
    window.addEventListener("focus", aoVoltar);
    return () => {
      document.removeEventListener("visibilitychange", aoVoltar);
      window.removeEventListener("focus", aoVoltar);
    };
  }, []);

  useEffect(() => {
    pedidoAtual.current = mes;
    let cancelado = false;
    const agora = Date.now();

    // 1) Memoria, 2) sessionStorage: hero pinta na hora ao voltar.
    let emCache = cache.current.get(mes) ?? null;
    if (!emCache && typeof window !== "undefined") {
      const daSessao = lerCacheInicio<Dados>(window.sessionStorage, mes);
      if (daSessao) {
        emCache = daSessao;
        cache.current.set(mes, daSessao);
      }
    }
    if (emCache) {
      setDados(emCache.dados);
      setErro("");
      if (cacheFresco(emCache.em, agora)) {
        setCarregando(false);
        return;
      }
      // Velho: mostra o que tem e revalida em segundo plano.
    } else {
      setCarregando(true);
    }

    getJson<Dados>(`/api/dashboard?mes=${mes}`)
      .then((res) => {
        const em = Date.now();
        cache.current.set(mes, { dados: res, em });
        if (typeof window !== "undefined") {
          gravarCacheInicio(window.sessionStorage, mes, res, em);
        }
        if (cancelado || pedidoAtual.current !== mes) return;
        setDados(res);
        setErro("");
      })
      .catch((e) => {
        if (cancelado || pedidoAtual.current !== mes) return;
        // Com cache na tela, erro de revalidacao nao apaga o hero:
        // mostra o aviso e mantem o ultimo numero conhecido.
        if (!cache.current.has(mes)) setDados(null);
        setErro(mensagemDeErro(e));
      })
      .finally(() => {
        if (!cancelado && pedidoAtual.current === mes) setCarregando(false);
      });

    return () => {
      cancelado = true;
    };
  }, [mes, revalidacao]);

  const casal = dados?.colunas.find((c) => c.isTotal);
  const pessoas = dados?.colunas.filter((c) => !c.isTotal) ?? [];
  const ehMesAtual = mes === mesAtual();

  // Acerto do mes (F5b): vem no payload do dashboard - sem segunda
  // chamada a /api/dividir. Card so aparece com divisao pendente.
  const acerto = dados?.acerto ?? null;
  const erroAcerto = dados?.acertoErro
    ? "Não deu para carregar o acerto do mês agora. Os números do mês estão certos; tente de novo para ver quem deve quem."
    : "";

  const primeiraCarga = carregando && !dados;
  const meses = dados?.mesesDisponiveis?.length ? dados.mesesDisponiveis : [mes];
  const ultimos = dados?.ultimosLancamentos ?? [];
  // NOVO-15: transferencia aparece em UMA linha ("Origem → Destino"),
  // nao nos dois lados (saida/entrada) como duas linhas.
  const ultimosPorDia = agruparLancamentosPorDia(unificarTransferencias(ultimos), dataDeHojeSP(), idiomaAtual());

  function recarregar() {
    cache.current.delete(mes);
    setRevalidacao((n) => n + 1);
  }

  function paraDetalhe(l: Lancamento): LancamentoDetalheDados {
    return {
      id: l.id,
      description: l.description,
      amount: l.amount,
      date: l.date,
      type: l.type,
      transferGroupId: l.transferGroupId,
      transferDirection: l.transferDirection,
      estornoOfId: l.estornoOfId,
      temEstorno: l.temEstorno,
      installmentNumber: l.installmentNumber,
      installmentTotal: l.installmentTotal,
      accountName: l.account?.name,
      accountType: l.account?.type,
      entityName: l.account?.entity?.name,
      categoryName: l.category?.name,
      categoryIcon: l.category?.icon,
    };
  }

  return (
    <div>
      <NavBar />
      <main className="mx-auto max-w-4xl space-y-3 px-4 py-5 lg:space-y-4">
        <ErroBanner mensagem={erro} />
        {erro && !dados && (
          <button
            className="btn-primary"
            onClick={() => {
              cache.current.delete(mes);
              setRevalidacao((n) => n + 1);
            }}
          >
            Tentar de novo
          </button>
        )}

        <section className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="eyebrow text-honey-deep">{t("nav.inicio")}</p>
            <h1 className="mt-0.5 font-serif text-3xl leading-tight text-ink">
              {tituloDoMes(mes)}
            </h1>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setMes((m) => addMonthKey(m, -1))}
              className="btn-ghost px-3 py-2"
              aria-label={t("comum.mesAnterior")}
            >
              ‹
            </button>
            <select
              value={mes}
              onChange={(e) => setMes(e.target.value)}
              className="input w-auto py-2"
              aria-label={t("comum.mesExibido")}
            >
              {(meses.includes(mes) ? meses : [mes, ...meses]).map((m) => (
                <option key={m} value={m}>
                  {rotuloMesCurtoI18n(m)}
                </option>
              ))}
            </select>
            <button
              onClick={() => setMes((m) => addMonthKey(m, 1))}
              className="btn-ghost px-3 py-2"
              aria-label={t("comum.proximoMes")}
            >
              ›
            </button>
            <button
              onClick={() => {
                cache.current.delete(mes);
                setRevalidacao((n) => n + 1);
              }}
              disabled={carregando}
              className="btn-ghost px-3 py-2 text-sm disabled:opacity-50"
              title={t("inicio.buscarNumerosTitle")}
              aria-label={t("comum.atualizar")}
            >
              {carregando && dados ? t("comum.atualizando") : "↻"}
            </button>
          </div>
        </section>

        {!ehMesAtual && (
          <p className="text-sm text-sage">
            {t("inicio.saldoFotoHoje")}{" "}
            <button onClick={() => setMes(mesAtual())} className="link-honey">
              {t("comum.voltarMesAtual")}
            </button>
          </p>
        )}

        <SetupGuiado dados={dados?.setup} />

        {dados && casal?.entrou === 0 && dados.contas.saldoEmContas > 0 && (
          <div className="rounded-xl border border-honey/35 bg-honey/10 px-4 py-3">
            <p className="text-sm font-medium text-honey-deep">
              Nenhuma entrada lançada em {tituloDoMes(mes).toLowerCase()}.
            </p>
            <p className="mt-1 text-sm text-ink/75">
              Você tem{" "}
              <strong>
                <Money valor={dados.contas.saldoEmContas} fluxo="neutro" semCor />
              </strong>{" "}
              somando os saldos das contas, mas saldo é quanto existe <em>hoje</em> — o resumo
              do mês mostra o que entrou e saiu <em>neste mês</em>. Para o salário aparecer
              aqui, lance-o como entrada.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Link href="/novo" className="btn-primary text-sm">
                {t("inicio.lancarSalario")}
              </Link>
              <Link href="/importar-extrato" className="btn-ghost text-sm">
                {t("inicio.importarExtratoBotao")}
              </Link>
            </div>
          </div>
        )}

        {dados && dados.contas.semEntidade > 0 && (
          <Link
            href="/contas"
            className="block rounded-xl border border-honey/35 bg-honey/10 px-4 py-3 text-sm font-medium text-honey-deep"
          >
            {t("inicio.contaSemDivisao", { n: dados.contas.semEntidade })}
          </Link>
        )}

        {primeiraCarga ? (
          <>
            <SkeletonInicio />
            <Atalhos />
          </>
        ) : (
          <Recarregando ativo={carregando && !dados}>
            <div className="space-y-3 lg:grid lg:grid-cols-12 lg:items-stretch lg:gap-3 lg:space-y-0">
              {ehMesAtual && <div className="lg:col-span-8 [&>*]:h-full"><HeroSaldo saldo={dados?.saldo} /></div>}
              {ehMesAtual && <div className="lg:col-span-4 [&>*]:h-full"><Cofrinho saldo={dados?.saldo} /></div>}
              <div className="lg:col-span-12"><Atalhos /></div>
              <div className="lg:col-span-12"><EntrouSaiuResultado casal={casal} pessoas={pessoas} mes={mes} /></div>
              {ehMesAtual && (
                <>
                  <div className="lg:col-span-12"><PendentesEFaturas saldo={dados?.saldo} cartoes={dados?.cartoes} /></div>
                  <div className="min-w-0 lg:col-span-12">
                  <CartoesInicio
                    cartoes={dados?.cartoes}
                    aoAtualizar={() => {
                      cache.current.delete(mes);
                      setRevalidacao((n) => n + 1);
                    }}
                  />
                  </div>
                </>
              )}

              {erroAcerto && (
                <div
                  role="alert"
                  data-banner="erro-acerto"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-clay/25 bg-clay/8 px-4 py-3 text-sm text-clay lg:col-span-12"
                >
                  <span>{erroAcerto}</span>
                  <button
                    type="button"
                    onClick={() => {
                      cache.current.delete(mes);
                      setRevalidacao((n) => n + 1);
                    }}
                    className="btn-ghost shrink-0 text-sm"
                  >
                    Tentar de novo
                  </button>
                </div>
              )}

              {acerto && (
                <Link
                  href="/dividir"
                  className="card flex flex-wrap items-center justify-between gap-3 p-4 transition-colors hover:bg-pine/[0.03] lg:col-span-12"
                >
                  <span>
                    <span className="eyebrow block">{t("inicio.acertoMes")}</span>
                    <span className="mt-1 block text-sm text-ink/80">
                      {acerto.receber > 0 && (
                        <>
                          {t("inicio.aReceber")}{" "}
                          <strong>
                            <Money valor={acerto.receber} fluxo="neutro" semCor />
                          </strong>
                        </>
                      )}
                      {acerto.receber > 0 && acerto.pagar > 0 && " · "}
                      {acerto.pagar > 0 && (
                        <>
                          {t("nav.aPagar")}{" "}
                          <strong>
                            <Money valor={acerto.pagar} fluxo="neutro" semCor />
                          </strong>
                        </>
                      )}{" "}
                      {t("inicio.pessoasRateio", { n: acerto.pessoas })}
                    </span>
                  </span>
                  <span className="btn-primary text-sm">{t("inicio.verAcerto")}</span>
                </Link>
              )}

              <section className={`space-y-2 lg:flex lg:flex-col ${ehMesAtual ? "lg:col-span-7" : "lg:col-span-12"}`}>
                <div className="flex items-center justify-between">
                  <h2 className="eyebrow">{t("inicio.ultimosLancamentos")}</h2>
                  <Link href="/extrato" className="link-honey text-sm">
                    {t("inicio.verTodos")}
                  </Link>
                </div>
                <div className="card divide-y divide-pine/8 lg:flex-1">
                  {ultimosPorDia.map((grupo) => (
                    <div key={grupo.chave}>
                      <h3 className="eyebrow px-4 pb-1 pt-3">{grupo.rotulo}</h3>
                      <div className="divide-y divide-pine/8">
                        {grupo.itens.map((l) => (
                    <div
                      key={l.id}
                      className="flex w-full items-center gap-1 px-4 py-2.5 lg:py-2 transition-colors hover:bg-pine/[0.03]"
                    >
                      <button
                        type="button"
                        onClick={() => setDetalhe(l)}
                        aria-label={`Ver detalhe de ${l.description}`}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left active:bg-pine/[0.05]"
                      >
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-pine/6 text-base">
                        {l.category?.icon ?? "*"}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-ink">
                          {l.description}
                          {l.installmentNumber && l.installmentTotal && (
                            <span className="chip ml-1.5 bg-pine/8 text-xs text-pine/70">
                              {l.installmentNumber}/{l.installmentTotal}
                            </span>
                          )}
                        </p>
                        <p className="truncate text-xs text-sage">
                          {formatDateBR(l.date)}
                          {l.account?.entity?.name
                            ? ` | ${l.account.entity.name}`
                            : l.account?.name
                              ? ` | ${l.account.name}`
                              : ""}
                        </p>
                      </div>
                          <span className="shrink-0 text-sm font-semibold">
                            <Money valor={l.amount} fluxo="auto" />
                          </span>
                      </button>
                      {podeEstornar({ type: l.type, temEstorno: l.temEstorno }) && (
                        <BotaoEstorno
                          id={l.id}
                          descricao={l.description}
                          parcelado={Boolean(l.installmentGroupId) && (l.installmentTotal ?? 0) > 1}
                          parcelasTotal={l.installmentTotal}
                          aoEstornou={recarregar}
                          aoErro={setErro}
                        />
                      )}
                    </div>
                        ))}
                      </div>
                    </div>
                  ))}
                  {ultimos.length === 0 && (
                    <p className="px-4 py-8 text-center text-sm text-sage">
                      {t("inicio.nenhumLancamento")}
                    </p>
                  )}
                </div>
              </section>

              {ehMesAtual && <div className="lg:col-span-5 [&>*]:h-full"><Patrimonio patrimonio={dados?.patrimonio} /></div>}
            </div>
          </Recarregando>
        )}
      </main>
      {detalhe && (
        <FolhaLancamento
          lancamento={paraDetalhe(detalhe)}
          aoFechar={() => setDetalhe(null)}
          aoEditar={() => setEditando(detalhe)}
          aoEstornar={
            podeEstornar({ type: detalhe.type, temEstorno: detalhe.temEstorno })
              ? async () => {
                  try {
                    const estornou = await estornarLancamentoCliente(detalhe.id, {
                      parcelado: Boolean(detalhe.installmentGroupId) && (detalhe.installmentTotal ?? 0) > 1,
                      descricao: detalhe.description,
                      parcelasTotal: detalhe.installmentTotal,
                    });
                    if (!estornou) return; // cancelou na pergunta do escopo (NOVO-07)
                    recarregar();
                  } catch (e) {
                    setErro(mensagemDeErro(e));
                  }
                }
              : undefined
          }
          motivoEstornar={
            motivoNaoEstornar({ type: detalhe.type, temEstorno: detalhe.temEstorno }) ?? undefined
          }
          aoApagar={async () => {
            const exclusaoId = await apagarLancamento(paraDetalhe(detalhe));
            if (exclusaoId !== null) {
              cache.current.delete(mes);
              setRevalidacao((n) => n + 1);
            }
            return exclusaoId;
          }}
        />
      )}
      {editando && (
        <EditarLancamentoFolha
          lancamento={{ ...paraDetalhe(editando), accountId: editando.accountId, categoryId: editando.categoryId }}
          aoFechar={() => setEditando(null)}
          aoSalvar={() => {
            cache.current.delete(mes);
            setRevalidacao((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}
