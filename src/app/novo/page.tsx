"use client";
import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import NavBar from "@/components/NavBar";
import CapturaRapida from "@/components/CapturaRapida";
import LeitorCamera from "@/components/LeitorCamera";
import LancamentoForm from "@/components/LancamentoForm";
import Money from "@/components/Money";
import { getJson } from "@/lib/http";
import { formatDateBR } from "@/lib/formato";
import { t } from "@/lib/i18n";
import { estadoInicialLancar } from "@/lib/navegacao";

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
  const [leitorAberto, setLeitorAberto] = useState(false);
  const carregarUltimos = useCallback(async () => {
    try { setUltimos(await getJson<any[]>(`/api/transacoes?limit=${qtd}`)); } catch {}
  }, [qtd]);
  useEffect(() => {
    (async () => {
      try {
        const [a, c, d] = await Promise.all([
          getJson<any[]>("/api/contas"), getJson<any[]>("/api/categorias"), getJson<any[]>("/api/entidades"),
        ]);
        setAccounts(a); setCategories(c); setDivisoes(d);
      } catch {}
    })();
  }, []);
  useEffect(() => { carregarUltimos(); }, [carregarUltimos]);
  const ok = (m: string) => { setSalvo(m); setTimeout(() => setSalvo(""), 3000); carregarUltimos(); };
  const filtrados = ultimos.filter((x) => !busca ||
    `${x.description} ${x.account?.name ?? ""} ${x.category?.name ?? ""}`.toLowerCase().includes(busca.toLowerCase()));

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
                {filtrados.map((x) => (
                  <Link key={x.id} href="/extrato" className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-pine/[0.03]">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">
                        {x.description}{x.installmentTotal > 1 ? ` ${x.installmentNumber}/${x.installmentTotal}` : ""}
                      </span>
                      <span className="block text-xs text-sage">
                        {formatDateBR(x.date)} · {x.account?.name}{x.category ? ` · ${x.category.name}` : ""}
                      </span>
                    </span>
                    <Money valor={x.amount} fluxo="auto" />
                  </Link>
                ))}
                {filtrados.length === 0 && (
                  <p className="px-4 py-6 text-center text-sm text-sage">{t("lancar.nadaAquiAinda")}</p>
                )}
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
export default function Page() { return <Suspense><Lancar /></Suspense>; }
