{/*
  AVISO — MINUTA PARA REVISÃO DE ADVOGADO:
  Assim como os Termos de Uso (/termos), este texto é uma minuta inicial,
  escrita a partir do comportamento real do produto (Pacote 1 em diante),
  e precisa de revisão de advogado antes de o serviço ser vendido. Os
  campos entre colchetes ([RAZÃO SOCIAL], [CNPJ], [E-MAIL DE CONTATO])
  precisam ser preenchidos com os dados reais da empresa/controlador —
  nunca invente esses dados.
*/}
import Link from "next/link";

function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <h2 className="font-serif text-xl text-ink">{titulo}</h2>
      <div className="mt-2 space-y-3 text-sm leading-relaxed text-ink/85">{children}</div>
    </section>
  );
}

export default function Privacidade() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <h1 className="font-serif text-3xl text-ink">Privacidade</h1>
      <p className="mt-4 text-sm leading-relaxed text-ink/85">
        Seus lançamentos ficam na sua casa, protegidos por login e isolamento
        entre casas. Não vendemos seus dados. Esta página explica, nos termos
        da Lei Geral de Proteção de Dados (LGPD, Lei nº 13.709/2018), quem é
        o responsável pelos dados, o que é tratado, com quem é compartilhado,
        por quanto tempo fica guardado e quais são os seus direitos.
      </p>

      <Secao titulo="Quem é o responsável (controlador)">
        <p>
          O controlador dos dados pessoais tratados no WeFinance é{" "}
          [RAZÃO SOCIAL], CNPJ [CNPJ], que pode ser contatado pelo e-mail{" "}
          [E-MAIL DE CONTATO].
        </p>
        <p>
          O encarregado pelo tratamento de dados pessoais (DPO) pode ser
          contatado pelo e-mail [E-MAIL DE CONTATO], para qualquer pedido ou
          dúvida sobre os seus dados.
        </p>
      </Secao>

      <Secao titulo="Quais dados tratamos">
        <p>
          Dados de cadastro e acesso: nome, e-mail e senha (guardada apenas
          como hash, nunca em texto puro). Dados financeiros que você lança
          ou importa no app: receitas, despesas, contas, cartões, metas e
          divisões da sua casa. Se a sua casa conectar uma conta por meio do
          agregador financeiro, tratamos também os lançamentos sincronizados
          dessa conexão. Dados técnicos mínimos de sessão são usados para
          manter você conectado.
        </p>
      </Secao>

      <Secao titulo="Contagem anônima de uso">
        <p>
          Contamos apenas ativações e retornos semanais de forma anônima e
          agregada (aparelhos, não pessoas), sem nenhum dado financeiro,
          respeitando o Do Not Track do navegador. Dá para desligar em{" "}
          <Link href="/minha-casa#privacidade" className="link-honey">
            Minha casa › Privacidade
          </Link>
          : o interruptor vale para a casa inteira, em todos os aparelhos, e
          desligado o servidor também ignora a contagem.
        </p>
      </Secao>

      <Secao titulo="Com quem os dados são compartilhados">
        <p>
          Não vendemos seus dados nem os compartilhamos para publicidade.
          Os dados passam apenas pelos fornecedores necessários para o
          serviço funcionar, na condição de operadores: hospedagem da
          aplicação (Vercel), banco de dados (Supabase/PostgreSQL), envio de
          e-mails transacionais de cadastro e recuperação de senha (Resend)
          e, somente quando a sua casa conecta uma conta, o agregador
          financeiro (Pluggy), que acessa a instituição financeira com a sua
          autorização. Fora isso, dados só são compartilhados por ordem
          judicial ou obrigação legal.
        </p>
        <p>
          Dentro da sua casa, os membros dela veem os lançamentos da casa —
          é o funcionamento do produto, descrito nos{" "}
          <Link href="/termos" className="link-honey">
            Termos de Uso
          </Link>
          .
        </p>
      </Secao>

      <Secao titulo="Por quanto tempo guardamos">
        <p>
          Seus dados ficam guardados enquanto a sua conta e a sua casa
          existirem. Se você apagar a casa, ela entra em um prazo de
          restauração de 30 dias (os dados continuam no banco, fora do app,
          só para permitir o desfazer); passados os 30 dias sem restauração,
          os dados da casa são eliminados de forma definitiva, salvo o que a
          lei obrigar a guardar por mais tempo. Você pode baixar tudo em
          JSON e apagar a casa quando quiser, em Minha casa › Seus dados.
        </p>
      </Secao>

      <Secao titulo="Seus direitos (LGPD)">
        <p>
          Como titular, você tem direito a: confirmar se tratamos seus
          dados; acessá-los; corrigir dados incompletos ou desatualizados;
          pedir a portabilidade (no app, a exportação completa em JSON em
          Minha casa › Seus dados); pedir a eliminação dos dados (apagando a
          casa, com o prazo de restauração de 30 dias da seção anterior);
          saber com quem os dados foram compartilhados; e revogar
          consentimentos, como o da contagem anônima de uso e o da conexão
          com o agregador financeiro, que pode ser desfeita a qualquer
          momento.
        </p>
        <p>
          Para exercer qualquer direito que o app não resolva sozinho, fale
          com o encarregado pelo e-mail [E-MAIL DE CONTATO]. Também é seu
          direito peticionar à Autoridade Nacional de Proteção de Dados
          (ANPD).
        </p>
      </Secao>

      <p className="mt-8 text-sm">
        <Link href="/termos" className="link-honey">
          Termos de Uso
        </Link>
        {" · "}
        <Link href="/login" className="link-honey">
          Voltar para a entrada
        </Link>
      </p>
    </main>
  );
}
