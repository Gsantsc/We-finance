// Aviso de erro vindo da API nas telas. Dentro de folha/modal, ele mora
// NA folha onde a acao nasceu (Pacote 1): erro atras da folha e erro que
// ninguem ve. Com aoTentarDeNovo, oferece repetir a mesma acao sem
// fechar a folha nem perder o que foi digitado.

export default function ErroBanner({
  mensagem,
  aoTentarDeNovo,
}: {
  mensagem: string;
  aoTentarDeNovo?: () => void;
}) {
  if (!mensagem) return null;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-start gap-x-3 gap-y-2 rounded-xl border border-clay/25 bg-clay/8 px-4 py-3 text-sm text-clay"
    >
      <span aria-hidden className="mt-0.5 select-none">⚠</span>
      <span className="min-w-0 flex-1">{mensagem}</span>
      {aoTentarDeNovo && (
        <button
          type="button"
          onClick={aoTentarDeNovo}
          className="shrink-0 font-semibold underline underline-offset-2 hover:opacity-80"
        >
          Tentar de novo
        </button>
      )}
    </div>
  );
}
