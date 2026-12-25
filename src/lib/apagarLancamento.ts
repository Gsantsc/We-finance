"use client";

// Apagar um lançamento pelo caminho certo de cada tipo — o mesmo que
// o Extrato sempre usou, agora compartilhado com a folha de detalhe
// (Início, movimentos da conta, itens da fatura): transferência apaga
// os dois lados, estorno devolve o acerto ao original e parcelado
// pergunta o escopo. Devolve o exclusaoId do Desfazer quando a API
// manda; null = a pessoa desistiu na pergunta do escopo (nada foi
// apagado, nenhum aviso deve aparecer).

import { deleteJson } from "@/lib/http";
import { t as tr } from "@/lib/i18n";
import type { LancamentoDetalheDados } from "@/lib/detalheLancamento";

export async function apagarLancamento(
  l: LancamentoDetalheDados
): Promise<string | undefined | null> {
  if (l.type === "transfer" && l.transferGroupId) {
    const r = await deleteJson<{ exclusaoId?: string }>(
      `/api/transferencias?groupId=${encodeURIComponent(l.transferGroupId)}`
    );
    return r.exclusaoId;
  }
  if (l.type === "estorno") {
    await deleteJson(`/api/estornos?id=${encodeURIComponent(l.id)}`);
    return undefined;
  }
  let escopo = "so_esta";
  if (l.installmentTotal != null && l.installmentTotal > 1) {
    const resp = window.prompt(tr("extrato.promptExcluirParcelado"), "1");
    if (resp === null) return null;
    escopo = resp === "3" ? "todas" : resp === "2" ? "esta_e_futuras" : "so_esta";
  }
  const r = await deleteJson<{ exclusaoId?: string | null }>(
    `/api/contas-a-pagar/lancamento?id=${encodeURIComponent(l.id)}&escopo=${escopo}`
  );
  return r.exclusaoId ?? undefined;
}
