"use client";

// Campo de valor unico do app: sempre formatado na moeda escolhida
// (simbolo, milhar e casas decimais do idioma/moeda), ao digitar e ao
// exibir, SEM converter o valor guardado.
//
// Contrato com quem usa: `valor` e o texto canonico do estado
// ("4145.56", "" quando vazio) e `aoMudar` recebe o mesmo formato -
// os parsers existentes (lerValorBR) leem direto. A mascara anda
// pelos centavos: digitar 1, 2, 3 mostra 0,01 -> 0,12 -> 1,23 na
// moeda atual. Colar valor formatado tambem cai certo.

import type { InputHTMLAttributes } from "react";
import {
  canonicoDosCentavos,
  centavosDoTextoCampo,
  formatarCentavosCampo,
  textoCampoMoeda,
} from "@/lib/dinheiro";

type Props = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "value" | "onChange" | "type" | "inputMode"
> & {
  valor: string | number;
  aoMudar: (valorCanonico: string) => void;
  /** Saldo pode ser negativo de verdade; gasto/receita nao (sinal vem do tipo). */
  permitirNegativo?: boolean;
  /**
   * UX-02: a mascara anda pelos centavos e quem digita "4000" esperando
   * quatro mil reais ve R$ 40,00 sem ninguem avisar. Com esta opcao o
   * campo mostra a explicacao fixa logo abaixo dele.
   */
  ajudaCentavos?: boolean;
};

/** Texto do aviso da mascara de centavos (UX-02). */
export const AJUDA_CENTAVOS =
  "Digite só os números: os centavos entram sozinhos (4000 vira R$ 40,00).";

export default function CampoMoeda({
  valor,
  aoMudar,
  permitirNegativo = false,
  ajudaCentavos = false,
  placeholder,
  className,
  ...resto
}: Props) {
  const campo = (
    <input
      {...resto}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      placeholder={placeholder ?? formatarCentavosCampo(0)}
      value={textoCampoMoeda(valor)}
      onChange={(e) =>
        aoMudar(canonicoDosCentavos(centavosDoTextoCampo(e.target.value, permitirNegativo)))
      }
      className={ajudaCentavos ? `${className ?? ""} w-full`.trim() : className}
    />
  );
  if (!ajudaCentavos) return campo;
  return (
    <span className="block min-w-0">
      {campo}
      <span className="mt-1 block text-xs font-normal text-sage">{AJUDA_CENTAVOS}</span>
    </span>
  );
}
