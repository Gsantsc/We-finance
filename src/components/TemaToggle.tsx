"use client";
import {useEffect,useState} from "react";
type Tema="claro"|"escuro"|"auto";
function aplicar(t:Tema){const escuro=t==="escuro"||(t==="auto"&&window.matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.dataset.theme=escuro?"dark":"light";}
export default function TemaToggle(){
 const [tema,setTema]=useState<Tema>("auto");
 useEffect(()=>{const salvo=(localStorage.getItem("wf_tema") as Tema)||"auto";setTema(salvo);aplicar(salvo);
  const mq=window.matchMedia("(prefers-color-scheme: dark)");const h=()=>{if((localStorage.getItem("wf_tema")||"auto")==="auto")aplicar("auto");};mq.addEventListener("change",h);return()=>mq.removeEventListener("change",h);},[]);
 function trocar(){const prox:Tema=tema==="auto"?"claro":tema==="claro"?"escuro":"auto";setTema(prox);localStorage.setItem("wf_tema",prox);aplicar(prox);}
 return <button onClick={trocar} aria-label={`Tema: ${tema}. Toque para trocar`} title={`Tema: ${tema}`} className="rounded-lg px-2 py-1.5 text-sm text-cream/80 hover:bg-cream/10">{tema==="escuro"?"🌙":tema==="claro"?"☀️":"🌓"}</button>;
}
