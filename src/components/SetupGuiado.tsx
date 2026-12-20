"use client";

// Primeiros passos (1.4.0): o assistente de uma casa nova.
//
// Seis passos curtos, cada um com um botao que leva direto para a
// tela certa. O progresso vem dos dados (conta criada? lancamento
// feito?), nao de cliques: quem fez por fora ve o passo marcado.
// "Pular" avanca sem obrigar; "Nao mostrar de novo" dispensa para
// sempre. Nada aqui bloqueia o uso - e' um guia, nao uma catraca.

import { useState } from "react";
import Link from "next/link";
import { postJson } from "@/lib/http";

export type SetupDados = {
  mostrar: boolean;
  concluido: boolean;
  dispensado: boolean;
  divisoes?: { casa: boolean; pessoal: boolean };
  passos: { id: string; feito: boolean }[];
};

type Passo = {
  id: string;
  titulo: string;
  texto: string;
  href: string;
  botao: string;
  opcional?: boolean;
  // Passo com acao direta (sem sair da tela): o botao executa e o
  // passo se marca feito na hora.
  acao?: "criar-divisoes-padrao";
};

const PASSOS: Passo[] = [
  {
    id: "divisoes",
    titulo: "Suas divisões",
    texto: "O dinheiro da casa se organiza em divisões: Casa (o que é dos dois) e Pessoal (o que é só seu). Um toque cria as duas — dá para renomear ou apagar depois, em Casa e pessoas.",
    href: "/entidades",
    botao: "Criar Casa e Pessoal",
    acao: "criar-divisoes-padrao",
  },
  {
    id: "conta",
    titulo: "Crie sua primeira conta",
    texto: "É onde o dinheiro fica: conta do banco, poupança ou dinheiro vivo. Comece pela conta que você mais usa.",
    href: "/contas",
    botao: "Criar conta",
  },
  {
    id: "cartao",
    titulo: "Cadastre um cartão de crédito",
    texto: "Com o dia de fechamento e de vencimento, o WeFinance monta suas faturas sozinho. Se você não usa cartão, pule sem problema.",
    href: "/contas",
    botao: "Cadastrar cartão",
    opcional: true,
  },
  {
    id: "lancamento",
    titulo: "Lance seu primeiro gasto",
    texto: "Pode ser falando ou escrevendo a frase: “mercado 150 ontem”. O WeFinance entende e mostra tudo antes de salvar.",
    href: "/novo",
    botao: "Lançar gasto",
  },
  {
    id: "convite",
    titulo: "Convide a outra pessoa da casa",
    texto: "O WeFinance foi feito para organizar a casa a dois. Mande o link de convite e vocês veem o mesmo dinheiro, cada um do seu celular.",
    href: "/minha-casa",
    botao: "Ver convite",
    opcional: true,
  },
  {
    id: "limites",
    titulo: "Defina quanto pode gastar",
    texto: "Um limite por categoria (mercado, transporte…) para o mês não escapar. Dá para ajustar quando quiser.",
    href: "/limites",
    botao: "Definir limites",
    opcional: true,
  },
];

export default function SetupGuiado({ dados }: { dados?: SetupDados }) {
  const [passoAtual, setPassoAtual] = useState(0);
  const [fechado, setFechado] = useState(false);
  const [salvando, setSalvando] = useState(false);
  // Divisoes criadas nesta visita: marca o passo feito sem esperar
  // a proxima carga do painel.
  const [divisoesCriadas, setDivisoesCriadas] = useState<string[] | null>(null);
  const [erroDivisoes, setErroDivisoes] = useState("");

  if (!dados?.mostrar || fechado) return null;

  const feitoPorId = new Map(dados.passos.map((p) => [p.id, p.feito]));
  if (divisoesCriadas) feitoPorId.set("divisoes", true);
  const totalFeitos = PASSOS.filter((p) => feitoPorId.get(p.id)).length;
  const passo = PASSOS[Math.min(passoAtual, PASSOS.length - 1)];
  const ultimo = passoAtual >= PASSOS.length - 1;
  const passoFeito = feitoPorId.get(passo.id) ?? false;

  async function criarDivisoes() {
    if (salvando) return;
    setSalvando(true);
    setErroDivisoes("");
    try {
      const res = await postJson<{ criadas: { name: string }[] }>("/api/casa", {
        acao: "criar-divisoes-padrao",
      });
      setDivisoesCriadas(res.criadas.map((c) => c.name));
    } catch {
      setErroDivisoes("Não consegui criar agora. Tente de novo — nada foi duplicado.");
    } finally {
      setSalvando(false);
    }
  }

  const rotuloDivisoes = (() => {
    const d = dados.divisoes;
    if (!d) return "Criar Casa e Pessoal";
    if (!d.casa && !d.pessoal) return "Criar Casa e Pessoal";
    if (!d.casa) return "Criar a divisão Casa";
    if (!d.pessoal) return "Criar minha divisão Pessoal";
    return "Ver divisões";
  })();

  async function encerrar(acao: "setup-concluir" | "setup-dispensar") {
    if (salvando) return;
    setSalvando(true);
    try {
      await postJson("/api/casa", { acao });
      setFechado(true);
    } catch {
      // Se a rede falhar, fecha so nesta visita: o assistente volta na
      // proxima abertura, mas ninguem fica preso nele.
      setFechado(true);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <section className="rounded-xl border border-honey/40 bg-honey/10 px-5 py-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="eyebrow text-honey-deep">Primeiros passos</p>
          <h2 className="mt-1 font-serif text-2xl text-ink">Vamos deixar sua casa pronta?</h2>
          <p className="mt-1 text-sm text-ink/75">
            Seis passos curtos, no seu ritmo. Pode pular qualquer um — nada aqui é obrigatório.
          </p>
        </div>
        <button
          onClick={() => encerrar("setup-dispensar")}
          disabled={salvando}
          className="text-xs text-sage underline-offset-2 hover:underline disabled:opacity-50"
        >
          Não mostrar de novo
        </button>
      </div>

      <ol className="mt-4 flex flex-wrap gap-2" aria-label="Progresso dos primeiros passos">
        {PASSOS.map((p, i) => {
          const feito = feitoPorId.get(p.id);
          const atual = i === passoAtual;
          return (
            <li key={p.id}>
              <button
                onClick={() => setPassoAtual(i)}
                aria-current={atual ? "step" : undefined}
                className={`rounded-full px-3 py-1.5 text-xs font-medium ${
                  atual
                    ? "bg-pine text-cream"
                    : feito
                      ? "bg-pine/15 text-pine-700"
                      : "bg-white/60 text-sage"
                }`}
              >
                {feito ? "✓ " : `${i + 1}. `}
                {p.titulo.replace(/^Crie |^Cadastre |^Lance |^Convide |^Defina /, "")}              </button>
            </li>
          );
        })}
      </ol>

      <div className="mt-4 rounded-lg bg-white/70 px-4 py-4">
        <p className="font-medium text-ink">
          {passo.titulo}
          {feitoPorId.get(passo.id) && <span className="ml-2 text-sm text-pine-600">✓ feito</span>}
          {passo.opcional && <span className="ml-2 text-xs font-normal text-sage">(opcional)</span>}
        </p>
        <p className="mt-1 text-sm text-ink/75">{passo.texto}</p>
        {passo.id === "divisoes" && divisoesCriadas && (
          <p className="mt-2 rounded-lg bg-pine/10 px-3 py-2 text-sm text-pine-700">
            {divisoesCriadas.length > 0
              ? `Pronto: ${divisoesCriadas.join(" e ")} criada${divisoesCriadas.length > 1 ? "s" : ""}. ✓`
              : "Suas divisões já estavam criadas. ✓"}
          </p>
        )}
        {passo.id === "divisoes" && erroDivisoes && (
          <p className="mt-2 rounded-lg bg-clay/10 px-3 py-2 text-sm text-clay">{erroDivisoes}</p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {passo.acao === "criar-divisoes-padrao" && !passoFeito ? (
            <button
              onClick={criarDivisoes}
              disabled={salvando}
              className="btn-primary text-sm disabled:opacity-50"
            >
              {salvando ? "Criando..." : rotuloDivisoes}
            </button>
          ) : (
            <Link href={passo.href} className="btn-primary text-sm">
              {passo.id === "divisoes" ? "Ver divisões" : passo.botao}
            </Link>
          )}
          {!ultimo ? (
            <button onClick={() => setPassoAtual((n) => n + 1)} className="btn-ghost text-sm">
              Pular este passo
            </button>
          ) : (
            <button
              onClick={() => encerrar("setup-concluir")}
              disabled={salvando}
              className="btn-ghost text-sm disabled:opacity-50"
            >
              Concluir primeiros passos
            </button>
          )}
          <span className="ml-auto text-xs text-sage">
            {totalFeitos} de {PASSOS.length} feitos
          </span>
        </div>
      </div>
    </section>
  );
}
