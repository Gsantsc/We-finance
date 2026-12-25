import LogoWe from "@/components/LogoWe";

// Loading leve de troca de tela: a logo "We" assina a espera (mesma cara do
// splash do app instalado) e tres blocos pulsando marcam onde o conteudo
// entra, sem spinner pesado nem layout que pula.
export default function Loading() {
  return (
    <main aria-busy="true" className="mx-auto max-w-6xl px-4 py-8">
      <span className="sr-only">Carregando...</span>
      <LogoWe variante="fundo-claro" className="h-8 w-auto animate-pulse" />
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="card p-5">
            <div className="h-3 w-24 animate-pulse rounded-md bg-pine/15" />
            <div className="mt-3 h-8 w-32 animate-pulse rounded-md bg-pine/15" />
          </div>
        ))}
      </div>
    </main>
  );
}
