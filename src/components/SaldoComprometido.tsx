"use client";

// Saldo comprometido (1.4.0): a resposta do "posso gastar?".
//
// O numero grande e' a sobra de verdade - o saldo depois de reservar
// tudo que ja tem destino. A conta fica visivel logo abaixo, linha a
// linha, porque um numero de dinheiro sem a conta nao da para
// conferir (mesma regra do card de Patrimonio).

import { useState } from "react";
import Link from "next/link";
import Money from "@/components/Money";
import { formatDateBR, rotuloMesCurto } from "@/lib/formato";

export type SaldoDados = {
  saldoContas: number;
  pendentes: number;
  faturasFechadas: number;
  faturaAberta: number;
  disponivel: number;
  cofrinho?: number;
  podeGastarPorDia: number;
  diasRestantes: number;
  /** BUG-09: divisao ate o proximo recebimento, quando ha receita fixa. */
  basePodeGastar?: "proximo_recebimento" | "fim_do_mes";
  proximaReceitaEm?: string | null;
  comprometidoPct: number;
  vencendoEm7Dias: { descricao: string; valor: number; vencimento: string; tipo: string }[];
  projecao: { month: string; comprometido: number; saldoProjetado: number }[];
};

function LinhaConta({
  rotulo,
  dica,
  valor,
  sinal,
}: {
  rotulo: string;
  dica: string;
  valor: number;
  sinal: "+" | "−" | "=";
}) {
  return (
    <li className="flex items-baseline justify-between gap-3">
      <span className="min-w-0">
        <span className="mr-1.5 text-sage">{sinal}</span>
        {rotulo}
        <span className="block pl-5 text-xs text-sage">{dica}</span>
      </span>
      <Money valor={valor} fluxo="neutro" semCor />
    </li>
  );
}

export default function SaldoComprometido({ dados }: { dados?: SaldoDados }) {
  const [aberto, setAberto] = useState(false);
  if (!dados) return null;

  const negativo = dados.disponivel < 0;
  const pctBarra = Math.min(100, Math.max(0, dados.comprometidoPct));

  return (
    <section className="card p-5">
      {/* VIS-15: no celular os dois blocos lado a lado espremiam os
          textos ("Pode gastar por dia" quebrava). Empilha no celular e
          so volta a ficar lado a lado do sm em diante. */}
      <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="eyebrow">Saldo disponível</p>
          <p className={`mt-2 font-serif text-4xl ${negativo ? "text-clay" : ""}`}>
            <Money valor={dados.disponivel} fluxo="auto" />
          </p>
          {(dados.cofrinho ?? 0) > 0 && (
            <p className="mt-1 text-sm text-sage">
              Cofrinho de <Money valor={dados.cofrinho ?? 0} fluxo="neutro" semCor /> guardado — fora do saldo disponível, dentro do patrimônio.
            </p>
          )}
          <p className="mt-1 text-sm text-sage">
            {negativo
              ? "Falta dinheiro para os compromissos deste mês — o que já tem destino passou do saldo."
              : "Contas sem cofrinho − pendentes do mês − faturas. É o que dá para gastar sem faltar para os compromissos."}
          </p>
        </div>
        <div className="min-w-0 sm:text-right">
          <p className="eyebrow">Pode gastar por dia</p>
          <p className="mt-2 font-serif text-3xl">
            <Money valor={dados.podeGastarPorDia} fluxo="neutro" semCor />
          </p>
          <p className="mt-1 text-xs text-sage">
            {dados.basePodeGastar === "proximo_recebimento" && dados.proximaReceitaEm
              ? `sobra ÷ ${dados.diasRestantes} dia${dados.diasRestantes === 1 ? "" : "s"} até o próximo recebimento (${formatDateBR(dados.proximaReceitaEm)})`
              : `sobra ÷ ${dados.diasRestantes} dia${dados.diasRestantes === 1 ? "" : "s"} que falta${dados.diasRestantes === 1 ? "" : "m"} no mês`}
          </p>
        </div>
      </div>

      <div className="mt-4">
        <div
          className="h-2 w-full overflow-hidden rounded-full bg-pine/10"
          role="progressbar"
          aria-valuenow={pctBarra}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${dados.comprometidoPct}% do saldo já está comprometido`}
        >
          <div
            className={`h-full ${negativo ? "bg-clay" : "bg-honey"}`}
            style={{ width: `${pctBarra}%` }}
          />
        </div>
        <p className="mt-1.5 text-xs text-sage">
          {dados.comprometidoPct}% do saldo nas contas já está comprometido
          {negativo ? " — passou de 100%: os compromissos são maiores que o saldo." : "."}
        </p>
      </div>

      <button
        onClick={() => setAberto((v) => !v)}
        aria-expanded={aberto}
        className="link-honey mt-3 whitespace-nowrap text-xs"
      >
        {aberto ? "Esconder a conta" : "Ver a conta"}
      </button>

      {aberto && (
        <ul className="mt-3 space-y-2 border-t border-pine/10 pt-3 text-sm">
          <LinhaConta
            rotulo="Saldo nas contas"
            dica="Banco, poupança, dinheiro e investimentos (cartão não guarda dinheiro)"
            valor={dados.saldoContas}
            sinal="+"
          />
          <LinhaConta
            rotulo="Contas e parcelas a pagar"
            dica="O que vence até o fim do mês e ainda não foi pago"
            valor={dados.pendentes}
            sinal="−"
          />
          <LinhaConta
            rotulo="Faturas fechadas"
            dica="Cartão que já fechou e ainda não foi pago"
            valor={dados.faturasFechadas}
            sinal="−"
          />
          <LinhaConta
            rotulo="Fatura aberta (reserva)"
            dica="Compras já feitas no cartão, esperando fechar"
            valor={dados.faturaAberta}
            sinal="−"
          />
          <li className="flex items-baseline justify-between gap-3 border-t border-pine/15 pt-2 font-semibold">
            <span>
              <span className="mr-1.5 text-sage">=</span>Saldo disponível
            </span>
            <Money valor={dados.disponivel} fluxo="auto" />
          </li>
        </ul>
      )}

      {dados.vencendoEm7Dias.length > 0 && (
        <div className="mt-4 border-t border-pine/10 pt-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-sage">
            Vencendo nos próximos 7 dias
          </p>
          <ul className="mt-2 space-y-1.5 text-sm">
            {dados.vencendoEm7Dias.map((v, i) => (
              <li key={`${v.descricao}-${i}`} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 flex-1 truncate">
                  {v.descricao}
                  <span className="ml-1.5 text-xs text-sage">
                    {v.tipo} · vence {formatDateBR(v.vencimento)}
                  </span>
                </span>
                <Money valor={v.valor} fluxo="saida" />
              </li>
            ))}
          </ul>
          <Link href="/vencimentos" className="link-honey mt-2 inline-block text-xs">
            Ver tudo que vence
          </Link>
        </div>
      )}

      {dados.projecao.length > 0 && (
        <div className="mt-4 border-t border-pine/10 pt-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-sage">
            Próximos meses, se nada mais entrar
          </p>
          <p className="mt-1 text-xs text-sage">
            Só compromissos já conhecidos: contas fixas e parcelas lançadas. Nenhuma receita
            inventada.
          </p>
          <ul className="mt-2 space-y-1.5 text-sm">
            {dados.projecao.map((p) => (
              <li key={p.month} className="flex items-baseline justify-between gap-3">
                <span>
                  {rotuloMesCurto(p.month)}
                  <span className="ml-1.5 text-xs text-sage">
                    compromissos de <Money valor={p.comprometido} fluxo="neutro" semCor />
                  </span>
                </span>
                <span className={p.saldoProjetado < 0 ? "font-medium text-clay" : ""}>
                  <Money valor={p.saldoProjetado} fluxo="auto" />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
