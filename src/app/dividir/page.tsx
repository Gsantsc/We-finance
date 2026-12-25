"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import NavBar from "@/components/NavBar";
import ErroBanner from "@/components/ErroBanner";
import Money from "@/components/Money";
import { getJson, postJson, deleteJson, mensagemDeErro } from "@/lib/http";
import Modal from "@/components/Modal";
import { avisarApagado } from "@/components/AvisoDesfazer";
import { avisarSemAcao } from "@/components/AvisoSemAcao";
import { FolhaItem } from "@/components/DetalheLancamento";
import CadastrarPixInline from "@/components/CadastrarPixInline";
import FolhaDetalhe from "@/components/FolhaDetalhe";
import { EstadoCarregando, EstadoErro } from "@/components/EstadoLista";
import { apagarLancamento } from "@/lib/apagarLancamento";
import { formatDateBR, nomesMeses } from "@/lib/formato";
import { addMonthKey, mesDeHojeSP } from "@/lib/rules";
import { idiomaAtual, moedaAtual } from "@/lib/dinheiro";
import {
  linkWhatsApp,
  mensagemAcertoItem,
  mensagemAcertoMes,
  type ItemAcerto,
  type ResumoPessoa,
} from "@/lib/divisao";

type Item = {
  id: string;
  transactionId: string;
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
  telefone?: string | null;
  pixKey?: string | null;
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
  const [erroLista, setErroLista] = useState("");
  const [jaCarregou, setJaCarregou] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState<{
    pessoa: string;
    texto: string;
    telefone: string | null;
    pixDaPessoa: string | null;
    saldo: number;
  } | null>(null);
  const [editandoContato, setEditandoContato] = useState<Pessoa | null>(null);
  const [contatoForm, setContatoForm] = useState({ telefone: "", pixKey: "" });
  const [erroContato, setErroContato] = useState("");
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
      setErroLista("");
    } catch (e) {
      // Falha nao vira "nenhum gasto dividido" nem zera os totais:
      // mantem o que ja estava e mostra o erro com tentar de novo.
      setErroLista(mensagemDeErro(e));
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
  const [detalheItem, setDetalheItem] = useState<Item | null>(null);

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

  const [excluindoLancamento, setExcluindoLancamento] = useState<Item | null>(null);
  const [excluindoAcerto, setExcluindoAcerto] = useState<Item | null>(null);
  const [desfazerAcerto, setDesfazerAcerto] = useState<Item | null>(null);

  // Excluir o lançamento dividido inteiro: sai do extrato/fatura e do
  // acerto de todas as pessoas; Desfazer pelo retrato da API.
  async function confirmarExcluirLancamento() {
    const item = excluindoLancamento;
    if (!item) return;
    setOcupado(item.id);
    try {
      const exclusaoId = await apagarLancamento({
        id: item.transactionId,
        description: item.descricao,
        amount: item.direcao === "a_receber" ? -item.total : item.total,
        date: item.data,
        type: item.direcao === "a_receber" ? "expense" : "income",
        installmentNumber: item.parcela ?? null,
        installmentTotal: item.parcelaTotal ?? null,
      });
      setExcluindoLancamento(null);
      if (exclusaoId !== null) avisarApagado(exclusaoId);
      await load();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setOcupado(null);
    }
  }

  // Excluir o acerto/pagamento: volta a pendente e recalcula o saldo;
  // Desfazer marca acertado de novo.
  async function confirmarExcluirAcerto() {
    const item = excluindoAcerto;
    if (!item) return;
    setOcupado(item.id);
    try {
      await postJson("/api/dividir", { ids: [item.id], month: mes, acertado: false });
      setExcluindoAcerto(null);
      setDesfazerAcerto(item);
      await load();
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

  function abrirMensagemMes(p: Pessoa, comPix = incluirPix, pix = pixKey) {
    setFonteMensagem({ tipo: "mes", pessoa: p });
    setMensagem({
      pessoa: p.pessoa,
      telefone: p.telefone ?? null,
      pixDaPessoa: p.pixKey ?? null,
      saldo: p.saldo,
      texto: mensagemAcertoMes(paraResumo(p), mes, {
        incluirPix: comPix,
        pixKey: pix,
        pixKeyPessoa: p.pixKey ?? null,
        linkAcompanhamento: linkAcompanhamento(),
        moeda: moedaAtual(),
        idioma: idiomaAtual(),
      }),
    });
    setCopiado(false);
  }

  function abrirMensagemItem(item: Item, comPix = incluirPix, pix = pixKey) {
    const pessoa = pessoas.find(
      (p) => p.pessoa.trim().toLowerCase() === item.pessoa.trim().toLowerCase()
    );
    setFonteMensagem({ tipo: "item", item });
    setMensagem({
      pessoa: item.pessoa,
      telefone: pessoa?.telefone ?? null,
      pixDaPessoa: pessoa?.pixKey ?? null,
      saldo: item.direcao === "a_receber" ? item.parte : -item.parte,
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
        {
          incluirPix: comPix,
          pixKey: pix,
          pixKeyPessoa: pessoa?.pixKey ?? null,
          linkAcompanhamento: linkAcompanhamento(),
        moeda: moedaAtual(),
        idioma: idiomaAtual(),
        }
      ),
    });
    setCopiado(false);
  }

  function abrirContato(p: Pessoa) {
    setErroContato("");
    setEditandoContato(p);
    setContatoForm({ telefone: p.telefone ?? "", pixKey: p.pixKey ?? "" });
  }

  async function salvarContato() {
    if (!editandoContato) return;
    setErroContato("");
    setOcupado(`contato:${editandoContato.pessoa}`);
    try {
      await postJson("/api/dividir/contato", {
        nome: editandoContato.pessoa,
        telefone: contatoForm.telefone.trim() || null,
        pixKey: contatoForm.pixKey.trim() || null,
      });
      setEditandoContato(null);
      await load();
      setErro("");
    } catch (e) {
      // Dentro do modal do contato, nao atras dele (Pacote 1).
      setErroContato(mensagemDeErro(e));
    } finally {
      setOcupado(null);
    }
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

  function acoesItem(item: Item) {
    return (
      <>
        <button onClick={() => abrirMensagemItem(item)} className="btn-ghost text-xs">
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
        {item.status === "acertado" && (
          <button
            onClick={() => setExcluindoAcerto(item)}
            disabled={ocupado === item.id}
            className="btn-ghost text-xs text-clay disabled:opacity-60"
          >
            Excluir acerto
          </button>
        )}
        <button
          onClick={() => setExcluindoLancamento(item)}
          disabled={ocupado === item.id}
          className="btn-ghost text-xs text-clay disabled:opacity-60"
        >
          Excluir lançamento
        </button>
      </>
    );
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
          <Link href="/novo?dividir=1" className="btn-primary">+ Lançar dividido</Link>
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

        {!carregando && !erroLista && pessoas.length > 0 && (
          <section className="grid gap-3 sm:grid-cols-3 xl:grid-cols-4">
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

        {carregando && !jaCarregou && (
          <div className="card">
            <EstadoCarregando rotulo="Carregando o acerto…" />
          </div>
        )}
        {carregando && jaCarregou && (
          <p className="text-sm text-sage" aria-live="polite">Atualizando o acerto…</p>
        )}

        {!carregando && erroLista && pessoas.length === 0 && (
          <div className="card">
            <EstadoErro
              titulo="Não consegui carregar o acerto."
              mensagem={erroLista}
              aoTentarDeNovo={load}
            />
          </div>
        )}
        {erroLista && pessoas.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-clay/25 bg-clay/8 px-4 py-2.5 text-sm text-clay">
            <span>⚠ Não consegui atualizar o acerto ({erroLista}). Mostrando o que já estava aqui.</span>
            <button type="button" onClick={load} className="font-semibold underline underline-offset-2">
              Tentar de novo
            </button>
          </div>
        )}

        {!carregando && !erroLista && pessoas.length === 0 && (
          <section className="card p-6 text-center">
            <p className="font-medium text-ink">Nenhum gasto dividido em {tituloMes(mes)}.</p>
            <p className="mt-1 text-sm text-sage">
              Ao lançar um gasto, escolha "Dividir com alguém" e a parte de cada pessoa aparece
              aqui para o acerto.
            </p>
            <Link href="/novo?dividir=1" className="btn-primary mt-4 inline-block">Lançar um gasto dividido</Link>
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
                  <button onClick={() => abrirContato(p)} className="btn-ghost text-sm">
                    {p.telefone || p.pixKey ? "Telefone e Pix ✓" : "Telefone e Pix"}
                  </button>
                  <button onClick={() => abrirMensagemMes(p)} className="btn-ghost text-sm">
                    Mensagem do mês
                  </button>
                  {pendentes.length > 0 ? (
                    <button
                      onClick={() => marcar({ pessoa: p.pessoa }, true)}
                      disabled={ocupado === p.pessoa}
                      className="btn-primary text-sm disabled:opacity-60"
                    >
                      Marcar tudo como acertado
                    </button>
                  ) : (
                    <button
                      onClick={() =>
                        avisarSemAcao(
                          `Tudo já acertado com ${p.pessoa} neste mês — não há nada pendente para marcar.`
                        )
                      }
                      className="btn-ghost text-sm"
                    >
                      Tudo acertado ✓
                    </button>
                  )}
                </div>
              </div>
              {/* Desktop: tabela larga de sempre. Celular: cards abaixo,
                  como em A pagar — tabela de 640px cortava e sobrepunha. */}
              <div className="hidden overflow-x-auto md:block">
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
                      <tr
                        key={item.id}
                        onClick={() => setDetalheItem(item)}
                        className="cursor-pointer border-t border-pine/8 transition-colors hover:bg-pine/[0.03]"
                      >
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
                        <td className="px-4 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="flex flex-wrap justify-end gap-2">{acoesItem(item)}</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="space-y-2 p-3 md:hidden">
                {p.itens.map((item) => (
                  <article
                    key={item.id}
                    onClick={() => setDetalheItem(item)}
                    className={`card cursor-pointer p-3 ${item.status === "acertado" ? "opacity-70" : ""}`}
                  >
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
                      <div className="min-w-0">
                        <p className="break-words font-medium leading-snug text-ink">
                          {item.descricao}
                          {item.parcelaTotal && item.parcelaTotal > 1 && (
                            <span className="ml-2 chip bg-pine/8 text-pine/70">
                              {item.parcela}/{item.parcelaTotal}
                            </span>
                          )}
                        </p>
                        <p className="mt-1 text-xs text-sage">
                          {formatDateBR(item.data)} ·{" "}
                          {item.direcao === "a_receber" ? "a receber" : "a pagar"} · total{" "}
                          <Money valor={item.total} fluxo="neutro" semCor />
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-xs text-sage">Parte</p>
                        <p className="font-semibold text-ink">
                          <Money valor={item.parte} fluxo="neutro" semCor />
                        </p>
                      </div>
                    </div>
                    <div className="mt-2">
                      {item.status === "acertado" ? (
                        <span className="chip bg-pine/10 text-pine">acertado</span>
                      ) : (
                        <span className="chip bg-honey/15 text-honey-deep">pendente</span>
                      )}
                    </div>
                    <div
                      className="mt-2 flex flex-wrap gap-2 border-t border-pine/8 pt-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {acoesItem(item)}
                    </div>
                  </article>
                ))}
              </div>
            </section>
          );
        })}

        {mensagem && (
          <FolhaDetalhe
            tamanho="media"
            eyebrow="Acerto no WhatsApp"
            titulo={`Mensagem para ${mensagem.pessoa}`}
            aoFechar={() => setMensagem(null)}
          >
          <div className="space-y-3">
            <label className="flex items-center gap-2 text-sm text-ink/75">
              <input
                type="checkbox"
                checked={incluirPix}
                onChange={(e) => alternarPix(e.target.checked)}
              />
              {mensagem.saldo < 0
                ? `Incluir o Pix de ${mensagem.pessoa}`
                : "Incluir minha chave Pix"}
              {mensagem.saldo >= 0 && !pixKey && (
                <span className="text-sage">(nenhuma cadastrada ainda)</span>
              )}
              {mensagem.saldo < 0 && !mensagem.pixDaPessoa && (
                <span className="text-sage">
                  (nenhum Pix cadastrado para {mensagem.pessoa} — use o botão “Telefone e Pix”)
                </span>
              )}
            </label>
            {incluirPix && mensagem.saldo >= 0 && !pixKey && (
              <CadastrarPixInline
                aoSalvar={(nova) => {
                  setPixKey(nova);
                  setIncluirPix(true);
                  if (fonteMensagem?.tipo === "mes") {
                    abrirMensagemMes(fonteMensagem.pessoa, true, nova);
                  } else if (fonteMensagem?.tipo === "item") {
                    abrirMensagemItem(fonteMensagem.item, true, nova);
                  }
                }}
              />
            )}
            <textarea
              value={mensagem.texto}
              onChange={(e) => setMensagem({ ...mensagem, texto: e.target.value })}
              rows={8}
              className="input w-full"
              aria-label="Mensagem de WhatsApp editável"
            />
            <p className="text-xs text-sage">
              Confira e ajuste o texto antes de enviar. Nada é enviado sem você confirmar no WhatsApp.
              {mensagem.telefone
                ? ` Abre direto na conversa de ${mensagem.pessoa}.`
                : ` Sem telefone cadastrado, o WhatsApp pede para escolher a conversa.`}
            </p>
            <div className="flex flex-wrap gap-2">
              <a
                href={linkWhatsApp(mensagem.texto, mensagem.telefone)}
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
          </div>
          </FolhaDetalhe>
        )}

        <Modal
          aberto={editandoContato !== null}
          titulo={`Telefone e Pix de ${editandoContato?.pessoa ?? ""}`}
          aoFechar={() => !ocupado && setEditandoContato(null)}
        >
          <div className="space-y-3">
            {erroContato && (
              <ErroBanner mensagem={erroContato} aoTentarDeNovo={salvarContato} />
            )}
            <label className="block text-sm text-ink/80">
              Telefone (WhatsApp)
              <input
                value={contatoForm.telefone}
                onChange={(e) => setContatoForm({ ...contatoForm, telefone: e.target.value })}
                placeholder="11 99999-0000"
                inputMode="tel"
                className="input mt-1 w-full"
              />
              <span className="mt-1 block text-xs text-sage">
                Com telefone, o acerto abre direto na conversa da pessoa.
              </span>
            </label>
            <label className="block text-sm text-ink/80">
              Chave Pix da pessoa
              <input
                value={contatoForm.pixKey}
                onChange={(e) => setContatoForm({ ...contatoForm, pixKey: e.target.value })}
                placeholder="Pix para quando você deve para ela"
                className="input mt-1 w-full"
              />
            </label>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                onClick={() => setEditandoContato(null)}
                disabled={ocupado !== null}
                className="btn-ghost text-sm disabled:opacity-60"
              >
                Cancelar
              </button>
              <button
                onClick={salvarContato}
                disabled={ocupado !== null}
                className="btn-primary text-sm disabled:opacity-60"
              >
                {ocupado ? "Salvando..." : "Salvar"}
              </button>
            </div>
          </div>
        </Modal>

        {detalheItem && (
          <FolhaItem
            eyebrow="Gasto dividido"
            titulo={detalheItem.descricao}
            explicacao={
              detalheItem.status === "acertado"
                ? `Já foi acertado com ${detalheItem.pessoa}: não entra mais no que falta acertar. Marcou errado? Reabra aqui.`
                : detalheItem.direcao === "a_receber"
                ? `Você pagou e a parte de ${detalheItem.pessoa} ainda está pendente: entra no acerto do mês até marcar acertado.`
                : `A parte sua neste gasto ainda está pendente com ${detalheItem.pessoa}: entra no acerto do mês até marcar acertado.`
            }
            campos={[
              { rotulo: "Total do gasto", valor: <Money valor={detalheItem.total} fluxo="neutro" semCor /> },
              { rotulo: `Parte de ${detalheItem.pessoa}`, valor: <Money valor={detalheItem.parte} fluxo="neutro" semCor /> },
              { rotulo: "Data", valor: formatDateBR(detalheItem.data) },
              { rotulo: "Direção", valor: detalheItem.direcao === "a_receber" ? "A receber" : "A pagar" },
              { rotulo: "Status", valor: detalheItem.status === "acertado" ? "Acertado" : "Pendente" },
              ...(detalheItem.parcelaTotal && detalheItem.parcelaTotal > 1
                ? [{ rotulo: "Parcela", valor: `${detalheItem.parcela}/${detalheItem.parcelaTotal}` }]
                : []),
            ]}
            aoFechar={() => setDetalheItem(null)}
            acoes={
              <>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => {
                    abrirMensagemItem(detalheItem);
                    setDetalheItem(null);
                  }}
                >
                  Avisar no WhatsApp
                </button>
                <button
                  type="button"
                  className="btn-primary disabled:opacity-60"
                  disabled={ocupado === detalheItem.id}
                  onClick={async () => {
                    await marcar({ ids: [detalheItem.id] }, detalheItem.status !== "acertado");
                    setDetalheItem(null);
                  }}
                >
                  {detalheItem.status === "acertado" ? "Reabrir acerto" : "Marcar acertado"}
                </button>
                <button
                  type="button"
                  className="btn-ghost text-clay disabled:opacity-60"
                  disabled={ocupado === detalheItem.id}
                  onClick={() => {
                    setTirandoItem(detalheItem);
                    setDetalheItem(null);
                  }}
                >
                  Tirar da divisão
                </button>
                {detalheItem.status === "acertado" && (
                  <button
                    type="button"
                    className="btn-ghost text-clay disabled:opacity-60"
                    disabled={ocupado === detalheItem.id}
                    onClick={() => { setExcluindoAcerto(detalheItem); setDetalheItem(null); }}
                  >
                    Excluir acerto/pagamento
                  </button>
                )}
                <button
                  type="button"
                  className="btn-ghost text-clay disabled:opacity-60"
                  disabled={ocupado === detalheItem.id}
                  onClick={() => { setExcluindoLancamento(detalheItem); setDetalheItem(null); }}
                >
                  Excluir lançamento
                </button>
              </>
            }
          />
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

        <Modal
          aberto={excluindoLancamento !== null}
          titulo={`Excluir o lançamento "${excluindoLancamento?.descricao ?? ""}"?`}
          aoFechar={() => !ocupado && setExcluindoLancamento(null)}
        >
          <p className="text-sm text-ink/80">
            Apaga o gasto inteiro: sai do extrato, da fatura e do acerto de todas as
            pessoas, e os saldos recalculam. Dá para desfazer logo em seguida.
          </p>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button onClick={() => setExcluindoLancamento(null)} disabled={ocupado !== null} className="btn-ghost text-sm disabled:opacity-60">Não excluir</button>
            <button onClick={confirmarExcluirLancamento} disabled={ocupado !== null} className="btn-primary text-sm disabled:opacity-60">
              {ocupado ? "Excluindo..." : "Excluir lançamento"}
            </button>
          </div>
        </Modal>

        <Modal
          aberto={excluindoAcerto !== null}
          titulo={`Excluir o acerto com ${excluindoAcerto?.pessoa ?? ""}?`}
          aoFechar={() => !ocupado && setExcluindoAcerto(null)}
        >
          <p className="text-sm text-ink/80">
            O pagamento/acerto de "{excluindoAcerto?.descricao}" é desfeito: a parte volta
            a ficar pendente e o saldo do mês recalcula. Dá para desfazer logo em seguida.
          </p>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button onClick={() => setExcluindoAcerto(null)} disabled={ocupado !== null} className="btn-ghost text-sm disabled:opacity-60">Não excluir</button>
            <button onClick={confirmarExcluirAcerto} disabled={ocupado !== null} className="btn-primary text-sm disabled:opacity-60">
              {ocupado ? "Excluindo..." : "Excluir acerto"}
            </button>
          </div>
        </Modal>

        {desfazerAcerto && (
          <div role="status" className="fixed bottom-4 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-xl bg-ink px-4 py-3 text-sm text-white shadow-xl">
            <span>Acerto excluído; voltou a pendente.</span>
            <button
              className="font-medium text-honey underline underline-offset-2"
              onClick={async () => {
                const item = desfazerAcerto;
                setDesfazerAcerto(null);
                await marcar({ ids: [item.id] }, true);
              }}
            >
              Desfazer
            </button>
            <button onClick={() => setDesfazerAcerto(null)} aria-label="Fechar aviso" className="text-white/70 hover:text-white">×</button>
          </div>
        )}
      </main>
    </div>
  );
}
