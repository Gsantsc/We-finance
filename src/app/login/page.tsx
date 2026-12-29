"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { signIn, getSession } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import LogoWe from "@/components/LogoWe";

const avisosConfirmacao: Record<string, { texto: string; ok: boolean }> = {
  ok: {
    texto: "Email confirmado! Agora defina sua senha pelo link que enviamos — ou peça um novo em \"Esqueci minha senha\".",
    ok: true,
  },
  "ok-casal": {
    texto: "Emails confirmados! Cada um define a sua senha pelo link único enviado ao próprio e-mail.",
    ok: true,
  },
  expirada: {
    texto: "Link inválido ou expirado. Use \"Reenviar link para definir a senha\" abaixo para receber um novo.",
    ok: false,
  },
  invalida: {
    texto: "Link inválido. Use \"Reenviar link para definir a senha\" abaixo para receber um novo.",
    ok: false,
  },
};

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const aviso =
    avisosConfirmacao[searchParams.get("confirmacao") ?? ""] ??
    (searchParams.get("senha") === "alterada"
      ? { texto: "Senha alterada! Entre com a sua senha nova.", ok: true }
      : undefined);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [naoVerificado, setNaoVerificado] = useState(false);
  const [reenviando, setReenviando] = useState(false);
  const [reenvioOk, setReenvioOk] = useState("");
  // Casa apagada na graca (2.2.0 Fatia 3a): quem entra e a casa esta
  // apagada ve o Restaurar aqui, em vez de cair num app vazio.
  const [casaApagada, setCasaApagada] = useState<{
    nomeCasa: string;
    apagadoEm: string;
    expiraEm: string;
    podeRestaurar: boolean;
  } | null>(null);
  const [senhaRestaurar, setSenhaRestaurar] = useState("");
  const [restaurando, setRestaurando] = useState(false);
  const [erroRestaurar, setErroRestaurar] = useState("");

  async function verificarCasaApagada(): Promise<boolean> {
    try {
      const res = await fetch("/api/casa/restaurar");
      if (!res.ok) return false;
      const dados = await res.json();
      if (dados?.apagada) {
        setCasaApagada(dados);
        return true;
      }
    } catch {
      /* sem sessao ou rede: segue o fluxo normal */
    }
    return false;
  }

  useEffect(() => {
    void verificarCasaApagada();
  }, []);

  async function handleRestaurar() {
    setRestaurando(true);
    setErroRestaurar("");
    try {
      const res = await fetch("/api/casa/restaurar", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ senha: senhaRestaurar }),
      });
      const dados = await res.json().catch(() => null);
      if (!res.ok) {
        setErroRestaurar(dados?.message ?? "Não consegui restaurar. Tente de novo.");
        return;
      }
      router.push("/inicio");
    } catch {
      setErroRestaurar("Não consegui restaurar. Tente de novo.");
    } finally {
      setRestaurando(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    const res = await signIn("credentials", { email, password, redirect: false });
    setLoading(false);
    if (res?.error) {
      setNaoVerificado(res.error === "EMAIL_NAO_VERIFICADO");
      setError(
        res.error === "EMAIL_NAO_VERIFICADO"
          ? "Defina sua senha pelo link que enviamos ao seu e-mail antes de entrar."
          : res.error === "MUITAS_TENTATIVAS"
          ? "Muitas tentativas. Aguarde 15 minutos e tente de novo."
          : res.error === "TENTE_EM_INSTANTES"
          ? "Não consegui verificar suas tentativas agora. Tente em instantes."
          : "E-mail ou senha inválidos."
      );
      return;
    }
    const session = await getSession();
    if (session?.user?.mustChangePassword) {
      router.push("/trocar-senha");
      return;
    }
    // Casa apagada: fica aqui, com o Restaurar a vista.
    if (await verificarCasaApagada()) return;
    router.push("/inicio");
  }

  // Conta criada mas o e-mail de confirmacao nao chegou (falha de
  // envio, link expirado): pede um link novo sem refazer o cadastro.
  async function handleReenviar() {
    if (!email.trim()) {
      setError("Informe seu email acima para reenviar o link.");
      return;
    }
    setReenviando(true);
    setReenvioOk("");
    try {
      const res = await fetch("/api/auth/reenviar-confirmacao", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json().catch(() => null);
      setReenvioOk(
        data?.message ??
          "Se este e-mail tiver uma conta aguardando a definição de senha, um novo link foi enviado."
      );
    } catch {
      setReenvioOk(
        "Se este e-mail tiver uma conta aguardando a definição de senha, um novo link foi enviado."
      );
    } finally {
      setReenviando(false);
    }
  }

  return (
    <div className="w-full max-w-sm animate-rise">
      <h2 className="font-serif text-3xl text-ink">Bem-vindos de volta</h2>
      <p className="mt-1 text-sm text-sage">Entre para ver as contas de vocês.</p>

      {aviso && (
        <p
          className={`mt-5 rounded-xl px-4 py-3 text-sm font-medium ${
            aviso.ok ? "bg-pine/8 text-pine" : "bg-clay/10 text-clay"
          }`}
        >
          {aviso.texto}
        </p>
      )}

      {casaApagada && (
        <div className="mt-5 rounded-xl border border-clay/25 bg-clay/5 px-4 py-4">
          <p className="text-sm font-medium text-clay">
            Sua casa foi apagada em{" "}
            {new Date(casaApagada.apagadoEm).toLocaleDateString("pt-BR", {
              day: "2-digit",
              month: "2-digit",
              year: "numeric",
            })}
            .
          </p>
          <p className="mt-1 text-sm text-ink/80">
            Dá para restaurar até{" "}
            {new Date(casaApagada.expiraEm).toLocaleDateString("pt-BR", {
              day: "2-digit",
              month: "2-digit",
              year: "numeric",
            })}
            . Depois disso, a exclusão é definitiva.
          </p>
          {casaApagada.podeRestaurar ? (
            <>
              <label className="mt-3 block text-sm text-ink">
                Sua senha para restaurar
                <input
                  type="password"
                  value={senhaRestaurar}
                  onChange={(e) => setSenhaRestaurar(e.target.value)}
                  className="input mt-1 w-full"
                  autoComplete="current-password"
                />
              </label>
              {erroRestaurar && (
                <p className="mt-2 text-sm font-medium text-clay">{erroRestaurar}</p>
              )}
              <button
                onClick={handleRestaurar}
                disabled={restaurando || senhaRestaurar.length === 0}
                className="btn-primary mt-3 w-full disabled:opacity-60"
              >
                {restaurando ? "Restaurando..." : "Restaurar a casa"}
              </button>
            </>
          ) : (
            <p className="mt-2 text-sm text-ink/80">
              Só quem apagou a casa pode restaurar. Peça para essa pessoa entrar
              e restaurar por aqui.
            </p>
          )}
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-6 space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="email" className="eyebrow">Email</label>
          <input
            id="email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="input"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between">
            <label htmlFor="password" className="eyebrow">Senha</label>
            <Link href="/esqueci-senha" className="link-honey text-xs">
              Esqueci minha senha
            </Link>
          </div>
          <input
            id="password"
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="input"
          />
        </div>

        {error && <p className="text-sm font-medium text-clay">{error}</p>}

        {(naoVerificado || (aviso && !aviso.ok)) && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={handleReenviar}
              disabled={reenviando}
              className="btn-ghost w-full"
            >
              {reenviando ? "Reenviando..." : "Reenviar link para definir a senha"}
            </button>
            {reenvioOk && <p className="text-sm font-medium text-pine">{reenvioOk}</p>}
          </div>
        )}

        <button type="submit" disabled={loading} className="btn-primary w-full">
          {loading ? "Entrando..." : "Entrar"}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-sage">
        Ainda não tem conta?{" "}
        <Link href="/registrar" className="link-honey">
          Criar a de vocês
        </Link>
      </p>
      <p className="mt-3 text-center text-xs text-sage">
        <Link href="/termos" className="link-honey">
          Termos de Uso
        </Link>
        {" · "}
        <Link href="/privacidade" className="link-honey">
          Privacidade
        </Link>
      </p>
    </div>
  );
}

export default function LoginPage() {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      <BrandPanel />
      <div className="flex items-center justify-center px-6 py-14">
        <Suspense>
          <LoginForm />
        </Suspense>
      </div>
    </div>
  );
}

// Painel da marca: verde-pinho, wordmark e a proposta. So aparece inteiro no
// desktop; no celular vira uma faixa curta no topo.
function BrandPanel() {
  return (
    <div className="relative flex flex-col justify-between overflow-hidden bg-pine px-6 py-10 text-cream lg:px-12 lg:py-14">
      <div
        aria-hidden
        className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full"
        style={{ background: "radial-gradient(circle, rgba(231,183,90,0.16), transparent 70%)" }}
      />
      <Link href="/" className="leading-none" aria-label="We Finance — início">
        <LogoWe variante="fundo-escuro" className="h-9 w-auto" />
      </Link>

      <div className="relative hidden max-w-md lg:block">
        {/* NOVO-18: "Financas da casa" estava em honey-soft/80 (ambar
            claro com transparencia) e ficava quase invisivel sobre o
            painel no tema claro. Volta ao ambar pleno da marca
            (text-honey, #C6892B), sem transparencia. */}
        <p className="eyebrow text-honey">Finanças da casa</p>
        <p className="mt-4 font-serif text-4xl leading-tight">
          As contas <span className="italic text-honey-soft">da casa</span> e as de cada
          pessoa &mdash; no mesmo lugar, em paz.
        </p>
        <p className="mt-5 text-sm leading-relaxed text-cream/70">
          Casa, Pessoal e PJ separados com clareza. Quem é da casa enxerga o
          conjunto, sem planilha perdida no WhatsApp.
        </p>
      </div>

      <p className="relative hidden text-xs text-cream/40 lg:block">
        Seus dados são privados: só quem é da sua casa enxerga.
      </p>
    </div>
  );
}
