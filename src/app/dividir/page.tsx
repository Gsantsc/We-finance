"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import NavBar from "@/components/NavBar";
import ErroBanner from "@/components/ErroBanner";
import Money from "@/components/Money";
import { Recarregando, SkeletonAcerto } from "@/components/Skeleton";
import { ehPrimeiraCarga } from "@/lib/carregamento";
import { getJson, postJson, deleteJson, mensagemDeErro } from "@/lib/http";
import Modal from "@/components/Modal";
import { avisarApagado } from "@/components/AvisoDesfazer";
import { formatDateBR, nomesMeses } from "@/lib/formato";
import { addMonthKey, mesDeHojeSP } from "@/lib/rules";
import {
  linkWhatsApp,
  mensagemAcertoItem,
  mensagemAcertoMes,
  type ItemAcerto,
  type ResumoPessoa,
} from "@/lib/divisao";

type Item = {
  id: string;
  pessoa: string;
  descricao: string;
  data: string;
  total: number;
  totalCents: number;
  parte: number;
  parteCents: number;
  status: "pendente" | "acertado";
  direcao: "a_receber" | "a_pagar";
  parcela?: number | null;
  parcelaTotal?: number | null;
};

type Pessoa = {
  pessoa: string;
  userId: string | null;
  aReceber: number;
  aPagar: number;
  saldo: number;
  acertado: number;
  itens: Item[];
};

function tituloMes(chave: string) {
  const [ano, mes] = chave.split("-");
  return `${nomesMeses[Number(mes) - 1]} de ${ano}`;
}

function paraResumo(p: Pessoa): ResumoPessoa {
  const itens: ItemAcerto[] = p.itens.map((i) => ({
    id: i.id,
    pessoa: i.pessoa,
    descricao: i.descricao,
    data: i.data,
    totalCents: i.totalCents,
    parteCents: i.parteCents,
    status: i.status,
    direcao: i.direcao,
  }));
  return {
    pessoa: p.pessoa,
    aReceberCents: Math.round(p.aReceber * 100),
    aPagarCents: Math.round(p.aPagar * 100),
    saldoCents: Math.round(p.saldo * 100),
    acertadoCents: Math.round(p.acertado * 100),
    itens,
  };
}

// Dividir gastos: quem deve quem neste mes, com o acerto e a mensagem
// de WhatsApp pronta para conferir e enviar (nada sai sem confirmacao).
// O link de acompanhamento da mensagem chega com ?mes=AAAA-MM.
export default function DividirPage() {
  return (
    <Suspense>
      <DividirConteudo />
    </Suspense>
  );
}

function DividirConteudo() {
  const searchParams = useSearchParams();
  const mesDoLink = searchParams.get("mes");
  const [mes, setMes] = useState(
    mesDoLink && /^\d{4}-\d{2}$/.test(mesDoLink) ? mesDoLink : mesDeHojeSP()
  );
  const [pessoas, setPessoas] = useState<Pessoa[]>([]);
  const [pixKey, setPixKey] = useState<string | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  // F5a: esqueleto com forma so na primeira carga; trocar de mes mantem
  // o acerto anterior esmaecido (Recarregando), sem texto solto.
  const [jaCarregou, setJaCarregou] = useState(false);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState<{ pessoa: string; texto: string } | null>(null);
  const [fonteMensagem, setFonteMensagem] = useState<
    { tipo: "mes"; pessoa: Pessoa } | { tipo: "item"; item: Item } | null
  >(null);
  const [incluirPix, setIncluirPix] = useState(true);
  const [copiado, setCopiado] = useState(false);

  async function load() {
    try {
      const r = await getJson<{ pessoas: Pessoa[]; pixKey: string | null }>(
        `/api/dividir?mes=${mes}`
      );
      setPessoas(r.pessoas ?? []);
      setPixKey(r.pixKey ?? null);
      setErro("");
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setCarregando(false);
      setJaCarregou(true);
    }
  }

  useEffect(() => {
    setCarregando(true);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mes]);

  // Otimista (F5c): marcar acertado reflete na hora - status dos itens e
  // totais da pessoa recomputados dos itens em centavos, a mesma conta
  // do servidor (resumoAcerto). Erro reverte para o retrato anterior.
  function aplicarMarcacao(alvo: { ids?: string[]; pessoa?: string }, acertado: boolean) {
    setPessoas((atual) =>
      atual.map((p) => {
        if (alvo.pessoa && p.pessoa !== alvo.pessoa) return p;
        const itens = p.itens.map((i) =>
          !alvo.ids || alvo.ids.includes(i.id)
            ? { ...i, status: (acertado ? "acertado" : "pendente") as Item["status"] }
            : i
        );
        if (itens.every((i, idx) => i.status === p.itens[idx].status)) return p;
        let receberCents = 0;
        let pagarCents = 0;
        let acertadoCents = 0;
        for (const i of itens) {
          if (i.status === "acertado") acertadoCents += i.parteCents;
          else if (i.direcao === "a_receber") receberCents += i.parteCents;
          else pagarCents += i.parteCents;
        }
        return {
          ...p,
          itens,
          aReceber: receberCents / 100,
          aPagar: pagarCents / 100,
          saldo: (receberCents - pagarCents) / 100,
          acertado: acertadoCents / 100,
        };
      })
    );
  }

  async function marcar(alvo: { ids?: string[]; pessoa?: string }, acertado: boolean) {
    const chave = alvo.ids?.join(",") ?? alvo.pessoa ?? "";
    setOcupado(chave);
    // Retrato anterior: reverter "marcar tudo" nao pode desmarcar quem
    // ja estava acertado antes do clique.
    const anterior = pessoas;
    aplicarMarcacao(alvo, acertado);
    try {
      await postJson("/api/dividir", { ...alvo, month: mes, acertado });
      await load();
      setErro("");
    } catch (e) {
      setPessoas(anterior);
      setErro(mensagemDeErro(e));
    } finally {
      setOcupado(null);
    }
  }

  const [tirandoItem, setTirandoItem] = useState<Item | null>(null);

  async function confirmarRemoverDivisao() {
    const item = tirandoItem;
    if (!item) return;
    setOcupado(item.id);
    try {
      const r = await deleteJson<{ exclusaoId?: string }>(`/api/dividir?id=${item.id}`);
      setTirandoItem(null);
      avisarApagado(r.exclusaoId);
      await load();
      setErro("");
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setOcupado(null);
    }
  }

  function linkAcompanhamento() {
    if (typeof window === "undefined") return null;
    return `${window.location.origin}/dividir?mes=${mes}`;
  }

  function abrirMensagemMes(p: Pessoa, comPix = incluirPix) {
    setFonteMensagem({ tipo: "mes", pessoa: p });
    setMensagem({
      pessoa: p.pessoa,
      texto: mensagemAcertoMes(paraResumo(p), mes, {
        incluirPix: comPix,
        pixKey,
        linkAcompanhamento: linkAcompanhamento(),
      }),
    });
    setCopiado(false);
  }

  function abrirMensagemItem(item: Item, comPix = incluirPix) {
    setFonteMensagem({ tipo: "item", item });
    setMensagem({
      pessoa: item.pessoa,
      texto: mensagemAcertoItem(
        {
          id: item.id,
          pessoa: item.pessoa,
          descricao: item.descricao,
          data: item.data,
          totalCents: item.totalCents,
          parteCents: item.parteCents,
          status: item.status,
          direcao: item.direcao,
        },
        { incluirPix: comPix, pixKey, linkAcompanhamento: linkAcompanhamento() }
      ),
    });
    setCopiado(false);
  }

  function alternarPix(valor: boolean) {
    setIncluirPix(valor);
    if (!fonteMensagem) return;
    if (fonteMensagem.tipo === "mes") abrirMensagemMes(fonteMensagem.pessoa, valor);
    else abrirMensagemItem(fonteMensagem.item, valor);
  }

  async function copiarMensagem() {
    if (!mensagem) return;
    try {
      await navigator.clipboard.writeText(mensagem.texto);
      setCopiado(true);
    } catch {
      setErro("Não consegui copiar automaticamente. Selecione o texto e copie.");
    }
  }

  const totalReceber = pessoas.reduce((s, p) => s + p.aReceber, 0);
  const totalPagar = pessoas.reduce((s, p) => s + p.aPagar, 0);

  return (
    <div>
      <NavBar />
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-serif text-3xl text-ink">Dividir gastos</h1>
            <p className="mt-1 text-sm text-sage">Quem deve quem — o acerto do mês, pessoa por pessoa.</p>
          </div>
          <Link href="/novo" className="btn-primary">+ Lançar dividido</Link>
        </div>

        <ErroBanner mensagem={erro} />

        <section className="flex flex-wrap items-center gap-2">
          <button onClick={() => setMes((m) => addMonthKey(m, -1))} className="btn-ghost" aria-label="Mês anterior">
            ‹
          </button>
          <span className="min-w-[150px] text-center font-medium text-ink">{tituloMes(mes)}</span>
          <button onClick={() => setMes((m) => addMonthKey(m, 1))} className="btn-ghost" aria-label="Próximo mês">
            ›
          </button>
          {mes !== mesDeHojeSP() && (
            <button onClick={() => setMes(mesDeHojeSP())} className="link-honey text-sm">
              voltar para o mês atual
            </button>
          )}
        </section>

        {ehPrimeiraCarga(carregando, jaCarregou) ? (
          <SkeletonAcerto />
        ) : (
        <Recarregando ativo={carregando}>
        {pessoas.length > 0 && (
          <section className="grid gap-3 sm:grid-cols-3">
            <div className="card p-4">
              <p className="eyebrow">A receber</p>
              <p className="mt-1 font-serif text-2xl text-pine"><Money valor={totalReceber} fluxo="neutro" semCor /></p>
            </div>
            <div className="card p-4">
              <p className="eyebrow">A pagar</p>
              <p className="mt-1 font-serif text-2xl text-clay"><Money valor={totalPagar} fluxo="neutro" semCor /></p>
            </div>
            <div className="card p-4">
              <p className="eyebrow">Saldo do mês</p>
              <p className="mt-1 font-serif text-2xl text-ink"><Money valor={totalReceber - totalPagar} fluxo="auto" /></p>
            </div>
          </section>
        )}

        {!carregando && pessoas.length === 0 && (
          <section className="card p-6 text-center">
            <p className="font-medium text-ink">Nenhum gasto dividido em {tituloMes(mes)}.</p>
            <p className="mt-1 text-sm text-sage">
              Ao lançar um gasto, escolha "Dividir com alguém" e a parte de cada pessoa aparece
              aqui para o acerto.
            </p>
            <Link href="/novo" className="btn-primary mt-4 inline-block">Lançar um gasto dividido</Link>
          </section>
        )}

        {pessoas.map((p) => {
          const pendentes = p.itens.filter((i) => i.status === "pendente");
          return (
            <section key={p.pessoa} className="card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-pine/8 px-5 py-4">
                <div>
                  <h2 className="font-serif text-xl text-ink">{p.pessoa}</h2>
                  <p className="text-sm text-sage">
                    {p.saldo > 0 && (
                      <>Te deve <Money valor={p.saldo} fluxo="neutro" semCor /></>
                    )}
                    {p.saldo < 0 && (
                      <>Você deve <Money valor={-p.saldo} fluxo="neutro" semCor /></>
                    )}
                    {p.saldo === 0 && "Nada pendente neste mês."}
                    {p.acertado > 0 && (
                      <> · já acertado: <Money valor={p.acertado} fluxo="neutro" semCor /></>
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button onClick={() => abrirMensagemMes(p)} className="btn-ghost text-sm">
                    Mensagem do mês
                  </button>
                  {pendentes.length > 0 && (
                    <button
                      onClick={() => marcar({ pessoa: p.pessoa }, true)}
                      disabled={ocupado === p.pessoa}
                      className="btn-primary text-sm disabled:opacity-60"
                    >
                      Marcar tudo como acertado
                    </button>
                  )}
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead className="bg-pine/[0.04] text-left text-sage">
                    <tr>
                      <th className="px-4 py-2">Data</th>
                      <th className="px-4 py-2">Item</th>
                      <th className="px-4 py-2 text-right">Total</th>
                      <th className="px-4 py-2 text-right">Parte</th>
                      <th className="px-4 py-2">Status</th>
                      <th className="px-4 py-2 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.itens.map((item) => (
                      <tr key={item.id} className="border-t border-pine/8">
                        <td className="px-4 py-2 text-sage">{formatDateBR(item.data)}</td>
                        <td className="px-4 py-2">
                          {item.descricao}
                          {item.parcelaTotal && item.parcelaTotal > 1 && (
                            <span className="ml-2 chip bg-pine/8 text-pine/70">
                              {item.parcela}/{item.parcelaTotal}
                            </span>
                          )}
                          <span className="ml-2 text-xs text-sage">
                            {item.direcao === "a_receber" ? "a receber" : "a pagar"}
                          </span>
                        </td>
                        <td className="px-4 py-2 text-right"><Money valor={item.total} fluxo="neutro" semCor /></td>
                        <td className="px-4 py-2 text-right font-medium"><Money valor={item.parte} fluxo="neutro" semCor /></td>
                        <td className="px-4 py-2">
                          {item.status === "acertado" ? (
                            <span className="chip bg-pine/10 text-pine">acertado</span>
                          ) : (
                            <span className="chip bg-honey/15 text-honey-deep">pendente</span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right">
                          <div className="flex justify-end gap-2">
                            <button
                              onClick={() => abrirMensagemItem(item)}
                              className="btn-ghost text-xs"
                            >
                              Avisar
                            </button>
                            <button
                              onClick={() => marcar({ ids: [item.id] }, item.status !== "acertado")}
                              disabled={ocupado === item.id}
                              className="btn-ghost text-xs disabled:opacity-60"
                            >
                              {item.status === "acertado" ? "Reabrir" : "Acertado"}
                            </button>
                            <button
                              onClick={() => setTirandoItem(item)}
                              disabled={ocupado === item.id}
                              className="btn-ghost text-xs text-clay disabled:opacity-60"
                            >
                              Tirar da divisão
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          );
        })}

        {mensagem && (
          <section className="card space-y-3 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-serif text-xl text-ink">Mensagem para {mensagem.pessoa}</h2>
              <button onClick={() => setMensagem(null)} className="btn-ghost text-sm">Fechar</button>
            </div>
            <label className="flex items-center gap-2 text-sm text-ink/75">
              <input
                type="checkbox"
                checked={incluirPix}
                onChange={(e) => alternarPix(e.target.checked)}
              />
              Incluir minha chave Pix
              {!pixKey && (
                <span className="text-sage">
                  (nenhuma cadastrada — <Link href="/minha-casa" className="link-honey">cadastrar em Minha casa</Link>)
                </span>
              )}
            </label>
            <textarea
              value={mensagem.texto}
              onChange={(e) => setMensagem({ ...mensagem, texto: e.target.value })}
              rows={8}
              className="input w-full"
              aria-label="Mensagem de WhatsApp editável"
            />
            <p className="text-xs text-sage">
              Confira e ajuste o texto antes de enviar. Nada é enviado sem você confirmar no WhatsApp.
            </p>
            <div className="flex flex-wrap gap-2">
              <a
                href={linkWhatsApp(mensagem.texto)}
                target="_blank"
                rel="noreferrer"
                className="btn-primary"
              >
                Abrir WhatsApp
              </a>
              <button onClick={copiarMensagem} className="btn-ghost">
                {copiado ? "Copiado ✓" : "Copiar mensagem"}
              </button>
            </div>
          </section>
        )}
        </Recarregando>
        )}

        <Modal
          aberto={tirandoItem !== null}
          titulo={`Tirar "${tirandoItem?.descricao ?? ""}" da divisão?`}
          aoFechar={() => !ocupado && setTirandoItem(null)}
        >
          <p className="text-sm text-ink/80">
            A parte de {tirandoItem?.pessoa} neste gasto sai do acerto. Se tirar
            sem querer, dá para desfazer logo em seguida.
          </p>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button
              onClick={() => setTirandoItem(null)}
              disabled={ocupado !== null}
              className="btn-ghost text-sm disabled:opacity-60"
            >
              Não tirar
            </button>
            <button
              onClick={confirmarRemoverDivisao}
              disabled={ocupado !== null}
              className="btn-primary text-sm disabled:opacity-60"
            >
              {ocupado ? "Tirando..." : "Tirar da divisão"}
            </button>
          </div>
        </Modal>
      </main>
    </div>
  );
}
