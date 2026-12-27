"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import NavBar from "@/components/NavBar";
import ErroBanner from "@/components/ErroBanner";
import { SkeletonMinhaCasa } from "@/components/Skeleton";
import { signOut, useSession } from "next-auth/react";
import { getJson, postJson, deleteJson, deleteJsonComCorpo, mensagemDeErro } from "@/lib/http";
import Modal from "@/components/Modal";
import { limparCacheSino } from "@/components/SinoNotificacoes";
import { definirPin, ativarFaceId } from "@/components/TravaApp";
import { t } from "@/lib/i18n";
import { idiomaAtual } from "@/lib/dinheiro";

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

type ResumoBackup = {
  origem: { casa: string | null; exportadoEm: string | null; mesmaCasa: boolean };
  secoes: {
    secao: string;
    rotulo: string;
    total: number;
    criar: number;
    jaExiste: number;
    ignorados: number;
  }[];
  totais: { criar: number; jaExiste: number; ignorados: number };
  membros: { total: number; vinculados: number; naoVinculados: number };
  avisos: string[];
};
type Casa = {
  id: string;
  name: string;
  // SEG-05: null = nenhum convite gerado no momento.
  inviteCode: string | null;
  inviteExpiresAt: string | null;
  entradaPendente?: { userId: string; name: string; email: string; desde: string | null } | null;
  pixKey: string | null;
  contadorAnonimoAtivo?: boolean;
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
  // Restaurar backup JSON: escolher arquivo -> previa -> confirmacao.
  const [backupEscolhido, setBackupEscolhido] = useState<unknown>(null);
  const [previaBackup, setPreviaBackup] = useState<ResumoBackup | null>(null);
  const [resultadoBackup, setResultadoBackup] = useState<ResumoBackup | null>(null);
  const [erroBackup, setErroBackup] = useState("");
  const [lendoBackup, setLendoBackup] = useState(false);
  const [restaurandoBackup, setRestaurandoBackup] = useState(false);
  const [confirmouBackup, setConfirmouBackup] = useState(false);
  // Privacidade: interruptor do contador anonimo (persistido na casa).
  const [contadorAtivo, setContadorAtivo] = useState<boolean | null>(null);
  const [salvandoContador, setSalvandoContador] = useState(false);
  const [erroContador, setErroContador] = useState("");
  const [contadorTentado, setContadorTentado] = useState<boolean | null>(null);

  async function load() {
    try {
      const dados = await getJson<Casa>("/api/casa");
      setCasa(dados);
      setPixKey(dados.pixKey ?? "");
      setContadorAtivo(dados.contadorAnonimoAtivo !== false);
      try {
        localStorage.setItem(
          "wf_contador",
          dados.contadorAnonimoAtivo !== false ? "on" : "off"
        );
      } catch {}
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

  async function alternarContador(ativo: boolean) {
    setSalvandoContador(true);
    setErroContador("");
    setContadorTentado(ativo);
    try {
      const r = await postJson<{ contadorAnonimoAtivo: boolean }>("/api/casa", {
        acao: "contador",
        ativo,
      });
      setContadorAtivo(r.contadorAnonimoAtivo);
      setContadorTentado(null);
      try {
        localStorage.setItem("wf_contador", r.contadorAnonimoAtivo ? "on" : "off");
      } catch {}
    } catch (err) {
      // Erro dentro da propria secao, com tentar de novo (Pacote 1).
      setErroContador(mensagemDeErro(err));
    } finally {
      setSalvandoContador(false);
    }
  }

  // O link so pode ser montado no cliente: em SSR nao existe window.location.
  const link = casa?.inviteCode ? `${window.location.origin}/registrar?convite=${casa.inviteCode}` : "";

  // SEG-05: dono aprova/recusa quem entrou pelo convite.
  const [decidindo, setDecidindo] = useState(false);
  async function decidirEntrada(aprovar: boolean) {
    setDecidindo(true);
    try {
      await postJson("/api/membros", { acao: aprovar ? "aprovar-entrada" : "recusar-entrada" });
      await load();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setDecidindo(false);
    }
  }

  async function copiar() {
    try {
      await navigator.clipboard.writeText(link);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2500);
    } catch {
      setErro(t("casa.erroCopiar"));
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

  async function escolherBackup(e: React.ChangeEvent<HTMLInputElement>) {
    const arquivo = e.target.files?.[0];
    e.target.value = "";
    if (!arquivo) return;
    setLendoBackup(true);
    setErroBackup("");
    setPreviaBackup(null);
    setResultadoBackup(null);
    setConfirmouBackup(false);
    setBackupEscolhido(null);
    try {
      const backup = JSON.parse(await arquivo.text());
      const previa = await postJson<ResumoBackup>("/api/casa/backup/preview", { backup });
      setBackupEscolhido(backup);
      setPreviaBackup(previa);
    } catch (err) {
      setErroBackup(
        err instanceof SyntaxError
          ? "Esse arquivo não é um JSON válido. Escolha o backup baixado daqui."
          : mensagemDeErro(err)
      );
    } finally {
      setLendoBackup(false);
    }
  }

  async function restaurarBackupEscolhido() {
    if (!backupEscolhido || !confirmouBackup) return;
    setRestaurandoBackup(true);
    setErroBackup("");
    try {
      const resultado = await postJson<ResumoBackup>("/api/casa/backup/restaurar", {
        backup: backupEscolhido,
        confirmar: true,
      });
      setResultadoBackup(resultado);
      setPreviaBackup(null);
      setBackupEscolhido(null);
      setConfirmouBackup(false);
      await load();
    } catch (err) {
      setErroBackup(mensagemDeErro(err));
    } finally {
      setRestaurandoBackup(false);
    }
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
        limparCacheSino();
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
        <h1 className="font-serif text-3xl text-ink">{t("nav.minhaCasa")}</h1>
        <details id="ajustes" className="card group scroll-mt-24 p-5"><summary className="flex cursor-pointer list-none items-center justify-between font-medium text-ink">{t("casa.pinFaceId")}<span className="flex h-7 w-7 items-center justify-center rounded-full bg-pine/[0.07] text-lg">+</span></summary>
          <p className="mt-2 text-sm text-sage">Trava neste aparelho, por cima do login. O PIN fica só aqui.</p>
          <form className="mt-3 flex flex-wrap gap-2" onSubmit={async(e)=>{e.preventDefault();const pin=new FormData(e.currentTarget).get("pin") as string;if(pin?.length>=4){await definirPin(pin);alert(t("casa.pinDefinido"));}}}>
            <input name="pin" inputMode="numeric" type="password" minLength={4} maxLength={6} placeholder={t("casa.pinPlaceholder")} className="input w-52" aria-label={t("casa.novoPinAria")}/>
            <button className="btn-primary">{t("casa.definirPin")}</button>
            <button type="button" className="btn-ghost" onClick={async()=>{try{await ativarFaceId();alert(t("casa.faceIdAtivado"));}catch{alert(t("casa.faceIdFalhou"));}}}>{t("casa.ativarFaceId")}</button>
            <button type="button" className="btn-ghost" onClick={()=>{localStorage.removeItem("wf_pin");localStorage.removeItem("wf_cred");alert(t("casa.travaRemovida"));}}>{t("casa.removerTrava")}</button>
          </form></details>
        <details className="card group p-5"><summary className="flex cursor-pointer list-none items-center justify-between font-medium text-ink">{t("casa.idiomaMoeda")}<span className="flex h-7 w-7 items-center justify-center rounded-full bg-pine/[0.07] text-lg">+</span></summary>
          <p className="mt-2 text-sm text-sage">Troca só a exibição — os valores não são convertidos.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <select aria-label={t("casa.idiomaAria")} defaultValue={typeof window!=="undefined"?localStorage.getItem("wf_idioma")||"pt-BR":"pt-BR"} onChange={e=>{localStorage.setItem("wf_idioma",e.target.value);location.reload();}} className="input w-auto">
              <option value="pt-BR">Português</option><option value="en-US">English</option><option value="es-ES">Español</option></select>
            <select aria-label={t("casa.moedaAria")} defaultValue={typeof window!=="undefined"?localStorage.getItem("wf_moeda")||"BRL":"BRL"} onChange={e=>{localStorage.setItem("wf_moeda",e.target.value);location.reload();}} className="input w-auto">
              {["BRL","USD","EUR","GBP","MXN","ARS"].map(m=><option key={m} value={m}>{m}</option>)}</select>
          </div></details>
        <details id="privacidade" className="card group scroll-mt-24 p-5"><summary className="flex cursor-pointer list-none items-center justify-between font-medium text-ink">Privacidade<span className="flex h-7 w-7 items-center justify-center rounded-full bg-pine/[0.07] text-lg group-open:hidden">+</span><span className="hidden h-7 w-7 items-center justify-center rounded-full bg-pine/[0.07] text-lg group-open:flex">−</span></summary>
          <p className="mt-2 text-sm leading-relaxed text-sage">
            Contamos apenas ativações e retornos semanais de forma anônima e agregada
            (aparelhos, não pessoas), sem nenhum dado financeiro. O interruptor abaixo
            vale para esta casa, nos aparelhos dos dois, e o Do Not Track do navegador
            também é respeitado.
          </p>
          <div className="mt-4 flex items-center justify-between gap-3">
            <span className="min-w-0 flex-1 text-sm font-medium text-ink" id="contador-rotulo">
              Contador anônimo de ativação e retorno
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={contadorAtivo === true}
              aria-labelledby="contador-rotulo"
              disabled={contadorAtivo === null || salvandoContador}
              onClick={() => contadorAtivo !== null && alternarContador(!contadorAtivo)}
              className={`relative h-8 w-14 shrink-0 rounded-full transition-colors disabled:opacity-50 ${contadorAtivo ? "bg-pine" : "bg-pine/20"}`}
            >
              <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${contadorAtivo ? "left-7" : "left-1"}`} />
              <span className="sr-only">{contadorAtivo ? "Ligado" : "Desligado"}</span>
            </button>
          </div>
          <p className="mt-1 text-xs text-sage" aria-live="polite">
            {contadorAtivo === null
              ? "Carregando…"
              : salvandoContador
              ? "Salvando…"
              : contadorAtivo
              ? "Ligado: esta casa entra na contagem agregada semanal."
              : "Desligado: esta casa não entra na contagem, em nenhum aparelho."}
          </p>
          {erroContador && (
            <div className="mt-3">
              <ErroBanner
                mensagem={erroContador}
                aoTentarDeNovo={
                  contadorTentado !== null
                    ? () => alternarContador(contadorTentado)
                    : undefined
                }
              />
            </div>
          )}
          <p className="mt-4 text-sm">
            <Link href="/privacidade" className="link-honey">
              Ler a página de privacidade
            </Link>
            {" · "}
            <Link href="/termos" className="link-honey">
              Ler os termos de uso
            </Link>
          </p>
        </details>
        <ErroBanner mensagem={erro} />

        {carregando && <SkeletonMinhaCasa />}

        {casa && (
          <>
            <details className="card group p-5"><summary className="flex cursor-pointer list-none items-center justify-between font-medium text-ink">{t("casa.quemJaEstaAqui")}<span className="flex h-7 w-7 items-center justify-center rounded-full bg-pine/[0.07] text-lg group-open:hidden">+</span><span className="hidden h-7 w-7 items-center justify-center rounded-full bg-pine/[0.07] text-lg group-open:flex">−</span></summary>
              <ul className="mt-3 divide-y divide-pine/8">
                {casa.membros.map((m) => {
                  const souOwner = casa.membros.some((x) => x.id === meuId && x.role === "owner");
                  const podeRemover = casa.membros.length > 1 && (m.id === meuId || souOwner);
                  return (
                    <li key={m.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                      <span className="text-ink">
                        {m.name}
                        {m.id === meuId && <span className="text-sage"> {t("casa.voce")}</span>}
                      </span>
                      <span className="flex items-center gap-3">
                        {m.role === "owner" && (
                          <span className="chip bg-pine/8 text-xs text-pine/70">{t("casa.criouCasa")}</span>
                        )}
                        {podeRemover && (
                          <button
                            onClick={() => setMembroAlvo(m)}
                            className="text-sm font-medium text-clay hover:underline"
                          >
                            {m.id === meuId ? t("casa.sairDaCasa") : t("comum.remover")}
                          </button>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </details>

            <details className="card group p-5"><summary className="flex cursor-pointer list-none items-center justify-between font-medium text-ink">{t("casa.convidarOutraPessoa")}<span className="flex h-7 w-7 items-center justify-center rounded-full bg-pine/[0.07] text-lg group-open:hidden">+</span><span className="hidden h-7 w-7 items-center justify-center rounded-full bg-pine/[0.07] text-lg group-open:flex">−</span></summary>

              {casa.vagas === 0 ? (
                <p className="mt-2 text-sm text-sage">
                  A casa já está completa. Para trocar quem participa, gere um convite novo
                  depois de remover alguém.
                </p>
              ) : casa.entradaPendente ? (
                <div className="mt-2 rounded-xl bg-honey/15 p-4 text-sm text-ink">
                  <p className="font-medium">
                    {casa.entradaPendente.name} entrou pelo convite e está esperando a sua aprovação.
                  </p>
                  <p className="mt-1 text-sage">
                    Só depois de aprovar é que ela passa a ver os lançamentos da casa.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button onClick={() => decidirEntrada(true)} disabled={decidindo} className="btn-primary whitespace-nowrap disabled:opacity-60">
                      Aprovar entrada
                    </button>
                    <button onClick={() => decidirEntrada(false)} disabled={decidindo} className="btn-ghost whitespace-nowrap disabled:opacity-60">
                      Recusar
                    </button>
                  </div>
                </div>
              ) : !casa.inviteCode ? (
                <>
                  <p className="mt-1 text-sm text-sage">
                    Nenhum convite ativo no momento. Gere um link quando quiser convidar:
                    ele vale por 7 dias, serve para uma pessoa só e a entrada dela ainda
                    passa pela sua aprovação.
                  </p>
                  <button
                    onClick={() => setConfirmandoConvite(true)}
                    disabled={regenerando}
                    className="btn-primary mt-4 whitespace-nowrap disabled:opacity-60"
                  >
                    {regenerando ? t("comum.gerando") : "Gerar convite"}
                  </button>
                </>
              ) : (
                <>
                  <p className="mt-1 text-sm text-sage">
                    Mande este link para quem vai dividir as contas com você. Quem abrir cria a
                    conta dela e pede para entrar nesta casa — ela só vê os lançamentos depois
                    que você aprovar a entrada aqui.
                  </p>

                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <input
                      readOnly
                      value={link}
                      onFocus={(e) => e.currentTarget.select()}
                      className="input flex-1 min-w-[240px] font-mono text-xs"
                      aria-label={t("casa.linkConviteAria")}
                    />
                    <button onClick={copiar} className="btn-primary whitespace-nowrap">
                      {copiado ? t("casa.copiado") : t("casa.copiarLink")}
                    </button>
                  </div>

                  <p className="mt-3 text-xs text-sage">
                    Trate como senha: quem tiver este link pede para entrar na casa.
                    {casa.inviteExpiresAt &&
                      ` Este link vale até ${new Date(casa.inviteExpiresAt).toLocaleDateString(idiomaAtual(), { day: "2-digit", month: "2-digit", year: "numeric" })}; depois disso, gere um novo.`}
                  </p>
                </>
              )}

              {casa.inviteCode && (
                <>
                  <button
                    onClick={() => setConfirmandoConvite(true)}
                    disabled={regenerando}
                    className="btn-ghost mt-4 text-sm disabled:opacity-60"
                  >
                    {regenerando ? t("comum.gerando") : t("casa.gerarConviteNovo")}
                  </button>
                  <p className="mt-1 text-xs text-sage">
                    Use se o link foi parar no lugar errado. O anterior deixa de valer na hora.
                  </p>
                </>
              )}
            </details>

            <details className="card group p-5"><summary className="flex cursor-pointer list-none items-center justify-between font-medium text-ink">{t("casa.chavePixAcerto")}<span className="flex h-7 w-7 items-center justify-center rounded-full bg-pine/[0.07] text-lg group-open:hidden">+</span><span className="hidden h-7 w-7 items-center justify-center rounded-full bg-pine/[0.07] text-lg group-open:flex">−</span></summary>
              <p className="mt-1 text-sm text-sage">
                É a chave que entra na mensagem de acerto em Dividir gastos, quando você marca
                "incluir Pix". Fica guardada só na sua casa.
              </p>
              <form onSubmit={salvarPix} className="mt-4 flex flex-wrap items-center gap-2">
                <input
                  value={pixKey}
                  onChange={(e) => setPixKey(e.target.value)}
                  placeholder={t("casa.chavePixPlaceholder")}
                  className="input flex-1 min-w-[240px]"
                  aria-label={t("casa.chavePixAria")}
                />
                <button type="submit" disabled={salvandoPix} className="btn-primary whitespace-nowrap disabled:opacity-60">
                  {salvandoPix ? t("comum.salvando") : pixSalva ? t("casa.salva") : t("casa.salvarChave")}
                </button>
              </form>
            </details>

            <details className="card group p-5"><summary className="flex cursor-pointer list-none items-center justify-between font-medium text-ink">{t("casa.seusDados")}<span className="flex h-7 w-7 items-center justify-center rounded-full bg-pine/[0.07] text-lg group-open:hidden">+</span><span className="hidden h-7 w-7 items-center justify-center rounded-full bg-pine/[0.07] text-lg group-open:flex">−</span></summary>
              <p className="mt-1 text-sm text-sage">
                Os dados são de vocês. Pode levar embora ou apagar quando quiser.
              </p>

              <a href="/api/casa/dados" download className="btn-ghost mt-4 inline-block text-sm">
                {t("casa.baixarTudoJson")}
              </a>
              <p className="mt-1 text-xs text-sage">
                Lançamentos, contas, metas, contas a pagar e limites. Sem senhas.
              </p>

              <div className="mt-6 border-t border-pine/10 pt-5">
                <p className="text-sm font-medium text-ink">Restaurar um backup</p>
                <p className="mt-1 text-xs text-sage">
                  Escolha o arquivo JSON baixado daqui. Você vê a prévia do que
                  entra antes de confirmar — nada que já existe nesta casa é
                  apagado ou sobrescrito, e restaurar o mesmo arquivo de novo
                  não duplica.
                </p>
                <label className="btn-ghost mt-3 inline-block cursor-pointer text-sm">
                  {lendoBackup ? "Lendo arquivo..." : "Escolher arquivo de backup"}
                  <input
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    aria-label="Arquivo de backup JSON"
                    disabled={lendoBackup || restaurandoBackup}
                    onChange={escolherBackup}
                  />
                </label>
                <ErroBanner mensagem={erroBackup} />
                {previaBackup && (
                  <div className="mt-4 rounded-xl bg-pine/[0.04] p-4">
                    <p className="text-sm font-medium text-ink">
                      Prévia{previaBackup.origem.casa ? ` — backup de “${previaBackup.origem.casa}”` : ""}
                      {previaBackup.origem.mesmaCasa ? " (esta casa)" : ""}
                    </p>
                    <ul className="mt-2 space-y-1 text-sm text-ink/80">
                      {previaBackup.secoes
                        .filter((secao) => secao.total > 0)
                        .map((secao) => (
                          <li key={secao.secao}>
                            {secao.rotulo}: {secao.criar} novo(s)
                            {secao.jaExiste > 0 ? ` · ${secao.jaExiste} já existe(m)` : ""}
                            {secao.ignorados > 0 ? ` · ${secao.ignorados} ignorado(s)` : ""}
                          </li>
                        ))}
                    </ul>
                    <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-sage">
                      {previaBackup.avisos.map((aviso) => (
                        <li key={aviso}>{aviso}</li>
                      ))}
                    </ul>
                    <label className="mt-4 flex items-start gap-2 text-sm text-ink">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={confirmouBackup}
                        onChange={(e) => setConfirmouBackup(e.target.checked)}
                      />
                      Entendi: entram {previaBackup.totais.criar} registro(s) novo(s) nesta
                      casa e nada do que já existe é apagado.
                    </label>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button
                        onClick={restaurarBackupEscolhido}
                        disabled={!confirmouBackup || restaurandoBackup}
                        className="btn-primary text-sm disabled:opacity-60"
                      >
                        {restaurandoBackup ? "Restaurando..." : "Restaurar agora"}
                      </button>
                      <button
                        onClick={() => {
                          setPreviaBackup(null);
                          setBackupEscolhido(null);
                          setConfirmouBackup(false);
                        }}
                        disabled={restaurandoBackup}
                        className="btn-ghost text-sm disabled:opacity-60"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}
                {resultadoBackup && (
                  <p className="mt-4 rounded-xl bg-pine/[0.04] p-4 text-sm text-ink/80">
                    Backup restaurado: {resultadoBackup.totais.criar} registro(s) criado(s)
                    {resultadoBackup.totais.jaExiste > 0
                      ? `, ${resultadoBackup.totais.jaExiste} já existia(m)`
                      : ""}
                    {resultadoBackup.totais.ignorados > 0
                      ? `, ${resultadoBackup.totais.ignorados} ignorado(s)`
                      : ""}
                    .
                  </p>
                )}
              </div>

              <div className="mt-6 rounded-xl border border-clay/25 bg-clay/5 p-4">
                <p className="text-sm font-medium text-clay">{t("casa.apagarCasa")}</p>
                {casa.membros.some((m) => m.id === meuId && m.role === "owner") ? (
                  <>
                    <p className="mt-1 text-xs text-ink/70">
                      Apaga a casa e os dados de vocês. Antes, você baixa o backup e
                      confirma com o nome da casa e sua senha. Depois de apagar, dá
                      para restaurar por 30 dias na tela de entrada; passado esse
                      prazo, a exclusão é definitiva.
                    </p>
                    <button onClick={abrirApagar} className="btn-ghost mt-3 text-sm text-clay">
                      {t("casa.apagarTudoDefinitivamente")}
                    </button>
                  </>
                ) : (
                  <p className="mt-1 text-xs text-ink/70">
                    Só quem criou a casa pode apagar a casa. Se você quer sair, use
                    "Sair da casa" na lista de quem já está aqui.
                  </p>
                )}
              </div>
            </details>
          </>
        )}

        <Modal
          aberto={membroAlvo !== null}
          titulo={
            membroAlvo?.id === meuId
              ? t("casa.sairDestaCasaTitulo")
              : t("casa.removerDaCasaTitulo", { nome: membroAlvo?.name ?? "" })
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
              {t("comum.nao")}
            </button>
            <button onClick={confirmarRemoverMembro} className="btn-primary text-sm">
              {membroAlvo?.id === meuId ? t("casa.sairDaCasa") : t("comum.remover")}
            </button>
          </div>
        </Modal>

        <Modal
          aberto={confirmandoConvite}
          titulo={t("casa.gerarConviteNovoTitulo")}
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
              {t("comum.nao")}
            </button>
            <button
              onClick={regenerar}
              disabled={regenerando}
              className="btn-primary text-sm disabled:opacity-60"
            >
              {regenerando ? t("comum.gerando") : t("casa.gerarConviteNovo")}
            </button>
          </div>
        </Modal>

        <Modal
          aberto={modalApagar}
          titulo={apagadaAte ? t("casa.casaApagadaTitulo") : t("casa.apagarCasaDadosTitulo")}
          aoFechar={() => !excluindo && setModalApagar(false)}
        >
          {apagadaAte ? (
            <>
              <p className="text-sm text-ink/80">
                A casa sumiu do app para todo mundo. Se foi engano, você pode
                restaurar até{" "}
                {new Date(apagadaAte).toLocaleDateString(idiomaAtual(), {
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
                })}{" "}
                na tela de entrada, com sua senha. Depois disso, a exclusão é
                definitiva.
              </p>
              <div className="mt-5 flex justify-end">
                <button
                  onClick={() => { limparCacheSino(); void signOut({ callbackUrl: "/login" }); }}
                  className="btn-primary text-sm"
                >
                  {t("casa.entendiSair")}
                </button>
              </div>
            </>
          ) : (
            <>
              <ErroBanner mensagem={erroApagar} />
              <p className="text-sm font-medium text-ink">{t("casa.passo1")}</p>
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

              <p className="mt-4 text-sm font-medium text-ink">{t("casa.passo2")}</p>
              <p className="mt-1 text-sm text-ink/80">
                {preview?.backupValido
                  ? "Backup baixado. Ele é a sua cópia dos dados."
                  : "Sem o backup baixado, não dá para apagar. Ele é a sua cópia dos dados."}
              </p>
              <button onClick={baixarBackup} className="btn-ghost mt-2 text-sm">
                {t("casa.baixarBackupJson")}
              </button>

              <p className="mt-4 text-sm font-medium text-ink">{t("casa.passo3")}</p>
              <label className="mt-2 block text-sm text-ink">
                {t("casa.digiteNomeCasa", { nome: casa?.name ?? "" })}
                <input
                  value={nomeDigitado}
                  onChange={(e) => setNomeDigitado(e.target.value)}
                  className="input mt-1 w-full"
                  aria-label={t("casa.nomeCasaAria")}
                  autoComplete="off"
                />
              </label>
              <label className="mt-3 block text-sm text-ink">
                {t("casa.suaSenha")}
                <input
                  type="password"
                  value={senhaApagar}
                  onChange={(e) => setSenhaApagar(e.target.value)}
                  className="input mt-1 w-full"
                  aria-label={t("casa.suaSenha")}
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
                  {t("casa.naoApagar")}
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
                  {excluindo ? t("casa.apagando") : t("casa.apagarDados")}
                </button>
              </div>
            </>
          )}
        </Modal>
      </main>
    </div>
  );
}
