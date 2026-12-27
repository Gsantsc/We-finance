{/*
  AVISO — MINUTA PARA REVISÃO DE ADVOGADO:
  Este texto é uma minuta inicial dos Termos de Uso do WeFinance, escrita a
  partir do comportamento atual do produto. Ele NÃO foi revisado por um
  advogado e NÃO deve ser tratado como texto jurídico final. Antes de
  vender o serviço (cobrar de clientes), um advogado precisa revisar,
  ajustar e aprovar este texto — em especial planos/pagamento, limitação
  de responsabilidade e foro. Os campos entre colchetes ([...]) precisam
  ser preenchidos com os dados reais da empresa antes da publicação.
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

export default function Termos() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <h1 className="font-serif text-3xl text-ink">Termos de Uso</h1>
      <p className="mt-4 text-sm leading-relaxed text-ink/85">
        Ao criar uma conta ou usar o WeFinance, você concorda com estes
        Termos de Uso e com a nossa{" "}
        <Link href="/privacidade" className="link-honey">
          Política de Privacidade
        </Link>
        . Se você não concordar, não use o serviço.
      </p>

      <Secao titulo="1. Objeto do serviço">
        <p>
          O WeFinance é um serviço de controle financeiro pessoal e da casa:
          registro de lançamentos (receitas, despesas, contas e cartões),
          organização por casas e ambientes, metas, relatórios e, quando a
          casa opta por conectar, sincronização com instituições financeiras
          por meio de agregador autorizado. O WeFinance é uma ferramenta de
          organização: ele não é banco, instituição de pagamento,
          corretora, nem presta consultoria financeira, contábil ou de
          investimentos. As decisões financeiras são sempre suas.
        </p>
      </Secao>

      <Secao titulo="2. Conta e casas">
        <p>
          Para usar o serviço, você cria uma conta com nome e e-mail e
          define a sua senha pelo link único enviado ao seu e-mail. Você é
          responsável por manter a sua senha em sigilo e por tudo o que for
          feito com a sua conta.
        </p>
        <p>
          As informações financeiras ficam organizadas em casas. Quem cria
          a casa pode convidar outra pessoa para participar dela; quem entra
          numa casa vê os lançamentos daquela casa. Convide apenas pessoas
          da sua confiança: o acesso à casa é compartilhado entre os
          membros dela. Você pode sair de uma casa ou apagar a casa nos
          termos da seção 6.
        </p>
        <p>
          Você deve ter 18 anos ou mais (ou ser emancipado) e fornecer
          informações verdadeiras no cadastro. Contas criadas com dados
          falsos ou para uso ilícito podem ser encerradas.
        </p>
      </Secao>

      <Secao titulo="3. Planos e pagamento (quando houver)">
        <p>
          O serviço pode oferecer planos gratuitos e planos pagos. Quando
          houver plano pago, o preço, o que está incluído, o período e as
          condições de renovação serão mostrados com clareza antes da
          contratação, e nenhuma cobrança será feita sem a sua confirmação.
        </p>
        <p>
          Planos pagos podem ser cancelados a qualquer momento; o
          cancelamento vale para o período seguinte e não gera cobrança
          nova. Eventuais reembolsos seguem o Código de Defesa do
          Consumidor e as condições informadas na contratação.
        </p>
      </Secao>

      <Secao titulo="4. Responsabilidades">
        <p>
          Suas responsabilidades: lançar e conferir as suas informações,
          manter suas credenciais em sigilo, usar o serviço de forma lícita
          e respeitar os direitos de terceiros e dos demais membros da sua
          casa.
        </p>
        <p>
          Nossas responsabilidades: empregar esforços razoáveis para manter
          o serviço funcionando, proteger os dados com login, isolamento
          entre casas e boas práticas de segurança, e avisar sobre mudanças
          relevantes nestes termos. Valores importados ou sincronizados de
          instituições financeiras dependem da fonte: confira os lançamentos
          — divergências devem ser tratadas também com a instituição de
          origem.
        </p>
      </Secao>

      <Secao titulo="5. Dados e privacidade">
        <p>
          O tratamento dos seus dados pessoais é descrito na{" "}
          <Link href="/privacidade" className="link-honey">
            Política de Privacidade
          </Link>
          , que faz parte destes termos. Em resumo: seus lançamentos ficam
          na sua casa, não vendemos seus dados e você pode exportar e
          apagar as suas informações pelo próprio app.
        </p>
      </Secao>

      <Secao titulo="6. Cancelamento e exclusão de dados">
        <p>
          Você pode cancelar a sua conta apagando a sua casa em Minha casa
          › Seus dados, a qualquer momento e sem multa. Ao apagar, a casa
          some do app na hora e entra em um prazo de restauração de 30
          dias: nesse período, quem apagou pode entrar de novo e restaurar
          a casa com todos os dados. Passados os 30 dias sem restauração, a
          exclusão é definitiva e os dados da casa são eliminados, salvo o
          que a lei obrigar a guardar por mais tempo.
        </p>
        <p>
          Também podemos suspender ou encerrar contas que violem estes
          termos ou a lei, com aviso prévio quando isso for possível.
        </p>
      </Secao>

      <Secao titulo="7. Limitação de responsabilidade">
        <p>
          O serviço é fornecido “como está”, com esforços razoáveis de
          disponibilidade, mas sem garantia de funcionamento ininterrupto ou
          livre de erros. Na maior extensão permitida pela lei, não
          respondemos por decisões financeiras tomadas com base nas
          informações exibidas, por dados incorretos lançados ou importados
          de terceiros, nem por indisponibilidades de serviços de terceiros
          (como instituições financeiras e agregadores). Nada nestes termos
          afasta direitos que o Código de Defesa do Consumidor garante a
          você.
        </p>
      </Secao>

      <Secao titulo="8. Alterações, lei aplicável e foro">
        <p>
          Podemos atualizar estes termos; a versão vigente é a publicada
          nesta página, e mudanças relevantes serão avisadas no app ou por
          e-mail. O uso continuado do serviço após a mudança significa
          concordância com a nova versão.
        </p>
        <p>
          Estes termos são regidos pelas leis do Brasil. Fica eleito o foro
          do domicílio do usuário para dirimir qualquer questão decorrente
          destes termos, conforme o Código de Defesa do Consumidor.
        </p>
        <p>
          Dúvidas sobre estes termos: [E-MAIL DE CONTATO].
        </p>
      </Secao>

      <p className="mt-8 text-sm">
        <Link href="/privacidade" className="link-honey">
          Política de Privacidade
        </Link>
        {" · "}
        <Link href="/login" className="link-honey">
          Voltar para a entrada
        </Link>
      </p>
    </main>
  );
}
