// Cliente HTTP usado pelas telas.
//
// As rotas de API respondem { code, message } com status de erro quando algo
// nao passa na validacao ou a sessao caiu. Sem isto, a tela tentaria renderizar
// esse objeto como se fosse a lista e quebraria em branco.
//
// O erro chega na tela como ApiRequestError: "message" ja e' texto para o
// usuario e "code" permite tratar caso a caso (ex.: 401 -> mandar pro login).
// Nada de stack no console do cliente - quem tem o detalhe e' o log do servidor.

import { codigoParaStatus, type ApiErrorCode } from "./errors";
import { avisarSalvo, deveMostrarSelo } from "./salvo";

export class ApiRequestError extends Error {
  code: ApiErrorCode;
  status: number;

  constructor(message: string, code: ApiErrorCode, status: number) {
    super(message);
    this.name = "ApiRequestError";
    this.code = code;
    this.status = status;
  }
}

async function unwrap(res: Response) {
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiRequestError(
      data?.message || `Falha na requisicao (${res.status})`,
      data?.code ?? codigoParaStatus(res.status),
      res.status
    );
  }
  return data;
}

// GET identico ja em voo e compartilhado, nao duplicado: foco +
// visibilitychange disparam a revalidacao do Inicio duas vezes, e
// sino/tela pedem a mesma rota na mesma montagem. So deduplica o
// voo - terminou, a proxima chamada busca de novo (sem cache aqui).
const getEmVoo = new Map<string, Promise<unknown>>();

export function getJson<T>(url: string): Promise<T> {
  const existente = getEmVoo.get(url);
  if (existente) return existente as Promise<T>;
  const pedido = fetch(url, { signal: AbortSignal.timeout(20000), cache: "no-store" })
    .then(unwrap)
    .finally(() => {
      if (getEmVoo.get(url) === pedido) getEmVoo.delete(url);
    });
  getEmVoo.set(url, pedido);
  return pedido as Promise<T>;
}

export function postJson<T>(url: string, body: unknown): Promise<T> {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
    .then(unwrap)
    .then((data) => {
      // Selo "✓ Salvo" (F5c): confirmacao central de todo salvamento.
      // So apos o servidor confirmar - nunca otimista, nunca em erro.
      if (deveMostrarSelo(url, body)) avisarSalvo();
      return data;
    });
}

export function patchJson<T>(url: string, body: unknown): Promise<T> {
  return fetch(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
    .then(unwrap)
    .then((data) => {
      if (deveMostrarSelo(url, body)) avisarSalvo();
      return data;
    });
}

// DELETE nao mostra selo (F5c): apagar tem o aviso "Apagado · Desfazer"
// e espera o servidor - o Desfazer precisa do id real da exclusao.
// DELETE tambem passa pelo unwrap: fetch cru nao levanta em 4xx/5xx, entao a
// tela recarregava como se tivesse apagado quando nao apagou.
export function deleteJson<T>(url: string): Promise<T> {
  return fetch(url, { method: "DELETE" }).then(unwrap);
}

// DELETE com corpo (o apagar casa manda { nomeCasa, senha }).
export function deleteJsonComCorpo<T>(url: string, body: unknown): Promise<T> {
  return fetch(url, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).then(unwrap);
}

// Texto pronto para o ErroBanner a partir de qualquer excecao capturada numa
// tela. Erro de rede (fetch rejeitado) nao tem "message" util, entao vira aviso
// de conexao em vez de "Failed to fetch".
export function mensagemDeErro(err: unknown): string {
  if (err instanceof ApiRequestError) return err.message;
  if (err instanceof DOMException && err.name === "TimeoutError") return "Demorou demais para carregar. Toque em Tentar de novo.";
  if (err instanceof TypeError) return "Sem conexão com o servidor. Tente de novo.";
  if (err instanceof Error && err.message) return err.message;
  return "Não foi possível completar a ação.";
}
