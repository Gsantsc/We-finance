"use client";
import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import NavBar from "@/components/NavBar";
import CapturaRapida from "@/components/CapturaRapida";
import LeitorCamera from "@/components/LeitorCamera";
import LancamentoForm from "@/components/LancamentoForm";
import Money from "@/components/Money";
import { getJson, mensagemDeErro } from "@/lib/http";
import { EstadoCarregando, EstadoErro, EstadoVazio } from "@/components/EstadoLista";
import { normalizarTextoBusca } from "@/lib/filtrosExtrato";
import { formatDateBR } from "@/lib/formato";
import { t } from "@/lib/i18n";
import { estadoInicialLancar } from "@/lib/navegacao";
import { prepararUltimosLancamentos, rotuloParcela } from "@/lib/ultimosLancamentos";
import { FolhaLancamento, type LancamentoDetalheDados } from "@/components/DetalheLancamento";
import EditarLancamentoFolha from "@/components/EditarLancamento";
import { apagarLancamento } from "@/lib/apagarLancamento";
import { avisarSemAcao } from "@/components/AvisoSemAcao";

// Lancar: o formulario principal e o foco, primeiro e maior. Frase/voz e
// boleto/cupom sao extras recolhidos (+/-); no desktop ficam ao lado do
// formulario quando expandidos, sem empurrar o principal para baixo.
function Extra({ titulo, desc, aberto, alternar, children }: {
  titulo: string; desc: string; aberto: boolean; alternar: () => void; children: React.ReactNode;
}) {
  return (
    <section className="card overflow-hidden">
      <button type="button" onClick={alternar} aria-expanded={aberto}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-pine/[0.03]">
        <span>
          <span className="block text-sm font-semibold text-ink">{titulo}</span>
          <span className="block text-xs text-sage">{desc}</span>
        </span>
        <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-pine/8 text-lg font-semibold text-pine">
          {aberto ? "−" : "+"}
        </span>
      </button>
      {aberto && <div className="border-t border-pine/8 p-3 [&>*]:shadow-none">{children}</div>}
    </section>
  );
}

function Lancar() {
  const params = useSearchParams();
  const [accounts, setAccounts] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [divisoes, setDivisoes] = useState<any[]>([]);
  const [salvo, setSalvo] = useState("");
  const [ultimos, setUltimos] = useState<any[]>([]);
  const [busca, setBusca] = useState("");
  const [qtd, setQtd] = useState(50);
  const [fraseAberta, setFraseAberta] = useState(false);
  // UX-05: tocar num ultimo lancamento abre o detalhe DELE (nao o Extrato).
  const [detalhe, setDetalhe] = useState<any | null>(null);
  const [editando, setEditando] = useState<any | null>(null);
  const [apagandoId, setApagandoId] = useState<string | null>(null);
  const [leitorAberto, setLeitorAberto] = useState(false);
  // Erro nunca vira lista vazia (Pacote 2): ultimos e as listas dos
  // extras tem estado proprio com tentar de novo.
  const [carregandoUltimos, setCarregandoUltimos] = useState(true);
  const [erroUltimos, setErroUltimos] = useState("");
  const [erroExtras, setErroExtras] = useState("");
  const carregarUltimos = useCallback(async () => {
    setCarregandoUltimos(true);
    try {
      // NOVO-06: o limite da tela vale para LINHAS AGRUPADAS, nao para
      // parcelas soltas - busca uma janela maior de linhas cruas e quem
      // agrupa/corta e' prepararUltimosLancamentos, por hora de criacao.
      const janela = Math.min(Math.max(qtd * 12, 300), 1000);
      setUltimos(await getJson<any[]>(`/api/transacoes?limit=${janela}`));
      setErroUltimos("");
    } catch (e) {
      setErroUltimos(mensagemDeErro(e));
    } finally {
      setCarregandoUltimos(false);
    }
  }, [qtd]);
  const carregarExtras = useCallback(async () => {
    const [a, c, d] = await Promise.allSettled([
      getJson<any[]>("/api/contas"), getJson<any[]>("/api/categorias"), getJson<any[]>("/api/entidades"),
    ]);
    const falhas: string[] = [];
    if (a.status === "fulfilled") setAccounts(a.value); else falhas.push("as contas");
    if (c.status === "fulfilled") setCategories(c.value); else falhas.push("as categorias");
    if (d.status === "fulfilled") setDivisoes(d.value); else falhas.push("as divisões");
    setErroExtras(falhas.length ? `Não consegui carregar ${falhas.join(", ")} para frase/boleto. Isso não quer dizer que estejam vazias.` : "");
  }, []);
  useEffect(() => { carregarExtras(); }, [carregarExtras]);
  useEffect(() => { carregarUltimos(); }, [carregarUltimos]);
  const ok = (m: string) => { setSalvo(m); setTimeout(() => setSalvo(""), 3000); carregarUltimos(); };
  function paraDetalhe(x: any): LancamentoDetalheDados & { accountId?: string; categoryId?: string } {
    return {
      id: x.id,
      description: x.description,
      amount: x.amount,
      date: x.date,
      type: x.type,
      accountId: x.account?.id,
      categoryId: x.category?.id,
      transferGroupId: x.transferGroupId,
      transferDirection: x.transferDirection,
      estornoOfId: x.estornoOfId,
      installmentNumber: x.installmentNumber,
      installmentTotal: x.installmentTotal,
      accountName: x.account?.name,
      accountType: x.account?.type,
      entityName: x.account?.entity?.name,
      categoryName: x.category?.name,
      categoryIcon: x.category?.icon,
      divisoes: x.divisoes,
    };
  }
  function abrirEdicao(x: any) {
    if (x.type === "estorno") {
      avisarSemAcao("Estorno não se edita: apague e registre de novo se o valor estiver errado.");
      return;
    }
    setDetalhe(null);
    setEditando(x);
  }
  async function apagar(x: any) {
    setApagandoId(x.id);
    try {
      const r = await apagarLancamento(paraDetalhe(x));
      if (r !== null) { setDetalhe(null); carregarUltimos(); }
    } catch {
      // A folha de detalhe mostra o erro pelo canal dela; aqui basta nao travar.
    } finally {
      setApagandoId(null);
    }
  }
  const buscaNorm = normalizarTextoBusca(busca);
  const filtrados = ultimos.filter((x) => !buscaNorm ||
    normalizarTextoBusca(`${x.description} ${x.account?.name ?? ""} ${x.category?.name ?? ""}`).includes(buscaNorm));

  return (
    <div>
      <NavBar />
      <main className="mx-auto max-w-md space-y-4 px-4 py-6 lg:space-y-5">
        <div>
          <p className="eyebrow text-honey-deep">{t("lancar.rapido")}</p>
          <h1 className="mt-1 font-serif text-3xl text-ink">{t("nav.lancar")}</h1>
          <p className="mt-1 text-sm text-sage">{t("lancar.subtitulo")}</p>
        </div>
        {salvo && <p className="rounded-xl bg-pine/10 px-4 py-3 text-sm font-medium text-pine">{salvo}</p>}

        <div className="space-y-4 lg:grid lg:grid-cols-12 lg:items-start lg:gap-4 lg:space-y-0">
          <div className="lg:col-span-7">
            {(() => { const inicial = estadoInicialLancar(params); return (
              <LancamentoForm contaInicialId={params.get("conta") ?? ""} aoSalvar={ok} tipoInicial={inicial.tipo} dividirInicial={inicial.dividir} />
            ); })()}
          </div>
          <div className="space-y-3 lg:col-span-5">
            <Link href="/recorrencias" className="card flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-pine/[0.03]">
              <span>
                <span className="block text-sm font-semibold text-ink">🔁 Recorrências cadastradas</span>
                <span className="block text-xs text-sage">Salário, aluguel e assinaturas que se repetem todo mês — ver, editar ou cadastrar</span>
              </span>
              <span aria-hidden className="text-lg text-pine">›</span>
            </Link>
            {erroExtras && (
              <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-clay/25 bg-clay/8 px-4 py-3 text-sm text-clay">
                <span>⚠ {erroExtras}</span>
                <button type="button" onClick={carregarExtras} className="font-semibold underline underline-offset-2">Tentar de novo</button>
              </div>
            )}
            <Extra titulo="Falar ou escrever uma frase" desc="“Gastei 50 no mercado” — a gente preenche pra você"
              aberto={fraseAberta} alternar={() => setFraseAberta((v) => !v)}>
              <CapturaRapida contas={accounts} categorias={categories} divisoes={divisoes} aoSalvar={ok} />
            </Extra>
            <Extra titulo="Boleto / Cupom" desc="Ler código de barras, QR ou foto do cupom"
              aberto={leitorAberto} alternar={() => setLeitorAberto((v) => !v)}>
              <LeitorCamera contas={accounts} categorias={categories} aoSalvar={ok} />
            </Extra>

            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-serif text-xl text-ink">{t("inicio.ultimosLancamentos")}</h2>
                <select aria-label={t("lancar.quantidade")} value={qtd}
                  onChange={(e) => setQtd(Number(e.target.value))} className="input w-auto py-1.5">
                  {[50, 100, 200].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </div>
              <input aria-label={t("lancar.buscarUltimosAria")} placeholder={t("lancar.buscarPlaceholder")}
                value={busca} onChange={(e) => setBusca(e.target.value)} className="input" />
              <div className="card divide-y divide-pine/8">
                {carregandoUltimos && ultimos.length === 0 && (
                  <EstadoCarregando rotulo="Carregando últimos lançamentos…" />
                )}
                {!carregandoUltimos && erroUltimos && ultimos.length === 0 && (
                  <EstadoErro titulo="Não consegui carregar os últimos lançamentos." mensagem={erroUltimos} aoTentarDeNovo={carregarUltimos} />
                )}
                {erroUltimos && ultimos.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm text-clay">
                    <span>⚠ Não consegui atualizar a lista. Mostrando o que já estava aqui.</span>
                    <button type="button" onClick={carregarUltimos} className="font-semibold underline underline-offset-2">Tentar de novo</button>
                  </div>
                )}
                {prepararUltimosLancamentos(filtrados, qtd).map(({ item: x, parcelasDoGrupo }) => (
                  <button
                    key={x.id}
                    type="button"
                    onClick={() => setDetalhe(x)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-pine/[0.03]"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">
                        {x.description}{rotuloParcela(x) ? ` ${rotuloParcela(x)}` : ""}
                      </span>
                      <span className="block text-xs text-sage">
                        {formatDateBR(x.date)} · {x.account?.name}{x.category ? ` · ${x.category.name}` : ""}
                        {parcelasDoGrupo > 1 ? ` · compra em ${x.installmentTotal}x (toque para ver)` : ""}
                      </span>
                    </span>
                    <Money valor={x.amount} fluxo="auto" />
                  </button>
                ))}
                {!carregandoUltimos && !erroUltimos && filtrados.length === 0 && (
                  buscaNorm ? (
                    <EstadoVazio titulo="Nenhum lançamento com essa busca." ajuda="Não é erro: nada nos últimos lançamentos casa com o texto. Para buscar no histórico todo, use o Extrato." />
                  ) : (
                    <p className="px-4 py-6 text-center text-sm text-sage">{t("lancar.nadaAquiAinda")}</p>
                  )
                )}
              </div>
            </section>
          </div>
        </div>
      </main>
      {detalhe && (
        <FolhaLancamento
          lancamento={paraDetalhe(detalhe)}
          aoFechar={() => setDetalhe(null)}
          ocupado={apagandoId === detalhe.id}
          aoEditar={() => abrirEdicao(detalhe)}
          motivoEstornar={
            detalhe.type === "estorno"
              ? "Isso já é o estorno — o dinheiro já voltou para a fatura. Para desfazer, apague esta linha."
              : undefined
          }
          aoApagar={() => apagar(detalhe)}
        />
      )}
      {editando && (
        <EditarLancamentoFolha
          lancamento={paraDetalhe(editando)}
          aoFechar={() => setEditando(null)}
          aoSalvar={carregarUltimos}
        />
      )}
    </div>
  );
}
export default function Page() { return <Suspense><Lancar /></Suspense>; }
