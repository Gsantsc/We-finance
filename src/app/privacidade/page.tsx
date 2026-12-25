import Link from "next/link";

// Texto alinhado ao comportamento real (Pacote 1): o contador anonimo tem
// interruptor de verdade em Minha casa > Privacidade, persistido por casa
// e respeitado no cliente e no servidor.
export default function Privacidade() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <h1 className="font-serif text-3xl text-ink">Privacidade</h1>
      <p className="mt-4 text-sm leading-relaxed text-ink/85">
        Seus lançamentos ficam na sua casa, protegidos por login e isolamento
        entre casas. Não vendemos seus dados.
      </p>
      <p className="mt-3 text-sm leading-relaxed text-ink/85">
        Contamos apenas ativações e retornos semanais de forma anônima e
        agregada (aparelhos, não pessoas), sem nenhum dado financeiro,
        respeitando o Do Not Track do navegador. Dá para desligar em{" "}
        <Link href="/minha-casa#privacidade" className="link-honey">
          Minha casa › Privacidade
        </Link>
        : o interruptor vale para a casa inteira, em todos os aparelhos, e
        desligado o servidor também ignora a contagem.
      </p>
      <p className="mt-3 text-sm leading-relaxed text-ink/85">
        Você pode baixar tudo em JSON e apagar a casa quando quiser, em
        Minha casa › Seus dados.
      </p>
      <p className="mt-6 text-sm">
        <Link href="/login" className="link-honey">
          Voltar para a entrada
        </Link>
      </p>
    </main>
  );
}
