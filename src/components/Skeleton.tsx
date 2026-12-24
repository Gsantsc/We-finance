// Placeholders de carregamento. Regra: skeleton so na PRIMEIRA carga da tela.
// Em recarga (trocar de mes, salvar algo) o conteudo anterior fica no lugar com
// opacidade reduzida - piscar um esqueleto sobre dado que ja existe da a
// sensacao de que a tela quebrou, e ainda pula o layout.

// bg-pine/8 sobre o cream ficava praticamente invisivel - a tela lia como vazia,
// que e' exatamente o que o estado de carregando deveria evitar.
export function SkeletonLinha({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-md bg-pine/15 ${className}`} />;
}

export function SkeletonCard() {
  return (
    <div className="card p-5">
      <SkeletonLinha className="h-3 w-24" />
      <SkeletonLinha className="mt-3 h-8 w-32" />
      <SkeletonLinha className="mt-2 h-3 w-40" />
    </div>
  );
}

export function SkeletonCards({ n = 4 }: { n?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {Array.from({ length: n }, (_, i) => (
        <SkeletonCard key={i} />
      ))}
    </div>
  );
}

export function SkeletonTabela({ linhas = 4 }: { linhas?: number }) {
  return (
    <div className="card p-5">
      <SkeletonLinha className="h-3 w-32" />
      <div className="mt-4 space-y-3">
        {Array.from({ length: linhas }, (_, i) => (
          <SkeletonLinha key={i} className="h-9 w-full" />
        ))}
      </div>
    </div>
  );
}

// Envolve conteudo que esta sendo recarregado: mantem o que ja estava na tela,
// so esmaecido e sem aceitar clique enquanto a resposta nao chega.
export function Recarregando({
  ativo,
  children,
}: {
  ativo: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      aria-busy={ativo}
      className={ativo ? "pointer-events-none opacity-50 transition-opacity" : "transition-opacity"}
    >
      {children}
    </div>
  );
}

// --- F5a: esqueletos com a forma de cada tela -------------------------------
// Cada esqueleto imita o layout real da tela (cards, linhas, formulario)
// para a primeira carga nao piscar "nenhum item" nem pular o layout.
// `data-esqueleto` identifica a forma nas sondas de aceite (rede lenta).

function RaizEsqueleto({
  nome,
  className = "",
  children,
}: {
  nome: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div role="status" aria-label="Carregando" data-esqueleto={nome} className={className}>
      {children}
    </div>
  );
}

// Casa e pessoas: grade de cards de divisao (ponto de cor, nome, tipo,
// seletor de dono e rodape com contas/acoes).
export function SkeletonDivisoes() {
  return (
    <RaizEsqueleto nome="divisoes" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 3 }, (_, i) => (
        <div key={i} className="card p-5">
          <div className="flex items-center gap-2">
            <SkeletonLinha className="h-2.5 w-2.5 rounded-full" />
            <SkeletonLinha className="h-4 w-24" />
          </div>
          <SkeletonLinha className="mt-2 h-3 w-16" />
          <SkeletonLinha className="mt-4 h-3 w-10" />
          <SkeletonLinha className="mt-1 h-9 w-full" />
          <div className="mt-3 flex items-center justify-between border-t border-pine/8 pt-2">
            <SkeletonLinha className="h-4 w-20" />
            <SkeletonLinha className="h-4 w-14" />
          </div>
        </div>
      ))}
    </RaizEsqueleto>
  );
}

// Contas e cartoes: cards de conta com saldo e composicao.
export function SkeletonContas() {
  return (
    <RaizEsqueleto nome="contas" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 3 }, (_, i) => (
        <div key={i} className="card p-5">
          <div className="flex items-center justify-between">
            <SkeletonLinha className="h-4 w-28" />
            <SkeletonLinha className="h-5 w-16" />
          </div>
          <SkeletonLinha className="mt-3 h-8 w-32" />
          <div className="mt-3 space-y-2 border-t border-pine/8 pt-3">
            <SkeletonLinha className="h-3 w-full" />
            <SkeletonLinha className="h-3 w-4/5" />
            <SkeletonLinha className="h-3 w-3/5" />
          </div>
        </div>
      ))}
    </RaizEsqueleto>
  );
}

// Limites: grade de cards de orcamento com barra de uso.
export function SkeletonLimites() {
  return (
    <RaizEsqueleto nome="limites" className="grid gap-4 sm:grid-cols-2">
      {Array.from({ length: 2 }, (_, i) => (
        <div key={i} className="card p-5">
          <SkeletonLinha className="h-4 w-32" />
          <SkeletonLinha className="mt-1 h-3 w-20" />
          <div className="mt-3 flex items-center justify-between">
            <SkeletonLinha className="h-4 w-20" />
            <SkeletonLinha className="h-4 w-24" />
          </div>
          <SkeletonLinha className="mt-2 h-2 w-full rounded-full" />
          <SkeletonLinha className="mt-2 h-3 w-28" />
        </div>
      ))}
    </RaizEsqueleto>
  );
}

// Categorias: linhas de regra (padrao -> categoria).
export function SkeletonRegras() {
  return (
    <RaizEsqueleto nome="regras" className="card p-5">
      <div className="space-y-3">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="flex items-center gap-3">
            <SkeletonLinha className="h-9 w-1/3" />
            <SkeletonLinha className="h-4 w-4" />
            <SkeletonLinha className="h-9 w-1/3" />
            <SkeletonLinha className="ml-auto h-4 w-12" />
          </div>
        ))}
      </div>
    </RaizEsqueleto>
  );
}

// Formulario generico (Lancar, Gerar extrato): rotulo + campo por bloco.
export function SkeletonFormulario({ nome, campos = 4 }: { nome: string; campos?: number }) {
  return (
    <RaizEsqueleto nome={nome} className="card space-y-4 p-5">
      {Array.from({ length: campos }, (_, i) => (
        <div key={i}>
          <SkeletonLinha className="h-3 w-24" />
          <SkeletonLinha className="mt-1.5 h-10 w-full" />
        </div>
      ))}
      <SkeletonLinha className="h-10 w-full" />
    </RaizEsqueleto>
  );
}

// Um seletor sozinho (Importar extrato: escolher a conta).
export function SkeletonSelect({ nome }: { nome: string }) {
  return (
    <RaizEsqueleto nome={nome}>
      <SkeletonLinha className="h-10 w-full" />
    </RaizEsqueleto>
  );
}

// Dividir gastos: card de resumo do acerto + linhas por pessoa.
export function SkeletonAcerto() {
  return (
    <RaizEsqueleto nome="acerto" className="space-y-4">
      <div className="card p-5">
        <SkeletonLinha className="h-3 w-32" />
        <SkeletonLinha className="mt-3 h-8 w-40" />
        <SkeletonLinha className="mt-2 h-3 w-56" />
      </div>
      {Array.from({ length: 2 }, (_, i) => (
        <div key={i} className="card p-5">
          <div className="flex items-center justify-between">
            <SkeletonLinha className="h-4 w-24" />
            <SkeletonLinha className="h-5 w-20" />
          </div>
          <div className="mt-3 space-y-2">
            <SkeletonLinha className="h-3 w-full" />
            <SkeletonLinha className="h-3 w-4/5" />
          </div>
        </div>
      ))}
    </RaizEsqueleto>
  );
}

// Reparar importacoes: linhas de candidatos com acoes.
export function SkeletonCandidatos() {
  return (
    <RaizEsqueleto nome="candidatos" className="space-y-3">
      {Array.from({ length: 3 }, (_, i) => (
        <div key={i} className="card p-5">
          <div className="flex items-center justify-between">
            <SkeletonLinha className="h-4 w-40" />
            <SkeletonLinha className="h-5 w-20" />
          </div>
          <SkeletonLinha className="mt-2 h-3 w-3/4" />
          <div className="mt-3 flex gap-2">
            <SkeletonLinha className="h-9 w-28" />
            <SkeletonLinha className="h-9 w-24" />
          </div>
        </div>
      ))}
    </RaizEsqueleto>
  );
}

// Minha casa: linhas de membros + card da chave Pix.
export function SkeletonMinhaCasa() {
  return (
    <RaizEsqueleto nome="minha-casa" className="space-y-6">
      <div className="card p-5">
        <SkeletonLinha className="h-4 w-28" />
        <div className="mt-4 space-y-3">
          {Array.from({ length: 2 }, (_, i) => (
            <div key={i} className="flex items-center gap-3">
              <SkeletonLinha className="h-9 w-9 rounded-full" />
              <div className="flex-1">
                <SkeletonLinha className="h-4 w-32" />
                <SkeletonLinha className="mt-1 h-3 w-44" />
              </div>
              <SkeletonLinha className="h-5 w-16" />
            </div>
          ))}
        </div>
      </div>
      <div className="card p-5">
        <SkeletonLinha className="h-4 w-24" />
        <SkeletonLinha className="mt-3 h-10 w-full" />
        <SkeletonLinha className="mt-3 h-9 w-32" />
      </div>
    </RaizEsqueleto>
  );
}
