"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import NavBar from "@/components/NavBar";
import ErroBanner from "@/components/ErroBanner";
import { getJson, postJson, mensagemDeErro } from "@/lib/http";
import { parseCSV, parseAmount, parseDateBR } from "@/lib/csv";
import { parseOfx, pareceOfx, type LinhaOfx } from "@/lib/ofx";
import Money from "@/components/Money";
import ImportarModelo from "./ImportarModelo";
import { SkeletonSelect } from "@/components/Skeleton";
import { estadoLista } from "@/lib/carregamento";

type Account = { id: string; name: string; entity?: { name: string } | null };

const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const NADA = "-1"; // "sem coluna" nos selects de mapeamento

export default function ImportarPage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  // F5a: o aviso "voce ainda nao tem contas" so aparece se a resposta
  // confirmar zero contas - antes disso o seletor e um esqueleto.
  const [carregandoContas, setCarregandoContas] = useState(true);
  const [accountId, setAccountId] = useState("");
  const [erro, setErro] = useState("");

  const [filename, setFilename] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<string[][]>([]);
  const [formato, setFormato] = useState<"csv" | "ofx">("csv");
  const [linhasOfx, setLinhasOfx] = useState<LinhaOfx[]>([]);
  // Duplicados segundo o servidor (mesmo FITID/fingerprint já na conta).
  const [duplicadosServidor, setDuplicadosServidor] = useState<boolean[]>([]);

  // Indices das colunas mapeadas (string para caber no <select>).
  const [map, setMap] = useState({ date: NADA, description: NADA, amount: NADA, category: NADA });
  const [positivoEhGasto, setPositivoEhGasto] = useState(false);

  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<{ created: number; skipped: number } | null>(null);

  useEffect(() => {
    getJson<Account[]>("/api/contas")
      .then(setAccounts)
      .catch((e) => setErro(mensagemDeErro(e)))
      .finally(() => setCarregandoContas(false));
  }, []);

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setResultado(null);
    setErro("");
    setFilename(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const texto = String(reader.result ?? "");
      setDuplicadosServidor([]);
      // OFX: o formato do banco já vem estruturado (com FITID contra
      // duplicados); não precisa mapear colunas.
      if (pareceOfx(texto) || file.name.toLowerCase().endsWith(".ofx")) {
        const linhas = parseOfx(texto);
        if (linhas.length === 0) {
          setErro("Não achei lançamentos nesse arquivo OFX. Confira se ele é o extrato exportado pelo banco.");
          setLinhasOfx([]);
          return;
        }
        setFormato("ofx");
        setLinhasOfx(linhas);
        setHeaders([]);
        setRows([]);
        return;
      }
      setFormato("csv");
      setLinhasOfx([]);
      const grid = parseCSV(texto);
      if (grid.length < 2) {
        setErro("A planilha precisa ter um cabecalho e ao menos uma linha.");
        setHeaders([]);
        setRows([]);
        return;
      }
      const [head, ...body] = grid;
      setHeaders(head);
      setRows(body);
      // Palpite de mapeamento pelos nomes das colunas.
      const guess = (alvos: string[]) =>
        String(head.findIndex((h) => alvos.some((a) => h.toLowerCase().includes(a))));
      setMap({
        date: guess(["data", "date"]),
        description: guess(["desc", "hist", "lanc", "memo"]),
        amount: guess(["valor", "amount", "montante"]),
        category: guess(["categ", "category"]),
      });
    };
    reader.readAsText(file, "utf-8");
  }

  // Linhas convertidas + validadas para preview e envio (CSV ou OFX).
  const parsed = useMemo(() => {
    if (formato === "ofx") {
      return linhasOfx.map((l) => ({
        date: l.date,
        description: l.description,
        amount: l.amount,
        categoryName: null as string | null,
        fitid: l.fitid,
        valido: true,
      }));
    }
    const di = Number(map.date);
    const desci = Number(map.description);
    const ai = Number(map.amount);
    const ci = Number(map.category);
    if (di < 0 || desci < 0 || ai < 0) return [];
    return rows.map((r) => {
      const date = parseDateBR(r[di] ?? "");
      let amount = parseAmount(r[ai] ?? "");
      if (amount !== null && positivoEhGasto) amount = -amount;
      const description = (r[desci] ?? "").trim();
      const categoryName = ci >= 0 ? (r[ci] ?? "").trim() || null : null;
      const valido = !!date && amount !== null && amount !== 0 && description.length > 0;
      return { date, description, amount, categoryName, fitid: null as string | null, valido };
    });
  }, [formato, linhasOfx, rows, map, positivoEhGasto]);

  // Duplicado = repetido dentro do próprio arquivo OU já importado antes
  // (o servidor confirma pelo FITID/fingerprint na prévia).
  const marcados = useMemo(() => {
    const vistos = new Set<string>();
    return parsed.map((p, i) => {
      const chave = p.fitid ?? `${p.date}|${p.amount}|${p.description.toLowerCase()}`;
      const repetidoNoArquivo = vistos.has(chave);
      vistos.add(chave);
      const jaImportado = Boolean(duplicadosServidor[i]);
      return { ...p, duplicado: repetidoNoArquivo || jaImportado, jaImportado, repetidoNoArquivo };
    });
  }, [parsed, duplicadosServidor]);

  const validos = marcados.filter((p) => p.valido && !p.duplicado);
  const duplicados = marcados.filter((p) => p.valido && p.duplicado).length;
  const invalidos = marcados.length - marcados.filter((p) => p.valido).length;
  const podeImportar = accountId && validos.length > 0;

  // Pergunta ao servidor o que já existe na conta (nada é gravado).
  useEffect(() => {
    if (!accountId || parsed.length === 0) {
      setDuplicadosServidor([]);
      return;
    }
    const linhas = parsed.filter((p) => p.valido);
    if (linhas.length === 0) return;
    let cancelado = false;
    postJson<{ duplicados: boolean[] }>("/api/transacoes/importar/preview", {
      accountId,
      format: formato,
      rows: parsed.map((p) => ({
        date: p.date ?? "1970-01-01",
        description: p.description || "-",
        amount: p.amount ?? 1,
        fitid: p.fitid,
      })),
    })
      .then((r) => {
        if (!cancelado) setDuplicadosServidor(r.duplicados ?? []);
      })
      .catch(() => {
        if (!cancelado) setDuplicadosServidor([]);
      });
    return () => {
      cancelado = true;
    };
  }, [accountId, parsed, formato]);

  async function importar() {
    setEnviando(true);
    setErro("");
    try {
      const res = await postJson<{ created: number; skipped: number }>("/api/transacoes/importar", {
        accountId,
        filename,
        format: formato,
        rows: validos.map((v) => ({
          date: v.date,
          description: v.description,
          amount: v.amount,
          categoryName: v.categoryName,
          fitid: v.fitid,
        })),
      });
      setResultado({ created: res.created, skipped: res.skipped + duplicados });
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setEnviando(false);
    }
  }

  const colOptions = (
    <>
      <option value={NADA}>—</option>
      {headers.map((h, i) => (
        <option key={i} value={i}>
          {h || `Coluna ${i + 1}`}
        </option>
      ))}
    </>
  );

  return (
    <div>
      <NavBar />
      <main className="mx-auto max-w-4xl space-y-8 px-4 py-8">
        <div>
          <p className="eyebrow text-honey-deep">Migrar histórico</p>
          <h1 className="mt-1 font-serif text-3xl text-ink">Importar extrato</h1>
          <p className="mt-1 text-sm text-sage">
            Traga seus gastos do extrato do banco: <strong>OFX</strong> (recomendado —
            o app reconhece o que já foi importado e não duplica) ou planilha em CSV.
            O arquivo fica no seu navegador; só os lançamentos escolhidos são enviados.
          </p>
        </div>

        <ImportarModelo />

        <ErroBanner mensagem={erro} />

        {resultado ? (
          <div className="card space-y-4 p-8 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-pine/8 text-2xl">✓</div>
            <h2 className="font-serif text-2xl text-ink">Importação concluída</h2>
            <p className="text-sm text-sage">
              <strong className="text-ink">{resultado.created}</strong> lançamento(s) importado(s)
              {resultado.skipped > 0 && (
                <> · <strong className="text-ink">{resultado.skipped}</strong> ignorado(s) (ja existiam ou repetidos)</>
              )}
              .
            </p>
            <div className="flex justify-center gap-3">
              <Link href="/extrato" className="btn-primary">Ver o extrato</Link>
              <button
                onClick={() => {
                  setResultado(null);
                  setHeaders([]);
                  setRows([]);
                  setLinhasOfx([]);
                  setDuplicadosServidor([]);
                  setFilename("");
                }}
                className="btn-ghost"
              >
                Importar outra
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Passo 1 — conta + arquivo */}
            <section className="card space-y-4 p-6">
              <div className="space-y-1.5">
                <label htmlFor="conta" className="eyebrow">Importar para a conta</label>
                {carregandoContas ? (
                  <SkeletonSelect nome="importar-conta" />
                ) : (
                <select id="conta" value={accountId} onChange={(e) => setAccountId(e.target.value)} className="input">
                  <option value="" disabled>Escolher conta</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}{a.entity ? ` (${a.entity.name})` : ""}
                    </option>
                  ))}
                </select>
                )}
                {estadoLista(carregandoContas, accounts.length) === "vazio" && (
                  <p className="text-xs text-sage">
                    Você ainda não tem contas. Crie uma em{" "}
                    <Link href="/contas" className="link-honey">Contas</Link> primeiro.
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="arquivo" className="eyebrow">Arquivo OFX ou CSV</label>
                <input
                  id="arquivo"
                  type="file"
                  accept=".ofx,.csv,text/csv,application/x-ofx"
                  onChange={handleFile}
                  className="block w-full text-sm text-ink file:mr-3 file:rounded-lg file:border-0 file:bg-pine file:px-4 file:py-2 file:text-sm file:font-semibold file:text-cream hover:file:bg-pine-700"
                />
                {filename && (
                  <p className="text-xs text-sage">
                    {filename} · {formato === "ofx" ? `${linhasOfx.length} lançamento(s) no OFX` : `${rows.length} linha(s)`}
                  </p>
                )}
              </div>
            </section>

            {/* Passo 2 — mapear colunas */}
            {headers.length > 0 && (
              <section className="card space-y-4 p-6">
                <h2 className="eyebrow">Mapear colunas</h2>
                <div className="grid gap-4 sm:grid-cols-2">
                  {[
                    { key: "date", label: "Data" },
                    { key: "description", label: "Descrição" },
                    { key: "amount", label: "Valor" },
                    { key: "category", label: "Categoria (opcional)" },
                  ].map((f) => (
                    <div key={f.key} className="space-y-1.5">
                      <label className="eyebrow">{f.label}</label>
                      <select
                        value={(map as any)[f.key]}
                        onChange={(e) => setMap({ ...map, [f.key]: e.target.value })}
                        className="input"
                      >
                        {colOptions}
                      </select>
                    </div>
                  ))}
                </div>
                <label className="flex items-center gap-2 text-sm text-ink/80">
                  <input
                    type="checkbox"
                    checked={positivoEhGasto}
                    onChange={(e) => setPositivoEhGasto(e.target.checked)}
                    className="h-4 w-4 rounded border-pine/20"
                  />
                  Nesta planilha, valores <strong>positivos</strong> sao gastos (inverter o sinal)
                </label>
              </section>
            )}

            {/* Passo 3 — preview */}
            {marcados.length > 0 && (
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="eyebrow">Previa</h2>
                  <p className="text-xs text-sage">
                    {validos.length} novo(s) para importar
                    {duplicados > 0 && ` · ${duplicados} duplicado(s) (não entram de novo)`}
                    {invalidos > 0 && ` · ${invalidos} com problema (serão ignorados)`}
                  </p>
                </div>
                <div className="card overflow-x-auto">
                  <table className="w-full min-w-[560px] text-sm">
                    <thead className="bg-pine/[0.04] text-left text-sage">
                      <tr>
                        <th className="px-4 py-2 font-medium">Data</th>
                        <th className="px-4 py-2 font-medium">Descrição</th>
                        <th className="px-4 py-2 font-medium">Categoria</th>
                        <th className="px-4 py-2 text-right font-medium">Valor</th>
                      </tr>
                    </thead>
                    <tbody>
                      {marcados.slice(0, 12).map((p, i) => (
                        <tr key={i} className={`border-t border-pine/8 ${p.valido && !p.duplicado ? "" : "bg-clay/[0.04]"}`}>
                          <td className="px-4 py-2 text-sage">
                            {p.date ?? <span className="text-clay">data inválida</span>}
                          </td>
                          <td className="px-4 py-2 text-ink">
                            {p.description || <span className="text-clay">vazia</span>}
                            {p.duplicado && (
                              <span className="ml-2 rounded-full bg-clay/10 px-2 py-0.5 text-xs font-medium text-clay">
                                {p.jaImportado ? "já importado" : "repetido no arquivo"}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2 text-sage">{p.categoryName ?? "-"}</td>
                          <td className={`px-4 py-2 text-right font-semibold tnum ${
                            p.amount == null ? "text-clay" : p.amount < 0 ? "text-clay" : "text-pine-600"
                          }`}>
                            {p.amount == null ? "inválido" : <Money valor={p.amount} fluxo="auto" />}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {marcados.length > 12 && (
                    <p className="px-4 py-2 text-xs text-sage">+ {marcados.length - 12} linha(s) não mostradas.</p>
                  )}
                </div>

                <button onClick={importar} disabled={!podeImportar || enviando} className="btn-accent w-full py-3">
                  {enviando
                    ? "Importando..."
                    : accountId
                    ? validos.length > 0
                      ? `Importar ${validos.length} lançamento(s) novo(s)`
                      : "Nada novo para importar (tudo duplicado)"
                    : "Escolha a conta acima"}
                </button>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
