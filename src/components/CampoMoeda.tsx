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
};

export default function CampoMoeda({
  valor,
  aoMudar,
  permitirNegativo = false,
  placeholder,
  ...resto
}: Props) {
  return (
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
    />
  );
}
