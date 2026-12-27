"use client";

import { useMemo, useRef, useState } from "react";
import { formatarDinheiro } from "@/lib/dinheiro";
import CampoMoeda from "./CampoMoeda";
import ErroBanner from "./ErroBanner";
import DivisaoForm, { payloadDivisao, type ParticipanteForm } from "./DivisaoForm";
import { postJson, mensagemDeErro } from "@/lib/http";
import { dataDeHojeSP, lerValorBR } from "@/lib/rules";
import {
  interpretarFrase,
  previaParcelasFrase,
  type FraseInterpretada,
  type TipoCaptura,
} from "@/lib/frase";
import { formatDateBR } from "@/lib/formato";
import { divisaoPadraoFixa, type DivisaoResumo } from "@/lib/divisoes";
import Money from "./Money";
import { PreviaSaldosTransferencia } from "./TransferirForm";
import OpcoesContasAgrupadas from "./OpcoesContas";
import PopupCobrancaDivisao, { type CobrancaDivisao } from "./PopupCobrancaDivisao";
import NovaCategoriaRapida, { type CategoriaRapida } from "./NovaCategoriaRapida";
import { dividirValorCents } from "@/lib/divisao";

type Account = {
  id: string;
  name: string;
  type?: string;
  balance?: number;
  entity?: { id: string; name: string } | null;
};
type Category = { id: string; name: string; icon: string; isIncome?: boolean };

// Reconhecimento de voz do navegador (Web Speech API). Nem todo navegador
// tem — quando não tem, o botão some e a frase digitada segue valendo.
type Reconhecimento = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function criarReconhecimento(): Reconhecimento | null {
  if (typeof window === "undefined") return null;
  const w = window as any;
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  if (!Ctor) return null;
  const rec: Reconhecimento = new Ctor();
  rec.lang = "pt-BR";
  rec.interimResults = true;
  rec.continuous = false;
  return rec;
}

const ROTULO_TIPO: Record<TipoCaptura, string> = {
  gasto: "Gasto",
  receita: "Receita",
  transferencia: "Transferência",
  conta_fixa: "Conta fixa",
};

// Captura rápida por frase/voz (1.3.0): a pessoa escreve ou fala, o app
// mostra o cartão "Entendi ✓" com tudo editável e só grava na confirmação.
export default function CapturaRapida({
  contas,
  categorias,
  divisoes: divisoesIniciais,
  aoSalvar,
}: {
  contas: Account[];
  categorias: Category[];
  divisoes?: DivisaoResumo[];
  aoSalvar: (mensagem: string) => void;
}) {
  const [frase, setFrase] = useState("");
  const [previa, setPrevia] = useState<FraseInterpretada | null>(null);
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [ouvindo, setOuvindo] = useState(false);
  const [vozDisponivel] = useState(() => criarReconhecimento() != null);
  const reconhecimentoRef = useRef<Reconhecimento | null>(null);

  // Estado editável da prévia (espelha a interpretação, em texto de tela).
  const [form, setForm] = useState({
    tipo: "gasto" as TipoCaptura,
    valor: "",
    descricao: "",
    data: dataDeHojeSP(),
    accountId: "",
    toAccountId: "",
    categoryId: "",
    parcelas: 1,
    modoParcelas: "split" as "split" | "fixed",
    diaVencimento: "",
    entityId: "",
  });
  const [dividir, setDividir] = useState(false);
  const [cobranca, setCobranca] = useState<CobrancaDivisao | null>(null);
  const [participantes, setParticipantes] = useState<ParticipanteForm[]>([]);

  // Divisoes da casa (Fatia 6): vem da pagina; as derivadas das contas
  // entram como reserva para a fixa nunca ficar sem opcao. A lista
  // local permite criar Casa + Pessoal na hora numa casa antiga sem
  // nenhuma divisao, sem sair do cartao "Entendi".
  const [categoriasCriadas, setCategoriasCriadas] = useState<CategoriaRapida[]>([]);
  const [divisoesCriadas, setDivisoesCriadas] = useState<DivisaoResumo[] | null>(null);
  const [criandoDivisoes, setCriandoDivisoes] = useState(false);
  const entidades = useMemo<DivisaoResumo[]>(() => {
    if (divisoesCriadas) return divisoesCriadas;
    if (divisoesIniciais && divisoesIniciais.length > 0) return divisoesIniciais;
    const mapa = new Map<string, DivisaoResumo>();
    for (const c of contas) {
      if (c.entity) mapa.set(c.entity.id, { id: c.entity.id, name: c.entity.name, type: "", ownerId: null });
    }
    return [...mapa.values()];
  }, [divisoesCriadas, divisoesIniciais, contas]);

  async function criarDivisoesNaHora() {
    if (criandoDivisoes) return;
    setCriandoDivisoes(true);
    setErro("");
    try {
      const res = await postJson<{ divisoes: DivisaoResumo[] }>("/api/casa", {
        acao: "criar-divisoes-padrao",
      });
      setDivisoesCriadas(res.divisoes);
      const padrao = divisaoPadraoFixa(res.divisoes);
      if (padrao) setForm((f) => ({ ...f, entityId: padrao.id }));
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setCriandoDivisoes(false);
    }
  }

  function interpretar(texto: string) {
    setErro("");
    if (!texto.trim()) {
      setErro("Escreva ou fale a frase primeiro — ex.: “pastel 13,50 ontem no cartão”.");
      return;
    }
    const f = interpretarFrase(texto, {
      hoje: dataDeHojeSP(),
      contas: contas.map((c) => ({ id: c.id, name: c.name, type: c.type ?? null })),
      categorias,
    });
    setPrevia(f);
    setForm({
      tipo: f.tipo,
      valor: f.valorCents != null ? (f.valorCents / 100).toFixed(2).replace(".", ",") : "",
      descricao: f.descricao,
      data: f.data,
      accountId: f.accountId ?? "",
      toAccountId: f.toAccountId ?? "",
      categoryId: f.categoryId ?? "",
      parcelas: f.parcelas,
      modoParcelas: f.modoParcelas,
      diaVencimento: f.diaVencimento != null ? String(f.diaVencimento) : "",
      // Fixa pela frase cai na Casa por padrao (D-F6d), visivel no
      // cartao para trocar antes de salvar.
      entityId: divisaoPadraoFixa(entidades)?.id ?? "",
    });
    setDividir(f.participantes.length > 0);
    setParticipantes(
      f.participantes.map((p) => ({
        nome: p.nome,
        valor: p.valorCents != null ? (p.valorCents / 100).toFixed(2).replace(".", ",") : "",
        userId: null,
      }))
    );
  }

  function alternarVoz() {
    if (ouvindo) {
      reconhecimentoRef.current?.stop();
      setOuvindo(false);
      return;
    }
    const rec = criarReconhecimento();
    if (!rec) return;
    reconhecimentoRef.current = rec;
    rec.onresult = (e: any) => {
      let texto = "";
      for (const resultado of e.results) texto += resultado[0].transcript;
      setFrase(texto);
    };
    rec.onerror = () => {
      setOuvindo(false);
      setErro("Não consegui ouvir agora. Você pode digitar a frase — funciona igual.");
    };
    rec.onend = () => setOuvindo(false);
    try {
      rec.start();
      setOuvindo(true);
    } catch {
      setErro("O microfone não abriu. Você pode digitar a frase — funciona igual.");
    }
  }

  const valor = lerValorBR(form.valor);
  const totalCents = Math.round(Math.abs(valor ?? 0) * 100);
  const parcelasPrevia = previa
    ? previaParcelasFrase({ ...previa, valorCents: totalCents || null, parcelas: form.parcelas, modoParcelas: form.modoParcelas })
    : [];

  const resumoEntendi = useMemo(() => {
    if (!previa) return "";
    const partes: string[] = [ROTULO_TIPO[form.tipo]];
    if (totalCents > 0) partes.push(`de ${formatarDinheiro(totalCents / 100, "neutro")}`);
    if (form.descricao) partes.push(`“${form.descricao}”`);
    partes.push(`em ${formatDateBR(form.data)}`);
    const conta = contas.find((c) => c.id === form.accountId);
    if (conta) partes.push(form.tipo === "transferencia" ? `saindo de ${conta.name}` : `em ${conta.name}`);
    if (form.tipo === "transferencia") {
      const destino = contas.find((c) => c.id === form.toAccountId);
      if (destino) partes.push(`para ${destino.name}`);
    }
    if (form.tipo === "conta_fixa") {
      const divisao = entidades.find((e) => e.id === form.entityId);
      if (divisao) partes.push(`na divisão ${divisao.name}`);
    }
    if (form.parcelas > 1) partes.push(`em ${form.parcelas}x`);
    if (dividir && participantes.some((p) => p.nome.trim())) {
      partes.push(`dividido com ${participantes.filter((p) => p.nome.trim()).map((p) => p.nome.trim()).join(", ")}`);
    }
    return partes.join(" · ");
  }, [previa, form, totalCents, contas, entidades, dividir, participantes]);

  async function confirmar() {
    if (salvando) return;
    setErro("");
    if (valor == null || valor <= 0) {
      setErro("Confira o valor: precisa ser maior que zero.");
      return;
    }
    if (!form.descricao.trim()) {
      setErro("Dê um nome ao lançamento (ex.: Mercado).");
      return;
    }
    setSalvando(true);
    try {
      if (form.tipo === "transferencia") {
        if (!form.accountId || !form.toAccountId || form.accountId === form.toAccountId) {
          setErro("Escolha a conta de origem e a de destino (diferentes).");
          return;
        }
        await postJson("/api/transferencias", {
          fromAccountId: form.accountId,
          toAccountId: form.toAccountId,
          amount: valor,
          description: form.descricao.trim(),
          date: form.data,
        });
        aoSalvar("Transferência registrada. ✓");
      } else if (form.tipo === "conta_fixa") {
        const dia = Number(form.diaVencimento);
        if (!form.entityId) {
          setErro("Escolha de quem é a conta fixa (Casa, Pessoal ou PJ).");
          return;
        }
        if (!Number.isInteger(dia) || dia < 1 || dia > 31) {
          setErro("Informe o dia do vencimento (1 a 31).");
          return;
        }
        await postJson("/api/contas-a-pagar", {
          entityId: form.entityId,
          name: form.descricao.trim(),
          amount: valor,
          dueDay: dia,
          recurring: true,
        });
        aoSalvar("Recorrência criada. Ela fica em Contas a pagar e entra nos vencimentos todo mês. ✓");
      } else {
        if (!form.accountId) {
          setErro("Escolha a conta do lançamento.");
          return;
        }
        await postJson("/api/transacoes", {
          accountId: form.accountId,
          categoryId: form.categoryId || null,
          description: form.descricao.trim(),
          amount: form.tipo === "gasto" ? -Math.abs(valor) : Math.abs(valor),
          date: form.data,
          installments: form.tipo === "gasto" && form.parcelas > 1 ? form.parcelas : undefined,
          installmentMode: form.tipo === "gasto" && form.parcelas > 1 ? form.modoParcelas : undefined,
          divisao: payloadDivisao(dividir, participantes),
        });
        const payloadDiv = form.tipo === "gasto" ? payloadDivisao(dividir, participantes) : null;
        if (payloadDiv) {
          try {
            const { partes } = dividirValorCents(totalCents, payloadDiv.participantes.map((x) => ({ nome: x.nome, valorCents: x.valor == null ? null : Math.round(x.valor * 100) })));
            setCobranca({ descricao: form.descricao.trim(), data: form.data, totalCents, parcelas: form.parcelas, partes });
          } catch { aoSalvar("Gasto lançado. ✓"); }
        } else {
          aoSalvar(form.tipo === "gasto" ? "Gasto lançado. ✓" : "Receita lançada. ✓");
        }
      }
      setFrase("");
      setPrevia(null);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  const categoriasDoTipo = [...categorias, ...categoriasCriadas.filter((c) => !categorias.some((x) => x.id === c.id))].filter((c) =>
    form.tipo === "receita" ? c.isIncome : !c.isIncome
  );

  return (
    <section className="card space-y-4 p-6" aria-label="Lançar por frase ou voz">
      <div>
        <h2 className="font-serif text-xl text-ink">Lançar falando ou escrevendo</h2>
        <p className="mt-1 text-sm text-sage">
          Conte do seu jeito — ex.: “pastel 13,50 ontem no cartão dividido com Ana”.
          O app entende e mostra tudo para você conferir antes de salvar.
        </p>
      </div>

      <ErroBanner mensagem={erro} />

      <div className="space-y-2">
        <label htmlFor="frase-rapida" className="eyebrow">Sua frase</label>
        <div className="flex gap-2">
          <input
            id="frase-rapida"
            value={frase}
            onChange={(e) => setFrase(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                interpretar(frase);
              }
            }}
            placeholder="Ex.: mercado 200 hoje no PagBank"
            className="input flex-1"
          />
          {vozDisponivel && (
            <button
              type="button"
              onClick={alternarVoz}
              aria-pressed={ouvindo}
              className={`shrink-0 rounded-xl px-4 py-2 text-sm font-semibold ${
                ouvindo ? "bg-clay text-cream" : "bg-pine/[0.06] text-ink hover:bg-pine/10"
              }`}
            >
              {ouvindo ? "Ouvindo… toque para parar" : "🎙 Falar"}
            </button>
          )}
        </div>
        {!vozDisponivel && (
          <p className="text-xs text-sage">
            Este navegador não ouve voz aqui — digite a frase, funciona igual.
          </p>
        )}
        <button type="button" onClick={() => interpretar(frase)} className="btn-primary w-full py-2.5">
          Entender a frase
        </button>
      </div>

      {previa && (
        <div className="space-y-4 rounded-xl border border-honey/40 bg-honey/[0.06] p-4">
          <p className="text-sm text-ink">
            <strong>Entendi ✓</strong> {resumoEntendi}. Confira e ajuste o que precisar:
          </p>
          {previa.faltando.length > 0 && (
            <p className="rounded-lg bg-cream px-3 py-2 text-sm text-ink">
              Faltou na frase: <strong>{previa.faltando.join(", ")}</strong> — complete abaixo.
            </p>
          )}
          {previa.avisos.map((a) => (
            <p key={a} className="text-xs text-sage">{a}</p>
          ))}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="cap-tipo" className="eyebrow">Tipo</label>
              <select
                id="cap-tipo"
                value={form.tipo}
                onChange={(e) => setForm({ ...form, tipo: e.target.value as TipoCaptura })}
                className="input"
              >
                <option value="gasto">Gasto</option>
                <option value="receita">Receita</option>
                <option value="transferencia">Transferência</option>
                <option value="conta_fixa">Conta fixa</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="cap-valor" className="eyebrow">Valor</label>
              <CampoMoeda
                ajudaCentavos
                id="cap-valor"
                valor={form.valor}
                aoMudar={(v) => setForm({ ...form, valor: v })}
                className="input"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="cap-descricao" className="eyebrow">Descrição</label>
              <input
                id="cap-descricao"
                value={form.descricao}
                onChange={(e) => setForm({ ...form, descricao: e.target.value })}
                className="input"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="cap-data" className="eyebrow">Data</label>
              <input
                id="cap-data"
                type="date"
                value={form.data}
                onChange={(e) => setForm({ ...form, data: e.target.value })}
                className="input"
              />
            </div>
            {form.tipo !== "conta_fixa" && (
              <div className="space-y-1.5">
                <label htmlFor="cap-conta" className="eyebrow">
                  {form.tipo === "transferencia" ? "Sai de" : "Conta"}
                </label>
                <select
                  id="cap-conta"
                  value={form.accountId}
                  onChange={(e) => setForm({ ...form, accountId: e.target.value })}
                  className="input"
                >
                  <option value="" disabled>Escolher conta</option>
                  <OpcoesContasAgrupadas contas={contas} />
                </select>
              </div>
            )}
            {form.tipo === "transferencia" && (
              <div className="space-y-1.5">
                <label htmlFor="cap-destino" className="eyebrow">Vai para</label>
                <select
                  id="cap-destino"
                  value={form.toAccountId}
                  onChange={(e) => setForm({ ...form, toAccountId: e.target.value })}
                  className="input"
                >
                  <option value="" disabled>Conta de destino</option>
                  <OpcoesContasAgrupadas contas={contas} />
                </select>
              </div>
            )}
            {form.tipo === "transferencia" && (
              <div className="sm:col-span-2">
                <PreviaSaldosTransferencia
                  origem={contas.find((c) => c.id === form.accountId)}
                  destino={contas.find((c) => c.id === form.toAccountId)}
                  valor={lerValorBR(form.valor) ?? 0}
                />
              </div>
            )}
            {form.tipo === "conta_fixa" && entidades.length === 0 && (
              <div className="space-y-2 rounded-lg bg-cream px-3 py-3 sm:col-span-2">
                <p className="text-sm text-ink">
                  Sua casa ainda não tem divisões. Crie <strong>Casa</strong> e{" "}
                  <strong>Pessoal</strong> agora e a conta fixa entra na Casa — dá para
                  trocar depois.
                </p>
                <button
                  type="button"
                  onClick={criarDivisoesNaHora}
                  disabled={criandoDivisoes}
                  className="btn-primary text-sm disabled:opacity-50"
                >
                  {criandoDivisoes ? "Criando..." : "Criar Casa e Pessoal"}
                </button>
              </div>
            )}
            {form.tipo === "conta_fixa" && entidades.length > 0 && (
              <>
                <div className="space-y-1.5">
                  <label htmlFor="cap-entidade" className="eyebrow">De quem é</label>
                  <select
                    id="cap-entidade"
                    value={form.entityId}
                    onChange={(e) => setForm({ ...form, entityId: e.target.value })}
                    className="input"
                  >
                    <option value="" disabled>Escolher divisão</option>
                    {entidades.map((e) => (
                      <option key={e.id} value={e.id}>{e.name}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="cap-dia" className="eyebrow">Vence todo mês no dia</label>
                  <input
                    id="cap-dia"
                    type="number"
                    min={1}
                    max={31}
                    value={form.diaVencimento}
                    onChange={(e) => setForm({ ...form, diaVencimento: e.target.value })}
                    className="input"
                  />
                </div>
              </>
            )}
            {(form.tipo === "gasto" || form.tipo === "receita") && (
              <div className="space-y-1.5">
                <label htmlFor="cap-categoria" className="eyebrow">Categoria</label>
                <select
                  id="cap-categoria"
                  value={form.categoryId}
                  onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                  className="input"
                >
                  <option value="">Sem categoria</option>
                  {categoriasDoTipo.map((c) => (
                    <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
                  ))}
                </select>
                <NovaCategoriaRapida
                  isIncome={form.tipo === "receita"}
                  aoCriar={(c) => {
                    setCategoriasCriadas((cs) => (cs.some((x) => x.id === c.id) ? cs : [...cs, c]));
                    setForm((f) => ({ ...f, categoryId: c.id }));
                  }}
                />
              </div>
            )}
            {form.tipo === "gasto" && (
              <div className="space-y-1.5">
                <label htmlFor="cap-parcelas" className="eyebrow">Parcelas</label>
                <div className="flex gap-2">
                  <select
                    id="cap-parcelas"
                    value={form.parcelas}
                    onChange={(e) => setForm({ ...form, parcelas: Number(e.target.value) })}
                    className="input"
                  >
                    <option value={1}>À vista</option>
                    {[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 18, 24, 36, 48].map((n) => (
                      <option key={n} value={n}>{n}x</option>
                    ))}
                  </select>
                  {form.parcelas > 1 && (
                    <select
                      aria-label="O valor é o total ou o de cada parcela"
                      value={form.modoParcelas}
                      onChange={(e) => setForm({ ...form, modoParcelas: e.target.value as "split" | "fixed" })}
                      className="input"
                    >
                      <option value="split">Valor é o total</option>
                      <option value="fixed">Valor de cada parcela</option>
                    </select>
                  )}
                </div>
                {form.parcelas > 1 && parcelasPrevia.length > 0 && (
                  <p className="text-xs text-sage">
                    {form.parcelas}x de <Money valor={parcelasPrevia[0] / 100} fluxo="neutro" semCor />
                    {parcelasPrevia[parcelasPrevia.length - 1] !== parcelasPrevia[0] &&
                      ` (última de ${formatarDinheiro(parcelasPrevia[parcelasPrevia.length - 1] / 100, "neutro")})`}
                  </p>
                )}
              </div>
            )}
          </div>

          {(form.tipo === "gasto" || form.tipo === "receita") && (
            <DivisaoForm
              totalCents={totalCents}
              parcelasCents={form.parcelas > 1 ? parcelasPrevia : null}
              ativo={dividir}
              setAtivo={setDividir}
              participantes={participantes}
              setParticipantes={setParticipantes}
            />
          )}

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={confirmar} disabled={salvando} className="btn-accent flex-1 py-3 disabled:opacity-60">
              {salvando ? "Salvando..." : "Confirmar e lançar"}
            </button>
            <button
              type="button"
              onClick={() => setPrevia(null)}
              className="btn-ghost px-4 py-3"
            >
              Descartar
            </button>
          </div>
          <p className="text-xs text-sage">
            Nada foi salvo ainda — o lançamento só entra quando você confirma.
          </p>
        </div>
      )}
      {cobranca && (
        <PopupCobrancaDivisao
          cobranca={cobranca}
          aoFechar={() => { setCobranca(null); aoSalvar("Gasto lançado. ✓"); }}
        />
      )}
    </section>
  );
}
