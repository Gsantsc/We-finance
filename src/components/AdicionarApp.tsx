"use client";
import {useEffect,useState} from "react";
export default function AdicionarApp(){
 const [prompt,setPrompt]=useState<any>(null);const [instalado,setInstalado]=useState(false);const [aberto,setAberto]=useState(false);
 useEffect(()=>{const h=(e:any)=>{e.preventDefault();setPrompt(e);};window.addEventListener("beforeinstallprompt",h);
  setInstalado(window.matchMedia("(display-mode: standalone)").matches||(navigator as any).standalone===true);
  const i=()=>setInstalado(true);window.addEventListener("appinstalled",i);
  return()=>{window.removeEventListener("beforeinstallprompt",h);window.removeEventListener("appinstalled",i);};},[]);
 const ua=typeof navigator!=="undefined"?navigator.userAgent:"";
 const plataforma=/iPhone|iPad|iPod/i.test(ua)?"iPhone":/Android/i.test(ua)?"Android":"Computador";
 async function instalar(){if(prompt){prompt.prompt();await prompt.userChoice;setPrompt(null);}else setAberto(v=>!v);}
 return <div><button onClick={instalar} className="w-full rounded-lg px-3 py-2.5 text-left hover:bg-cream/5">
  <span className="block text-sm font-medium text-cream/90">Adicionar app</span>
  <span className="mt-0.5 block text-xs text-cream/55">{instalado?"App instalado ✓":`Instalar no ${plataforma}, sem loja de aplicativos.`}</span></button>
  {aberto&&!instalado&&<div className="mx-3 mb-2 rounded-xl bg-cream/10 px-3 py-2 text-xs leading-relaxed text-cream/80">
   {plataforma==="iPhone"&&<>No Safari: toque em <strong>Compartilhar</strong> e depois em <strong>Adicionar à Tela de Início</strong>.</>}
   {plataforma==="Android"&&<>No Chrome: toque nos <strong>três pontos</strong> e depois em <strong>Instalar app</strong> ou <strong>Adicionar à tela inicial</strong>.</>}
   {plataforma==="Computador"&&<>No Chrome ou Edge: clique no ícone de <strong>instalar</strong> na barra de endereço, ou no menu ⋮ › <strong>Instalar We Finance</strong>.</>}
  </div>}</div>;
}
