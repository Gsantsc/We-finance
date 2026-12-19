// Regex de regra de categorizacao sem ReDoS (Versao 2.1.0, Fatia 2).
//
// O RegExp do JavaScript nao tem timeout: um padrao como (a+)+$ contra
// uma descricao adversaria trava a CPU por segundos/minutos, e o
// try/catch antigo so pegava sintaxe invalida. Aqui a defesa tem duas
// camadas, e nenhuma delas e "torcer":
//
// 1. Validacao estatica na criacao/edicao da regra: o padrao e analisado
//    e recusado (com mensagem em portugues) se tiver as formas classicas
//    de backtracking catastrofico - quantificador dentro de grupo
//    quantificado, alternacao sobreposta quantificada, quantificadores
//    vizinhos com classes sobrepostas, retro-referencias e lookbehind.
// 2. Execucao com limite real de tempo: o teste roda num contexto
//    node:vm com timeout, que interrompe de verdade um regex travado
//    (inclusive regra antiga ja gravada antes desta versao). Na
//    validacao, o padrao ainda passa por sondas adversariais com o
//    mesmo limite: se uma sonda estourar o tempo, a regra e recusada.
//
// Descricoes de lancamento tem no maximo 300 caracteres na importacao;
// a execucao corta a entrada em 1000 por seguranca.

import vm from "node:vm";

export const REGEX_TIMEOUT_MS = 50;
export const REGEX_SONDA_TIMEOUT_MS = 100;
const MAX_ENTRADA = 1000;
const MAX_PADRAO = 200;

export type ValidacaoRegex = { ok: true } | { ok: false; motivo: string };

const MSG_PERIGOSA =
  "Essa expressão pode travar o sistema com certas descrições (risco de lentidão extrema). Simplifique o padrão — por exemplo, use \"contem\" com um texto simples, ou um regex sem repetições dentro de repetições, como ^mercado.*pix$.";
const MSG_INVALIDA =
  "Expressão regular inválida. Confira os parênteses e colchetes, ou use \"contem\" com um texto simples.";

// ---------- execucao com limite de tempo ----------

// Um unico contexto reaproveitado: criar contexto vm a cada teste custa
// dezenas de ms e poluiria a medicao das sondas. A execucao e sincrona,
// entao reaproveitar nao mistura requisicoes.
let contexto: vm.Context | null = null;
let scriptGenerico: vm.Script | null = null;

function contextoVm(): vm.Context {
  if (!contexto) {
    contexto = vm.createContext({ padrao: "", entrada: "" });
    scriptGenerico = new vm.Script("new RegExp(padrao, 'i').test(entrada)");
    // Aquecimento: a primeira execucao paga a compilacao do vm.
    (contexto as any).padrao = "a";
    (contexto as any).entrada = "a";
    scriptGenerico.runInContext(contexto, { timeout: 1000 });
  }
  return contexto;
}

export type ResultadoRegex = { casou: boolean; estourouTempo: boolean };

export function executarRegexSegura(
  padrao: string,
  entrada: string,
  timeoutMs: number = REGEX_TIMEOUT_MS
): ResultadoRegex {
  try {
    const ctx = contextoVm();
    (ctx as any).padrao = padrao;
    (ctx as any).entrada = entrada.slice(0, MAX_ENTRADA);
    const casou = scriptGenerico!.runInContext(ctx, { timeout: timeoutMs });
    return { casou: casou === true, estourouTempo: false };
  } catch (e: any) {
    if (e?.code === "ERR_SCRIPT_EXECUTION_TIMEOUT") {
      return { casou: false, estourouTempo: true };
    }
    return { casou: false, estourouTempo: false };
  }
}

// ---------- analise estatica ----------

type Atomo = {
  /** Assinatura aproximada do primeiro caractere que o atomo aceita. */
  assinatura: string;
  quantificadorIlimitado: boolean;
  podeSerVazio: boolean;
};

type Grupo = {
  temQuantificadorDentro: boolean;
  temAlternancia: boolean;
  ramos: string[][]; // assinaturas do primeiro atomo de cada ramo
  ramoAtual: string[];
  podeSerVazio: boolean;
};

function assinaturaDeEscape(letra: string): string {
  if (letra === "d") return "classe:digito";
  if (letra === "w") return "classe:palavra";
  if (letra === "s") return "classe:espaco";
  if (letra === "D" || letra === "W" || letra === "S") return "classe:negada";
  if (letra === "b" || letra === "B") return "fronteira";
  return `lit:${letra.toLowerCase()}`;
}

/** Duas assinaturas podem aceitar o mesmo primeiro caractere? */
function sobrepoe(a: string, b: string): boolean {
  if (a === "qualquer" || b === "qualquer") return true;
  if (a === "classe:negada" || b === "classe:negada") return true;
  if (a === b) return true;
  const lit = (s: string) => (s.startsWith("lit:") ? s.slice(4) : null);
  const la = lit(a);
  const lb = lit(b);
  if (la && lb) return la === lb;
  const classe = (s: string) => (s.startsWith("classe:") ? s.slice(7) : null);
  const ca = classe(a);
  const cb = classe(b);
  const litNaClasse = (l: string, c: string) =>
    c === "digito" ? /[0-9]/.test(l) : c === "palavra" ? /[a-z0-9_]/.test(l) : /\s/.test(l);
  if (la && cb) return litNaClasse(la, cb);
  if (lb && ca) return litNaClasse(lb, ca);
  if (ca && cb) {
    if (ca === "palavra" || cb === "palavra") return true; // palavra contem digito
    return ca === cb;
  }
  // Conjuntos [...] guardam os caracteres literais expandidos (aprox.).
  const conj = (s: string) => (s.startsWith("conj:") ? s.slice(5) : null);
  const ja = conj(a);
  const jb = conj(b);
  if (ja && jb) return [...ja].some((c) => jb.includes(c));
  if (ja && lb) return ja.includes(lb);
  if (jb && la) return jb.includes(la);
  if (ja && cb) return [...ja].some((c) => litNaClasse(c, cb));
  if (jb && ca) return [...jb].some((c) => litNaClasse(c, ca));
  return false;
}

function expandirClasse(corpo: string): string {
  // Expande intervalos simples (a-z, 0-9) e coleta literais; escapes de
  // classe dentro do conjunto viram marcador que sobrepoe tudo.
  let chars = "";
  for (let i = 0; i < corpo.length; i++) {
    const c = corpo[i];
    if (c === "\\") {
      const prox = corpo[i + 1] ?? "";
      if ("dwsDWS".includes(prox)) return "classe:negada";
      chars += prox.toLowerCase();
      i++;
      continue;
    }
    if (c === "-" && i > 0 && i < corpo.length - 1) {
      const de = corpo[i - 1].toLowerCase().charCodeAt(0);
      const ate = corpo[i + 1].toLowerCase().charCodeAt(0);
      for (let k = de; k <= ate && k - de < 60; k++) chars += String.fromCharCode(k);
      i++;
      continue;
    }
    chars += c.toLowerCase();
  }
  return `conj:${chars}`;
}

/**
 * Analise estrutural do padrao. Devolve o motivo da recusa ou null.
 * Conservadora de proposito: na duvida, recusa - regra de categorizacao
 * nao precisa de regex exotico, e a mensagem ensina o caminho simples.
 */
function analisarEstrutura(padrao: string): string | null {
  const pilha: Grupo[] = [
    { temQuantificadorDentro: false, temAlternancia: false, ramos: [], ramoAtual: [], podeSerVazio: true },
  ];
  let ultimoAtomo: Atomo | null = null;
  // Sequencia de atomos do escopo atual, para a regra dos vizinhos
  // quantificados. Grupo novo = sequencia nova; ao fechar, o grupo
  // inteiro vira um atomo na sequencia de cima.
  const sequencias: Atomo[][] = [[]];

  const topo = () => pilha[pilha.length - 1];
  const sequencia = () => sequencias[sequencias.length - 1];

  function registrarAtomo(a: Atomo) {
    if (topo().ramoAtual.length === 0) topo().ramoAtual.push(a.assinatura);
    if (!a.podeSerVazio) topo().podeSerVazio = false;
    sequencia().push(a);
    ultimoAtomo = a;
  }

  function conferirVizinhos(alvo: Atomo) {
    // Quantificadores ilimitados vizinhos com classes sobrepostas
    // (.*.*, \w+\w+, a*a*) sao a outra forma classica de explosao: o
    // motor tenta todas as divisoes entre os dois. Atomos que podem
    // ser vazios no meio nao separam de verdade, entao pulamos eles.
    const seq = sequencia();
    for (let k = seq.length - 2; k >= 0; k--) {
      const anterior = seq[k];
      if (anterior.quantificadorIlimitado && sobrepoe(anterior.assinatura, alvo.assinatura)) {
        throw new Error("vizinhos");
      }
      if (!anterior.podeSerVazio) break;
    }
  }

  try {
    for (let i = 0; i < padrao.length; i++) {
      const c = padrao[i];

      if (c === "\\") {
        const prox = padrao[i + 1] ?? "";
        if (/[1-9]/.test(prox) || prox === "k") throw new Error("retro-ref");
        registrarAtomo({
          assinatura: assinaturaDeEscape(prox),
          quantificadorIlimitado: false,
          podeSerVazio: prox === "b" || prox === "B",
        });
        i++;
        continue;
      }

      if (c === "[") {
        let j = i + 1;
        if (padrao[j] === "^") j++;
        if (padrao[j] === "]") j++;
        let corpo = "";
        while (j < padrao.length && padrao[j] !== "]") {
          if (padrao[j] === "\\") {
            corpo += padrao[j] + (padrao[j + 1] ?? "");
            j += 2;
          } else {
            corpo += padrao[j];
            j++;
          }
        }
        const negada = padrao[i + 1] === "^";
        registrarAtomo({
          assinatura: negada ? "classe:negada" : expandirClasse(corpo),
          quantificadorIlimitado: false,
          podeSerVazio: false,
        });
        i = j;
        continue;
      }

      if (c === "(") {
        if (padrao[i + 1] === "?") {
          const tipo = padrao.slice(i, i + 4);
          if (tipo.startsWith("(?<=") || tipo.startsWith("(?<!")) throw new Error("lookbehind");
          // (?:...), (?=...), (?!...), (?<nome>...) - grupo comum para a analise.
          const fecha = padrao.indexOf(">", i);
          i = tipo.startsWith("(?<") && fecha > 0 ? fecha : i + 2;
        }
        pilha.push({ temQuantificadorDentro: false, temAlternancia: false, ramos: [], ramoAtual: [], podeSerVazio: true });
        sequencias.push([]);
        ultimoAtomo = null;
        continue;
      }

      if (c === ")") {
        const g = pilha.pop();
        sequencias.pop();
        if (!g || pilha.length === 0) throw new Error("sintaxe");
        g.ramos.push(g.ramoAtual);
        // O grupo vira um atomo no nivel de cima; guardamos o que havia
        // dentro dele para julgar um eventual quantificador.
        registrarAtomo({
          assinatura: g.ramos.flat()[0] ?? "qualquer",
          quantificadorIlimitado: false,
          podeSerVazio: g.podeSerVazio,
        });
        (ultimoAtomo as any).__grupo = g;
        if (g.temQuantificadorDentro) topo().temQuantificadorDentro = true;
        continue;
      }

      if (c === "|") {
        topo().temAlternancia = true;
        topo().ramos.push(topo().ramoAtual);
        topo().ramoAtual = [];
        sequencias[sequencias.length - 1] = [];
        ultimoAtomo = null;
        continue;
      }

      if (c === "*" || c === "+" || c === "?" || c === "{") {
        let ilimitado = c === "*" || c === "+";
        let minimoZero = c === "*" || c === "?";
        if (c === "{") {
          const m = /^\{(\d+)(,(\d*))?\}/.exec(padrao.slice(i));
          if (!m) {
            // "{" literal, nao quantificador.
            registrarAtomo({ assinatura: "lit:{", quantificadorIlimitado: false, podeSerVazio: false });
            continue;
          }
          ilimitado = m[2] !== undefined && (m[3] === "" || m[3] === undefined);
          minimoZero = Number(m[1]) === 0;
          i += m[0].length - 1;
        }
        if (padrao[i + 1] === "?") i++; // lazy

        topo().temQuantificadorDentro = true;
        const alvo: any = ultimoAtomo;
        if (alvo) {
          if (ilimitado && alvo.__grupo) {
            const g: Grupo = alvo.__grupo;
            if (g.temQuantificadorDentro) throw new Error("aninhado");
            if (g.podeSerVazio && g.temAlternancia) throw new Error("alternancia-vazia");
            if (g.temAlternancia) {
              const inicios = g.ramos.map((r) => r[0]).filter(Boolean);
              for (let x = 0; x < inicios.length; x++) {
                for (let y = x + 1; y < inicios.length; y++) {
                  if (sobrepoe(inicios[x], inicios[y])) throw new Error("alternancia-sobreposta");
                }
              }
            }
          }
          alvo.quantificadorIlimitado = ilimitado;
          if (minimoZero) alvo.podeSerVazio = true;
          if (ilimitado) conferirVizinhos(alvo);
        }
        continue;
      }

      if (c === "^" || c === "$") {
        ultimoAtomo = null;
        continue;
      }

      registrarAtomo({
        assinatura: c === "." ? "qualquer" : `lit:${c.toLowerCase()}`,
        quantificadorIlimitado: false,
        podeSerVazio: false,
      });
    }
  } catch {
    return MSG_PERIGOSA;
  }

  if (pilha.length !== 1) return MSG_INVALIDA;
  return null;
}

// ---------- sondas adversariais ----------

function sondas(padrao: string): string[] {
  const lista = new Set<string>([
    "a".repeat(40) + "!",
    "a".repeat(40),
    "1".repeat(40) + "!",
    "ab".repeat(20) + "!",
    "a ".repeat(20) + "!",
    "pagamento fornecedor xyz ".repeat(3) + "!",
    " ".repeat(30) + "x",
  ]);
  const literais = [...new Set(padrao.replace(/[^a-zA-Z0-9 ]/g, "").split(""))].slice(0, 4);
  for (const c of literais) {
    lista.add(c.repeat(35) + "!");
    lista.add((c + " ").repeat(18) + "!");
  }
  return [...lista];
}

// ---------- API ----------

export function validarPadraoRegex(padrao: string): ValidacaoRegex {
  if (!padrao || padrao.length > MAX_PADRAO) {
    return { ok: false, motivo: MSG_INVALIDA };
  }
  try {
    new RegExp(padrao, "i");
  } catch {
    return { ok: false, motivo: MSG_INVALIDA };
  }

  const estrutural = analisarEstrutura(padrao);
  if (estrutural) return { ok: false, motivo: estrutural };

  for (const sonda of sondas(padrao)) {
    // O timeout do vm e de relogio de parede: uma pausa de GC ou de CPU
    // disputada pode estourar uma sonda inocente. Padrao catastrofico
    // estoura sempre (o custo e exponencial), entao so recusamos com
    // timeout repetido na mesma sonda.
    if (
      executarRegexSegura(padrao, sonda, REGEX_SONDA_TIMEOUT_MS).estourouTempo &&
      executarRegexSegura(padrao, sonda, REGEX_SONDA_TIMEOUT_MS).estourouTempo
    ) {
      return { ok: false, motivo: MSG_PERIGOSA };
    }
  }
  return { ok: true };
}
