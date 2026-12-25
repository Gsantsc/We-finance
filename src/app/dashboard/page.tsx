"use client";
// Dashboard: topico proprio de visoes. Filtros de periodo + comparativo com
// o periodo anterior de mesmo tamanho; cada grafico e tocavel e abre a
// composicao (drill-down) logo abaixo, sem sair da tela.
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import NavBar from "@/components/NavBar";
import Money from "@/components/Money";
import ErroBanner from "@/components/ErroBanner";
import { getJson, mensagemDeErro } from "@/lib/http";
import { formatarDinheiro } from "@/lib/dinheiro";
import { tituloDoMes, rotuloMesCurtoI18n } from "@/lib/i18n";
import { addMonthKey, mesDeHojeSP } from "@/lib/rules";
import { variacaoPct } from "@/lib/dashboardVisoesCalc";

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

const pct = (a: number, b: number) => {
  const v = variacaoPct(a, b);
  return v == null ? "novo" : `${v >= 0 ? "▲" : "▼"} ${Math.abs(v).toFixed(0)}% vs anterior`;
};
const sinal = (t: string): "saida" | "entrada" => (t === "expense" ? "saida" : "entrada");

function Barras({ dados, comparar, anterior, onMes }: {
  dados: Serie[]; comparar: boolean; anterior: Serie[]; onMes: (m: Serie) => void;
}) {
  const max = Math.max(1, ...dados.flatMap((d) => [d.receitas, d.despesas]),
    ...(comparar ? anterior.map((d) => d.despesas) : []));
  return (
    <div className="flex items-end gap-2 overflow-x-auto pb-1" role="img" aria-label="Entradas e saídas por mês">
      {dados.map((d, i) => (
        <button key={d.month} onClick={() => onMes(d)} className="group min-w-[52px] flex-1 text-center"
          title={`${tituloDoMes(d.month)}\nEntradas ${formatarDinheiro(d.receitas, "entrada")}\nSaídas ${formatarDinheiro(d.despesas, "saida")}\nResultado ${formatarDinheiro(d.liquido)}\nToque para ver a composição`}>
          <div className="flex h-36 items-end justify-center gap-1">
            <span className="w-3 rounded-t bg-emerald-700/85 group-hover:bg-emerald-600" style={{ height: `${(d.receitas / max) * 100}%` }} />
            <span className="w-3 rounded-t bg-red-800/80 group-hover:bg-red-700" style={{ height: `${(d.despesas / max) * 100}%` }} />
            {comparar && anterior[i] && (
              <span className="w-3 rounded-t border-2 border-dashed border-red-800/50"
                style={{ height: `${(anterior[i].despesas / max) * 100}%` }} />)}
          </div>
          <span className="mt-1 block text-[11px] text-sage">{rotuloMesCurtoI18n(d.month)}</span>
          <span className="block text-[11px] font-medium"><Money valor={d.liquido} /></span>
        </button>
      ))}
    </div>
  );
}

function Linha({ nome, valor, anterior, max, comparar, onClick, extra }: any) {
  return (
    <button onClick={onClick} className="block w-full py-1.5 text-left"
      title={`${nome}: ${formatarDinheiro(valor)}${comparar ? ` · anterior ${formatarDinheiro(anterior)}` : ""} · toque para composição`}>
      <span className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 truncate text-ink">{nome} <span className="text-sage">›</span></span>
        <span className="shrink-0"><Money valor={valor} fluxo="saida" />
          {comparar && <span className="ml-2 text-xs text-sage">{pct(valor, anterior)}</span>}</span>
      </span>
      <span className="relative mt-1 block h-2.5 rounded bg-black/5">
        <span className="absolute inset-y-0 left-0 rounded bg-[#14532d]/85" style={{ width: `${max ? (valor / max) * 100 : 0}%` }} />
        {comparar && anterior > 0 && <span className="absolute inset-y-[-2px] w-0.5 bg-amber-600" style={{ left: `${Math.min(100, (anterior / max) * 100)}%` }} />}
      </span>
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

  useEffect(() => {
    let vivo = true;
    getJson<Dados>(`/api/visoes?mes=${mes}&meses=${meses}`)
      .then((d) => { if (vivo) { setDados(d); setErro(null); } })
      .catch((e) => { if (vivo) setErro(mensagemDeErro(e)); });
    return () => { vivo = false; };
  }, [mes, meses]);

  const cofrinhos = useMemo(() => dados?.contas.filter((c) => c.tipo === "INVESTIMENTO") ?? [], [dados]);
  const contas = useMemo(() => dados?.contas.filter((c) => c.tipo !== "CARTAO" && c.tipo !== "INVESTIMENTO") ?? [], [dados]);
  const maxCat = Math.max(1, ...(dados?.categorias.map((c) => c.atual) ?? [1]));
  const maxConta = Math.max(1, ...(dados?.contas.map((c) => c.saidas) ?? [1]));
  const maxProj = Math.max(1, ...(dados?.projecao.map((p) => p.total) ?? [1]));
  const maxFluxo = Math.max(1, ...(dados?.fluxo.map((f) => Math.abs(f.acumulado)) ?? [1]));

  const abrir = (titulo: string, filtro: (i: Item) => boolean, href?: string) =>
    setDrill({ titulo, itens: (dados?.itens ?? []).filter(filtro).slice(0, 30), href });

  const abas = [["geral", "Visão geral"], ["categorias", "Categorias"], ["contas", "Contas e cartões"],
    ["cofrinho", "Cofrinho e metas"], ["recorrencias", "Recorrências"], ["fluxo", "Fluxo e projeção"]] as const;

  return (
    <main className="mx-auto w-full max-w-[1680px] px-4 pb-28 pt-4 lg:pb-10">
      <NavBar />
      <h1 className="text-2xl font-semibold text-ink">Dashboard</h1>
      <p className="text-sm text-sage">Visões do seu dinheiro — toque em qualquer gráfico para ver a composição.</p>

      <div className="card mt-4 flex flex-wrap items-center gap-2 p-3">
        <button className="rounded-full border px-3 py-1.5 text-sm" onClick={() => setMes(addMonthKey(mes, -1))}>‹</button>
        <strong className="text-sm">{tituloDoMes(mes)}</strong>
        <button className="rounded-full border px-3 py-1.5 text-sm" onClick={() => setMes(addMonthKey(mes, 1))}>›</button>
        {[1, 3, 6, 12].map((n) => (
          <button key={n} onClick={() => setMeses(n)}
            className={`rounded-full px-3 py-1.5 text-sm ${meses === n ? "bg-[#14532d] text-white" : "border"}`}>
            {n === 1 ? "Mês" : `${n} meses`}</button>
        ))}
        <label className="ml-auto flex items-center gap-2 text-sm">
          <input type="checkbox" checked={comparar} onChange={(e) => setComparar(e.target.checked)} />
          Comparar com período anterior</label>
      </div>

      <nav className="mt-3 flex gap-2 overflow-x-auto pb-1" aria-label="Visões do dashboard">
        {abas.map(([id, rotulo]) => (
          <button key={id} onClick={() => setAba(id)}
            className={`shrink-0 rounded-full px-3.5 py-2 text-sm ${aba === id ? "bg-[#14532d] font-medium text-white" : "border bg-white/60"}`}>
            {rotulo}</button>
        ))}
      </nav>

      {erro && <ErroBanner mensagem={erro} />}
      {!dados && !erro && <p className="card mt-4 p-8 text-center text-sm text-sage">Carregando visões…</p>}

      {dados && (
        <>
          <section className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {([["Entradas", dados.totais.receitas, dados.totais.receitasAnterior, "entrada"],
               ["Saídas", dados.totais.despesas, dados.totais.despesasAnterior, "saida"],
               ["Resultado", dados.totais.liquido, dados.totais.liquidoAnterior, "auto"],
               ["Média de saída/mês", dados.totais.despesas / dados.periodo.meses,
                dados.totais.despesasAnterior / dados.periodo.meses, "saida"]] as const).map(([r, v, ant, f]) => (
              <button key={r} className="card p-4 text-left"
                onClick={() => abrir(r, (i) => r === "Entradas" ? i.type === "income" : i.type !== "income", "/extrato")}>
                <span className="text-xs uppercase tracking-wide text-sage">{r} ›</span>
                <span className="mt-1 block text-lg font-semibold"><Money valor={v} fluxo={f} /></span>
                {comparar && <span className="text-xs text-sage">{pct(v, ant)}</span>}
              </button>
            ))}
          </section>

          {drill && (
            <section className="card mt-4 border-l-4 border-l-amber-600 p-4" aria-live="polite">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-medium">Composição — {drill.titulo}</h2>
                <button onClick={() => setDrill(null)} aria-label="Fechar composição" className="px-2 text-lg">✕</button>
              </div>
              {drill.itens.length === 0
                ? <p className="py-4 text-sm text-sage">Nenhum lançamento neste recorte.</p>
                : <ul className="divide-y">{drill.itens.map((i) => (
                    <li key={i.id} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                      <span className="min-w-0"><span className="block truncate">{i.descricao}</span>
                        <span className="text-xs text-sage">{i.date.split("-").reverse().join("/")} · {i.categoria} · {i.conta}</span></span>
                      <Money valor={i.valor} fluxo={sinal(i.type)} />
                    </li>))}</ul>}
              {drill.href && <Link className="mt-2 inline-block text-sm font-medium text-[#14532d] underline" href={drill.href}>Abrir no Extrato ›</Link>}
            </section>
          )}

          {(aba === "geral" || aba === "fluxo") && (
            <section className="card mt-4 p-4">
              <h2 className="font-medium">Evolução mês a mês</h2>
              <p className="mb-3 text-xs text-sage">Verde entradas · vermelho saídas{comparar ? " · tracejado saídas do período anterior" : ""}. Toque num mês.</p>
              <Barras dados={dados.serie} anterior={dados.serieAnterior} comparar={comparar}
                onMes={(m) => abrir(tituloDoMes(m.month), (i) => i.month === m.month, `/extrato?mes=${m.month}`)} />
            </section>
          )}

          {(aba === "geral" || aba === "categorias") && (
            <section className="card mt-4 p-4">
              <h2 className="font-medium">Gastos por categoria</h2>
              <p className="text-xs text-sage">Líquido de estornos{comparar ? " · traço âmbar = período anterior" : ""}.</p>
              {dados.categorias.length === 0 && <p className="py-6 text-center text-sm text-sage">Sem gastos no período.</p>}
              <div className="lg:grid lg:grid-cols-2 lg:gap-x-8">
                {dados.categorias.map((c) => (
                  <Linha key={c.id ?? c.nome} nome={`${c.icone ?? ""} ${c.nome}`} valor={c.atual}
                    anterior={c.anterior} max={maxCat} comparar={comparar}
                    extra={`${c.qtd} lançamento(s) · ${dados.totais.despesas ? ((c.atual / dados.totais.despesas) * 100).toFixed(0) : 0}% das saídas`}
                    onClick={() => abrir(c.nome, (i) => i.categoriaId === c.id && i.type !== "income",
                      c.id ? `/extrato?categoria=${c.id}` : "/extrato")} />
                ))}
              </div>
            </section>
          )}

          {(aba === "geral" || aba === "contas") && (
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              <section className="card p-4">
                <h2 className="font-medium">Contas</h2>
                {contas.map((c) => (
                  <Linha key={c.id} nome={c.nome} valor={c.saidas} anterior={c.saidasAnterior}
                    max={maxConta} comparar={comparar}
                    extra={`Saldo ${formatarDinheiro(c.saldo)} · entradas ${formatarDinheiro(c.entradas, "entrada")}`}
                    onClick={() => abrir(c.nome, (i) => i.contaId === c.id, "/contas")} />
                ))}
                {contas.length === 0 && <p className="py-4 text-sm text-sage">Nenhuma conta cadastrada.</p>}
              </section>
              <section className="card p-4">
                <h2 className="font-medium">Cartões</h2>
                {dados.cartoes.map((c: any) => {
                  const uso = c.resumo?.usoLimitePct ?? null;
                  return (
                    <button key={c.id} className="block w-full py-2 text-left"
                      title={`${c.name}: devido ${formatarDinheiro(c.resumo?.devido ?? 0)} · toque para composição`}
                      onClick={() => abrir(c.name, (i) => i.contaId === c.id, "/contas")}>
                      <span className="flex justify-between gap-3 text-sm"><span>{c.name} ›</span>
                        <Money valor={c.resumo?.devido ?? 0} fluxo="saida" /></span>
                      {uso != null && <span className="mt-1 block h-2.5 rounded bg-black/5">
                        <span className={`block h-full rounded ${uso > 80 ? "bg-red-800" : "bg-[#14532d]/85"}`} style={{ width: `${Math.min(100, uso)}%` }} /></span>}
                      <span className="text-xs text-sage">{uso != null ? `${uso.toFixed(0)}% do limite · ` : ""}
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
                <h2 className="font-medium">Cofrinho</h2>
                {cofrinhos.map((c) => (
                  <button key={c.id} className="block w-full py-2 text-left"
                    onClick={() => abrir(c.nome, (i) => i.contaId === c.id, "/contas")}>
                    <span className="flex justify-between text-sm"><span>🐷 {c.nome} ›</span><Money valor={c.saldo} /></span>
                    <span className="text-xs text-sage">Rendimento acumulado {formatarDinheiro(c.rendimento, "entrada")}</span>
                  </button>
                ))}
                {cofrinhos.length === 0 && <p className="py-4 text-sm text-sage">Nenhum cofrinho/investimento.</p>}
              </section>
              <section className="card p-4">
                <h2 className="font-medium">Metas</h2>
                {dados.metas.map((m: any) => (
                  <Link key={m.id} href="/metas" className="block py-2" title={`${m.name}: ${m.percent}%`}>
                    <span className="flex justify-between text-sm"><span>{m.name} ›</span>
                      <span><Money valor={m.currentAmount} /> / <Money valor={m.targetAmount} /></span></span>
                    <span className="mt-1 block h-2.5 rounded bg-black/5">
                      <span className="block h-full rounded bg-amber-600" style={{ width: `${Math.min(100, m.percent)}%` }} /></span>
                    <span className="text-xs text-sage">{m.percent}% · faltam {formatarDinheiro(m.restante)}</span>
                  </Link>
                ))}
                {dados.metas.length === 0 && <p className="py-4 text-sm text-sage">Nenhuma meta cadastrada.</p>}
              </section>
            </div>
          )}

          {(aba === "geral" || aba === "recorrencias") && (
            <section className="card mt-4 p-4">
              <h2 className="font-medium">Recorrências</h2>
              <p className="text-xs text-sage">
                Fixas ativas: saída {formatarDinheiro(dados.recorrencias.filter((r: any) => r.estado === "ativa" && r.tipo !== "receita").reduce((s: number, r: any) => s + r.valor, 0), "saida")}/mês ·
                entrada {formatarDinheiro(dados.recorrencias.filter((r: any) => r.estado === "ativa" && r.tipo === "receita").reduce((s: number, r: any) => s + r.valor, 0), "entrada")}/mês</p>
              <div className="lg:grid lg:grid-cols-2 lg:gap-x-8">
                {dados.recorrencias.map((r: any) => (
                  <Link key={r.id} href="/vencimentos" className="flex items-baseline justify-between gap-3 py-2 text-sm">
                    <span className="min-w-0"><span className="block truncate">🔁 {r.nome} ›</span>
                      <span className="text-xs text-sage">dia {r.dia} · {r.estado}{r.conta ? ` · ${r.conta}` : ""}
                        {r.totalParcelas ? ` · ${r.pagas}/${r.totalParcelas} pagas, faltam ${r.faltam}` : ""}</span></span>
                    <Money valor={r.valor} fluxo={r.tipo === "receita" ? "entrada" : "saida"} />
                  </Link>
                ))}
              </div>
              {dados.recorrencias.length === 0 && <p className="py-4 text-sm text-sage">Nenhuma recorrência cadastrada.</p>}
            </section>
          )}

          {(aba === "geral" || aba === "fluxo") && (
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              <section className="card p-4">
                <h2 className="font-medium">Fluxo acumulado — {tituloDoMes(mes)}</h2>
                <div className="mt-3 flex h-28 items-end gap-[2px]">
                  {dados.fluxo.map((f) => (
                    <button key={f.date} className="min-w-[6px] flex-1 rounded-t bg-[#14532d]/80 hover:bg-amber-600"
                      style={{ height: `${Math.max(4, (Math.abs(f.acumulado) / maxFluxo) * 100)}%` }}
                      title={`${f.date.split("-").reverse().join("/")}\nEntradas ${formatarDinheiro(f.entradas, "entrada")}\nSaídas ${formatarDinheiro(f.saidas, "saida")}\nAcumulado ${formatarDinheiro(f.acumulado)}`}
                      onClick={() => abrir(f.date.split("-").reverse().join("/"), (i) => i.date === f.date, `/extrato?mes=${mes}`)} />
                  ))}
                </div>
                {dados.fluxo.length === 0 && <p className="py-4 text-sm text-sage">Sem movimento neste mês.</p>}
              </section>
              <section className="card p-4">
                <h2 className="font-medium">Projeção — próximos 6 meses</h2>
                <p className="text-xs text-sage">Só compromisso assumido: fixas + parcelas já lançadas.</p>
                {dados.projecao.map((p) => (
                  <div key={p.month} className="py-1.5" title={`${tituloDoMes(p.month)}: fixas ${formatarDinheiro(p.fixas)} + parcelas ${formatarDinheiro(p.parcelas)}`}>
                    <div className="flex justify-between text-sm"><span>{rotuloMesCurtoI18n(p.month)}</span>
                      <span><Money valor={p.total} fluxo="saida" /> <span className="text-xs text-sage">líquido</span> <Money valor={p.liquido} /></span></div>
                    <div className="mt-1 flex h-2.5 overflow-hidden rounded bg-black/5">
                      <span className="bg-[#14532d]/85" style={{ width: `${(p.fixas / maxProj) * 100}%` }} />
                      <span className="bg-amber-600" style={{ width: `${(p.parcelas / maxProj) * 100}%` }} />
                    </div>
                  </div>
                ))}
              </section>
            </div>
          )}
        </>
      )}
    </main>
  );
}
