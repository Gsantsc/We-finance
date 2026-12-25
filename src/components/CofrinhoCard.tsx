"use client";

// Cofrinho rendendo % do CDI (paridade Meu Controle): configurar o
// %CDI de cada conta de investimento e ver o rendimento ja creditado
// (liquido de IR, dia util a dia util), a projecao e o IOF estimado
// de retirar tudo hoje. Abrir a tela chama GET /api/cofrinho, que
// sincroniza/credita os dias decorridos antes de responder.
//
// O card e' o resumo: tocar nele abre a folha de detalhe (sheet) com
// rendimento, projecoes, ultimos creditos, aportes e a configuracao
// do %CDI — a mesma folha abre pelo card do cofrinho no Inicio
// (FolhaCofrinho). Fecha fora, no X ou Esc; teclado/safe-area sao da
// casca FolhaDetalhe.
//
// Se a API falhar (ex.: migration ainda nao aplicada) ou nao houver
// conta de investimento, o card simplesmente nao aparece - ele nunca
// quebra a tela de Contas.

import { useEffect, useState } from "react";
import Link from "next/link";
import Money from "@/components/Money";
import CampoMoeda from "@/components/CampoMoeda";
import FolhaDetalhe from "@/components/FolhaDetalhe";
import { getJson, postJson, mensagemDeErro } from "@/lib/http";
import { lerValorDecimal } from "@/lib/rules";
import { formatDateBR } from "@/lib/formato";

type ContaCofrinho = {
  accountId: string;
  nome: string;
  saldo: number;
  isManual: boolean;
  configurado: boolean;
  pctCdi: number;
  taxaDiaManualPct: number | null;
  teto: number | null;
  pctCdiAcimaTeto: number;
  ativo: boolean;
  inicio: string | null;
  fonteTaxa: "bcb" | "manual" | "indisponivel" | null;
  taxaDiaAtualPct?: number | null;
  ultimaDataOficial?: string | null;
  semTaxa?: boolean;
  rendimentoTotal: number;
  rendimentoMes: number;
  creditosProvisorios?: number;
  projecao6Meses?: number | null;
  projecao12Meses?: number | null;
  iofRetiradaTotal?: number;
  lotes?: { dataAporte: string; valor: number }[];
  ultimosCreditos?: {
    data: string; valor: number; provisorio: boolean; ajustado?: boolean;
    valorCalculado?: number; valorReal?: number | null; diferenca?: number | null;
  }[];
};

type Estado = { contas: ContaCofrinho[]; hoje: string };

function pctTexto(v: number | null | undefined, casas = 4): string {
  if (v == null) return "—";
  return `${v.toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas })}%`;
}

function subtituloCofrinho(conta: ContaCofrinho): string {
  if (!conta.configurado) return "ainda não rende: informe o % do CDI para começar";
  const pct = pctTexto(conta.pctCdi, conta.pctCdi % 1 === 0 ? 0 : 2);
  const teto =
    conta.teto != null
      ? ` até ${conta.teto.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} (acima, ${pctTexto(conta.pctCdiAcimaTeto, conta.pctCdiAcimaTeto % 1 === 0 ? 0 : 2)} do CDI)`
      : "";
  return `rendendo ${pct} do CDI${teto} desde ${formatDateBR(conta.inicio)}${conta.ativo ? "" : " (pausado)"}`;
}

/** Detalhe completo do cofrinho: rendimento, projeções, créditos,
 *  aportes e a configuração do %CDI. Vive dentro da folha. */
function DetalheCofrinho({
  conta,
  aoSalvar,
}: {
  conta: ContaCofrinho;
  aoSalvar: (e: Estado) => void;
}) {
  const [pct, setPct] = useState(String(conta.pctCdi).replace(".", ","));
  const [taxaManual, setTaxaManual] = useState(
    conta.taxaDiaManualPct == null ? "" : String(conta.taxaDiaManualPct).replace(".", ",")
  );
  const [teto, setTeto] = useState(conta.teto == null ? "" : String(conta.teto));
  const [pctAcima, setPctAcima] = useState(String(conta.pctCdiAcimaTeto).replace(".", ","));
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const [ajustando, setAjustando] = useState<NonNullable<ContaCofrinho["ultimosCreditos"]>[number] | null>(null);
  const [valorReal, setValorReal] = useState("");
  const [ultimoAjuste, setUltimoAjuste] = useState<{ data: string; texto: string } | null>(null);

  // Depois de salvar, os campos acompanham o que o servidor devolveu
  // (ex.: pausar/reativar sem fechar a folha).
  useEffect(() => {
    setPct(String(conta.pctCdi).replace(".", ","));
    setTaxaManual(
      conta.taxaDiaManualPct == null ? "" : String(conta.taxaDiaManualPct).replace(".", ",")
    );
    setTeto(conta.teto == null ? "" : String(conta.teto));
    setPctAcima(String(conta.pctCdiAcimaTeto).replace(".", ","));
  }, [conta.pctCdi, conta.taxaDiaManualPct, conta.teto, conta.pctCdiAcimaTeto]);

  async function salvar(ativo: boolean) {
    // Percentual/taxa: ponto e' decimal ("0.050" nao pode virar 50).
    const pctCdi = lerValorDecimal(pct);
    const taxa = taxaManual.trim() === "" ? null : lerValorDecimal(taxaManual);
    if (pctCdi == null || pctCdi <= 0 || pctCdi > 1000) {
      setErro("Informe o % do CDI (ex.: 110, no máximo 1000).");
      return;
    }
    if (taxaManual.trim() !== "" && (taxa == null || taxa <= 0 || taxa >= 1)) {
      setErro("Taxa manual inválida: use % ao dia (ex.: 0,0508) ou deixe vazia para a taxa oficial.");
      return;
    }
    // Teto vazio/zero = sem teto; com teto, o % acima dele manda no excedente.
    const tetoValor = teto.trim() === "" ? null : lerValorDecimal(teto);
    const tetoCents = tetoValor == null || tetoValor <= 0 ? null : Math.round(tetoValor * 100);
    const pctCdiAcimaTeto = lerValorDecimal(pctAcima);
    if (tetoCents != null && (pctCdiAcimaTeto == null || pctCdiAcimaTeto <= 0 || pctCdiAcimaTeto > 1000)) {
      setErro("Informe o % do CDI acima do teto (ex.: 100).");
      return;
    }
    setSalvando(true);
    setErro("");
    try {
      const estado = await postJson<Estado>("/api/cofrinho", {
        accountId: conta.accountId,
        pctCdi,
        taxaDiaManualPct: taxa,
        tetoCents,
        pctCdiAcimaTeto: tetoCents == null ? null : pctCdiAcimaTeto,
        ativo,
      });
      aoSalvar(estado);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  async function enviarAjuste(data: string, desfazer: boolean) {
    const real = desfazer ? null : lerValorDecimal(valorReal);
    if (!desfazer && (real == null || real < 0)) {
      setErro("Informe o valor real creditado pelo banco.");
      return;
    }
    setSalvando(true);
    setErro("");
    try {
      const res = await fetch("/api/cofrinho", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountId: conta.accountId,
          data,
          valorRealCents: real == null ? null : Math.round(real * 100),
          desfazer,
        }),
      });
      const estado = await res.json().catch(() => null);
      if (!res.ok) throw new Error(estado?.message || "Não consegui ajustar o rendimento.");
      aoSalvar(estado as Estado);
      setAjustando(null);
      setUltimoAjuste({
        data,
        texto: desfazer
          ? "Ajuste desfeito: voltou ao rendimento calculado."
          : "Rendimento ajustado pelo valor real do banco.",
      });
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  return (
    // Desktop: resumo+configuração à esquerda, créditos/aportes à
    // direita. Celular: ordem de sempre (contents + order).
    <div className="flex flex-col lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-start lg:gap-8">
      <div className={`contents lg:block ${conta.configurado ? "" : "lg:col-span-2"}`}>
      <div className="order-1">
      <p className="font-serif text-3xl text-ink">
        <Money valor={conta.saldo} fluxo="auto" />
      </p>
      <p className="text-xs text-sage">{subtituloCofrinho(conta)}</p>
      </div>

      {conta.configurado && (
        <div className="order-2">
          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <div>
              <dt className="text-xs text-sage">Rendimento já creditado</dt>
              <dd className="font-medium">
                <Money valor={conta.rendimentoTotal} fluxo="entrada" />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-sage">Rendimento neste mês</dt>
              <dd>
                <Money valor={conta.rendimentoMes} fluxo="neutro" semCor />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-sage">Projeção 6 meses</dt>
              <dd>{conta.projecao6Meses == null ? "—" : <Money valor={conta.projecao6Meses} fluxo="entrada" />}</dd>
            </div>
            <div>
              <dt className="text-xs text-sage">Projeção 12 meses</dt>
              <dd>{conta.projecao12Meses == null ? "—" : <Money valor={conta.projecao12Meses} fluxo="entrada" />}</dd>
            </div>
            <div>
              <dt className="text-xs text-sage">IOF se retirar tudo hoje (estimado)</dt>
              <dd><Money valor={conta.iofRetiradaTotal ?? 0} fluxo="neutro" semCor /></dd>
            </div>
            <div>
              <dt className="text-xs text-sage">Taxa CDI do dia</dt>
              <dd>
                {conta.fonteTaxa === "indisponivel"
                  ? "indisponível"
                  : `${pctTexto(conta.taxaDiaAtualPct)}${conta.fonteTaxa === "manual" ? " (informada)" : ` (BCB${conta.ultimaDataOficial ? ` de ${formatDateBR(conta.ultimaDataOficial)}` : ""})`}`}
              </dd>
            </div>
          </dl>

          {conta.semTaxa && (
            <p className="mt-3 rounded-xl bg-honey/10 px-3 py-2 text-sm text-ink/80">
              Não consegui a taxa oficial do CDI agora, então nenhum rendimento novo foi creditado.
              Tente de novo mais tarde ou informe a taxa do dia abaixo.
            </p>
          )}
          {(conta.creditosProvisorios ?? 0) > 0 && (
            <p className="mt-2 text-xs text-sage">
              {conta.creditosProvisorios} crédito(s) provisório(s) pela última taxa oficial — ajustam
              sozinhos quando o Banco Central publicar a taxa do dia.
            </p>
          )}

        </div>
      )}
      </div>

      <div className="contents lg:block">
      {conta.configurado && (
        <>
          {(conta.ultimosCreditos?.length ?? 0) > 0 && (
            <>
              <h3 className="order-3 mt-5 font-medium text-ink lg:mt-0">Últimos créditos de rendimento</h3>
              {ultimoAjuste && (
                <p className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-pine/[0.06] px-3 py-2 text-sm">
                  <span>{ultimoAjuste.texto}</span>
                  <button
                    type="button"
                    className="font-semibold underline"
                    disabled={salvando}
                    onClick={() => enviarAjuste(ultimoAjuste.data, true)}
                  >
                    Desfazer
                  </button>
                </p>
              )}
              <ul className="card mt-2 divide-y divide-pine/8 overflow-hidden">
                {conta.ultimosCreditos!.map((c) => (
                  <li key={c.data} className="px-4 py-2.5 text-sm">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sage">
                        {formatDateBR(c.data)}
                        {c.provisorio && (
                          <span className="ml-2 chip bg-honey/15 text-honey-deep">provisório</span>
                        )}
                        {c.ajustado && (
                          <span className="ml-2 chip bg-pine/10 text-pine">valor do banco</span>
                        )}
                      </span>
                      <Money valor={c.valor} fluxo="entrada" />
                    </div>
                    {c.ajustado && c.valorCalculado != null && c.diferenca != null && (
                      <p className="mt-1 text-xs text-sage">
                        Calculado <Money valor={c.valorCalculado} fluxo="neutro" semCor /> · banco{" "}
                        <Money valor={c.valorReal ?? c.valor} fluxo="neutro" semCor /> · diferença{" "}
                        <Money valor={c.diferenca} fluxo="auto" />
                      </p>
                    )}
                    {conta.isManual && (
                      <div className="mt-1.5 flex flex-wrap gap-3 text-xs font-semibold">
                        <button
                          type="button"
                          className="underline"
                          disabled={salvando}
                          onClick={() => {
                            setValorReal(String(c.valorReal ?? c.valor));
                            setAjustando(c);
                          }}
                        >
                          Ajustar pelo valor do banco
                        </button>
                        {c.ajustado && (
                          <button
                            type="button"
                            className="text-sage underline"
                            disabled={salvando}
                            onClick={() => enviarAjuste(c.data, true)}
                          >
                            Desfazer ajuste
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {ajustando && (
                <FolhaDetalhe
                  tamanho="media"
                  eyebrow="Cofrinho"
                  titulo="Ajustar rendimento"
                  subtitulo={formatDateBR(ajustando.data)}
                  aoFechar={() => setAjustando(null)}
                >
                  <div className="space-y-3 text-sm">
                    <p className="text-sage">
                      Calculado pelo app:{" "}
                      <strong className="text-ink">
                        <Money valor={ajustando.valorCalculado ?? ajustando.valor} fluxo="neutro" semCor />
                      </strong>
                      . Informe quanto o banco creditou de verdade neste dia; a diferença
                      entra (ou sai) do saldo e o calculado fica guardado para desfazer.
                    </p>
                    <label className="block">
                      <span className="mb-1 block text-sage">Valor real do banco</span>
                      <CampoMoeda
                        className="input w-full"
                        aria-label="Valor real creditado pelo banco"
                        valor={valorReal}
                        aoMudar={setValorReal}
                      />
                    </label>
                    {lerValorDecimal(valorReal) != null && (
                      <p className="rounded-xl bg-pine/[0.06] px-3 py-2">
                        Diferença:{" "}
                        <Money
                          valor={(lerValorDecimal(valorReal) ?? 0) - (ajustando.valorCalculado ?? ajustando.valor)}
                          fluxo="auto"
                        />{" "}
                        · saldo ficará{" "}
                        <Money
                          valor={conta.saldo + ((lerValorDecimal(valorReal) ?? 0) - ajustando.valor)}
                          fluxo="neutro"
                          semCor
                        />
                      </p>
                    )}
                    {erro && <p className="text-clay">{erro}</p>}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={salvando}
                        onClick={() => enviarAjuste(ajustando.data, false)}
                      >
                        {salvando ? "Salvando…" : "Salvar ajuste"}
                      </button>
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={salvando}
                        onClick={() => setAjustando(null)}
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                </FolhaDetalhe>
              )}
            </>
          )}

          {(conta.lotes?.length ?? 0) > 0 && (
            <>
              <h3 className="order-4 mt-5 font-medium text-ink">Aportes guardados</h3>
              <ul className="card mt-2 divide-y divide-pine/8 overflow-hidden">
                {conta.lotes!.map((l, i) => (
                  <li key={`${l.dataAporte}-${i}`} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                    <span className="text-sage">{formatDateBR(l.dataAporte)}</span>
                    <Money valor={l.valor} fluxo="neutro" semCor />
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      </div>

      <div className="contents lg:col-start-1 lg:-mt-2 lg:block">
      {conta.isManual ? (
        <form
          className="order-5 mt-5 flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            salvar(true);
          }}
        >
          <label className="text-sm">
            <span className="mb-1 block text-sage">% do CDI</span>
            <input
              className="input w-28"
              inputMode="decimal"
              placeholder="Ex.: 110"
              value={pct}
              onChange={(e) => setPct(e.target.value)}
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-sage">Taxa do dia % (opcional)</span>
            <input
              className="input w-36"
              inputMode="decimal"
              placeholder="vazia = BCB"
              value={taxaManual}
              onChange={(e) => setTaxaManual(e.target.value)}
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-sage">Teto da taxa (opcional)</span>
            <CampoMoeda
              className="input w-36"
              aria-label="Teto da taxa promocional"
              valor={teto}
              aoMudar={setTeto}
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-sage">% do CDI acima do teto</span>
            <input
              className="input w-28"
              inputMode="decimal"
              placeholder="Ex.: 100"
              value={pctAcima}
              onChange={(e) => setPctAcima(e.target.value)}
            />
          </label>
          <button type="submit" className="btn-primary" disabled={salvando}>
            {salvando ? "Salvando…" : conta.configurado ? "Salvar" : "Começar a render"}
          </button>
          {conta.configurado && conta.ativo && (
            <button
              type="button"
              className="text-sm text-sage underline"
              disabled={salvando}
              onClick={() => salvar(false)}
            >
              pausar
            </button>
          )}
        </form>
      ) : (
        <p className="order-5 mt-4 text-sm text-sage">
          Conta conectada ao banco: saldo e rendimento vêm do banco.
        </p>
      )}
      {erro && <p className="order-6 mt-2 text-sm text-clay">{erro}</p>}
      <p className="order-7 mt-4 text-xs text-sage">
        Rendimento de dia útil pela fórmula anual/252 do % do CDI, já líquido de IR pela idade
        de cada aporte. Com teto, só o valor até ele rende o % informado — o excedente rende o
        % acima do teto. Projeção estimada
        mantendo a taxa atual, sem novos aportes. IOF só aparece se retirar antes de 30 dias do
        aporte — não abate o rendimento diário. O cofrinho fica fora do saldo disponível do dia
        a dia e dentro do patrimônio.
      </p>
      </div>
    </div>
  );
}

function ContaItem({ conta, aoSalvar }: { conta: ContaCofrinho; aoSalvar: (e: Estado) => void }) {
  const [aberto, setAberto] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setAberto(true)}
        aria-label={`${conta.nome}, cofrinho: tocar para ver o rendimento`}
        className="card block w-full p-4 text-left transition-colors hover:bg-pine/[0.03] active:scale-[0.99]"
      >
        <span className="flex flex-wrap items-start justify-between gap-3">
          <span>
            <span className="block text-sm text-sage">{conta.nome} · cofrinho</span>
            <span className="mt-1 block font-serif text-2xl text-ink">
              <Money valor={conta.saldo} fluxo="auto" />
            </span>
            <span className="block text-xs text-sage">{subtituloCofrinho(conta)}</span>
          </span>
          {conta.configurado && (
            <span className="text-right text-sm">
              <span className="block">
                Rendimento creditado: <Money valor={conta.rendimentoTotal} fluxo="entrada" />
              </span>
              <span className="block text-sage">
                neste mês <Money valor={conta.rendimentoMes} fluxo="neutro" semCor />
              </span>
            </span>
          )}
        </span>
        <span className="mt-2 block text-xs font-semibold text-honey-deep">
          Toque para ver o rendimento e configurar ›
        </span>
      </button>
      {aberto && (
        <FolhaDetalhe
          eyebrow="Cofrinho"
          titulo={conta.nome}
          aoFechar={() => setAberto(false)}
        >
          <DetalheCofrinho conta={conta} aoSalvar={aoSalvar} />
        </FolhaDetalhe>
      )}
    </>
  );
}

function useEstadoCofrinho() {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [falhou, setFalhou] = useState(false);

  useEffect(() => {
    let vivo = true;
    getJson<Estado>("/api/cofrinho")
      .then((e) => {
        if (vivo) setEstado(e);
      })
      .catch(() => {
        if (vivo) setFalhou(true);
      });
    return () => {
      vivo = false;
    };
  }, []);

  return { estado, setEstado, falhou };
}

export default function CofrinhoCard({ semTitulo = false }: { semTitulo?: boolean } = {}) {
  const { estado, setEstado } = useEstadoCofrinho();

  if (!estado || estado.contas.length === 0) return null;
  return (
    <section className="space-y-3">
      {!semTitulo && <h2 className="font-serif text-2xl text-ink">Cofrinho rendendo</h2>}
      <div className="grid gap-3">
        {estado.contas.map((c) => (
          <ContaItem key={c.accountId} conta={c} aoSalvar={setEstado} />
        ))}
      </div>
    </section>
  );
}

/**
 * Folha do cofrinho para quem só tem o total (card do Início):
 * busca o mesmo /api/cofrinho e mostra o detalhe de cada conta,
 * sem sair da tela. Sem cofrinho ou com erro, oferece o caminho
 * para a tela de Contas em vez de folha vazia.
 */
export function FolhaCofrinho({ aoFechar }: { aoFechar: () => void }) {
  const { estado, setEstado, falhou } = useEstadoCofrinho();
  const unica = estado?.contas.length === 1 ? estado.contas[0] : null;

  return (
    <FolhaDetalhe
      eyebrow="Cofrinho"
      titulo={unica ? unica.nome : "Cofrinho rendendo"}
      aoFechar={aoFechar}
    >
      {!estado && !falhou && (
        <p className="card px-5 py-6 text-center text-sm text-sage" aria-busy="true">
          Carregando o rendimento…
        </p>
      )}
      {(falhou || (estado && estado.contas.length === 0)) && (
        <div className="card px-5 py-6 text-center text-sm text-sage">
          <p>
            {falhou
              ? "Não consegui carregar o rendimento agora."
              : "Nenhuma conta de investimento ainda. Crie uma em Contas e cartões para o cofrinho render."}
          </p>
          <Link href="/contas" className="btn-ghost mt-3 text-sm" onClick={aoFechar}>
            Ir para Contas e cartões
          </Link>
        </div>
      )}
      {estado && estado.contas.length > 0 && (
        <div className="space-y-6">
          {estado.contas.map((c) => (
            <section key={c.accountId} aria-label={`Cofrinho ${c.nome}`}>
              {!unica && <h3 className="mb-2 font-serif text-xl text-ink">{c.nome}</h3>}
              <DetalheCofrinho conta={c} aoSalvar={setEstado} />
            </section>
          ))}
        </div>
      )}
    </FolhaDetalhe>
  );
}
