"use client";
import {useEffect,useState} from "react";
import {useSession} from "next-auth/react";
import LogoWe from "./LogoWe";
async function hash(pin:string){const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(`wf:${pin}`));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");}
export default function TravaApp({children}:{children:React.ReactNode}){
 const {data:sessao,status}=useSession();const casaId=(sessao?.user as any)?.householdId as string|undefined;const [travado,setTravado]=useState(false);const [pin,setPin]=useState("");const [erro,setErro]=useState("");const [tour,setTour]=useState(false);
 useEffect(()=>{if(status==="authenticated"&&localStorage.getItem("wf_pin")&&sessionStorage.getItem("wf_aberto")!=="1")setTravado(true);
  if(status==="authenticated"&&!localStorage.getItem("wf_tour"))setTour(true);
  // Contador anonimo: confere o interruptor da casa (Minha casa >
  // Privacidade) antes de contar e espelha no aparelho. Marcadores por
  // casa: trocar de conta no mesmo aparelho nao mistura as casas.
  if(status==="authenticated"&&casaId&&navigator.doNotTrack!=="1"){
    fetch("/api/contador?preferencia=1").then(r=>r.ok?r.json():null).then(pref=>{
      const ativo=pref?pref.contadorAnonimoAtivo!==false:localStorage.getItem("wf_contador")!=="off";
      localStorage.setItem("wf_contador",ativo?"on":"off");
      if(!ativo)return;
      const semana=new Date().toISOString().slice(0,10);
      const chaveAtivou=`wf_ativou:${casaId}`,chaveRetorno=`wf_retorno:${casaId}`;
      if(!localStorage.getItem(chaveAtivou)){localStorage.setItem(chaveAtivou,"1");fetch("/api/contador",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({tipo:"ativacao"})}).catch(()=>{});}
      if(localStorage.getItem(chaveRetorno)!==semana){localStorage.setItem(chaveRetorno,semana);fetch("/api/contador",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({tipo:"retorno"})}).catch(()=>{});}
    }).catch(()=>{});
  }},[status,casaId]);
 async function abrir(){if(await hash(pin)===localStorage.getItem("wf_pin")){sessionStorage.setItem("wf_aberto","1");setTravado(false);}else setErro("PIN incorreto.");}
 async function faceId(){try{const credId=localStorage.getItem("wf_cred");if(!credId)throw new Error("sem credencial");
  await navigator.credentials.get({publicKey:{challenge:crypto.getRandomValues(new Uint8Array(32)),allowCredentials:[{id:Uint8Array.from(atob(credId),c=>c.charCodeAt(0)),type:"public-key"}],userVerification:"required",timeout:60000}});
  sessionStorage.setItem("wf_aberto","1");setTravado(false);}catch{setErro("Face ID não liberou. Use o PIN.");}}
 if(travado)return <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4"><h1><LogoWe variante="fundo-claro" className="h-9 w-auto"/></h1><p className="mt-2 text-sm text-sage">Digite seu PIN para abrir.</p>
  <input aria-label="PIN" inputMode="numeric" type="password" maxLength={6} value={pin} onChange={e=>setPin(e.target.value.replace(/\D/g,""))} className="input mt-4 text-center text-2xl tracking-[0.5em]"/>
  {erro&&<p className="mt-2 text-sm text-clay">{erro}</p>}
  <button onClick={abrir} className="btn-primary mt-4 py-3">Abrir</button>
  {typeof window!=="undefined"&&localStorage.getItem("wf_cred")&&<button onClick={faceId} className="btn-ghost mt-2 py-3">Usar Face ID / biometria</button>}</main>;
 return <>{children}{tour&&status==="authenticated"&&<div className="fixed inset-0 z-[80] flex items-end bg-ink/45 sm:items-center sm:justify-center" role="dialog" aria-label="Boas-vindas">
  <div className="w-full rounded-t-3xl bg-cream p-6 text-ink sm:max-w-md sm:rounded-3xl"><p className="eyebrow">Primeiro acesso</p>
  <h2 className="mt-1 font-serif text-2xl">Suas contas, sem planilha</h2>
  <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm"><li>Confira suas contas e cartões.</li><li>Lance pelo + ou falando a frase.</li><li>Divida gastos e cobre no WhatsApp com Pix.</li><li>Veja no sininho o que vence nos próximos 7 dias.</li></ol>
  <button className="btn-primary mt-5 w-full py-3" onClick={()=>{localStorage.setItem("wf_tour","1");setTour(false);}}>Começar</button></div></div>}</>;
}
export async function definirPin(pin:string){localStorage.setItem("wf_pin",await hash(pin));sessionStorage.setItem("wf_aberto","1");}
export async function ativarFaceId(){const cred=await navigator.credentials.create({publicKey:{challenge:crypto.getRandomValues(new Uint8Array(32)),rp:{name:"We Finance"},user:{id:crypto.getRandomValues(new Uint8Array(16)),name:"wefinance",displayName:"We Finance"},pubKeyCredParams:[{type:"public-key",alg:-7},{type:"public-key",alg:-257}],authenticatorSelection:{authenticatorAttachment:"platform",userVerification:"required"},timeout:60000}}) as PublicKeyCredential|null;
 if(cred)localStorage.setItem("wf_cred",btoa(String.fromCharCode(...new Uint8Array(cred.rawId))));}
