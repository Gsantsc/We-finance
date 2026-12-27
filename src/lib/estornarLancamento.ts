"use client";

// Estornar em 1 toque pelo botao ↩: a API cria o estorno pronto
// (valor integral, data de hoje, categoria "Estorno") e devolve o
// exclusaoId do retrato - o aviso global "Estornado · Desfazer"
// aparece (AvisoDesfazer, montado no NavBar) e o Desfazer restaura
// o lancamento original inteiro pelo retrato.

import { postJson } from "@/lib/http";
import { avisarApagado } from "@/components/AvisoDesfazer";

export async function estornarLancamentoCliente(id: string): Promise<void> {
  const r = await postJson<{ exclusaoId?: string }>("/api/estornos", {
    transactionId: id,
  });
  avisarApagado(r?.exclusaoId, "Estornado.");
}
