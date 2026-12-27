import Link from "next/link";
import { NOVIDADES_3_0, VERSAO_ATUAL } from "@/lib/novidades";
import LogoWe from "@/components/LogoWe";

export const metadata = {
  title: `WeFinance ${VERSAO_ATUAL} — o que mudou`,
  description:
    "Documentação da versão 3.0 do WeFinance: o que mudou para você, em linguagem simples.",
};

export default function Versao30() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <LogoWe variante="fundo-claro" className="h-9 w-auto" />
      <p className="eyebrow mt-5">WeFinance · versão {VERSAO_ATUAL}</p>
      <h1 className="mt-2 font-serif text-3xl leading-tight">
        A 3.0 deixa o WeFinance mais simples de usar, no celular e no
        computador
      </h1>
      <p className="mt-4 text-sm leading-relaxed text-sage">
        Cálculos, faturas, cartões e lançamento foram refeitos para bater
        com o banco e caber na rotina: saldo disponível de verdade, fatura
        sempre completa e lançamento em poucos toques. A base continua a
        mesma: casa e divisões, colaboração, isolamento entre casas, metas
        e limites. O que não fazia sentido ou duplicava foi retirado da
        frente; nomes de menus viraram linguagem do dia a dia.
      </p>

      <div className="mt-6 rounded-2xl border border-pine/10 bg-cream p-4">
        <h2 className="text-sm font-semibold">Como testar</h2>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-sage">
          <li>Entre com o usuário de teste que você recebeu (dados 100% fictícios, casa separada).</li>
          <li>No celular, confira o Início, deslize os cards de cartão e toque em Ver fatura.</li>
          <li>Toque em conta, cartão, cofrinho e numa linha do extrato: tudo abre por cima.</li>
          <li>Lance uma despesa dividida e veja o pop-up de cobrança no WhatsApp.</li>
          <li>Abra o sininho: vencimentos primeiro, novidades da 3.0 depois.</li>
          <li>Gere o extrato em PDF e importe um extrato de exemplo.</li>
        </ol>
        <Link
          href="/login"
          className="mt-4 inline-block rounded-xl bg-pine px-4 py-2 text-sm font-semibold text-cream"
        >
          Entrar para testar
        </Link>
      </div>

      <h2 className="mt-8 font-serif text-2xl">Tudo o que mudou</h2>
      <div className="mt-4 space-y-5">
        {NOVIDADES_3_0.map((item) => (
          <section key={item.titulo}>
            <h3 className="text-base font-semibold">{item.titulo}</h3>
            <p className="mt-1 text-sm leading-relaxed text-sage">{item.texto}</p>
          </section>
        ))}
      </div>

      <h2 className="mt-8 font-serif text-2xl">Regras que mandam nos números</h2>
      <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-sage">
        <li>Saldo disponível = contas (sem cofrinho) − pendentes do mês − faturas fechadas/abertas não pagas.</li>
        <li>Cofrinho fica fora do disponível e dentro do patrimônio.</li>
        <li>Transferência e pagamento de fatura não entram no resultado do mês.</li>
        <li>Todo lançamento em cartão entra na fatura; fixa de cartão não vira conta solta.</li>
        <li>O sinal vem do tipo: receita/salário positivo sem digitar menos; estorno abate a despesa.</li>
        <li>Start de controle (D0): o passado anterior ao corte não suja saldo, resultado, pendentes nem faturas.</li>
        <li>Fatura é sempre completa no Extrato, no PDF e no CSV — o período só escolhe quais faturas entram.</li>
        <li>Listas sempre decrescentes, agrupadas por dia; vencimentos do mais urgente primeiro.</li>
      </ul>

      <p className="mt-8 text-xs leading-relaxed text-sage">
        Ambiente de teste do clone: os dados da casa de teste são fictícios
        e não se misturam com nenhuma casa real.
      </p>
    </main>
  );
}
