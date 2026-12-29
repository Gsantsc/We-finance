"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import SinoNotificacoes, { limparCacheSino } from "./SinoNotificacoes";
import AvisoDesfazer from "./AvisoDesfazer";
import SeloSalvo from "./SeloSalvo";
import AvisoLancado from "./AvisoLancado";
import EscolhaEscopoEstorno from "./EscolhaEscopoEstorno";
import AdicionarApp from "./AdicionarApp";
import TemaToggle from "./TemaToggle";
import NavIcon from "./NavIcons";
import LogoWe from "./LogoWe";
import { t } from "@/lib/i18n";
import {
  ABAS_MOBILE,
  GRUPOS_MAIS,
  GRUPOS_SIDEBAR,
  ITEM_LANCAR,
  ITENS_MAIS,
  ROTAS_PREFETCH_IDLE,
  filtrarGruposNav,
  itemNavAtivo,
  type GrupoNav,
  type ItemNav,
} from "@/lib/navegacao";

// Navegacao (somente layout):
// - Celular: abas inferiores Inicio | Extrato | + Lancar (central, destacado)
//   | Contas e cartoes | Mais. Nomes simples, icones lineares originais.
// - "Mais": painel flutuante acima da barra (NAO folha cobrindo a tela),
//   agrupado, com busca, rolavel e respeitando a safe-area.
// - Desktop: sidebar com os mesmos grupos e icones, tudo aberto.
// - Troca instantanea sem pesar no servidor: prefetch so das abas em idle
//   (uma vez por sessao, escalonado) e do resto no hover/foco/toque.
//   Pre-carregar o menu inteiro disputaria rede com os dados da tela atual.
// - Casa/divisao preservados: "Dividir gastos", "Casa e pessoas" e
//   "Minha casa" continuam no menu, nos grupos Dia a dia / Organizacao.

type Roteador = ReturnType<typeof useRouter>;

// Modulo (sobrevive a remontagem do NavBar a cada troca de tela, ja que ele
// mora em cada pagina): garante prefetch uma unica vez por rota/sessao.
const jaAquecidas = new Set<string>();
let idleJaFeito = false;

function aquecer(router: Roteador, href: string) {
  if (jaAquecidas.has(href)) return;
  jaAquecidas.add(href);
  try {
    router.prefetch(href);
  } catch {
    // Prefetch e' otimização: se falhar, a navegacao normal continua.
  }
}

export default function NavBar() {
  const pathname = usePathname();
  const router = useRouter();
  const { data: session } = useSession();
  const [maisAberto, setMaisAberto] = useState(false);
  const [contaAberta, setContaAberta] = useState(false);
  const menuContaRef = useRef<HTMLDivElement>(null);
  const [busca, setBusca] = useState("");
  const [sidebarAberta, setSidebarAberta] = useState(true);
  useEffect(()=>{try{setSidebarAberta(localStorage.getItem("wf-sidebar")!=="recolhida")}catch{}},[]);
  // Aba clicada acende na hora, antes de a rota trocar (sensacao instantanea).
  const [pendente, setPendente] = useState<string | null>(null);
  const caminhoInicial = useRef(pathname);

  // Senha temporaria ainda ativa: nada de navegar pelo app antes de trocar.
  useEffect(() => {
    if (session?.user?.mustChangePassword) router.replace("/trocar-senha");
  }, [session?.user?.mustChangePassword, router]);

  useEffect(() => {
    setContaAberta(false);
    setMaisAberto(false);
    setBusca("");
    setPendente(null);
  }, [pathname]);

  // Se a navegacao nao trocar de rota (redirect de volta, erro de rede),
  // o item clicado nao pode ficar aceso para sempre sobre a tela antiga.
  useEffect(() => {
    if (!pendente || pendente === pathname) return;
    const timer = setTimeout(() => setPendente(null), 8000);
    return () => clearTimeout(timer);
  }, [pendente, pathname]);

  // Clique fora / Esc fecha o menu da conta.
  useEffect(() => {
    if (!contaAberta) return;
    function fora(e: MouseEvent) {
      if (!menuContaRef.current?.contains(e.target as Node)) setContaAberta(false);
    }
    function esc(e: KeyboardEvent) {
      if (e.key === "Escape") setContaAberta(false);
    }
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", fora);
      document.removeEventListener("keydown", esc);
    };
  }, [contaAberta]);

  // Esc fecha o "Mais".
  useEffect(() => {
    if (!maisAberto) return;
    function esc(e: KeyboardEvent) {
      if (e.key === "Escape") setMaisAberto(false);
    }
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [maisAberto]);

  // Prefetch em idle, so das abas + lancar, escalonado e uma vez por sessao:
  // a proxima troca de aba sai do cache do roteador, sem rajada no servidor
  // nem competir com a carga de dados da tela que a pessoa esta vendo.
  useEffect(() => {
    if (idleJaFeito) return;
    idleJaFeito = true;
    const timers: ReturnType<typeof setTimeout>[] = [];
    // Economia de dados / conexao lenta: prefetch e luxo, nao gasta a
    // banda de quem esta no 3G - a navegacao normal continua igual.
    const conexao = (navigator as any)?.connection;
    if (conexao?.saveData || /(^|-)2g$/.test(conexao?.effectiveType ?? "")) return;
    const disparar = () => {
      ROTAS_PREFETCH_IDLE.filter((href) => href !== caminhoInicial.current).forEach(
        (href, i) => {
          timers.push(setTimeout(() => aquecer(router, href), i * 700));
        },
      );
    };
    let idleId: number | undefined;
    if (typeof window !== "undefined" && "requestIdleCallback" in window) {
      // Timeout folgado: main thread fica ociosa esperando a API do
      // Inicio, e idle com timeout curto disparava o prefetch bem no
      // meio dessa espera, disputando rede com os dados.
      idleId = window.requestIdleCallback(disparar, { timeout: 6000 });
    } else {
      timers.push(setTimeout(disparar, 3000));
    }
    return () => {
      timers.forEach(clearTimeout);
      if (idleId !== undefined && "cancelIdleCallback" in window) {
        window.cancelIdleCallback(idleId);
      }
    };
    // So na primeira montagem da sessao (idleJaFeito trava as remontagens).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function sair() {
    limparCacheSino();
    // redirect:false + push manual: no celular o retorno acompanha a origem
    // por onde a pessoa acessa, em vez do NEXTAUTH_URL fixo.
    await signOut({ redirect: false });
    router.push("/login");
  }

  const primeiroNome = session?.user?.name?.split(" ")[0];
  const caminhoAtivo = pendente ?? pathname;
  const maisAtivo = ITENS_MAIS.some((item) => itemNavAtivo(item, caminhoAtivo));
  const gruposMaisVisiveis = filtrarGruposNav(GRUPOS_MAIS, busca, t);

  const aoNavegar = (href: string) => () => {
    if (href !== pathname) setPendente(href);
    setMaisAberto(false);
  };
  // Itens fora das abas: sem prefetch automatico (prefetch={false} no Link),
  // aquece so quando a pessoa demonstra intencao (hover/foco/toque).
  const aquecerAoApontar = (href: string) => ({
    onPointerEnter: () => aquecer(router, href),
    onFocus: () => aquecer(router, href),
    onTouchStart: () => aquecer(router, href),
  });

  function itemMenu(item: ItemNav, compacto=false, soIcone=false) {
    const ativo = itemNavAtivo(item, caminhoAtivo);
    return (
      <Link
        key={item.href}
        href={item.href}
        prefetch={false}
        {...aquecerAoApontar(item.href)}
        onClick={aoNavegar(item.href)}
        aria-current={ativo ? "page" : undefined}
        title={soIcone || compacto ? `${t(item.label)} — ${t(item.desc)}` : undefined}
        className={`flex items-center ${soIcone?"justify-center px-1 py-1.5":"gap-2.5 px-2.5"} ${compacto && !soIcone ? "py-2" : compacto ? "py-1.5" : "py-2.5"} rounded-xl transition-colors ${
          ativo ? "bg-cream/10 text-honey-soft" : "text-cream/90 hover:bg-cream/5"
        }`}
      >
        <span
          className={`flex ${compacto?"h-8 w-8":"h-10 w-10"} shrink-0 items-center justify-center rounded-lg ${
            ativo ? "bg-honey/20 text-honey-soft" : "bg-cream/10 text-cream/80"
          }`}
        >
          <NavIcon nome={item.icone} tamanho={compacto?19:21} />
        </span>
        {!soIcone && <span className="min-w-0">
          <span className="block truncate text-sm font-medium leading-tight">{t(item.label)}</span>
          {/* VIS-11 (lista do Gabriel, 27/12/2026): menu lateral so com
              icone+nome - a descricao de ate 4 linhas por item forcava
              rolagem e cortava rotulos ("A pagar / Fixos e R…"). Na
              sidebar (compacto) a descricao vive no tooltip (title);
              recolhida, idem. No painel "Mais" do celular ela continua
              visivel, como estava. DIVERGENCIA registrada: a decisao
              anterior do Cleyton era sidebar expandida COM descricoes;
              aqui vale a lista do Gabriel, dono do repo. */}
          {!compacto && <span className="mt-0.5 block text-xs leading-snug text-cream/55 line-clamp-2">{t(item.desc)}</span>}
        </span>}
      </Link>
    );
  }

  function grupos(gruposNav: GrupoNav[], compacto=false, soIcone=false) {
    return gruposNav.map((grupo) => (
      <div key={grupo.titulo} className={compacto?"mt-2 first:mt-0":"mt-3 first:mt-1"}>
        {!soIcone && <p className="px-2.5 pb-1 text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-cream/40">{t(grupo.titulo)}</p>}
        {grupo.itens.map((item)=>itemMenu(item,compacto,soIcone))}
      </div>
    ));
  }

  function aba(item: ItemNav) {
    const ativo = itemNavAtivo(item, caminhoAtivo);
    return (
      <Link
        key={item.href}
        href={item.href}
        prefetch
        onClick={aoNavegar(item.href)}
        aria-current={ativo ? "page" : undefined}
        className={`flex min-h-[3.9rem] flex-col items-center justify-center gap-1 px-1 py-1.5 text-[11px] font-medium leading-[1.05] ${
          ativo ? "text-honey-soft" : "text-cream/70"
        }`}
      >
        <span
          className={`flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
            ativo ? "bg-cream/10" : ""
          }`}
        >
          <NavIcon nome={item.icone} tamanho={22} />
        </span>
        <span className="max-w-full text-center">{t(item.label)}</span>
      </Link>
    );
  }

  const lancarAtivo = caminhoAtivo === ITEM_LANCAR.href;

  return (
    <>
      {/* Desktop: o "We" mora sempre no canto claro acima da sidebar (o
          header verde comeca depois dela); o nome completo fica
          centralizado na faixa verde. */}
      <Link
        href="/inicio"
        prefetch
        onClick={aoNavegar("/inicio")}
        aria-label="We Finance — início"
        className={`fixed left-0 top-0 z-50 hidden h-[calc(3.25rem+env(safe-area-inset-top))] items-center border-b border-pine/10 bg-ivory pt-[env(safe-area-inset-top)] leading-none transition-[width] lg:flex ${
          sidebarAberta ? "w-56 justify-center" : "w-[4.25rem] justify-center"
        }`}
      >
        <LogoWe variante="fundo-claro" simbolo semFundo className="h-10 w-auto" />
      </Link>
      <header className="sticky top-0 z-40 bg-pine pt-[env(safe-area-inset-top)] text-cream shadow-hero">
        <Link
          href="/inicio"
          prefetch
          onClick={aoNavegar("/inicio")}
          aria-label="We Finance — início"
          className="absolute left-1/2 top-[calc(50%+env(safe-area-inset-top)/2)] hidden -translate-x-1/2 -translate-y-1/2 leading-none lg:block"
        >
          <LogoWe variante="fundo-escuro" className="h-7 w-auto" />
        </Link>
        <div className="flex w-full items-center justify-between gap-3 px-4 py-2 lg:justify-end lg:px-6">
          <Link
            href="/inicio"
            prefetch
            onClick={aoNavegar("/inicio")}
            className="leading-none lg:hidden"
            aria-label="We Finance — início"
          >
            <LogoWe variante="fundo-escuro" className="h-7 w-auto" />
          </Link>

          <div className="flex items-center gap-2 sm:gap-3">
            {/* No celular o "+ Lancar" e a aba central; aqui so no desktop. */}
            <Link
              href={ITEM_LANCAR.href}
              prefetch
              onClick={aoNavegar(ITEM_LANCAR.href)}
              className="hidden items-center gap-1.5 rounded-xl bg-honey px-3.5 py-2 text-sm font-semibold text-pine-deep transition-colors hover:bg-honey-soft lg:inline-flex"
            >
              <NavIcon nome="lancar" tamanho={16} />
              {t("nav.lancarTab")}
            </Link>
            <TemaToggle />
            <SinoNotificacoes />
            {primeiroNome && (
              <div ref={menuContaRef} className="relative">
                <button
                  type="button"
                  onClick={() => setContaAberta((v) => !v)}
                  aria-haspopup="menu"
                  aria-expanded={contaAberta}
                  aria-label={`${t("nav.ola", { nome: primeiroNome })} — ${t("nav.conta")}`}
                  className="flex items-center gap-2 rounded-full py-1 pl-1 pr-2 text-sm text-cream/85 transition-colors hover:bg-cream/10 hover:text-cream focus-visible:outline focus-visible:outline-2 focus-visible:outline-honey-soft"
                >
                  <span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-full bg-honey font-semibold text-pine-deep">
                    {primeiroNome.charAt(0).toUpperCase()}
                  </span>
                  <span className="hidden xl:inline">{t("nav.ola", { nome: primeiroNome })}</span>
                  <span aria-hidden className="text-xs text-cream/60">▾</span>
                </button>
                {contaAberta && (
                  <div role="menu" aria-label={t("nav.conta")} className="absolute right-0 top-[calc(100%+0.5rem)] z-50 w-64 overflow-hidden rounded-2xl border border-pine/10 bg-ivory text-ink shadow-hero">
                    <div className="border-b border-pine/10 px-4 py-3">
                      <p className="truncate font-medium">{session?.user?.name}</p>
                      {session?.user?.email && <p className="truncate text-xs text-sage">{session.user.email}</p>}
                    </div>
                    <Link role="menuitem" href="/minha-casa" prefetch={false} {...aquecerAoApontar("/minha-casa")} onClick={() => setContaAberta(false)} className="block px-4 py-2.5 text-sm transition-colors hover:bg-pine/[0.06] focus-visible:bg-pine/[0.06] focus-visible:outline-none">
                      {t("nav.perfil")}
                      <span className="block text-xs text-sage">{t("nav.minhaCasaDesc")}</span>
                    </Link>
                    <Link role="menuitem" href="/minha-casa#ajustes" prefetch={false} {...aquecerAoApontar("/minha-casa")} onClick={() => setContaAberta(false)} className="block px-4 py-2.5 text-sm transition-colors hover:bg-pine/[0.06] focus-visible:bg-pine/[0.06] focus-visible:outline-none">
                      {t("nav.ajustes")}
                      <span className="block text-xs text-sage">PIN, Face ID, idioma e moeda</span>
                    </Link>
                    <Link role="menuitem" href="/casa-e-pessoas" prefetch={false} {...aquecerAoApontar("/casa-e-pessoas")} onClick={() => setContaAberta(false)} className="block px-4 py-2.5 text-sm transition-colors hover:bg-pine/[0.06] focus-visible:bg-pine/[0.06] focus-visible:outline-none">
                      {t("nav.casaEPessoas")}
                    </Link>
                    {/* SEG-04: trocar a senha a um toque do menu da conta,
                        usando a mesma tela de /trocar-senha (que agora
                        pede a senha atual - SEG-03). */}
                    <Link role="menuitem" href="/trocar-senha" prefetch={false} {...aquecerAoApontar("/trocar-senha")} onClick={() => setContaAberta(false)} className="block px-4 py-2.5 text-sm transition-colors hover:bg-pine/[0.06] focus-visible:bg-pine/[0.06] focus-visible:outline-none">
                      Trocar senha
                      <span className="block text-xs text-sage">Pede a senha atual e encerra as outras sessões</span>
                    </Link>
                    <button role="menuitem" type="button" onClick={sair} className="flex w-full items-center gap-2 border-t border-pine/10 px-4 py-2.5 text-left text-sm text-clay transition-colors hover:bg-clay/10 focus-visible:bg-clay/10 focus-visible:outline-none">
                      <NavIcon nome="sair" tamanho={17} /> {t("nav.sair")}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* "Mais" do celular: painel flutuante acima da barra de abas, sem
          cobrir a tela; cabecalho+busca fixos, lista rolavel por dentro. */}
      {maisAberto && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            aria-label={t("comum.fechar")}
            onClick={() => setMaisAberto(false)}
            className="absolute inset-0 cursor-default bg-ink/35"
          />
          <div
            role="dialog"
            aria-label={t("nav.mais")}
            className="absolute inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] flex max-h-[min(68dvh,34rem)] flex-col overflow-hidden rounded-3xl border border-pine-700 bg-pine text-cream shadow-hero"
          >
            <div className="shrink-0 px-4 pb-2 pt-4">
              <div className="flex items-center justify-between">
                <p className="text-base font-semibold">{t("nav.mais")}</p>
                <button
                  onClick={() => setMaisAberto(false)}
                  aria-label={t("comum.fechar")}
                  className="rounded-full p-1.5 text-cream/70 transition-colors hover:bg-cream/10 hover:text-cream"
                >
                  <NavIcon nome="fechar" tamanho={18} />
                </button>
              </div>
              <div className="relative mt-3">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-cream/45">
                  <NavIcon nome="buscar" tamanho={18} />
                </span>
                <input
                  type="search"
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  placeholder={t("nav.buscarMenu")}
                  aria-label={t("nav.buscarMenu")}
                  autoComplete="off"
                  className="w-full rounded-xl border border-cream/15 bg-cream/10 py-2.5 pl-10 pr-3 text-base text-cream placeholder:text-cream/45 focus:border-honey focus:outline-none"
                />
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
              {gruposMaisVisiveis.length === 0 ? (
                <p className="px-3 py-6 text-center text-sm text-cream/60">
                  {t("nav.nadaEncontrado")}
                </p>
              ) : (
                grupos(gruposMaisVisiveis)
              )}
              {!busca && (
                <div className="mt-3 border-t border-cream/10 pt-2">
                  <AdicionarApp />
                  <button
                    onClick={sair}
                    className="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left text-sm text-cream/70 transition-colors hover:bg-cream/5"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-cream/10 text-cream/80">
                      <NavIcon nome="sair" tamanho={20} />
                    </span>
                    {t("nav.sair")}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Barra inferior do celular: Inicio, Extrato, + Lancar central
          destacado, Contas e cartoes, Mais. */}
      <nav
        aria-label={t("nav.menuCompleto")}
        className="fixed inset-x-0 bottom-0 z-40 border-t border-pine-700 bg-pine pb-[env(safe-area-inset-bottom)] text-cream shadow-hero lg:hidden"
      >
        <div className="mx-auto grid max-w-xl grid-cols-5 items-stretch px-1">
          {aba(ABAS_MOBILE[0])}
          {aba(ABAS_MOBILE[1])}
          <Link
            href={ITEM_LANCAR.href}
            prefetch
            onClick={aoNavegar(ITEM_LANCAR.href)}
            aria-current={lancarAtivo ? "page" : undefined}
            className={`flex min-h-[3.9rem] flex-col items-center justify-end gap-0.5 px-1 pb-1.5 text-[11px] font-semibold leading-[1.05] ${
              lancarAtivo ? "text-honey-soft" : "text-cream/85"
            }`}
          >
            <span
              className={`-mt-6 flex h-14 w-14 items-center justify-center rounded-full text-pine-deep shadow-hero ring-4 ring-pine transition-colors ${
                lancarAtivo ? "bg-honey-soft" : "bg-honey"
              }`}
            >
              <NavIcon nome="lancar" tamanho={27} />
            </span>
            <span>{t("nav.lancarTab")}</span>
          </Link>
          {aba(ABAS_MOBILE[2])}
          <button
            onClick={() => setMaisAberto((v) => !v)}
            aria-expanded={maisAberto}
            aria-haspopup="dialog"
            className={`flex min-h-[3.9rem] flex-col items-center justify-center gap-1 px-1 py-1.5 text-[11px] font-medium leading-[1.05] ${
              maisAtivo || maisAberto ? "text-honey-soft" : "text-cream/70"
            }`}
          >
            <span
              className={`flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
                maisAtivo || maisAberto ? "bg-cream/10" : ""
              }`}
            >
              <NavIcon nome="mais" tamanho={22} />
            </span>
            <span>{t("nav.mais")}</span>
          </button>
        </div>
      </nav>

      {/* Sidebar do desktop: mesmos grupos do "Mais", tudo aberto, com icones. */}
      {(
        <aside
          className={`fixed bottom-0 left-0 top-[calc(3.25rem+env(safe-area-inset-top))] z-30 hidden overflow-y-auto overscroll-contain bg-pine px-2 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-2 text-cream transition-[width] lg:block ${sidebarAberta?"w-56":"w-[4.25rem]"}`}
          aria-label={t("nav.menuCompleto")}
        >
          <div className={`mb-1 flex ${sidebarAberta?"justify-end":"justify-center"}`}>
            <button onClick={() => setSidebarAberta((v) => { try{localStorage.setItem("wf-sidebar",v?"recolhida":"aberta")}catch{} return !v; })} aria-label={sidebarAberta ? t("nav.recolherMenu") : t("nav.abrirMenu")} aria-expanded={sidebarAberta} title={sidebarAberta ? t("nav.recolherMenu") : t("nav.abrirMenu")} className="rounded-lg p-1.5 text-cream/70 transition-colors hover:bg-cream/10 hover:text-cream">
              <NavIcon nome="painel" tamanho={19} />
            </button>
          </div>
          {grupos(GRUPOS_SIDEBAR,true,!sidebarAberta)}
          <div className="mt-3 border-t border-cream/10 pt-2">
            {sidebarAberta && <AdicionarApp />}
            <button onClick={sair} title={!sidebarAberta?t("nav.sair"):undefined} className={`flex w-full items-center ${sidebarAberta?"gap-2.5 px-2.5":"justify-center px-1"} rounded-xl py-1.5 text-left text-sm text-cream/70 transition-colors hover:bg-cream/5`}>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-cream/10 text-cream/80"><NavIcon nome="sair" tamanho={19} /></span>
              {sidebarAberta && t("nav.sair")}
            </button>
          </div>
        </aside>
      )}
      <style>{`@media (min-width:1024px){ body{ padding-left:${sidebarAberta ? 14 : 4.25}rem; transition:padding-left .2s ease; } }`}</style>
      <AvisoDesfazer />
      <AvisoLancado />
      <EscolhaEscopoEstorno />
      <SeloSalvo />
    </>
  );
}
