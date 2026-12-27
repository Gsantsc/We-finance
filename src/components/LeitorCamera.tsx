"use client";

import { useEffect, useRef, useState } from "react";
import CampoMoeda from "./CampoMoeda";
import ErroBanner from "./ErroBanner";
import OpcoesContasAgrupadas from "./OpcoesContas";
import { postJson, mensagemDeErro } from "@/lib/http";
import { dataDeHojeSP, lerValorBR } from "@/lib/rules";
import { lerBoleto, lerCarne, type BoletoLido, type ParcelaCarne } from "@/lib/boleto";
import { lerNfce, descricaoNfce, extrairValorDaPaginaSefaz, type NfceLida } from "@/lib/nfce";
import { formatDateBR } from "@/lib/formato";

type Account = { id: string; name: string; type?: string; entity?: { id: string; name: string } | null };
type Category = { id: string; name: string; icon: string; isIncome?: boolean };
type Modo = "boleto" | "carne" | "cupom";

const ROTULOS: Record<Modo, string> = {
  boleto: "Boleto",
  carne: "Carnê",
  cupom: "Cupom fiscal (QR)",
};

function paraTextoValor(cents: number | null): string {
  return cents != null ? (cents / 100).toFixed(2).replace(".", ",") : "";
}

// Leitor por câmera (1.3.0): boleto (código de barras), carnê (parcelas) e
// cupom NFC-e (QR). Usa BarcodeDetector quando o navegador tem; senão a
// biblioteca ZXing no próprio aparelho. Colar o código ou enviar uma foto
// sempre funciona como plano B — e nada é gravado sem confirmação.
export default function LeitorCamera({
  contas,
  categorias,
  aoSalvar,
}: {
  contas: Account[];
  categorias: Category[];
  aoSalvar: (mensagem: string) => void;
}) {
  const [modo, setModo] = useState<Modo>("boleto");
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [cameraAberta, setCameraAberta] = useState(false);
  const [textoColado, setTextoColado] = useState("");
  const [salvando, setSalvando] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pararRef = useRef<(() => void) | null>(null);

  // Prévias editáveis
  const [boleto, setBoleto] = useState<BoletoLido | null>(null);
  const [parcelas, setParcelas] = useState<ParcelaCarne[]>([]);
  const [nfce, setNfce] = useState<NfceLida | null>(null);
  const [form, setForm] = useState({
    valor: "",
    descricao: "",
    data: dataDeHojeSP(),
    accountId: "",
    categoryId: "",
    jaPaguei: false,
  });

  useEffect(() => () => pararRef.current?.(), []);

  function pararCamera() {
    pararRef.current?.();
    pararRef.current = null;
    setCameraAberta(false);
  }

  function receberLeitura(texto: string) {
    setErro("");
    setAviso("");
    const hoje = dataDeHojeSP();
    if (modo === "cupom") {
      const lida = lerNfce(texto);
      if (!lida) {
        setErro("Não reconheci esse QR como cupom fiscal (NFC-e). Confira e tente de novo, ou lance manualmente abaixo.");
        return;
      }
      setNfce(lida);
      setForm((f) => ({
        ...f,
        valor: paraTextoValor(lida.valorCents),
        descricao: descricaoNfce(lida),
        data: hoje,
      }));
      if (lida.valorCents == null) {
        setAviso("O QR não trouxe o valor. Vou tentar buscar na SEFAZ; se não der, é só digitar o valor do cupom.");
        void buscarSefaz(lida);
      }
      pararCamera();
      return;
    }
    if (modo === "carne") {
      const novas = lerCarne(texto, hoje);
      if (novas.length === 0) {
        setErro("Não achei parcelas nesse código. Aponte para o código de barras de uma parcela do carnê.");
        return;
      }
      setParcelas((atuais) => {
        const codigos = new Set(atuais.map((p) => p.codigoBarras));
        const juntas = [...atuais, ...novas.filter((n) => !codigos.has(n.codigoBarras))];
        juntas.sort((a, b) => (a.vencimento ?? "9999").localeCompare(b.vencimento ?? "9999"));
        juntas.forEach((p, i) => (p.numero = i + 1));
        return juntas;
      });
      setForm((f) => ({ ...f, descricao: f.descricao || "Carnê" }));
      setAviso("Parcela adicionada. Continue lendo as outras ou confirme abaixo.");
      return;
    }
    const lido = lerBoleto(texto, hoje);
    if (!lido) {
      setErro("Não reconheci esse código como boleto. Confira os números ou lance manualmente abaixo.");
      return;
    }
    setBoleto(lido);
    setForm((f) => ({
      ...f,
      valor: paraTextoValor(lido.valorCents),
      descricao: f.descricao || "Boleto",
      data: lido.vencimento ?? hoje,
      jaPaguei: lido.vencimento != null && lido.vencimento < hoje,
    }));
    if (!lido.valido) {
      setAviso("Atenção: os dígitos verificadores não conferem. Confira o valor e o vencimento antes de confirmar.");
    }
    pararCamera();
  }

  async function buscarSefaz(lida: NfceLida) {
    if (!lida.url) return;
    try {
      const controlador = new AbortController();
      const limite = setTimeout(() => controlador.abort(), 6000);
      const resposta = await fetch(lida.url, { signal: controlador.signal });
      clearTimeout(limite);
      if (!resposta.ok) return;
      const valor = extrairValorDaPaginaSefaz(await resposta.text());
      if (valor != null) {
        setForm((f) => ({ ...f, valor: paraTextoValor(valor) }));
        setAviso("Valor encontrado na consulta à SEFAZ — confira antes de confirmar.");
      }
    } catch {
      // Sem rede ou bloqueio do navegador: a prévia segue com edição manual.
      setAviso("Não consegui consultar a SEFAZ agora. Digite o valor do cupom — o resto já está preenchido.");
    }
  }

  async function abrirCamera() {
    setErro("");
    setCameraAberta(true);
    // Espera o <video> existir.
    await new Promise((r) => setTimeout(r, 50));
    const video = videoRef.current;
    if (!video) return;
    const formatos = modo === "cupom" ? ["qr_code"] : ["itf", "code_128", "qr_code"];
    const Detector = (window as any).BarcodeDetector;
    if (Detector) {
      try {
        const detector = new Detector({ formats: formatos });
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        video.srcObject = stream;
        await video.play();
        let ativo = true;
        pararRef.current = () => {
          ativo = false;
          stream.getTracks().forEach((t) => t.stop());
        };
        const loop = async () => {
          if (!ativo) return;
          try {
            const achados = await detector.detect(video);
            if (achados.length > 0 && achados[0].rawValue) {
              receberLeitura(String(achados[0].rawValue));
              if (modo !== "carne") return;
            }
          } catch {
            // frame ruim: tenta o próximo
          }
          setTimeout(loop, 250);
        };
        void loop();
        return;
      } catch {
        // Cai para o ZXing abaixo.
      }
    }
    try {
      const { BrowserMultiFormatReader } = await import("@zxing/browser");
      const leitor = new BrowserMultiFormatReader();
      const controles = await leitor.decodeFromVideoDevice(undefined, video, (resultado) => {
        if (resultado) receberLeitura(resultado.getText());
      });
      pararRef.current = () => controles.stop();
    } catch {
      setCameraAberta(false);
      setErro("Não consegui abrir a câmera (permissão negada ou aparelho sem câmera). Você pode enviar uma foto ou colar o código — funciona igual.");
    }
  }

  async function lerFoto(e: React.ChangeEvent<HTMLInputElement>) {
    const arquivo = e.target.files?.[0];
    if (!arquivo) return;
    setErro("");
    const url = URL.createObjectURL(arquivo);
    try {
      const Detector = (window as any).BarcodeDetector;
      if (Detector) {
        const detector = new Detector({ formats: ["itf", "code_128", "qr_code"] });
        const bitmap = await createImageBitmap(arquivo);
        const achados = await detector.detect(bitmap);
        if (achados.length > 0) {
          receberLeitura(String(achados[0].rawValue));
          return;
        }
      }
      const { BrowserMultiFormatReader } = await import("@zxing/browser");
      const leitor = new BrowserMultiFormatReader();
      const resultado = await leitor.decodeFromImageUrl(url);
      receberLeitura(resultado.getText());
    } catch {
      // Sem código legível: OCR no aparelho lê loja/valor/data impressos.
      try {
        setAviso("Lendo a foto do cupom...");
        const { createWorker } = await import("tesseract.js");
        const worker = await createWorker("por");
        const { data } = await worker.recognize(arquivo);
        await worker.terminate();
        const texto = data.text || "";
        const valores = [...texto.matchAll(/(?:TOTAL|VALOR(?:\s+A\s+PAGAR)?|R\$)\D{0,12}([0-9]{1,3}(?:\.[0-9]{3})*,[0-9]{2})/gi)].map(m=>m[1]);
        const maior = valores.map(v=>lerValorBR(v)??0).sort((a,b)=>b-a)[0];
        const dataMatch = texto.match(/(\d{2})\/(\d{2})\/(\d{4})/);
        const loja = texto.split("\n").map(l=>l.trim()).find(l=>l.length>3&&/[A-Za-z]/.test(l));
        setModo("cupom");
        setForm(f=>({...f,valor:maior?maior.toFixed(2).replace(".",","):f.valor,descricao:loja||f.descricao||"Cupom",data:dataMatch?`${dataMatch[3]}-${dataMatch[2]}-${dataMatch[1]}`:f.data}));
        setAviso(maior?"Li a foto e preenchi o que deu — confira valor, loja e data antes de confirmar.":"Li a foto, mas não achei o valor. Digite o valor do cupom.");
      } catch {
        setErro("Não achei código nem texto nessa foto. Tente mais perto e sem reflexo, ou cole os números do código.");
      }
    } finally {
      URL.revokeObjectURL(url);
      e.target.value = "";
    }
  }

  async function confirmar() {
    if (salvando) return;
    setErro("");
    if (!form.accountId) {
      setErro("Escolha a conta do lançamento.");
      return;
    }
    if (!form.descricao.trim()) {
      setErro("Dê um nome ao lançamento.");
      return;
    }
    setSalvando(true);
    try {
      if (modo === "carne") {
        if (parcelas.length === 0) {
          setErro("Leia ou cole pelo menos uma parcela do carnê.");
          return;
        }
        const valores = parcelas.map((p) => p.valorCents);
        if (valores.some((v) => v == null || v <= 0)) {
          setErro("Confira o valor de cada parcela antes de confirmar.");
          return;
        }
        const todasIguais = valores.every((v) => v === valores[0]);
        const primeiraData = parcelas[0].vencimento ?? dataDeHojeSP();
        if (parcelas.length > 1 && todasIguais) {
          // Carnê típico: parcelas mensais iguais viram um parcelamento só.
          await postJson("/api/transacoes", {
            accountId: form.accountId,
            categoryId: form.categoryId || null,
            description: form.descricao.trim(),
            amount: -(valores[0]! / 100),
            date: primeiraData,
            installments: parcelas.length,
            installmentMode: "fixed",
          });
        } else {
          for (const p of parcelas) {
            const vencimento = p.vencimento ?? dataDeHojeSP();
            await postJson("/api/transacoes", {
              accountId: form.accountId,
              categoryId: form.categoryId || null,
              description: `${form.descricao.trim()} ${p.numero}/${parcelas.length}`,
              amount: -(p.valorCents! / 100),
              date: vencimento,
              // Parcela futura e' compromisso: nasce pendente e debita
              // ao marcar pago; a ja vencida nasce paga.
              pago: vencimento <= dataDeHojeSP(),
              dueDate: vencimento,
            });
          }
        }
        aoSalvar(`Carnê lançado com ${parcelas.length} parcela(s). ✓`);
        setParcelas([]);
        return;
      }

      const valor = lerValorBR(form.valor);
      if (valor == null || valor <= 0) {
        setErro("Confira o valor: precisa ser maior que zero.");
        return;
      }
      // Boleto: pago=false nasce pendente no A pagar (sem debitar) e
      // debita ao marcar pago; jaPaguei nasce pago. Uma chamada so -
      // criar e depois marcar pago em outra requisicao deixava o saldo
      // debitado mesmo sem marcar, se a segunda falhasse.
      await postJson<{ id?: string }>("/api/transacoes", {
        accountId: form.accountId,
        categoryId: form.categoryId || null,
        description: form.descricao.trim(),
        amount: -Math.abs(valor),
        date: form.data,
        ...(modo === "boleto" ? { pago: form.jaPaguei, dueDate: form.data } : {}),
      });
      aoSalvar(modo === "boleto" ? "Boleto lançado. ✓" : "Compra do cupom lançada. ✓");
      setBoleto(null);
      setNfce(null);
      setForm((f) => ({ ...f, valor: "", descricao: "", jaPaguei: false }));
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  const temPrevia =
    (modo === "boleto" && boleto) || (modo === "cupom" && nfce) || (modo === "carne" && parcelas.length > 0);

  return (
    <section className="card space-y-4 p-6" aria-label="Ler boleto, carnê ou cupom">
      <div>
        <h2 className="font-serif text-xl text-ink">Ler boleto, carnê ou cupom</h2>
        <p className="mt-1 text-sm text-sage">
          Aponte a câmera para o código de barras ou o QR do cupom. O app preenche
          valor e vencimento e você confirma antes de salvar.
        </p>
      </div>

      <ErroBanner mensagem={erro} />
      {aviso && <p className="rounded-xl bg-pine/[0.05] px-4 py-3 text-sm text-ink/80">{aviso}</p>}

      <div className="grid grid-cols-3 gap-2" role="tablist" aria-label="O que você vai ler">
        {(Object.keys(ROTULOS) as Modo[]).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={modo === m}
            onClick={() => {
              setModo(m);
              pararCamera();
            }}
            className={`rounded-xl px-3 py-2.5 text-sm font-semibold ${
              modo === m ? "bg-pine text-cream" : "bg-pine/[0.06] text-ink/70 hover:bg-pine/10"
            }`}
          >
            {ROTULOS[m]}
          </button>
        ))}
      </div>

      {cameraAberta ? (
        <div className="space-y-2">
          <video ref={videoRef} className="w-full rounded-xl bg-ink/90" playsInline muted />
          <p className="text-xs text-sage">
            {modo === "cupom"
              ? "Aponte para o QR Code do cupom fiscal."
              : "Aponte para o código de barras (as barrinhas do boleto)."}
          </p>
          <button type="button" onClick={pararCamera} className="btn-ghost w-full py-2">
            Fechar câmera
          </button>
        </div>
      ) : (
        <button type="button" onClick={abrirCamera} className="btn-primary w-full py-2.5">
          Abrir câmera
        </button>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="foto-codigo" className="eyebrow">Ou envie uma foto</label>
          <input
            id="foto-codigo"
            type="file"
            accept="image/*"
            onChange={lerFoto}
            className="block w-full text-sm text-ink file:mr-3 file:rounded-lg file:border-0 file:bg-pine file:px-4 file:py-2 file:text-sm file:font-semibold file:text-cream"
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="colar-codigo" className="eyebrow">
            {modo === "cupom" ? "Ou cole o link do QR" : "Ou cole os números do código"}
          </label>
          <div className="flex gap-2">
            <input
              id="colar-codigo"
              value={textoColado}
              onChange={(e) => setTextoColado(e.target.value)}
              placeholder={modo === "cupom" ? "https://…?p=3525…" : "34191.79001 01043…"}
              className="input flex-1"
            />
            <button
              type="button"
              onClick={() => {
                receberLeitura(textoColado);
                setTextoColado("");
              }}
              className="btn-ghost shrink-0 px-3"
            >
              Ler
            </button>
          </div>
        </div>
      </div>

      {modo === "carne" && parcelas.length > 0 && (
        <div className="space-y-2">
          <h3 className="eyebrow">Parcelas lidas</h3>
          {parcelas.map((p, i) => (
            <div key={p.codigoBarras} className="flex flex-wrap items-center gap-2 rounded-xl bg-pine/[0.04] px-3 py-2 text-sm">
              <span className="font-semibold text-ink">{p.numero}</span>
              <CampoMoeda
                aria-label={`Valor da parcela ${p.numero}`}
                valor={p.valorCents == null ? "" : (p.valorCents / 100).toFixed(2)}
                aoMudar={(texto) => {
                  const v = lerValorBR(texto);
                  setParcelas(parcelas.map((x, j) => (j === i ? { ...x, valorCents: v != null ? Math.round(v * 100) : null } : x)));
                }}
                className="input w-28"
              />
              <input
                aria-label={`Vencimento da parcela ${p.numero}`}
                type="date"
                value={p.vencimento ?? ""}
                onChange={(e) =>
                  setParcelas(parcelas.map((x, j) => (j === i ? { ...x, vencimento: e.target.value || null } : x)))
                }
                className="input w-40"
              />
              {!p.valido && <span className="text-xs text-clay">dígitos não conferem — confira</span>}
              <button
                type="button"
                onClick={() => setParcelas(parcelas.filter((_, j) => j !== i))}
                className="btn-ghost text-sm"
              >
                Tirar
              </button>
            </div>
          ))}
          <p className="text-xs text-sage">
            Parcelas iguais e mensais viram um parcelamento só; valores diferentes entram parcela a parcela.
          </p>
        </div>
      )}

      {temPrevia && (
        <div className="space-y-4 rounded-xl border border-honey/40 bg-honey/[0.06] p-4">
          <p className="text-sm text-ink">
            <strong>Confira antes de lançar</strong>
            {modo === "boleto" && boleto?.vencimento && <> — vencimento {formatDateBR(boleto.vencimento)}</>}
            {modo === "cupom" && nfce && <> — cupom {nfce.numero} de {nfce.uf}, emitido em {nfce.mesEmissao.slice(5, 7)}/{nfce.mesEmissao.slice(0, 4)}</>}
            .
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {modo !== "carne" && (
              <div className="space-y-1.5">
                <label htmlFor="leitor-valor" className="eyebrow">Valor</label>
                <CampoMoeda
                  ajudaCentavos
                  id="leitor-valor"
                  valor={form.valor}
                  aoMudar={(v) => setForm({ ...form, valor: v })}
                  className="input"
                />
              </div>
            )}
            <div className="space-y-1.5">
              <label htmlFor="leitor-descricao" className="eyebrow">Descrição</label>
              <input
                id="leitor-descricao"
                value={form.descricao}
                onChange={(e) => setForm({ ...form, descricao: e.target.value })}
                className="input"
              />
            </div>
            {modo !== "carne" && (
              <div className="space-y-1.5">
                <label htmlFor="leitor-data" className="eyebrow">{modo === "boleto" ? "Vencimento" : "Data da compra"}</label>
                <input
                  id="leitor-data"
                  type="date"
                  value={form.data}
                  onChange={(e) => setForm({ ...form, data: e.target.value })}
                  className="input"
                />
              </div>
            )}
            <div className="space-y-1.5">
              <label htmlFor="leitor-conta" className="eyebrow">Conta</label>
              <select
                id="leitor-conta"
                value={form.accountId}
                onChange={(e) => setForm({ ...form, accountId: e.target.value })}
                className="input"
              >
                <option value="" disabled>Escolher conta</option>
                <OpcoesContasAgrupadas contas={contas} />
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="leitor-categoria" className="eyebrow">Categoria</label>
              <select
                id="leitor-categoria"
                value={form.categoryId}
                onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                className="input"
              >
                <option value="">Sem categoria</option>
                {categorias.filter((c) => !c.isIncome).map((c) => (
                  <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
                ))}
              </select>
            </div>
          </div>
          {modo === "boleto" && (
            <label className="flex items-center gap-2 text-sm text-ink/80">
              <input
                type="checkbox"
                checked={form.jaPaguei}
                onChange={(e) => setForm({ ...form, jaPaguei: e.target.checked })}
                className="h-4 w-4 rounded border-pine/20"
              />
              Já paguei este boleto
            </label>
          )}
          {modo === "boleto" && !form.jaPaguei && (
            <p className="text-xs text-sage">
              Sem marcar como pago, ele entra no A pagar com o vencimento lido.
            </p>
          )}
          <button type="button" onClick={confirmar} disabled={salvando} className="btn-accent w-full py-3 disabled:opacity-60">
            {salvando ? "Salvando..." : modo === "carne" ? `Lançar ${parcelas.length} parcela(s)` : "Confirmar e lançar"}
          </button>
          <p className="text-xs text-sage">Nada foi salvo ainda — só entra quando você confirma.</p>
        </div>
      )}
    </section>
  );
}
