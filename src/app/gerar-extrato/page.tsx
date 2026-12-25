import { redirect } from "next/navigation";

// Extrato e Gerar extrato viraram uma tela so: /extrato com filtros e
// PDF/CSV/imprimir do recorte. Rota antiga redireciona preservando a
// conta/categoria escolhidas.
export default async function GerarExtratoRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const p = await searchParams;
  const q = new URLSearchParams();
  const conta = typeof p.contaId === "string" ? p.contaId : "";
  const categoria = typeof p.categoriaId === "string" ? p.categoriaId : "";
  if (conta) q.set("conta", conta);
  if (categoria) q.set("categoria", categoria);
  redirect(`/extrato${q.toString() ? `?${q}` : ""}`);
}
