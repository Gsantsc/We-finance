"use client";
import {Suspense,useCallback,useEffect,useState} from "react";
import Link from "next/link";import {useSearchParams} from "next/navigation";
import NavBar from "@/components/NavBar";import CapturaRapida from "@/components/CapturaRapida";import LeitorCamera from "@/components/LeitorCamera";import LancamentoForm from "@/components/LancamentoForm";import Money from "@/components/Money";
import {getJson} from "@/lib/http";import {formatDateBR} from "@/lib/formato";import {t} from "@/lib/i18n";
function Lancar(){const params=useSearchParams();const [accounts,setAccounts]=useState<any[]>([]);const [categories,setCategories]=useState<any[]>([]);const [divisoes,setDivisoes]=useState<any[]>([]);const [salvo,setSalvo]=useState("");const [ultimos,setUltimos]=useState<any[]>([]);const [busca,setBusca]=useState("");const [qtd,setQtd]=useState(50);
 const carregarUltimos=useCallback(async()=>{try{setUltimos(await getJson<any[]>(`/api/transacoes?limit=${qtd}`));}catch{}},[qtd]);
 useEffect(()=>{(async()=>{try{const[a,c,d]=await Promise.all([getJson<any[]>("/api/contas"),getJson<any[]>("/api/categorias"),getJson<any[]>("/api/entidades")]);setAccounts(a);setCategories(c);setDivisoes(d);}catch{}})();},[]);
 useEffect(()=>{carregarUltimos();},[carregarUltimos]);
 const ok=(m:string)=>{setSalvo(m);setTimeout(()=>setSalvo(""),3000);carregarUltimos();};
 const filtrados=ultimos.filter(t=>!busca||`${t.description} ${t.account?.name??""} ${t.category?.name??""}`.toLowerCase().includes(busca.toLowerCase()));
 return <div><NavBar/><main className="mx-auto max-w-md space-y-5 px-4 py-8">
  <div><p className="eyebrow text-honey-deep">{t("lancar.rapido")}</p><h1 className="mt-1 font-serif text-3xl text-ink">{t("nav.lancar")}</h1><p className="mt-1 text-sm text-sage">{t("lancar.subtitulo")}</p></div>
  {salvo&&<p className="rounded-xl bg-pine/10 px-4 py-3 text-sm font-medium text-pine">{salvo}</p>}
  <CapturaRapida contas={accounts} categorias={categories} divisoes={divisoes} aoSalvar={ok}/>
  <LeitorCamera contas={accounts} categorias={categories} aoSalvar={ok}/>
  <LancamentoForm contaInicialId={params.get("conta")??""} aoSalvar={ok}/>
  <section className="space-y-3"><div className="flex items-center justify-between gap-2"><h2 className="font-serif text-xl text-ink">{t("inicio.ultimosLancamentos")}</h2>
   <select aria-label={t("lancar.quantidade")} value={qtd} onChange={e=>setQtd(Number(e.target.value))} className="input w-auto py-1.5">{[50,100,200].map(n=><option key={n} value={n}>{n}</option>)}</select></div>
   <input aria-label={t("lancar.buscarUltimosAria")} placeholder={t("lancar.buscarPlaceholder")} value={busca} onChange={e=>setBusca(e.target.value)} className="input"/>
   <div className="card divide-y divide-pine/8">{filtrados.map(t=><Link key={t.id} href="/extrato" className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-pine/[0.03]">
    <span className="min-w-0"><span className="block truncate text-sm font-medium">{t.description}{t.installmentTotal>1?` ${t.installmentNumber}/${t.installmentTotal}`:""}</span>
    <span className="block text-xs text-sage">{formatDateBR(t.date)} · {t.account?.name}{t.category?` · ${t.category.name}`:""}</span></span>
    <Money valor={t.amount} fluxo="auto"/></Link>)}
    {filtrados.length===0&&<p className="px-4 py-6 text-center text-sm text-sage">{t("lancar.nadaAquiAinda")}</p>}</div>
  </section></main></div>;}
export default function Page(){return <Suspense><Lancar/></Suspense>;}
