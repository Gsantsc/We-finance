"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import DivisaoForm, { payloadDivisao, type ParticipanteForm } from "./DivisaoForm";
import TransferirForm from "./TransferirForm";
import ErroBanner from "./ErroBanner";
import { getJson, postJson, mensagemDeErro } from "@/lib/http";
import { dataDeHojeSP, lerValorBR, resumirParcelamento, installmentPlanCents, modoPadraoDaCategoria, pagoPadraoParaData } from "@/lib/rules";
import { avisarLancado, textoConfirmacaoLancamento } from "@/lib/confirmacao";
import { alertaLimiteCartao, faturaDoLancamento, previaParcelasCartao } from "@/lib/cartao";
import { formatDateBR } from "@/lib/formato";
import { t, mesPorExtenso, type ChaveI18n } from "@/lib/i18n";
import { formatarDinheiro } from "@/lib/dinheiro";
import CampoMoeda from "./CampoMoeda";
import OpcoesContasAgrupadas from "./OpcoesContas";
import PopupCobrancaDivisao, { type CobrancaDivisao } from "./PopupCobrancaDivisao";
import NovaCategoriaRapida from "./NovaCategoriaRapida";
import { dividirValorCents } from "@/lib/divisao";

export type ContaLancamento = { id:string; name:string; type?:string; closingDay?:number|null; dueDay?:number|null; balance?:number; entity?:{id:string;name:string}|null };
type Categoria = { id:string; name:string; icon:string; isIncome?:boolean };
// Estorno NAO e' tipo visivel do Lançar: ele nasce do botao ↩ numa
// despesa ja lancada (estorno automatico em 1 toque). O tipo interno
// 'estorno' continua existindo para importacao, voz e registros
// antigos - so nao se lanca um na mao por aqui.
type Tipo = "despesa"|"receita"|"transferencia";
const brl=(v:number)=>formatarDinheiro(v,"neutro");

export default function LancamentoForm({contaInicialId="",aoSalvar,duasColunas=false,tipoInicial="despesa",dividirInicial=false}:{contaInicialId?:string;aoSalvar:(m:string)=>void;duasColunas?:boolean;tipoInicial?:Tipo;dividirInicial?:boolean}){
 const [tipo,setTipo]=useState<Tipo>(tipoInicial);
 const [contas,setContas]=useState<ContaLancamento[]>([]);
 const [categorias,setCategorias]=useState<Categoria[]>([]);
 const [erro,setErro]=useState(""); const [salvando,setSalvando]=useState(false);
 // Carga das listas do formulario: erro nao vira seletor vazio fingindo
 // que nao ha conta/categoria/compra (Pacote 2).
 const [carregandoListas,setCarregandoListas]=useState(true);
 const [erroCarga,setErroCarga]=useState("");
 // NOVO-13: "Ja pago" nasce pela DATA (hoje ou anterior = marcado;
 // futura = desmarcado) e volta a esse padrao a cada novo lancamento
 // - nunca herda o toque do lancamento anterior (pagoTocado).
 const [pagoTocado,setPagoTocado]=useState(false);
 const [form,setForm]=useState({accountId:contaInicialId,categoryId:"",description:"",amount:"",date:dataDeHojeSP(),parcelas:"1",modoParcela:"split" as "split"|"fixed",pago:pagoPadraoParaData(dataDeHojeSP(),dataDeHojeSP())});
 const [dividir,setDividir]=useState(dividirInicial); const [cobranca,setCobranca]=useState<CobrancaDivisao|null>(null); const [participantes,setParticipantes]=useState<ParticipanteForm[]>([]);
 // NOVO-11: limite disponivel por cartao (id -> reais), do resumo de
 // faturas. E' so para o aviso de compra acima do limite: se a carga
 // falhar, o formulario segue sem o aviso (nunca bloqueia o lancar).
 const [limitesDisponiveis,setLimitesDisponiveis]=useState<Record<string,number|null>>({});
 const carregarListas=useCallback(async()=>{setCarregandoListas(true);const [a,c,k]=await Promise.allSettled([getJson<ContaLancamento[]>("/api/contas"),getJson<Categoria[]>("/api/categorias"),getJson<{cartoes:{id:string;resumo?:{limiteDisponivel?:number|null}|null}[]}>("/api/cartoes?leve=1")]);const falhas:string[]=[];if(a.status==="fulfilled")setContas(a.value);else falhas.push("as contas e cartões");if(c.status==="fulfilled")setCategorias(c.value);else falhas.push("as categorias");if(k.status==="fulfilled")setLimitesDisponiveis(Object.fromEntries(k.value.cartoes.map(x=>[x.id,x.resumo?.limiteDisponivel??null])));setErroCarga(falhas.length?`Não consegui carregar ${falhas.join(", ")}. Isso não quer dizer que esteja vazio.`:"");setCarregandoListas(false);},[]);
 useEffect(()=>{carregarListas();},[carregarListas]);
 useEffect(()=>{if(contaInicialId)setForm(f=>({...f,accountId:contaInicialId}));},[contaInicialId]);
 // UX-03: Emprestimo/Financiamento/Consorcio ja nascem parcelados com
 // "valor de cada parcela" - dividir o valor nesses casos esta errado.
 function escolherCategoria(c:Categoria){
  const fixo=modoPadraoDaCategoria(c.name)==="fixed";
  setForm(f=>({...f,categoryId:c.id,...(fixo&&tipo==="despesa"?{modoParcela:"fixed" as const,parcelas:f.parcelas==="1"?"2":f.parcelas}:{})}));
 }
 const conta=contas.find(a=>a.id===form.accountId);
 const valor=lerValorBR(form.amount)??0;
 // Parcelado e' so' despesa (receita parcelada virava gasto no servidor).
 const parcelas=tipo==="despesa"?Math.max(1,parseInt(form.parcelas||"1",10)||1):1;
 const cents=Math.round(Math.abs(valor)*100);
 const parcelasCents=parcelas>1&&parcelas<=420&&cents>0?installmentPlanCents(cents,parcelas,form.modoParcela):null;
 const cats=categorias.filter(c=>tipo==="receita"?c.isIncome:!c.isIncome);
 const cfg=conta?.type==="CARTAO"&&conta.closingDay!=null&&conta.dueDay!=null?{limiteCents:null,diaFechamento:conta.closingDay,diaVencimento:conta.dueDay}:null;
 const fatura=cfg&&tipo==="despesa"?faturaDoLancamento(form.date,cfg):null;
 // NOVO-11: compra acima do limite disponivel do cartao avisa ANTES
 // de salvar (parcelado: vale o total da compra). Avisar, nao bloquear.
 const totalCompraCents=parcelasCents?parcelasCents.reduce((a,b)=>a+b,0):cents;
 const disponivelCartao=conta?limitesDisponiveis[conta.id]:undefined;
 const alertaLimite=tipo==="despesa"&&conta?.type==="CARTAO"?alertaLimiteCartao({limiteDisponivelCents:disponivelCartao==null?null:Math.round(disponivelCartao*100),valorCompraCents:totalCompraCents}):null;
 const previaFaturas=cfg&&parcelasCents?previaParcelasCartao(form.date,parcelasCents,cfg):null;
 const resumo=useMemo(()=>{if(!valor||!form.description)return"";const cat=categorias.find(c=>c.id===form.categoryId)?.name;return `${t("lancar.resumoDe",{tipo:t(tipo==="despesa"?"lancar.despesa":tipo==="receita"?"lancar.receita":"lancar.transferencia"),valor:brl(Math.abs(valor))})} · ${form.description}${cat?` · ${cat}`:""}${conta?` · ${conta.name}`:""} · ${formatDateBR(form.date)}${parcelas>1?` · ${parcelas}x`:""}${fatura?` · ${t("lancar.resumoFatura",{mes:mesPorExtenso(Number(fatura.mesFatura.slice(5,7))),ano:fatura.mesFatura.slice(0,4)})}`:""}`;},[valor,form,categorias,conta,tipo,parcelas,fatura]);
 async function salvar(e:React.FormEvent){e.preventDefault();if(salvando)return;setErro("");
  if(!(valor>0)||cents<1){setErro(t("lancar.erroValorMaiorZero"));return;}
  if(tipo==="despesa"&&form.parcelas!=="1"&&(!/^\d+$/.test(form.parcelas)||parcelas<2||parcelas>420)){setErro(t("lancar.erroParcelas"));return;}
  if(parcelas>1&&form.modoParcela==="split"&&cents<parcelas){setErro(t("lancar.erroParcelaMinima"));return;}
  setSalvando(true);
  try{
   const r:any=await postJson("/api/transacoes",{accountId:form.accountId,categoryId:form.categoryId||null,description:form.description,amount:tipo==="despesa"?-cents/100:cents/100,date:form.date,pago:conta?.type==="CARTAO"?undefined:form.pago,divisao:tipo==="despesa"?payloadDivisao(dividir,participantes):null,...(parcelas>1?{installments:parcelas,installmentMode:form.modoParcela}:{})});
   // Parcelado devolve {groupId, primeiroId,...}: o Desfazer da
   // confirmacao apaga a compra inteira pelo id da parcela 1 (UX-06).
   const criadoId=parcelas>1?(r?.primeiroId??""):(r?.id??""); const criadoTipoApi=tipo==="despesa"?"expense":"income";
   // UX-06: confirmacao com o que foi lancado + Desfazer/Editar na faixa.
   const totalLancado=parcelasCents?parcelasCents.reduce((a,b)=>a+b,0)/100:Math.abs(valor);
   avisarLancado({texto:textoConfirmacaoLancamento(tipo,brl(totalLancado),parcelas),...(criadoId?{id:criadoId,tipoApi:criadoTipoApi,...(parcelas>1?{parcelado:true}:{})}:{})});
   const payloadDiv=payloadDivisao(dividir,participantes);
   if(tipo==="despesa"&&payloadDiv){
    const totalCents=parcelasCents?parcelasCents.reduce((a,b)=>a+b,0):cents;
    try{const {partes}=dividirValorCents(totalCents,payloadDiv.participantes.map(x=>({nome:x.nome,valorCents:x.valor==null?null:Math.round(x.valor*100)})));
     setCobranca({descricao:form.description,data:form.date,totalCents,parcelas,partes});}catch{aoSalvar(t("lancar.sucessoDespesa"));}
   }else aoSalvar(t(tipo==="despesa"?"lancar.sucessoDespesa":"lancar.sucessoReceita"));
   // NOVO-13: novo lancamento, "Ja pago" volta ao padrao da data.
   setForm(f=>({...f,categoryId:"",description:"",amount:"",parcelas:"1",pago:pagoPadraoParaData(f.date,dataDeHojeSP())}));setPagoTocado(false);setDividir(false);setParticipantes([]);
  }catch(err){setErro(mensagemDeErro(err));}finally{setSalvando(false);}
 }
 return <div className="space-y-4">
  <div className="grid grid-cols-3 gap-1.5" role="tablist" aria-label={t("lancar.tipoAria")}>
   {([["despesa","lancar.despesa"],["receita","lancar.receita"],["transferencia","lancar.transferencia"]] as [Tipo,ChaveI18n][]).map(([v,r])=><button key={v} type="button" role="tab" aria-selected={tipo===v} onClick={()=>{setTipo(v);setForm(f=>({...f,categoryId:"",parcelas:v==="despesa"?f.parcelas:"1",accountId:v==="receita"&&contas.find(c=>c.id===f.accountId)?.type==="CARTAO"?"":f.accountId}));}} className={`rounded-xl px-1 py-2.5 text-[13px] font-semibold ${tipo===v?"bg-pine text-cream":"bg-pine/[0.06] text-ink/70"}`}>{t(r)}</button>)}
  </div>
  <ErroBanner mensagem={erro}/>
  {carregandoListas&&<p className="text-sm text-sage" aria-busy="true">Carregando contas e categorias…</p>}
  {!carregandoListas&&erroCarga&&<div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-clay/25 bg-clay/8 px-4 py-3 text-sm text-clay"><span>⚠ {erroCarga}</span><button type="button" onClick={carregarListas} className="font-semibold underline underline-offset-2">Tentar de novo</button></div>}
  {tipo==="transferencia"?<TransferirForm contas={contas} deContaIdInicial={contaInicialId} aoSalvar={()=>aoSalvar(t("lancar.sucessoTransferencia"))}/>:
  <form onSubmit={salvar} className={duasColunas?"card grid gap-4 p-5 lg:grid-cols-2 lg:gap-x-6":"card space-y-4 p-5"}>
   <div className={duasColunas?"lg:col-span-2":undefined}><label className="eyebrow" htmlFor="lf-valor">{t("lancar.quantoFoi")}</label>
    <div className="rounded-xl border border-pine/15 bg-white/70 px-4 py-3">
    <CampoMoeda ajudaCentavos id="lf-valor" required autoFocus valor={form.amount} aoMudar={v=>setForm({...form,amount:v})} className="w-full bg-transparent font-serif text-4xl text-ink tnum focus:outline-none"/></div>
    <div className="mt-2 flex gap-2">{[10,50,100].map(v=><button key={v} type="button" onClick={()=>setForm(f=>({...f,amount:((lerValorBR(f.amount)??0)+v).toFixed(2)}))} className="chip bg-pine/[0.06] text-pine">+{v}</button>)}</div>
   </div>
   <div><label className="eyebrow" htmlFor="lf-desc">{tipo==="receita"?t("lancar.deOndeVeio"):t("lancar.comOQue")}</label>
   <input id="lf-desc" required placeholder={tipo==="receita"?t("lancar.exSalario"):t("lancar.exMercado")} value={form.description} onChange={e=>setForm({...form,description:e.target.value})} className="input"/></div>
   <>
   <div className={`flex flex-wrap gap-1.5 ${duasColunas?"lg:col-span-2":""}`} aria-label={t("lancar.categoriasRapidasAria")}>{cats.slice(0,10).map(c=><button key={c.id} type="button" onClick={()=>escolherCategoria(c)} className={`chip ${form.categoryId===c.id?"bg-pine text-cream":"bg-pine/[0.06] text-ink/75"}`}>{c.icon} {c.name}</button>)}<NovaCategoriaRapida isIncome={tipo==="receita"} aoCriar={c=>{setCategorias(cs=>cs.some(x=>x.id===c.id)?cs:[...cs,c]);escolherCategoria(c);}}/></div>
   <div className={`grid gap-3 sm:grid-cols-2 ${duasColunas?"lg:col-span-2":""}`}>
    <div><label className="eyebrow" htmlFor="lf-data">{t("comum.data")}</label><input id="lf-data" type="date" required value={form.date} onChange={e=>{const novaData=e.target.value;setForm(f=>({...f,date:novaData,...(pagoTocado?{}:{pago:pagoPadraoParaData(novaData,dataDeHojeSP())})}));}} className="input"/></div>
    <div><label className="eyebrow" htmlFor="lf-conta">{t("lancar.contaOuCartao")}</label>
     <select id="lf-conta" required value={form.accountId} onChange={e=>setForm({...form,accountId:e.target.value})} className="input"><option value="" disabled>{t("comum.escolher")}</option><OpcoesContasAgrupadas contas={tipo==="receita"?contas.filter(c=>c.type!=="CARTAO"):contas}/></select></div>
   </div>
   {conta?.type!=="CARTAO"&&<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.pago} onChange={e=>{setPagoTocado(true);setForm({...form,pago:e.target.checked});}}/> {tipo==="receita"?t("lancar.jaRecebi"):parcelas>1?t("lancar.primeiraParcelaPaga"):t("lancar.jaPago")}</label>}
   {tipo==="despesa"&&<fieldset><legend className="eyebrow">{t("lancar.aVistaOuParcelado")}</legend>
    <div className="mt-1 flex flex-wrap items-center gap-3 text-sm">
     <label className="flex gap-2"><input type="radio" checked={parcelas===1} onChange={()=>setForm({...form,parcelas:"1"})}/> {t("lancar.aVista")}</label>
     <label className="flex gap-2"><input type="radio" checked={parcelas>1} onChange={()=>setForm({...form,parcelas:"2"})}/> {t("lancar.parcelado")}</label>
     {parcelas>1&&<><input aria-label={t("lancar.qtdParcelasAria")} type="number" min={2} max={420} value={form.parcelas} onChange={e=>setForm({...form,parcelas:e.target.value})} className="input w-24"/>
     <select aria-label={t("lancar.comoParcelarAria")} value={form.modoParcela} onChange={e=>setForm({...form,modoParcela:e.target.value as any})} className="input w-auto"><option value="split">{t("lancar.valorEhTotal")}</option><option value="fixed">{t("lancar.valorCadaParcela")}</option></select></>}
    </div>
    {parcelasCents&&<p className="mt-2 rounded-xl bg-pine/[0.05] px-3 py-2 text-sm">{t("lancar.parcelasResumo",{n:parcelas,valor:brl(parcelasCents[0]/100),total:brl(parcelasCents.reduce((a,b)=>a+b,0)/100)})}{previaFaturas?t("lancar.faturasLista",{meses:previaFaturas.mesesFaturas.map((m:string)=>`${mesPorExtenso(Number(m.slice(5,7)))}/${m.slice(2,4)}`).join(", ")}):""}</p>}
   </fieldset>}
   {tipo==="despesa"&&<DivisaoForm totalCents={parcelasCents?parcelasCents.reduce((s,x)=>s+x,0):cents} parcelasCents={parcelasCents} ativo={dividir} setAtivo={setDividir} participantes={participantes} setParticipantes={setParticipantes}/>}
   </>
   {fatura&&parcelas===1&&<p className={`rounded-xl bg-pine/[0.05] px-3 py-2 text-sm ${duasColunas?"lg:col-span-2":""}`}>{t("lancar.caiNaFatura")} <strong>{t("lancar.caiNaFaturaMesAno",{mes:mesPorExtenso(Number(fatura.mesFatura.slice(5,7))),ano:fatura.mesFatura.slice(0,4)})}</strong>{t("lancar.caiNaFaturaVence",{data:formatDateBR(fatura.vencimento)})}</p>}
   {alertaLimite&&<p role="alert" className={`rounded-xl border border-clay/25 bg-clay/8 px-3 py-2 text-sm text-clay ${duasColunas?"lg:col-span-2":""}`}>⚠ <strong>Atenção:</strong> esta compra de {brl(alertaLimite.valorCompraCents/100)} passa do limite disponível {conta?`do cartão ${conta.name}`:"deste cartão"} ({brl(alertaLimite.disponivelCents/100)} disponível). Dá para lançar mesmo assim — o cartão fica estourado em {brl(alertaLimite.excessoCents/100)}.</p>}
   {resumo&&<p className={`rounded-xl border border-honey/30 bg-honey/10 px-3 py-2 text-sm ${duasColunas?"lg:col-span-2":""}`}><strong>{t("lancar.confira")}</strong> {resumo}</p>}
   <button disabled={salvando} className={`btn-accent w-full py-3 disabled:opacity-60 ${duasColunas?"lg:col-span-2":""}`}>{salvando?t("comum.salvando"):t(tipo==="despesa"?"lancar.lancarDespesa":"lancar.lancarReceita")}</button>
  </form>}
 {cobranca&&<PopupCobrancaDivisao cobranca={cobranca} aoFechar={()=>{setCobranca(null);aoSalvar(t("lancar.sucessoDespesa"));}}/>}
 </div>;
}
