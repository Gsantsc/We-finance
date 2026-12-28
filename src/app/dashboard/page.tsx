"use client";
// Dashboard: topico proprio de visoes. Filtros de periodo + comparativo com
// o periodo anterior de mesmo tamanho; cada grafico tem eixo rotulado,
// valores nas barras e caixinha de detalhes (hover no computador, foco no
// teclado e toque no celular) com os microdados daquele ponto. Tocar/clicar
// de novo abre a composicao (drill-down) logo abaixo, sem sair da tela.
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import NavBar from "@/components/NavBar";
import Money from "@/components/Money";
import ErroBanner from "@/components/ErroBanner";
import { getJson, mensagemDeErro } from "@/lib/http";
import { formatarDinheiro } from "@/lib/dinheiro";
import { tituloDoMes, rotuloMesCurtoI18n } from "@/lib/i18n";
import { addMonthKey, dataDeHojeSP, mesDeHojeSP } from "@/lib/rules";
import {
  marcasEixo, preencherFluxoDiario, valorCurtoGrafico, variacaoPct,
} from "@/lib/dashboardVisoesCalc";

type Serie = { month: string; receitas: number; despesas: number; liquido: number };
type Item = { id: string; date: string; month: string; type: string; valor: number;
  descricao: string; categoriaId: string | null; categoria: string; contaId: string; conta: string };
type Dados = {
  periodo: { meses: number; inicio: string; fim: string; inicioAnterior: string; fimAnterior: string };
  totais: Record<string, number>; serie: Serie[]; serieAnterior: Serie[];
  fluxo: { date: string; entradas: number; saidas: number; acumulado: number }[];
  projecao: { month: string; fixas: number; parcelas: number; total: number; receitasFixas: number; liquido: number }[];
  categorias: { id: string | null; nome: string; icone: string | null; atual: number; anterior: number; qtd: number }[];
  contas: { id: string; nome: string; tipo: string; saldo: number; limite: number | null;
    entradas: number; saidas: number; saidasAnterior: number; rendimento: number }[];
  cartoes: any[]; metas: any[]; recorrencias: any[]; itens: Item[];
};
type Drill = { titulo: string; itens: Item[]; href?: string } | null;

// Caixinha de detalhes: titulo + linhas rotulo/valor + explicacao curta.
type LinhaTip = { rotulo: string; valor: string; cor?: string };
type Tip = {
  id: string; titulo: string; linhas: LinhaTip[]; explicacao?: string; acao?: string;
  x: number; y: number; abaixo: boolean; fixo: boolean;
};
type TipProps = Record<string, unknown>;

const pct = (a: number, b: number) => {
  const v = variacaoPct(a, b);
  return v == null ? "novo" : `${v >= 0 ? "▲" : "▼"} ${Math.abs(v).toFixed(0)}% vs anterior`;
};
const sinal = (t: string): "saida" | "entrada" => (t === "expense" ? "saida" : "entrada");
const dataBR = (d: string) => d.split("-").reverse().join("/");
const linha = (rotulo: string, valor: string, cor?: string): LinhaTip => ({ rotulo, valor, cor });

/** Eixo Y com marcas de valor (topo -> base) ao lado do grafico de barras. */
function EixoY({ max, min = 0, altura = "h-44" }: { max: number; min?: number; altura?: string }) {
  return (
    <div className={`flex ${altura} w-14 shrink-0 flex-col justify-between pb-0 pr-2 text-right`} aria-hidden>
      {marcasEixo(max, min).map((v, i) => (
        <span key={i} className={`text-[10px] leading-none ${v === 0 ? "font-semibold text-ink" : "text-sage"}`}>
          {valorCurtoGrafico(v)}
        </span>
      ))}
    </div>
  );
}

/** Escala sob uma barra horizontal: 0 · metade · maximo. */
function EixoX({ max, sufixo = "" }: { max: number; sufixo?: string }) {
  return (
    <span className="mt-0.5 flex justify-between text-[10px] leading-none text-sage" aria-hidden>
      <span>0{sufixo}</span>
      <span>{valorCurtoGrafico(max / 2)}{sufixo}</span>
      <span>{valorCurtoGrafico(max)}{sufixo}</span>
    </span>
  );
}

function Legenda({ itens }: { itens: [string, string][] }) {
  return (
    <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-sage">
      {itens.map(([cor, rotulo]) => (
        <span key={rotulo} className="inline-flex items-center gap-1.5">
          <span className={`inline-block h-2.5 w-2.5 rounded-sm ${cor}`} />{rotulo}
        </span>
      ))}
    </div>
  );
}

function Barras({ dados, comparar, anterior, onMes, tipProps }: {
  dados: Serie[]; comparar: boolean; anterior: Serie[]; onMes: (m: Serie) => void;
  tipProps: (id: string, titulo: string, linhas: LinhaTip[], explicacao?: string, acao?: string) => TipProps;
}) {
  const max = Math.max(1, ...dados.flatMap((d) => [d.receitas, d.despesas]),
    ...(comparar ? anterior.map((d) => d.despesas) : []));
  const barra = (valor: number, classe: string, rotulo: string) => (
    <span className="flex h-full w-4 flex-col items-center justify-end">
      <span className="mb-0.5 text-[9px] font-medium leading-none text-sage">{valorCurtoGrafico(valor)}</span>
      <span className={`w-3.5 rounded-t ${classe}`} style={{ height: `max(2px, calc(${(valor / max) * 100}% - 14px))` }}
        role="img" aria-label={`${rotulo} ${formatarDinheiro(valor)}`} />
    </span>
  );
  return (
    <div className="flex">
      <EixoY max={max} />
      <div className="min-w-0 flex-1 overflow-x-auto pb-1">
        <div className="relative flex min-w-full items-end gap-2" style={{ width: "max-content" }}>
          <div className="pointer-events-none absolute inset-x-0 top-0 h-44" aria-hidden>
            {marcasEixo(max).map((_, i) => (
              <span key={i} className="absolute inset-x-0 border-t border-dashed border-black/10"
                style={{ top: `${(i / 4) * 100}%` }} />
            ))}
          </div>
          {dados.map((d, i) => (
            <button key={d.month} onClick={() => onMes(d)} className="group relative min-w-[68px] flex-1 text-center"
              aria-label={`${tituloDoMes(d.month)}: entradas ${formatarDinheiro(d.receitas)}, saídas ${formatarDinheiro(d.despesas)}`}
              {...tipProps(`evolucao-${d.month}`, tituloDoMes(d.month), [
                linha("Entradas", formatarDinheiro(d.receitas, "entrada"), "text-emerald-300"),
                linha("Saídas", formatarDinheiro(d.despesas, "saida"), "text-red-300"),
                linha("Resultado do mês", formatarDinheiro(d.liquido)),
                ...(comparar && anterior[i] ? [
                  linha(`Saídas em ${tituloDoMes(anterior[i].month)}`, formatarDinheiro(anterior[i].despesas, "saida")),
                  linha("Variação das saídas", pct(d.despesas, anterior[i].despesas)),
                ] : []),
              ], "Resultado = entradas − saídas do mês (estorno abate a saída).",
              "Clique/toque de novo para ver os lançamentos do mês.")}>
              <span className="flex h-44 items-end justify-center gap-1">
                {barra(d.receitas, "bg-emerald-700/85 group-hover:bg-emerald-600", "Entradas")}
                {barra(d.despesas, "bg-red-800/80 group-hover:bg-red-700", "Saídas")}
                {comparar && anterior[i] && barra(anterior[i].despesas,
                  "border-2 border-dashed border-red-800/50 bg-transparent", "Saídas do período anterior")}
              </span>
              <span className="mt-1 block text-[11px] font-medium text-ink">{rotuloMesCurtoI18n(d.month)}</span>
              <span className="block text-[11px]"><Money valor={d.liquido} /></span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function Linha({ nome, valor, anterior, max, comparar, onClick, extra, tip }: any) {
  return (
    <button onClick={onClick} className="block w-full py-1.5 text-left" {...(tip ?? {})}>
      <span className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 truncate text-ink">{nome} <span className="text-sage">›</span></span>
        <span className="shrink-0"><Money valor={valor} fluxo="saida" />
          {comparar && <span className="ml-2 text-xs text-sage">{pct(valor, anterior)}</span>}</span>
      </span>
      <span className="relative mt-1 block h-2.5 rounded bg-black/5">
        <span className="absolute inset-y-0 left-0 rounded bg-pine/85" style={{ width: `${max ? (valor / max) * 100 : 0}%` }} />
        {comparar && anterior > 0 && <span className="absolute inset-y-[-2px] w-0.5 bg-amber-600" style={{ left: `${Math.min(100, (anterior / max) * 100)}%` }} />}
      </span>
      <EixoX max={max} />
      {extra && <span className="mt-0.5 block text-xs text-sage">{extra}</span>}
    </button>
  );
}

export default function Dashboard() {
  const [mes, setMes] = useState(mesDeHojeSP());
  const [meses, setMeses] = useState(6);
  const [comparar, setComparar] = useState(true);
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [drill, setDrill] = useState<Drill>(null);
  const [aba, setAba] = useState("geral");
  const [tip, setTip] = useState<Tip | null>(null);
  const suprimirClique = useRef<string | null>(null);
  const ultimoPonteiro = useRef<string>("mouse");

  useEffect(() => {
    let vivo = true;
    getJson<Dados>(`/api/visoes?mes=${mes}&meses=${meses}`)
      .then((d) => { if (vivo) { setDados(d); setErro(null); } })
      .catch((e) => { if (vivo) setErro(mensagemDeErro(e)); });
    return () => { vivo = false; };
  }, [mes, meses]);

  // Caixinha some ao rolar/redimensionar/Esc: ela e ancorada no ponto, nao
  // pode ficar flutuando longe do grafico que a abriu.
  useEffect(() => {
    if (!tip) return;
    const fechar = () => setTip(null);
    const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") fechar(); };
    window.addEventListener("scroll", fechar, true);
    window.addEventListener("resize", fechar);
    window.addEventListener("keydown", tecla);
    return () => {
      window.removeEventListener("scroll", fechar, true);
      window.removeEventListener("resize", fechar);
      window.removeEventListener("keydown", tecla);
    };
  }, [tip]);

  const mostrarTip = (id: string, titulo: string, linhas: LinhaTip[],
    explicacao: string | undefined, acao: string | undefined,
    alvo: HTMLElement, fixo: boolean) => {
    const r = alvo.getBoundingClientRect();
    const largura = Math.min(300, window.innerWidth - 16);
    const x = Math.max(8, Math.min(r.left + r.width / 2 - largura / 2, window.innerWidth - largura - 8));
    const abaixo = r.top < 240;
    setTip({ id, titulo, linhas, explicacao, acao, x, y: abaixo ? r.bottom + 8 : r.top - 8, abaixo, fixo });
  };

  // Hover (mouse/caneta) e foco mostram; no toque, o primeiro toque fixa a
  // caixinha e o segundo executa a acao (composicao/navegacao).
  const tipProps = (id: string, titulo: string, linhas: LinhaTip[],
    explicacao?: string, acao?: string): TipProps => ({
    "aria-describedby": tip?.id === id ? "dashboard-tooltip" : undefined,
    onPointerEnter: (e: React.PointerEvent<HTMLElement>) => {
      ultimoPonteiro.current = e.pointerType;
      if (e.pointerType === "mouse" || e.pointerType === "pen")
        mostrarTip(id, titulo, linhas, explicacao, acao, e.currentTarget, false);
    },
    onPointerLeave: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType !== "touch") setTip((t) => (t?.id === id && !t.fixo ? null : t));
    },
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      if (ultimoPonteiro.current !== "touch")
        mostrarTip(id, titulo, linhas, explicacao, acao, e.currentTarget, false);
    },
    onBlur: () => setTip((t) => (t?.id === id && !t.fixo ? null : t)),
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      ultimoPonteiro.current = e.pointerType;
      if (e.pointerType !== "touch") return;
      if (tip?.id === id && tip.fixo) return; // segundo toque: deixa a acao acontecer
      suprimirClique.current = id;
      mostrarTip(id, titulo, linhas, explicacao, acao, e.currentTarget, true);
    },
    onClickCapture: (e: React.MouseEvent<HTMLElement>) => {
      if (suprimirClique.current === id) {
        suprimirClique.current = null;
        e.preventDefault();
        e.stopPropagation();
      } else if (ultimoPonteiro.current !== "touch" || (tip?.id === id && tip.fixo)) {
        // Segundo toque executa a acao e fecha a caixinha, para ela nao
        // ficar cobrindo a composicao que acabou de abrir.
        setTip(null);
      }
    },
  });

  const cofrinhos = useMemo(() => dados?.contas.filter((c) => c.tipo === "INVESTIMENTO") ?? [], [dados]);
  const contas = useMemo(() => dados?.contas.filter((c) => c.tipo !== "CARTAO" && c.tipo !== "INVESTIMENTO") ?? [], [dados]);
  const maxCat = Math.max(1, ...(dados?.categorias.map((c) => c.atual) ?? [1]));
  const maxConta = Math.max(1, ...(dados?.contas.map((c) => c.saidas) ?? [1]));
  const maxProj = Math.max(1, ...(dados?.projecao.map((p) => p.total) ?? [1]));
  const maxRec = Math.max(1, ...(dados?.recorrencias.map((r: any) => r.valor) ?? [1]));
  const fluxoDias = useMemo(() => {
    if (!dados) return [];
    const hoje = dataDeHojeSP();
    const ateDia = mes === hoje.slice(0, 7) ? Number(hoje.slice(8, 10)) : undefined;
    return preencherFluxoDiario(mes, dados.fluxo, ateDia);
  }, [dados, mes]);
  const maxFluxo = Math.max(1, ...fluxoDias.map((f) => f.acumulado));
  const minFluxo = Math.min(0, ...fluxoDias.map((f) => f.acumulado));
  const faixaFluxo = maxFluxo - minFluxo || 1;

  const abrir = (titulo: string, filtro: (i: Item) => boolean, href?: string) =>
    setDrill({ titulo, itens: (dados?.itens ?? []).filter(filtro).slice(0, 30), href });

  const abas = [["geral", "Visão geral"], ["categorias", "Categorias"], ["contas", "Contas e cartões"],
    ["cofrinho", "Cofrinho e metas"], ["recorrencias", "Recorrências"], ["fluxo", "Fluxo e projeção"]] as const;

  return (
    <>
      {/* VIS-08 (lista do Gabriel, 27/12/2026): o NavBar morava DENTRO do
          <main> so nesta tela - a barra herdava a margem/max-width do main,
          descia e encostava no titulo (PC e celular). Mesmo layout das
          outras telas: NavBar irmao do <main>, nunca filho. */}
      <NavBar />
    <main className="mx-auto w-full max-w-[1680px] px-4 pb-28 pt-4 lg:pb-10">
      <h1 className="font-serif text-3xl text-ink">Dashboard</h1>
      <p className="text-sm text-sage">
        Visões do seu dinheiro — passe o mouse ou toque num gráfico para ver os detalhes;
        toque de novo para abrir a composição.
      </p>

      <div className="card mt-4 flex flex-wrap items-center gap-2 p-3">
        <button className="rounded-full border px-3 py-1.5 text-sm" onClick={() => setMes(addMonthKey(mes, -1))}>‹</button>
        <strong className="text-sm">{tituloDoMes(mes)}</strong>
        <button className="rounded-full border px-3 py-1.5 text-sm" onClick={() => setMes(addMonthKey(mes, 1))}>›</button>
        {[1, 3, 6, 12].map((n) => (
          <button key={n} onClick={() => setMeses(n)}
            className={`rounded-full px-3 py-1.5 text-sm ${meses === n ? "bg-pine text-cream" : "border"}`}>
            {n === 1 ? "Mês" : `${n} meses`}</button>
        ))}
        <label className="ml-auto flex items-center gap-2 text-sm">
          <input type="checkbox" checked={comparar} onChange={(e) => setComparar(e.target.checked)} />
          Comparar com período anterior</label>
      </div>

      <nav className="mt-3 flex gap-2 overflow-x-auto pb-1" aria-label="Visões do dashboard">
        {abas.map(([id, rotulo]) => (
          <button key={id} onClick={() => setAba(id)}
            className={`shrink-0 rounded-full px-3.5 py-2 text-sm ${aba === id ? "bg-pine font-medium text-cream" : "border bg-white/60"}`}>
            {rotulo}</button>
        ))}
      </nav>

      {erro && <ErroBanner mensagem={erro} />}
      {!dados && !erro && <p className="card mt-4 p-8 text-center text-sm text-sage">Carregando visões…</p>}

      {/* UX-14: sem lancamento no periodo, nada de grafico de zeros
          ("▲ 0% vs anterior", eixo 0-1): convite para o primeiro gasto. */}
      {dados && dados.itens.length === 0 && dados.totais.receitas === 0 && dados.totais.despesas === 0 && (
        <section className="card mt-4 p-8 text-center">
          <h2 className="font-serif text-2xl text-ink">Lance seu primeiro gasto</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-sage">
            Ainda não há lançamentos neste período. Quando você lançar, os gráficos,
            comparações e visões aparecem aqui — sem zeros de mentira.
          </p>
          <Link href="/novo" className="btn-primary mt-5 inline-block">+ Lançar agora</Link>
        </section>
      )}

      {dados && !(dados.itens.length === 0 && dados.totais.receitas === 0 && dados.totais.despesas === 0) && (
        <>
          <section className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {([["Entradas", dados.totais.receitas, dados.totais.receitasAnterior, "entrada"],
               ["Saídas", dados.totais.despesas, dados.totais.despesasAnterior, "saida"],
               ["Resultado", dados.totais.liquido, dados.totais.liquidoAnterior, "auto"],
               ["Média de saída/mês", dados.totais.despesas / (dados.totais.mesesMedia ?? dados.periodo.meses),
                dados.totais.despesasAnterior / (dados.totais.mesesMediaAnterior ?? dados.periodo.meses), "saida"]] as const).map(([r, v, ant, f]) => (
              <button key={r} className="card p-4 text-left"
                onClick={() => abrir(r, (i) => r === "Entradas" ? i.type === "income" : i.type !== "income", "/extrato")}
                {...tipProps(`resumo-${r}`, `${r} — ${tituloDoMes(dados.periodo.inicio)} a ${tituloDoMes(dados.periodo.fim)}`, [
                  linha("Período atual", formatarDinheiro(v, f)),
                  linha("Período anterior", formatarDinheiro(ant, f)),
                  linha("Variação", pct(v, ant)),
                  linha("Meses no período", String(dados.periodo.meses)),
                ], r === "Resultado" ? "Entradas − saídas (estorno abate a saída; transferência não entra)."
                  : r === "Média de saída/mês" ? "Saídas do período divididas pelos meses desde o primeiro lançamento (mês vazio de antes de usar não entra)."
                  : "Soma dos lançamentos do período escolhido.",
                "Clique/toque de novo para ver a composição.")}>
                <span className="text-xs uppercase tracking-wide text-sage">{r} ›</span>
                <span className="mt-1 block text-lg font-semibold"><Money valor={v} fluxo={f} /></span>
                {comparar && <span className="text-xs text-sage">{pct(v, ant)}</span>}
              </button>
            ))}
          </section>

          {drill && (
            <section className="card mt-4 border-l-4 border-l-amber-600 p-4" aria-live="polite">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-serif text-xl text-ink">Composição — {drill.titulo}</h2>
                <button onClick={() => setDrill(null)} aria-label="Fechar composição" className="px-2 text-lg">✕</button>
              </div>
              {drill.itens.length === 0
                ? <p className="py-4 text-sm text-sage">Nenhum lançamento neste recorte.</p>
                : <ul className="divide-y">{drill.itens.map((i) => (
                    <li key={i.id} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                      <span className="min-w-0"><span className="block truncate">{i.descricao}</span>
                        <span className="text-xs text-sage">{dataBR(i.date)} · {i.categoria} · {i.conta}</span></span>
                      <Money valor={i.valor} fluxo={sinal(i.type)} />
                    </li>))}</ul>}
              {drill.href && <Link className="mt-2 inline-block text-sm font-medium text-pine underline" href={drill.href}>Abrir no Extrato ›</Link>}
            </section>
          )}

          {(aba === "geral" || aba === "fluxo") && (
            <section className="card mt-4 p-4">
              <h2 className="font-serif text-xl text-ink">Evolução mês a mês</h2>
              <Legenda itens={[["bg-emerald-700/85", "Entradas"], ["bg-red-800/80", "Saídas"],
                ...(comparar ? [["border-2 border-dashed border-red-800/50", "Saídas do período anterior"] as [string, string]] : [])]} />
              <Barras dados={dados.serie} anterior={dados.serieAnterior} comparar={comparar} tipProps={tipProps}
                onMes={(m) => abrir(tituloDoMes(m.month), (i) => i.month === m.month, `/extrato?mes=${m.month}`)} />
              <p className="mt-1 text-[11px] text-sage">Eixo da esquerda em R$ (abreviado) · valor sobre cada barra · sob o mês, o resultado.</p>
            </section>
          )}

          {(aba === "geral" || aba === "categorias") && (
            <section className="card mt-4 p-4">
              <h2 className="font-serif text-xl text-ink">Gastos por categoria</h2>
              <p className="text-xs text-sage">Líquido de estornos{comparar ? " · traço âmbar = período anterior" : ""} · escala sob cada barra.</p>
              {dados.categorias.length === 0 && <p className="py-6 text-center text-sm text-sage">Sem gastos no período.</p>}
              <div className="lg:grid lg:grid-cols-2 lg:gap-x-8">
                {dados.categorias.map((c) => (
                  <Linha key={c.id ?? c.nome} nome={`${c.icone ?? ""} ${c.nome}`} valor={c.atual}
                    anterior={c.anterior} max={maxCat} comparar={comparar}
                    extra={`${c.qtd} lançamento(s) · ${dados.totais.despesas ? ((c.atual / dados.totais.despesas) * 100).toFixed(0) : 0}% das saídas`}
                    tip={tipProps(`categoria-${c.id ?? c.nome}`, c.nome, [
                      linha("Gasto no período", formatarDinheiro(c.atual, "saida"), "text-red-300"),
                      linha("Período anterior", formatarDinheiro(c.anterior, "saida")),
                      linha("Variação", pct(c.atual, c.anterior)),
                      linha("Lançamentos", String(c.qtd)),
                      linha("Média por lançamento", formatarDinheiro(c.qtd ? c.atual / c.qtd : 0, "saida")),
                      linha("Parte das saídas", `${dados.totais.despesas ? ((c.atual / dados.totais.despesas) * 100).toFixed(1) : 0}%`),
                    ], "Gasto líquido: estorno abate a categoria da compra original.",
                    "Clique/toque de novo para ver os lançamentos.")}
                    onClick={() => abrir(c.nome, (i) => i.categoriaId === c.id && i.type !== "income",
                      c.id ? `/extrato?categoria=${c.id}` : "/extrato")} />
                ))}
              </div>
            </section>
          )}

          {(aba === "geral" || aba === "contas") && (
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              <section className="card p-4">
                <h2 className="font-serif text-xl text-ink">Contas</h2>
                <p className="text-xs text-sage">Barra = saídas do período{comparar ? " · traço âmbar = período anterior" : ""}.</p>
                {contas.map((c) => (
                  <Linha key={c.id} nome={c.nome} valor={c.saidas} anterior={c.saidasAnterior}
                    max={maxConta} comparar={comparar}
                    extra={`Saldo ${formatarDinheiro(c.saldo)} · entradas ${formatarDinheiro(c.entradas, "entrada")}`}
                    tip={tipProps(`conta-${c.id}`, c.nome, [
                      linha("Saldo atual", formatarDinheiro(c.saldo)),
                      linha("Entradas no período", formatarDinheiro(c.entradas, "entrada"), "text-emerald-300"),
                      linha("Saídas no período", formatarDinheiro(c.saidas, "saida"), "text-red-300"),
                      linha("Saídas no anterior", formatarDinheiro(c.saidasAnterior, "saida")),
                      linha("Resultado na conta", formatarDinheiro(c.entradas - c.saidas)),
                    ], "Saídas líquidas de estorno; transferência entre contas não é entrada nem saída.",
                    "Clique/toque de novo para ver os lançamentos.")}
                    onClick={() => abrir(c.nome, (i) => i.contaId === c.id, "/contas")} />
                ))}
                {contas.length === 0 && <p className="py-4 text-sm text-sage">Nenhuma conta cadastrada.</p>}
              </section>
              <section className="card p-4">
                <h2 className="font-serif text-xl text-ink">Cartões</h2>
                <p className="text-xs text-sage">Barra = uso do limite.</p>
                {dados.cartoes.map((c: any) => {
                  const uso = c.resumo?.usoLimitePct ?? null;
                  const fa = c.resumo?.faturaAberta, fp = c.resumo?.faturaAPagar;
                  return (
                    <button key={c.id} className="block w-full py-2 text-left"
                      onClick={() => abrir(c.name, (i) => i.contaId === c.id, "/contas")}
                      {...tipProps(`cartao-${c.id}`, c.name, [
                        linha("Devido agora", formatarDinheiro(c.resumo?.devido ?? 0, "saida"), "text-red-300"),
                        ...(fp ? [linha(`Fatura a pagar (${tituloDoMes(fp.mesFatura)})`,
                          `${formatarDinheiro(fp.restante, "saida")} · vence ${dataBR(fp.vencimento)}`)] : []),
                        ...(fa ? [linha(`Fatura aberta (${tituloDoMes(fa.mesFatura)})`,
                          `${formatarDinheiro(fa.total, "saida")} · fecha ${dataBR(fa.fechamento)}`)] : []),
                        linha("Futuras (inclui a aberta)", formatarDinheiro(c.resumo?.futuras ?? 0, "saida")),
                        linha("Limite total", c.cardLimit != null ? formatarDinheiro(c.cardLimit) : "sem limite cadastrado"),
                        linha("Limite disponível", formatarDinheiro(c.resumo?.limiteDisponivel ?? 0, "entrada")),
                        ...(uso != null ? [linha("Uso do limite", `${uso.toFixed(1)}%`)] : []),
                      ], "Devido = tudo que ainda falta pagar no cartão. Futuras incluem a fatura aberta (a próxima) e as parcelas que ainda vêm.",
                      "Clique/toque de novo para ver os lançamentos.")}>
                      <span className="flex justify-between gap-3 text-sm"><span>{c.name} ›</span>
                        <span><Money valor={c.resumo?.devido ?? 0} fluxo="saida" />
                          {uso != null && <span className="ml-2 text-xs text-sage">{uso.toFixed(0)}% do limite</span>}</span></span>
                      {uso != null && <>
                        <span className="mt-1 block h-2.5 rounded bg-black/5">
                          <span className={`block h-full rounded ${uso > 80 ? "bg-red-800" : "bg-pine/85"}`} style={{ width: `${Math.min(100, uso)}%` }} /></span>
                        <span className="mt-0.5 flex justify-between text-[10px] leading-none text-sage" aria-hidden>
                          <span>0%</span><span>50%</span><span>100%{c.cardLimit != null ? ` = ${valorCurtoGrafico(c.cardLimit)}` : ""}</span></span>
                      </>}
                      <span className="text-xs text-sage">
                        disponível {formatarDinheiro(c.resumo?.limiteDisponivel ?? 0)} · futuras {formatarDinheiro(c.resumo?.futuras ?? 0)}</span>
                    </button>);
                })}
                {dados.cartoes.length === 0 && <p className="py-4 text-sm text-sage">Nenhum cartão cadastrado.</p>}
              </section>
            </div>
          )}

          {(aba === "geral" || aba === "cofrinho") && (
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              <section className="card p-4">
                <h2 className="font-serif text-xl text-ink">Cofrinho</h2>
                <p className="text-xs text-sage">Barra = saldo · trecho âmbar = rendimento acumulado.</p>
                {cofrinhos.map((c) => {
                  const guardado = c.saldo - c.rendimento;
                  const pctRend = c.saldo > 0 ? Math.min(100, (c.rendimento / c.saldo) * 100) : 0;
                  return (
                    <button key={c.id} className="block w-full py-2 text-left"
                      onClick={() => abrir(c.nome, (i) => i.contaId === c.id, "/contas")}
                      {...tipProps(`cofrinho-${c.id}`, c.nome, [
                        linha("Saldo", formatarDinheiro(c.saldo)),
                        linha("Guardado (aportes − retiradas)", formatarDinheiro(guardado)),
                        linha("Rendimento acumulado", formatarDinheiro(c.rendimento, "entrada"), "text-emerald-300"),
                        linha("Rendimento sobre o saldo", `${pctRend.toFixed(1)}%`),
                        linha("Entradas no período", formatarDinheiro(c.entradas, "entrada")),
                        linha("Saídas no período", formatarDinheiro(c.saidas, "saida")),
                      ], "Cofrinho fica fora do saldo disponível e dentro do patrimônio.",
                      "Clique/toque de novo para ver os lançamentos.")}>
                      <span className="flex justify-between text-sm"><span>🐷 {c.nome} ›</span><Money valor={c.saldo} /></span>
                      <span className="mt-1 flex h-2.5 overflow-hidden rounded bg-black/5">
                        <span className="bg-pine/85" style={{ width: `${100 - pctRend}%` }} />
                        <span className="bg-amber-600" style={{ width: `${pctRend}%` }} />
                      </span>
                      <EixoX max={Math.max(c.saldo, 0)} />
                      <span className="text-xs text-sage">Guardado {formatarDinheiro(guardado)} ·
                        rendimento {formatarDinheiro(c.rendimento, "entrada")} ({pctRend.toFixed(1)}%)</span>
                    </button>);
                })}
                {cofrinhos.length === 0 && <p className="py-4 text-sm text-sage">Nenhum cofrinho/investimento.</p>}
              </section>
              <section className="card p-4">
                <h2 className="font-serif text-xl text-ink">Metas</h2>
                <p className="text-xs text-sage">Barra = quanto já guardou da meta.</p>
                {dados.metas.map((m: any) => (
                  <Link key={m.id} href="/metas" className="block py-2"
                    {...tipProps(`meta-${m.id}`, m.name, [
                      linha("Já guardado", formatarDinheiro(m.currentAmount, "entrada"), "text-emerald-300"),
                      linha("Meta", formatarDinheiro(m.targetAmount)),
                      linha("Faltam", formatarDinheiro(m.restante, "saida")),
                      linha("Progresso", `${m.percent}%`),
                      ...(m.deadline ? [linha("Prazo", dataBR(String(m.deadline).slice(0, 10)))] : []),
                    ], undefined, "Clique/toque de novo para abrir as metas.")}>
                    <span className="flex justify-between text-sm"><span>{m.name} ›</span>
                      <span><Money valor={m.currentAmount} /> / <Money valor={m.targetAmount} />
                        <span className="ml-2 text-xs text-sage">{m.percent}%</span></span></span>
                    <span className="mt-1 block h-2.5 rounded bg-black/5">
                      <span className="block h-full rounded bg-amber-600" style={{ width: `${Math.min(100, m.percent)}%` }} /></span>
                    <EixoX max={m.targetAmount} />
                    <span className="text-xs text-sage">Faltam {formatarDinheiro(m.restante)}</span>
                  </Link>
                ))}
                {dados.metas.length === 0 && <p className="py-4 text-sm text-sage">Nenhuma meta cadastrada.</p>}
              </section>
            </div>
          )}

          {(aba === "geral" || aba === "recorrencias") && (
            <section className="card mt-4 p-4">
              <h2 className="font-serif text-xl text-ink">Recorrências</h2>
              <p className="text-xs text-sage">
                Fixas ativas: saída {formatarDinheiro(dados.recorrencias.filter((r: any) => r.estado === "ativa" && r.tipo !== "receita").reduce((s: number, r: any) => s + r.valor, 0), "saida")}/mês ·
                entrada {formatarDinheiro(dados.recorrencias.filter((r: any) => r.estado === "ativa" && r.tipo === "receita").reduce((s: number, r: any) => s + r.valor, 0), "entrada")}/mês ·
                barra = valor mensal de cada uma</p>
              <div className="lg:grid lg:grid-cols-2 lg:gap-x-8">
                {dados.recorrencias.map((r: any) => (
                  <Link key={r.id} href="/vencimentos" className="block py-2 text-sm"
                    {...tipProps(`recorrencia-${r.id}`, r.nome, [
                      linha(r.tipo === "receita" ? "Recebe por mês" : "Paga por mês",
                        formatarDinheiro(r.valor, r.tipo === "receita" ? "entrada" : "saida")),
                      linha("Dia do mês", String(r.dia)),
                      linha("Estado", r.estado),
                      ...(r.conta ? [linha("Conta/cartão", r.conta)] : []),
                      ...(r.categoria ? [linha("Categoria", r.categoria)] : []),
                      ...(r.totalParcelas ? [
                        linha("Parcelas pagas", `${r.pagas} de ${r.totalParcelas}`),
                        linha("Faltam", `${r.faltam} × ${formatarDinheiro(r.valor)} = ${formatarDinheiro(r.faltam * r.valor)}`),
                      ] : [linha("Em 12 meses", formatarDinheiro(r.valor * 12))]),
                    ], undefined, "Clique/toque de novo para abrir Contas a pagar.")}>
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0"><span className="block truncate">🔁 {r.nome} ›</span>
                        <span className="text-xs text-sage">dia {r.dia} · {r.estado}{r.conta ? ` · ${r.conta}` : ""}
                          {r.totalParcelas ? ` · ${r.pagas}/${r.totalParcelas} pagas, faltam ${r.faltam}` : ""}</span></span>
                      <Money valor={r.valor} fluxo={r.tipo === "receita" ? "entrada" : "saida"} />
                    </span>
                    <span className="mt-1 block h-2 rounded bg-black/5">
                      <span className={`block h-full rounded ${r.tipo === "receita" ? "bg-emerald-700/85" : "bg-pine/85"}`}
                        style={{ width: `${(r.valor / maxRec) * 100}%` }} /></span>
                    <EixoX max={maxRec} sufixo="/mês" />
                  </Link>
                ))}
              </div>
              {dados.recorrencias.length === 0 && <p className="py-4 text-sm text-sage">Nenhuma recorrência cadastrada.</p>}
            </section>
          )}

          {(aba === "geral" || aba === "fluxo") && (
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              <section className="card p-4">
                <h2 className="font-serif text-xl text-ink">Fluxo acumulado — {tituloDoMes(mes)}</h2>
                <p className="text-xs text-sage">
                  Cada barra é um dia: quanto entrou − saiu acumulado até aquele dia.
                  Passe o mouse ou toque num dia para ver entradas, saídas e o acumulado.
                </p>
                {fluxoDias.length > 0 && (
                  <>
                    <div className="mt-3 flex">
                      <EixoY max={maxFluxo} min={minFluxo} altura="h-36" />
                      <div className="relative min-w-0 flex-1">
                        <div className="pointer-events-none absolute inset-x-0 top-0 h-36" aria-hidden>
                          {marcasEixo(maxFluxo, minFluxo).map((v, i) => (
                            <span key={i} className={`absolute inset-x-0 border-t ${v === 0 ? "border-black/30" : "border-dashed border-black/10"}`}
                              style={{ top: `${(i / 4) * 100}%` }} />
                          ))}
                        </div>
                        <div className="relative flex h-36 items-stretch gap-[2px]">
                          {fluxoDias.map((f) => {
                            const dia = Number(f.date.slice(8, 10));
                            const altura = Math.max(2, (Math.abs(f.acumulado) / faixaFluxo) * 100);
                            const topo = f.acumulado >= 0
                              ? ((maxFluxo - f.acumulado) / faixaFluxo) * 100
                              : (maxFluxo / faixaFluxo) * 100;
                            const ultimo = f.date === fluxoDias[fluxoDias.length - 1].date;
                            return (
                              <button key={f.date} className="group relative min-w-[6px] flex-1"
                                aria-label={`${dataBR(f.date)}: acumulado ${formatarDinheiro(f.acumulado)}`}
                                onClick={() => abrir(dataBR(f.date), (i) => i.date === f.date, `/extrato?mes=${mes}`)}
                                {...tipProps(`fluxo-${f.date}`, dataBR(f.date), [
                                  linha("Entradas no dia", formatarDinheiro(f.entradas, "entrada"), "text-emerald-300"),
                                  linha("Saídas no dia", formatarDinheiro(f.saidas, "saida"), "text-red-300"),
                                  linha("Resultado do dia", formatarDinheiro(f.entradas - f.saidas)),
                                  linha("Acumulado até o dia", formatarDinheiro(f.acumulado)),
                                ], f.entradas === 0 && f.saidas === 0
                                  ? "Sem movimento neste dia — o acumulado só foi carregado."
                                  : "Acumulado = soma de entradas − saídas desde o dia 1 do mês.",
                                "Clique/toque de novo para ver os lançamentos do dia.")}>
                                <span className={`absolute inset-x-0 rounded-t group-hover:bg-amber-600 ${f.acumulado < 0 ? "bg-red-800/80" : "bg-pine/80"}`}
                                  style={{ top: `${topo}%`, height: `${altura}%` }} />
                                {(dia === 1 || dia % 5 === 0 || ultimo) && (
                                  <span className="absolute inset-x-0 -bottom-5 text-center text-[10px] leading-none text-sage">{dia}</span>
                                )}
                                {ultimo && (
                                  <span className="absolute inset-x-0 -top-1 text-center text-[10px] font-semibold leading-none text-ink">
                                    {valorCurtoGrafico(f.acumulado)}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                        <p className="mt-6 text-[11px] text-sage">
                          Eixo de baixo = dia do mês · esquerda = acumulado em R$ (abreviado) ·
                          último dia: <strong className="text-ink">{formatarDinheiro(fluxoDias[fluxoDias.length - 1].acumulado)}</strong>
                        </p>
                      </div>
                    </div>
                  </>
                )}
                {fluxoDias.length === 0 && <p className="py-4 text-sm text-sage">Sem movimento neste mês.</p>}
              </section>
              <section className="card p-4">
                <h2 className="font-serif text-xl text-ink">Projeção — próximos 6 meses</h2>
                <Legenda itens={[["bg-pine/85", "Contas fixas"], ["bg-amber-600", "Parcelas já lançadas"]]} />
                <p className="text-xs text-sage">Só compromisso assumido · escala sob cada barra.</p>
                {dados.projecao.map((p) => (
                  <button key={p.month} className="block w-full py-1.5 text-left"
                    onClick={() => abrir(tituloDoMes(p.month), (i) => i.month === p.month, `/extrato?mes=${p.month}`)}
                    {...tipProps(`projecao-${p.month}`, tituloDoMes(p.month), [
                      linha("Contas fixas", formatarDinheiro(p.fixas, "saida")),
                      linha("Parcelas já lançadas", formatarDinheiro(p.parcelas, "saida")),
                      linha("Total a pagar", formatarDinheiro(p.total, "saida"), "text-red-300"),
                      linha("Receitas fixas previstas", formatarDinheiro(p.receitasFixas, "entrada"), "text-emerald-300"),
                      linha("Líquido previsto", formatarDinheiro(p.liquido)),
                    ], "Líquido = receitas fixas − total a pagar. Gasto novo ainda não lançado não entra.",
                    "Clique/toque de novo para ver os lançamentos do mês.")}>
                    <span className="flex justify-between text-sm"><span>{rotuloMesCurtoI18n(p.month)} ›</span>
                      <span><Money valor={p.total} fluxo="saida" /> <span className="text-xs text-sage">líquido</span> <Money valor={p.liquido} /></span></span>
                    <span className="mt-1 flex h-2.5 overflow-hidden rounded bg-black/5">
                      <span className="bg-pine/85" style={{ width: `${(p.fixas / maxProj) * 100}%` }} />
                      <span className="bg-amber-600" style={{ width: `${(p.parcelas / maxProj) * 100}%` }} />
                    </span>
                    <span className="mt-0.5 flex justify-between text-[10px] leading-none text-sage" aria-hidden>
                      <span>fixas {valorCurtoGrafico(p.fixas)}</span>
                      <span>parcelas {valorCurtoGrafico(p.parcelas)}</span>
                      <span>escala até {valorCurtoGrafico(maxProj)}</span>
                    </span>
                  </button>
                ))}
              </section>
            </div>
          )}
        </>
      )}

      {tip && (
        <div id="dashboard-tooltip" role="tooltip"
          className={`fixed z-[90] w-[min(300px,calc(100vw-16px))] rounded-xl bg-[#173d27] p-3 text-white shadow-xl ${tip.fixo ? "" : "pointer-events-none"}`}
          style={{ left: tip.x, top: tip.y, transform: tip.abaixo ? undefined : "translateY(-100%)" }}>
          <div className="flex items-start justify-between gap-2">
            <strong className="text-sm leading-tight">{tip.titulo}</strong>
            {tip.fixo && (
              <button onClick={() => setTip(null)} aria-label="Fechar detalhes"
                className="-mr-1 -mt-1 px-2 py-1 text-base leading-none text-white/80">✕</button>
            )}
          </div>
          <dl className="mt-2 space-y-1">
            {tip.linhas.map((l) => (
              <div key={l.rotulo} className="flex items-baseline justify-between gap-3 text-[13px]">
                <dt className="text-white/70">{l.rotulo}</dt>
                <dd className={`shrink-0 text-right font-medium tabular-nums ${l.cor ?? ""}`}>{l.valor}</dd>
              </div>
            ))}
          </dl>
          {tip.explicacao && <p className="mt-2 text-[12px] leading-snug text-white/70">{tip.explicacao}</p>}
          {tip.acao && <p className="mt-1.5 text-[12px] font-medium text-amber-300">{tip.acao}</p>}
        </div>
      )}
    </main>
    </>
  );
}
