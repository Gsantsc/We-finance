import {
  FINANCE_GLYPHS,
  LOGO_CORES,
  LOGO_LOCKUP,
  LOGO_SIMBOLO,
  WE_GLYPHS,
  type LogoGlyph,
} from "@/lib/logoWe";

type Variante = "fundo-escuro" | "fundo-claro";

function Grupo({
  glyphs,
  x,
  baseline,
  escala,
  cor,
}: {
  glyphs: LogoGlyph[];
  x: number;
  baseline: number;
  escala: number;
  cor: string;
}) {
  return (
    <g transform={`translate(${x} ${baseline}) scale(${escala} ${-escala})`} fill={cor}>
      {glyphs.map((glyph, indice) => (
        <path key={indice} transform={`translate(${glyph.x} 0)`} d={glyph.d} />
      ))}
    </g>
  );
}

/**
 * Logo atual do WeFinance, sem trocar o nome nem redesenhar a marca:
 * o "We" italico dourado que ja assinava o cabecalho, com "Finance" ao lado.
 * `fundo-escuro` para verde-pinho/grafite; `fundo-claro` para marfim/creme.
 */
export default function LogoWe({
  variante = "fundo-escuro",
  simbolo = false,
  semFundo = false,
  className = "",
  titulo = "We Finance",
}: {
  variante?: Variante;
  simbolo?: boolean;
  /** So o "We", sem a placa quadrada (sidebar recolhida no desktop). */
  semFundo?: boolean;
  className?: string;
  titulo?: string;
}) {
  const escuro = variante === "fundo-escuro";
  const corWe = escuro ? LOGO_CORES.honeySoft : LOGO_CORES.honeyDeep;
  const corFinance = escuro ? LOGO_CORES.cream : LOGO_CORES.pine;

  if (simbolo && semFundo) {
    return (
      <svg viewBox="0 0 1120 820" className={className} role="img" aria-label={titulo}>
        <title>{titulo}</title>
        <Grupo
          glyphs={WE_GLYPHS}
          x={LOGO_LOCKUP.weX}
          baseline={LOGO_LOCKUP.baseline}
          escala={1}
          cor={corWe}
        />
      </svg>
    );
  }

  if (simbolo) {
    return (
      <svg viewBox={LOGO_SIMBOLO.viewBox} className={className} role="img" aria-label={titulo}>
        <title>{titulo}</title>
        <defs>
          <linearGradient id={`logo-we-fundo-${variante}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={escuro ? LOGO_CORES.pine700 : LOGO_CORES.cream} />
            <stop offset="1" stopColor={escuro ? LOGO_CORES.pineDeep : LOGO_CORES.ivory} />
          </linearGradient>
        </defs>
        <rect
          width="1024"
          height="1024"
          rx="224"
          fill={`url(#logo-we-fundo-${variante})`}
        />
        <Grupo
          glyphs={WE_GLYPHS}
          x={LOGO_SIMBOLO.x}
          baseline={LOGO_SIMBOLO.baseline}
          escala={LOGO_SIMBOLO.escala}
          cor={corWe}
        />
      </svg>
    );
  }

  return (
    <svg viewBox={LOGO_LOCKUP.viewBox} className={className} role="img" aria-label={titulo}>
      <title>{titulo}</title>
      <Grupo
        glyphs={WE_GLYPHS}
        x={LOGO_LOCKUP.weX}
        baseline={LOGO_LOCKUP.baseline}
        escala={1}
        cor={corWe}
      />
      <Grupo
        glyphs={FINANCE_GLYPHS}
        x={LOGO_LOCKUP.financeX}
        baseline={LOGO_LOCKUP.baseline}
        escala={1}
        cor={corFinance}
      />
    </svg>
  );
}
