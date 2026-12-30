// Icones lineares originais da navegacao: traco simples (stroke),
// grade 24x24, pontas arredondadas, cor herdada (currentColor).
// Desenhados para este app - nenhuma biblioteca de icones.

import type { NomeIconeNav } from "@/lib/navegacao";

export type NomeIcone = NomeIconeNav | "buscar" | "fechar" | "painel" | "sair";

const TRACOS: Record<NomeIcone, React.ReactNode> = {
  // Casa com telhado e porta
  inicio: (
    <>
      <path d="M4 11.5 12 4l8 7.5" />
      <path d="M6 10v9h12v-9" />
      <path d="M10 19v-5h4v5" />
    </>
  ),
  // Barras de grafico subindo
  dashboard: (
    <>
      <path d="M4 20h16" />
      <path d="M7 20v-6M12 20V9M17 20v-9" />
    </>
  ),
  // Folha com linhas de lancamento
  extrato: (
    <>
      <path d="M6 3h9l3 3v15H6z" />
      <path d="M15 3v3h3" />
      <path d="M9 10h6M9 14h6M9 18h4" />
    </>
  ),
  lancar: <path d="M12 5v14M5 12h14" />,
  // Cartao com faixa
  contas: (
    <>
      <rect x="3" y="6" width="18" height="13" rx="2.5" />
      <path d="M3 10h18" />
      <path d="M7 15h4" />
    </>
  ),
  // Quatro quadradinhos (o resto do menu)
  mais: (
    <>
      <rect x="4" y="4" width="7" height="7" rx="2" />
      <rect x="13" y="4" width="7" height="7" rx="2" />
      <rect x="4" y="13" width="7" height="7" rx="2" />
      <rect x="13" y="13" width="7" height="7" rx="2" />
    </>
  ),
  // Calendario com seta circular: vence no mes e se repete
  vencimentosRecorrencias: (
    <>
      <rect x="4" y="6" width="16" height="14" rx="2.5" />
      <path d="M4 10.5h16M8.5 4v4M15.5 4v4" />
      <path d="M9.7 13.8a2.9 2.9 0 0 1 4.6-1" />
      <path d="M14.7 10.9v2.1h-2.1" />
      <path d="M14.3 16.2a2.9 2.9 0 0 1-4.6 1" />
      <path d="M9.3 19.1v-2.1h2.1" />
    </>
  ),
  // Duas pessoas com seta de acerto entre elas
  dividir: (
    <>
      <circle cx="7" cy="8" r="3" />
      <path d="M2.5 20c.6-3 2.3-4.5 4.5-4.5s3.9 1.5 4.5 4.5" />
      <circle cx="17" cy="8" r="3" />
      <path d="M12.5 20c.6-3 2.3-4.5 4.5-4.5s3.9 1.5 4.5 4.5" />
    </>
  ),
  // Barras com teto (limite)
  limites: (
    <>
      <path d="M4 5h16" />
      <path d="M7 20v-7M12 20V9M17 20v-10" />
      <path d="M4 20h16" />
    </>
  ),
  // Alvo
  metas: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="0.5" fill="currentColor" />
    </>
  ),
  // Casa (bem imovel)
  bens: (
    <>
      <path d="M4 11 12 4l8 7" />
      <path d="M6 9.5V20h12V9.5" />
      <path d="M10 20v-5h4v5" />
    </>
  ),
  // Pessoa com casa atras
  casaPessoas: (
    <>
      <path d="M3.5 12 12 4l8.5 8" />
      <circle cx="12" cy="12.5" r="2.6" />
      <path d="M6.5 20c.8-2.6 2.8-4 5.5-4s4.7 1.4 5.5 4" />
    </>
  ),
  // Etiqueta
  categorias: (
    <>
      <path d="M4 4h7l9 9-7 7-9-9z" />
      <circle cx="8" cy="8" r="1.4" />
    </>
  ),
  // Bandeja com seta para dentro
  importar: (
    <>
      <path d="M12 4v9M8 9.5 12 13.5l4-4" />
      <path d="M4 16.5V19a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-2.5" />
    </>
  ),
  // Chave de boca simples
  reparar: (
    <path d="M14.5 6.5a4 4 0 0 1 5.2-3.8l-2.9 2.9 1 2.4 2.4 1a4 4 0 0 1-5.3 4.6L7 21.5a2 2 0 0 1-2.8-2.8l7.9-7.9a4 4 0 0 1 2.4-4.3Z" />
  ),
  // Documento com dobra
  pdf: (
    <>
      <path d="M7 3h7l4 4v14H7z" />
      <path d="M14 3v4h4" />
      <path d="M10 13h5M10 17h5" />
    </>
  ),
  // Chave da casa
  minhaCasa: (
    <>
      <circle cx="8" cy="15" r="4.5" />
      <path d="m11.2 11.8 8-8M16 7l3 3M13.5 9.5l2.5 2.5" />
    </>
  ),
  buscar: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </>
  ),
  fechar: <path d="m6 6 12 12M18 6 6 18" />,
  // Painel lateral
  painel: (
    <>
      <rect x="4" y="5" width="16" height="14" rx="2.5" />
      <path d="M9.5 5v14" />
    </>
  ),
  sair: (
    <>
      <path d="M14 5H7a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h7" />
      <path d="M11 12h9M17 8.5 20.5 12 17 15.5" />
    </>
  ),
};

export default function NavIcon({
  nome,
  tamanho = 22,
  className = "",
}: {
  nome: NomeIcone;
  tamanho?: number;
  className?: string;
}) {
  return (
    <svg
      width={tamanho}
      height={tamanho}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {TRACOS[nome]}
    </svg>
  );
}
