"use client";

import { useEffect, useState } from "react";
import NavBar from "@/components/NavBar";
import ErroBanner from "@/components/ErroBanner";
import { SkeletonLinha } from "@/components/Skeleton";
import { signOut, useSession } from "next-auth/react";
import { getJson, postJson, deleteJson, deleteJsonComCorpo, mensagemDeErro } from "@/lib/http";
import Modal from "@/components/Modal";

type PreviewExclusao = {
  casa: { nome: string };
  contagens: {
    lancamentos: number;
    contasECartoes: number;
    cartoes: number;
    divisoes: number;
    metas: number;
    aportes: number;
    contasFixas: number;
    membros: number;
    lotes: number;
    acertos: number;
    orcamentos: number;
    regras: number;
    programadas: number;
    pagamentosFatura: number;
  };
  backupBaixadoEm: string | null;
  backupValido: boolean;
  podeApagar: boolean;
};

type Membro = { id: string; name: string; role?: string };
type Casa = {
  id: string;
  name: string;
  inviteCode: string;
  inviteExpiresAt: string | null;
  pixKey: string | null;
  membros: Membro[];
  vagas: number;
};

export default function CasaPage() {
  const { data: sessao } = useSession();
  const meuId = (sessao?.user as any)?.id as string | undefined;
  const [casa, setCasa] = useState<Casa | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [copiado, setCopiado] = useState(false);
  const [regenerando, setRegenerando] = useState(false);
  const [excluindo, setExcluindo] = useState(false);
  // Trava do apagar dados (2.2.0 Fatia 3a): modal em 3 passos.
  const [modalApagar, setModalApagar] = useState(false);
  const [preview, setPreview] = useState<PreviewExclusao | null>(null);
  const [nomeDigitado, setNomeDigitado] = useState("");
  const [senhaApagar, setSenhaApagar] = useState("");
  const [erroApagar, setErroApagar] = useState("");
  const [apagadaAte, setApagadaAte] = useState<string | null>(null);
  // Confirmacoes simples no modal proprio (remover membro, convite).
  const [membroAlvo, setMembroAlvo] = useState<Membro | null>(null);
  const [confirmandoConvite, setConfirmandoConvite] = useState(false);
  const [pixKey, setPixKey] = useState("");
  const [salvandoPix, setSalvandoPix] = useState(false);
  const [pixSalva, setPixSalva] = useState(false);

  async function load() {
    try {
      const dados = await getJson<Casa>("/api/casa");
      setCasa(dados);
      setPixKey(dados.pixKey ?? "");
      setErro("");
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setCarregando(false);
    }
  }

  async function salvarPix(e: React.FormEvent) {
    e.preventDefault();
    setSalvandoPix(true);
    try {
      await postJson("/api/casa", { acao: "pix", pixKey: pixKey.trim() || null });
      setPixSalva(true);
      setTimeout(() => setPixSalva(false), 2500);
      setErro("");
    } catch (err) {
      setErro(mensagemDeErro(err));
    } finally {
      setSalvandoPix(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  // O link so pode ser montado no cliente: em SSR nao existe window.location.
  const link = casa ? `${window.location.origin}/registrar?convite=${casa.inviteCode}` : "";

  async function copiar() {
    try {
      await navigator.clipboard.writeText(link);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2500);
    } catch {
      setErro("Não consegui copiar. Selecione o link e copie na mão.");
    }
  }

  // Trava do apagar dados (2.2.0 Fatia 3a): o modal mostra as
  // contagens reais, baixar o backup e passo que destrava, e a
  // confirmacao forte e nome da casa + senha (conferidos no servidor).
  // Depois de apagar, a casa fica 30 dias restauravel na tela de
  // entrada - e so quem criou a casa chega ate aqui.
  async function abrirApagar() {
    setModalApagar(true);
    setNomeDigitado("");
    setSenhaApagar("");
    setErroApagar("");
    setApagadaAte(null);
    setPreview(null);
    try {
      setPreview(await getJson<PreviewExclusao>("/api/casa/dados/preview"));
    } catch (e) {
      setErroApagar(mensagemDeErro(e));
    }
  }

  async function baixarBackup() {
    // O download registra backup_baixado_em no servidor; depois dele,
    // reler a previa destrava o passo 3 sem fechar o modal.
    window.open("/api/casa/dados", "_blank");
    setTimeout(async () => {
      try {
        setPreview(await getJson<PreviewExclusao>("/api/casa/dados/preview"));
      } catch {
        /* a previa antiga continua; o servidor confere no apagar */
      }
    }, 1500);
  }

  async function excluir() {
    if (!casa) return;
    setExcluindo(true);
    setErroApagar("");
    try {
      const r = await deleteJsonComCorpo<{ expiraEm: string }>("/api/casa/dados", {
        nomeCasa: nomeDigitado,
        senha: senhaApagar,
      });
      setApagadaAte(r.expiraEm);
    } catch (e) {
      setErroApagar(mensagemDeErro(e));
    } finally {
      setExcluindo(false);
    }
  }

  async function confirmarRemoverMembro() {
    const m = membroAlvo;
    if (!m) return;
    const souEu = m.id === meuId;
    try {
      await deleteJson(`/api/membros?userId=${m.id}`);
      setMembroAlvo(null);
      if (souEu) {
        await signOut({ callbackUrl: "/login" });
        return;
      }
      await load();
    } catch (e) {
      setErro(mensagemDeErro(e));
      setMembroAlvo(null);
    }
  }

  async function regenerar() {
    setRegenerando(true);
    try {
      await postJson("/api/casa", { acao: "regenerar" });
      setConfirmandoConvite(false);
      await load();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setRegenerando(false);
    }
  }

  return (
    <div>
      <NavBar />
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-8">
        <h1 className="font-serif text-3xl text-ink">Minha casa</h1>
        <ErroBanner mensagem={erro} />

        {carregando && (
          <div className="card space-y-3 p-5">
            <SkeletonLinha className="h-4 w-40" />
            <SkeletonLinha className="h-10 w-full" />
            <SkeletonLinha className="h-4 w-32" />
          </div>
        )}

        {casa && (
          <>
            <section className="card p-5">
              <h2 className="font-medium text-ink">Quem já está aqui</h2>
              <ul className="mt-3 divide-y divide-pine/8">
                {casa.membros.map((m) => {
                  const souOwner = casa.membros.some((x) => x.id === meuId && x.role === "owner");
                  const podeRemover = casa.membros.length > 1 && (m.id === meuId || souOwner);
                  return (
                    <li key={m.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                      <span className="text-ink">
                        {m.name}
                        {m.id === meuId && <span className="text-sage"> (você)</span>}
                      </span>
                      <span className="flex items-center gap-3">
                        {m.role === "owner" && (
                          <span className="chip bg-pine/8 text-xs text-pine/70">criou a casa</span>
                        )}
                        {podeRemover && (
                          <button
                            onClick={() => setMembroAlvo(m)}
                            className="text-sm font-medium text-clay hover:underline"
                          >
                            {m.id === meuId ? "Sair da casa" : "Remover"}
                          </button>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section className="card p-5">
              <h2 className="font-medium text-ink">Convidar a outra pessoa</h2>

              {casa.vagas === 0 ? (
                <p className="mt-2 text-sm text-sage">
                  A casa já está completa. Para trocar quem participa, gere um convite novo
                  depois de remover alguém.
                </p>
              ) : (
                <>
                  <p className="mt-1 text-sm text-sage">
                    Mande este link para quem vai dividir as contas com você. Quem abrir cria a
                    conta dela e cai direto nesta casa — vocês passam a ver os mesmos lançamentos.
                  </p>

                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <input
                      readOnly
                      value={link}
                      onFocus={(e) => e.currentTarget.select()}
                      className="input flex-1 min-w-[240px] font-mono text-xs"
                      aria-label="Link de convite"
                    />
                    <button onClick={copiar} className="btn-primary whitespace-nowrap">
                      {copiado ? "Copiado!" : "Copiar link"}
                    </button>
                  </div>

                  <p className="mt-3 text-xs text-sage">
                    Trate como senha: quem tiver este link entra na casa e vê todo o dinheiro
                    de vocês.
                    {casa.inviteExpiresAt &&
                      ` Este link vale até ${new Date(casa.inviteExpiresAt).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" })}; depois disso, gere um novo.`}
                  </p>
                </>
              )}

              <button
                onClick={() => setConfirmandoConvite(true)}
                disabled={regenerando}
                className="btn-ghost mt-4 text-sm disabled:opacity-60"
              >
                {regenerando ? "Gerando..." : "Gerar convite novo"}
              </button>
              <p className="mt-1 text-xs text-sage">
                Use se o link foi parar no lugar errado. O anterior deixa de valer na hora.
              </p>
            </section>

            <section className="card p-5">
              <h2 className="font-medium text-ink">Chave Pix do acerto</h2>
              <p className="mt-1 text-sm text-sage">
                É a chave que entra na mensagem de acerto em Dividir gastos, quando você marca
                "incluir Pix". Fica guardada só na sua casa.
              </p>
              <form onSubmit={salvarPix} className="mt-4 flex flex-wrap items-center gap-2">
                <input
                  value={pixKey}
                  onChange={(e) => setPixKey(e.target.value)}
                  placeholder="CPF, e-mail, telefone ou chave aleatória"
                  className="input flex-1 min-w-[240px]"
                  aria-label="Chave Pix"
                />
                <button type="submit" disabled={salvandoPix} className="btn-primary whitespace-nowrap disabled:opacity-60">
                  {salvandoPix ? "Salvando..." : pixSalva ? "Salva ✓" : "Salvar chave"}
                </button>
              </form>
            </section>

            <section className="card p-5">
              <h2 className="font-medium text-ink">Seus dados</h2>
              <p className="mt-1 text-sm text-sage">
                Os dados são de vocês. Pode levar embora ou apagar quando quiser.
              </p>

              <a href="/api/casa/dados" download className="btn-ghost mt-4 inline-block text-sm">
                Baixar tudo (JSON)
              </a>
              <p className="mt-1 text-xs text-sage">
                Lançamentos, contas, metas, contas a pagar e orçamentos. Sem senhas.
              </p>

              <div className="mt-6 rounded-xl border border-clay/25 bg-clay/5 p-4">
                <p className="text-sm font-medium text-clay">Apagar a casa</p>
                {casa.membros.some((m) => m.id === meuId && m.role === "owner") ? (
                  <>
                    <p className="mt-1 text-xs text-ink/70">
                      Apaga a casa e os dados de vocês. Antes, você baixa o backup e
                      confirma com o nome da casa e sua senha. Depois de apagar, dá
                      para restaurar por 30 dias na tela de entrada; passado esse
                      prazo, a exclusão é definitiva.
                    </p>
                    <button onClick={abrirApagar} className="btn-ghost mt-3 text-sm text-clay">
                      Apagar tudo definitivamente
                    </button>
                  </>
                ) : (
                  <p className="mt-1 text-xs text-ink/70">
                    Só quem criou a casa pode apagar a casa. Se você quer sair, use
                    "Sair da casa" na lista de quem já está aqui.
                  </p>
                )}
              </div>
            </section>
          </>
        )}

        <Modal
          aberto={membroAlvo !== null}
          titulo={
            membroAlvo?.id === meuId
              ? "Sair desta casa?"
              : `Remover ${membroAlvo?.name ?? ""} da casa?`
          }
          aoFechar={() => setMembroAlvo(null)}
        >
          <p className="text-sm text-ink/80">
            {membroAlvo?.id === meuId
              ? "Você perde o acesso aos lançamentos dela na hora."
              : "A sessão dela cai na hora e o link de convite é trocado."}
          </p>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button onClick={() => setMembroAlvo(null)} className="btn-ghost text-sm">
              Não
            </button>
            <button onClick={confirmarRemoverMembro} className="btn-primary text-sm">
              {membroAlvo?.id === meuId ? "Sair da casa" : "Remover"}
            </button>
          </div>
        </Modal>

        <Modal
          aberto={confirmandoConvite}
          titulo="Gerar um convite novo?"
          aoFechar={() => !regenerando && setConfirmandoConvite(false)}
        >
          <p className="text-sm text-ink/80">
            O link atual para de funcionar imediatamente.
          </p>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button
              onClick={() => setConfirmandoConvite(false)}
              disabled={regenerando}
              className="btn-ghost text-sm disabled:opacity-60"
            >
              Não
            </button>
            <button
              onClick={regenerar}
              disabled={regenerando}
              className="btn-primary text-sm disabled:opacity-60"
            >
              {regenerando ? "Gerando..." : "Gerar convite novo"}
            </button>
          </div>
        </Modal>

        <Modal
          aberto={modalApagar}
          titulo={apagadaAte ? "Casa apagada" : "Apagar a casa e todos os dados?"}
          aoFechar={() => !excluindo && setModalApagar(false)}
        >
          {apagadaAte ? (
            <>
              <p className="text-sm text-ink/80">
                A casa sumiu do app para todo mundo. Se foi engano, você pode
                restaurar até{" "}
                {new Date(apagadaAte).toLocaleDateString("pt-BR", {
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
                })}{" "}
                na tela de entrada, com sua senha. Depois disso, a exclusão é
                definitiva.
              </p>
              <div className="mt-5 flex justify-end">
                <button
                  onClick={() => signOut({ callbackUrl: "/login" })}
                  className="btn-primary text-sm"
                >
                  Entendi, sair
                </button>
              </div>
            </>
          ) : (
            <>
              <ErroBanner mensagem={erroApagar} />
              <p className="text-sm font-medium text-ink">1 · O que some</p>
              {preview ? (
                <p className="mt-1 text-sm text-ink/80">
                  Isto apaga, para as {preview.contagens.membros}{" "}
                  {preview.contagens.membros === 1 ? "pessoa" : "pessoas"} da casa:{" "}
                  {preview.contagens.lancamentos} lançamentos ·{" "}
                  {preview.contagens.contasECartoes} contas e cartões ·{" "}
                  {preview.contagens.divisoes} divisões · {preview.contagens.metas}{" "}
                  metas · {preview.contagens.contasFixas} contas fixas ·{" "}
                  {preview.contagens.lotes} lotes de importação, acertos e regras.
                </p>
              ) : (
                <p className="mt-1 text-sm text-sage">Contando o que a casa tem...</p>
              )}

              <p className="mt-4 text-sm font-medium text-ink">2 · Baixe o backup</p>
              <p className="mt-1 text-sm text-ink/80">
                {preview?.backupValido
                  ? "Backup baixado. Ele é a sua cópia dos dados."
                  : "Sem o backup baixado, não dá para apagar. Ele é a sua cópia dos dados."}
              </p>
              <button onClick={baixarBackup} className="btn-ghost mt-2 text-sm">
                Baixar backup (JSON)
              </button>

              <p className="mt-4 text-sm font-medium text-ink">3 · Confirme</p>
              <label className="mt-2 block text-sm text-ink">
                Digite o nome da casa ({casa?.name})
                <input
                  value={nomeDigitado}
                  onChange={(e) => setNomeDigitado(e.target.value)}
                  className="input mt-1 w-full"
                  aria-label="Nome da casa"
                  autoComplete="off"
                />
              </label>
              <label className="mt-3 block text-sm text-ink">
                Sua senha
                <input
                  type="password"
                  value={senhaApagar}
                  onChange={(e) => setSenhaApagar(e.target.value)}
                  className="input mt-1 w-full"
                  aria-label="Sua senha"
                  autoComplete="current-password"
                />
              </label>
              <p className="mt-3 text-xs text-sage">
                Depois de apagar, a casa fica 30 dias restaurável na tela de
                entrada. Passado esse prazo, a exclusão é definitiva.
              </p>
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button
                  onClick={() => setModalApagar(false)}
                  disabled={excluindo}
                  className="btn-ghost text-sm disabled:opacity-60"
                >
                  Não apagar
                </button>
                <button
                  onClick={excluir}
                  disabled={
                    excluindo ||
                    !preview?.backupValido ||
                    nomeDigitado.trim() !== (casa?.name ?? "") ||
                    senhaApagar.length === 0
                  }
                  className="btn-primary text-sm disabled:opacity-60"
                >
                  {excluindo ? "Apagando..." : "Apagar os dados"}
                </button>
              </div>
            </>
          )}
        </Modal>
      </main>
    </div>
  );
}
