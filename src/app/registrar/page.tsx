"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { postJson, mensagemDeErro } from "@/lib/http";
import LogoWe from "@/components/LogoWe";

function Wordmark() {
  return (
    <Link href="/" className="flex justify-center leading-none" aria-label="We Finance — início">
      <LogoWe variante="fundo-claro" className="h-9 w-auto" />
    </Link>
  );
}

function RegistrarForm() {
  // Chegou por convite: entra numa casa que ja existe, entao sempre cadastro
  // individual - a outra pessoa ja esta la.
  const convite = useSearchParams().get("convite")?.trim().toLowerCase() || "";
  const [tipo, setTipo] = useState<"CASAL" | "UNICA">(convite ? "UNICA" : "CASAL");
  const [form, setForm] = useState({ name: "", email: "", partnerName: "", partnerEmail: "", password: "", passwordConfirm: "" });
  const [erro, setErro] = useState("");
  const [enviado, setEnviado] = useState("");
  const [enviando, setEnviando] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErro("");
    if (convite && form.password !== form.passwordConfirm) {
      setErro("As senhas não conferem.");
      return;
    }
    setEnviando(true);
    try {
      const res = await postJson<{ message: string }>("/api/auth/registrar", {
        tipo,
        name: form.name,
        email: form.email,
        ...(convite ? { inviteCode: convite, password: form.password } : {}),
        ...(tipo === "CASAL"
          ? { partnerName: form.partnerName, partnerEmail: form.partnerEmail }
          : {}),
      });
      setEnviado(res.message);
    } catch (err) {
      setErro(mensagemDeErro(err));
    } finally {
      setEnviando(false);
    }
  }

  if (enviado) {
    return (
      <div className="flex min-h-dvh items-center justify-center px-6 py-14">
        <div className="card w-full max-w-md animate-rise p-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-pine/8 text-2xl">
            {convite ? "✓" : "✉"}
          </div>
          <h1 className="font-serif text-2xl text-ink">{convite ? "Conta criada" : "Confira o email"}</h1>
          <p className="mt-2 text-sm text-sage">{enviado}</p>
          <p className="mt-4 rounded-xl bg-honey/10 px-4 py-3 text-sm text-pine">
            {convite
              ? "Você já definiu sua senha. Assim que quem te convidou aprovar sua entrada, entre com seu e-mail e senha."
              : <>Cada pessoa recebe um <strong>link único</strong> no próprio e-mail para definir a sua senha. Ninguém entra com senha temporária.</>}
          </p>
          <Link href="/login" className="btn-primary mt-6 w-full">
            Ir para o login
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh items-center justify-center px-6 py-14">
      <div className="w-full max-w-md animate-rise">
        <Wordmark />
        <div className="card mt-8 p-8">
          <h1 className="font-serif text-2xl text-ink">
            {convite ? "Você foi convidado(a)" : "Criar a conta de vocês"}
          </h1>
          <p className="mt-1 text-sm text-sage">
            {convite
              ? "Crie sua conta para entrar na casa de quem te convidou. Vocês vão ver os mesmos lançamentos."
              : "Comecem juntos, ou só você por enquanto."}
          </p>

          {/* Com convite nao ha escolha: a casa ja existe e a outra pessoa ja esta nela. */}
          {!convite && (
            <div className="mt-5 grid grid-cols-2 gap-2 rounded-xl bg-pine/5 p-1">
              <button
                type="button"
                onClick={() => setTipo("CASAL")}
                className={`rounded-lg px-3 py-2 text-sm font-semibold transition-all ${
                  tipo === "CASAL" ? "bg-pine text-cream shadow-sm" : "text-pine/60 hover:text-pine"
                }`}
              >
                Nós dois
              </button>
              <button
                type="button"
                onClick={() => setTipo("UNICA")}
                className={`rounded-lg px-3 py-2 text-sm font-semibold transition-all ${
                  tipo === "UNICA" ? "bg-pine text-cream shadow-sm" : "text-pine/60 hover:text-pine"
                }`}
              >
                Só eu
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="name" className="eyebrow">Seu nome</label>
              <input id="name" required value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })} className="input" />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="email" className="eyebrow">Seu email</label>
              <input id="email" type="email" required value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })} className="input" />
            </div>

            {convite && (
              <>
                <div className="space-y-1.5">
                  <label htmlFor="password" className="eyebrow">Crie sua senha</label>
                  <input id="password" type="password" required autoComplete="new-password"
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })} className="input" />
                  <p className="text-xs text-sage">Mínimo 8 caracteres, com maiúscula, minúscula e número.</p>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="passwordConfirm" className="eyebrow">Repita a senha</label>
                  <input id="passwordConfirm" type="password" required autoComplete="new-password"
                    value={form.passwordConfirm}
                    onChange={(e) => setForm({ ...form, passwordConfirm: e.target.value })} className="input" />
                </div>
              </>
            )}

            {tipo === "CASAL" && (
              <div className="space-y-4 rounded-xl border border-pine/10 bg-pine/[0.03] p-4">
                <p className="eyebrow text-honey-deep">Parceiro(a)</p>
                <div className="space-y-1.5">
                  <label htmlFor="partnerName" className="eyebrow">Nome</label>
                  <input id="partnerName" required value={form.partnerName}
                    onChange={(e) => setForm({ ...form, partnerName: e.target.value })} className="input" />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="partnerEmail" className="eyebrow">Email</label>
                  <input id="partnerEmail" type="email" required value={form.partnerEmail}
                    onChange={(e) => setForm({ ...form, partnerEmail: e.target.value })} className="input" />
                </div>
              </div>
            )}

            <p className="text-xs leading-relaxed text-sage">
              {convite
                ? "Sua entrada fica pendente até quem te convidou aprovar. Guarde sua senha: por enquanto, não há recuperação por e-mail para quem entra por convite."
                : tipo === "CASAL"
                ? "Vocês dois recebem, cada um no próprio e-mail, um link único para definir a sua senha."
                : "Você recebe no seu e-mail um link único para definir a sua senha."}
            </p>

            <p className="text-xs leading-relaxed text-sage">
              Ao criar a conta, vocês concordam com os{" "}
              <Link href="/termos" className="link-honey">Termos de Uso</Link>{" "}
              e com a{" "}
              <Link href="/privacidade" className="link-honey">Política de Privacidade</Link>.
            </p>

            {erro && <p className="text-sm font-medium text-clay">{erro}</p>}

            <button type="submit" disabled={enviando} className="btn-accent w-full">
              {enviando ? "Criando..." : "Criar conta"}
            </button>
          </form>
        </div>

        <p className="mt-6 text-center text-sm text-sage">
          Já tem conta?{" "}
          <Link href="/login" className="link-honey">Entrar</Link>
          {" · "}
          <Link href="/termos" className="link-honey">Termos de Uso</Link>
          {" · "}
          <Link href="/privacidade" className="link-honey">Privacidade</Link>
        </p>
      </div>
    </div>
  );
}

export default function RegistrarPage() {
  // useSearchParams exige Suspense no App Router.
  return (
    <Suspense>
      <RegistrarForm />
    </Suspense>
  );
}
