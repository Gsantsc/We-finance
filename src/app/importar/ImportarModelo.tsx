"use client";

// Importação com o modelo base (2.2.0 Fatia 1): baixa o modelo
// (CSV/XLSX), lê o arquivo preenchido no navegador, mostra a prévia
// com sinal/tipo por linha, sugere pares de transferência e o vínculo
// de pagamento de fatura — e só grava depois da confirmação.

import { useMemo, useState } from "react";
import Link from "next/link";
import { postJson, mensagemDeErro } from "@/lib/http";
import { gerarModeloCSV, gerarModeloXLSX, lerCSVParaMatriz, lerXLSXParaMatriz, LIMITE_LINHAS_IMPORTACAO } from "@/lib/modeloImportacao";
import { parseModeloMatriz, valorComSinalDoTipo, type LinhaModelo, type TipoImportacao } from "@/lib/importacao";
import Money from "@/components/Money";

interface LinhaPrevia {
  indice: number;
  date: string;
  description: string;
  amount: number;
  tipo: TipoImportacao;
  contaId: string | null;
  contaNome: string | null;
  contaDestinoId: string | null;
  contaDestinoNome: string | null;
  pago: boolean;
  parcela: { atual: number; total: number } | null;
  duplicado: boolean;
  faturaSugerida: { mesFatura: string; restanteCents: number } | null;
  erro: string | null;
}

interface ParSugerido {
  tipo: "transferencia" | "pagamento_fatura";
  saidaIndice: number;
  entradaIndice: number | null;
  existenteId: string | null;
  diasDiferenca: number;
  motivo: string;
}

interface Previa {
  linhas: LinhaPrevia[];
  pares: ParSugerido[];
}

const ROTULO_TIPO: Record<TipoImportacao, string> = {
  receita: "Receita",
  despesa: "Despesa",
  transferencia: "Transferência",
  pagamento_fatura: "Pagamento de fatura",
};

function baixar(nome: string, conteudo: BlobPart, tipo: string) {
  const blob = new Blob([conteudo], { type: tipo });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  a.click();
  URL.revokeObjectURL(url);
}

export default function ImportarModelo() {
  const [erro, setErro] = useState("");
  const [filename, setFilename] = useState("");
  const [formato, setFormato] = useState<"csv" | "xlsx">("csv");
  const [linhasArquivo, setLinhasArquivo] = useState<LinhaModelo[]>([]);
  const [errosLeitura, setErrosLeitura] = useState<{ indice: number; motivo: string }[]>([]);
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [carregandoPrevia, setCarregandoPrevia] = useState(false);
  // Ajustes da pessoa na prévia: tipo trocado por linha e pares aceitos.
  const [tiposAjustados, setTiposAjustados] = useState<Record<number, TipoImportacao>>({});
  const [paresAceitos, setParesAceitos] = useState<Set<number>>(new Set());
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<{ created: number; skipped: number; transferencias: number; pagamentosFatura: number; pendentes: number } | null>(null);

  async function carregarPrevia(linhas: LinhaModelo[], fmt: "csv" | "xlsx") {
    setCarregandoPrevia(true);
    setErro("");
    try {
      const p = await postJson<Previa>("/api/transacoes/importar/preview", {
        format: fmt,
        rows: linhas.map((l) => ({
          date: l.date,
          description: l.description,
          amount: l.amount,
          tipo: l.tipoVeioDoArquivo ? l.tipo : undefined,
          categoryName: l.categoryName,
          contaNome: l.contaNome,
          contaDestinoNome: l.contaDestinoNome,
          pago: l.pago,
          parcela: l.parcela,
          divisaoNome: l.divisaoNome,
        })),
      });
      setPrevia(p);
      setTiposAjustados({});
      setParesAceitos(new Set(p.pares.map((_, i) => i))); // aceitos por padrão; a pessoa desmarca se não for
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setCarregandoPrevia(false);
    }
  }

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setResultado(null);
    setErro("");
    setPrevia(null);
    setFilename(file.name);
    const ehXlsx = file.name.toLowerCase().endsWith(".xlsx");
    const fmt = ehXlsx ? "xlsx" : "csv";
    setFormato(fmt);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const matriz = ehXlsx
          ? lerXLSXParaMatriz(reader.result as ArrayBuffer)
          : lerCSVParaMatriz(String(reader.result ?? ""));
        const { linhas, erros } = parseModeloMatriz(matriz);
        if (linhas.length > LIMITE_LINHAS_IMPORTACAO) {
          setErro(`O arquivo tem ${linhas.length.toLocaleString("pt-BR")} linhas e o limite é ${LIMITE_LINHAS_IMPORTACAO.toLocaleString("pt-BR")} por importação. Divida por mês ou por conta.`);
          setLinhasArquivo([]);
          setErrosLeitura(erros);
          return;
        }
        if (linhas.length === 0) {
          setErro(erros[0]?.motivo ?? "Não achei lançamentos nesse arquivo. Baixe o modelo e preencha as colunas dele.");
          setLinhasArquivo([]);
          setErrosLeitura(erros);
          return;
        }
        setLinhasArquivo(linhas);
        setErrosLeitura(erros);
        void carregarPrevia(linhas, fmt);
      } catch {
        setErro("Não consegui ler esse arquivo. Confira se ele é o modelo preenchido (CSV ou XLSX).");
      }
    };
    if (ehXlsx) reader.readAsArrayBuffer(file);
    else reader.readAsText(file, "utf-8");
  }

  // Linhas finais para envio: aplica ajustes de tipo e os pares aceitos
  // (par aceito vira uma transferência só; a linha de entrada some).
  const envio = useMemo(() => {
    if (!previa) return [];
    const porIndice = new Map(previa.linhas.map((l) => [l.indice, l]));
    const removidas = new Set<number>();
    const convertidas = new Map<number, { destinoNome: string }>();
    previa.pares.forEach((par, i) => {
      if (!paresAceitos.has(i)) return;
      const entrada = par.entradaIndice !== null ? porIndice.get(par.entradaIndice) : null;
      if (entrada?.contaNome) {
        convertidas.set(par.saidaIndice, { destinoNome: entrada.contaNome });
        removidas.add(par.entradaIndice!);
      }
    });
    return linhasArquivo
      .filter((l) => !removidas.has(l.indice))
      .map((l) => {
        const p = porIndice.get(l.indice);
        const conversao = convertidas.get(l.indice);
        const tipoFinal: TipoImportacao = conversao
          ? "transferencia"
          : tiposAjustados[l.indice] ?? p?.tipo ?? l.tipo;
        return {
          date: l.date,
          description: l.description,
          amount: l.amount,
          tipo: tipoFinal,
          categoryName: l.categoryName,
          contaNome: p?.contaNome ?? l.contaNome,
          contaDestinoNome: conversao ? conversao.destinoNome : p?.contaDestinoNome ?? l.contaDestinoNome,
          faturaMonth: tipoFinal === "pagamento_fatura" ? p?.faturaSugerida?.mesFatura ?? null : null,
          pago: l.pago,
          parcela: l.parcela,
          divisaoNome: l.divisaoNome,
          _erro: p?.erro ?? null,
          _duplicado: p?.duplicado ?? false,
        };
      })
      .filter((l) => !l._erro && !l._duplicado);
  }, [previa, linhasArquivo, paresAceitos, tiposAjustados]);

  async function importar() {
    setEnviando(true);
    setErro("");
    try {
      const res = await postJson<{ created: number; skipped: number; transferencias: number; pagamentosFatura: number; pendentes: number }>(
        "/api/transacoes/importar",
        {
          filename,
          format: formato,
          rows: envio.map(({ _erro, _duplicado, ...r }) => r),
        }
      );
      setResultado(res);
      setPrevia(null);
      setLinhasArquivo([]);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setEnviando(false);
    }
  }

  const resumo = useMemo(() => {
    if (!previa) return null;
    const comErro = previa.linhas.filter((l) => l.erro).length;
    const duplicadas = previa.linhas.filter((l) => l.duplicado).length;
    return { comErro, duplicadas, total: previa.linhas.length };
  }, [previa]);

  return (
    <section className="card space-y-4 p-6">
      <div>
        <h2 className="font-serif text-xl text-ink">Importar com o modelo base</h2>
        <p className="mt-1 text-sm text-sage">
          Baixe o modelo, preencha no Excel ou no Sheets (várias contas e cartões no mesmo
          arquivo) e envie aqui. O modelo entende <strong>transferência</strong> e{" "}
          <strong>pagamento de fatura</strong> — eles não somam no resultado do mês.
          Limite de {LIMITE_LINHAS_IMPORTACAO.toLocaleString("pt-BR")} linhas por arquivo.
        </p>
      </div>

      <div className="flex flex-wrap gap-3">
        <button
          onClick={() => baixar("modelo-importacao-wefinance.xlsx", gerarModeloXLSX() as unknown as BlobPart, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")}
          className="btn-primary"
        >
          Baixar modelo (Excel)
        </button>
        <button
          onClick={() => baixar("modelo-importacao-wefinance.csv", gerarModeloCSV(), "text/csv;charset=utf-8")}
          className="btn-ghost"
        >
          Baixar modelo (CSV)
        </button>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="arquivo-modelo" className="eyebrow">Arquivo do modelo preenchido</label>
        <input
          id="arquivo-modelo"
          type="file"
          accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={handleFile}
          className="block w-full text-sm text-ink file:mr-3 file:rounded-lg file:border-0 file:bg-pine file:px-4 file:py-2 file:text-sm file:font-semibold file:text-cream hover:file:bg-pine-700"
        />
        {filename && <p className="text-xs text-sage">{filename}</p>}
      </div>

      {erro && (
        <p className="rounded-lg bg-clay/[0.06] px-4 py-2 text-sm text-clay">{erro}</p>
      )}

      {resultado && (
        <div className="space-y-2 rounded-lg bg-pine/[0.05] px-4 py-3 text-sm text-ink">
          <p>
            <strong>{resultado.created}</strong> lançamento(s) importado(s)
            {resultado.transferencias > 0 && <> · <strong>{resultado.transferencias}</strong> transferência(s) (fora do resultado do mês)</>}
            {resultado.pagamentosFatura > 0 && <> · <strong>{resultado.pagamentosFatura}</strong> pagamento(s) de fatura</>}
            {resultado.pendentes > 0 && <> · <strong>{resultado.pendentes}</strong> pendente(s) (ainda não mexem no saldo)</>}
            {resultado.skipped > 0 && <> · <strong>{resultado.skipped}</strong> ignorado(s)</>}.
          </p>
          <Link href="/extrato" className="link-honey">Ver o extrato</Link>
        </div>
      )}

      {carregandoPrevia && <p className="text-sm text-sage">Conferindo o arquivo…</p>}

      {previa && resumo && (
        <div className="space-y-4">
          <p className="text-xs text-sage">
            {resumo.total} linha(s) lida(s)
            {resumo.duplicadas > 0 && ` · ${resumo.duplicadas} já importada(s) (não entram de novo)`}
            {resumo.comErro > 0 && ` · ${resumo.comErro} com problema (não entram — corrija e envie de novo)`}
            {errosLeitura.length > 0 && ` · ${errosLeitura.length} linha(s) ilegível(is)`}
          </p>

          {previa.pares.length > 0 && (
            <div className="space-y-2">
              <h3 className="eyebrow">Parece transferência — confira</h3>
              {previa.pares.map((par, i) => {
                const saida = previa.linhas.find((l) => l.indice === par.saidaIndice);
                const entrada = par.entradaIndice !== null ? previa.linhas.find((l) => l.indice === par.entradaIndice) : null;
                const aceito = paresAceitos.has(i);
                return (
                  <div key={i} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-honey/40 bg-honey/[0.06] px-4 py-3 text-sm">
                    <p className="text-ink">
                      <strong>{saida?.description}</strong> ({saida?.contaNome})
                      {entrada ? <> e <strong>{entrada.description}</strong> ({entrada.contaNome})</> : <> e uma receita já lançada</>}
                      {" — "}{par.motivo}. Como transferência, não entra no resultado do mês.
                    </p>
                    <div className="flex gap-2">
                      <button
                        onClick={() => setParesAceitos(new Set(paresAceitos).add(i))}
                        className={aceito ? "btn-primary" : "btn-ghost"}
                      >
                        É transferência
                      </button>
                      <button
                        onClick={() => { const s = new Set(paresAceitos); s.delete(i); setParesAceitos(s); }}
                        className={!aceito ? "btn-primary" : "btn-ghost"}
                      >
                        Manter separado
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-pine/[0.04] text-left text-sage">
                <tr>
                  <th className="px-3 py-2 font-medium">Data</th>
                  <th className="px-3 py-2 font-medium">Descrição</th>
                  <th className="px-3 py-2 font-medium">Conta</th>
                  <th className="px-3 py-2 font-medium">Tipo</th>
                  <th className="px-3 py-2 text-right font-medium">Valor</th>
                </tr>
              </thead>
              <tbody>
                {previa.linhas.slice(0, 30).map((l) => (
                  <tr key={l.indice} className={`border-t border-pine/8 ${l.erro || l.duplicado ? "bg-clay/[0.04]" : ""}`}>
                    <td className="px-3 py-2 text-sage">{l.date.split("-").reverse().join("/")}</td>
                    <td className="px-3 py-2 text-ink">
                      {l.description}
                      {l.parcela && <span className="ml-1 text-xs text-sage">parcela {l.parcela.atual}/{l.parcela.total}</span>}
                      {!l.pago && <span className="ml-1 rounded-full bg-honey/15 px-2 py-0.5 text-xs font-medium text-honey-deep">pendente</span>}
                      {l.duplicado && <span className="ml-1 rounded-full bg-clay/10 px-2 py-0.5 text-xs font-medium text-clay">já importado</span>}
                      {l.erro && <span className="ml-1 text-xs text-clay">{l.erro}</span>}
                      {l.tipo === "pagamento_fatura" && !l.erro && (
                        <span className="ml-1 text-xs text-sage">
                          {l.faturaSugerida
                            ? `→ fatura ${l.faturaSugerida.mesFatura.split("-").reverse().join("/")}`
                            : "→ aguardando fatura (não vira despesa)"}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-sage">
                      {l.contaNome ?? "—"}
                      {l.contaDestinoNome && <> → {l.contaDestinoNome}</>}
                    </td>
                    <td className="px-3 py-2">
                      <select
                        value={tiposAjustados[l.indice] ?? l.tipo}
                        onChange={(e) => setTiposAjustados({ ...tiposAjustados, [l.indice]: e.target.value as TipoImportacao })}
                        className="input py-1 text-xs"
                        aria-label={`Tipo de ${l.description}`}
                      >
                        {(Object.keys(ROTULO_TIPO) as TipoImportacao[]).map((t) => (
                          <option key={t} value={t}>{ROTULO_TIPO[t]}</option>
                        ))}
                      </select>
                    </td>
                    <td className={`px-3 py-2 text-right font-semibold tnum ${(tiposAjustados[l.indice] ?? l.tipo) === "receita" ? "text-pine-600" : "text-clay"}`}>
                      {/* Sinal pelo tipo: salario/receita positivo na previa. */}
                      <Money valor={valorComSinalDoTipo(tiposAjustados[l.indice] ?? l.tipo, l.amount)} fluxo="auto" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {previa.linhas.length > 30 && (
              <p className="px-3 py-2 text-xs text-sage">+ {previa.linhas.length - 30} linha(s) não mostradas.</p>
            )}
          </div>

          <button onClick={importar} disabled={enviando || envio.length === 0} className="btn-accent w-full py-3">
            {enviando ? "Importando…" : envio.length > 0 ? `Importar ${envio.length} lançamento(s)` : "Nada novo para importar"}
          </button>
        </div>
      )}
    </section>
  );
}
