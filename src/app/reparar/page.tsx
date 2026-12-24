"use client";

import { useCallback, useEffect, useState } from "react";
import NavBar from "@/components/NavBar";
import ErroBanner from "@/components/ErroBanner";
import Money from "@/components/Money";
import { SkeletonCandidatos } from "@/components/Skeleton";
import { getJson, postJson, mensagemDeErro } from "@/lib/http";

// Reparo assistido (2.2.0 Fatia 2): importacoes antigas gravaram
// transferencias entre contas como receita+despesa e pagamentos de
// fatura como despesa nova, inflando o resultado do mes. Aqui o
// sistema mostra os candidatos e a pessoa confirma item a item -
// nada muda sem confirmacao, e tudo tem Desfazer.

type Lancamento = {
  id: string;
  descricao: string;
  data: string;
  valor: number;
  contaId: string;
  contaNome: string | null;
};

type Fatura = {
  cartaoId: string;
  cartaoNome: string | null;
  mesFatura: string;
  fechamento: string;
  vencimento: string;
  total: number;
  restante: number;
  confianca: "exata" | "provavel";
};

type Candidato = {
  chave: string;
  tipo: "transferencia" | "fatura" | "ambiguo" | "duplicado";
  valor: number;
  motivo: string;
  saida: Lancamento;
  entrada: Lancamento | null;
  fatura: Fatura | null;
};

type ResumoMes = {
  mes: string;
  entrouAntes: number;
  saiuAntes: number;
  entrouDepois: number;
  saiuDepois: number;
};

type Conversao = {
  id: string;
  tipo: string;
  descricao: string | null;
  valor: number | null;
  criadoEm: string;
  desfeitoEm: string | null;
};

type Resposta = {
  candidatos: Candidato[];
  revisaoManual: (Lancamento & { motivo: string })[];
  resumoMeses: ResumoMes[];
  conversoes: Conversao[];
};

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

function nomeMes(mes: string): string {
  const [ano, m] = mes.split("-").map(Number);
  return `${MESES[m - 1]}/${ano}`;
}

function dataBR(data: string): string {
  const [ano, m, d] = data.split("-");
  return `${d}/${m}/${ano}`;
}

export default function RepararPage() {
  const [dados, setDados] = useState<Resposta | null>(null);
  const [erro, setErro] = useState("");
  const [agindo, setAgindo] = useState<string | null>(null);
  const [aviso, setAviso] = useState("");

  const carregar = useCallback(async () => {
    try {
      setDados(await getJson<Resposta>("/api/reparo"));
    } catch (e) {
      setErro(mensagemDeErro(e));
    }
  }, []);

  useEffect(() => {
    carregar();
  }, [carregar]);

  async function agir(chave: string, body: Record<string, unknown>, mensagem: string) {
    setAgindo(chave);
    setErro("");
    try {
      await postJson("/api/reparo", body);
      setAviso(mensagem);
      await carregar();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setAgindo(null);
    }
  }

  function aplicarTransferencia(c: Candidato) {
    agir(
      c.chave,
      { acao: "aplicar", tipo: "transferencia", chave: c.chave, saidaId: c.saida.id, entradaId: c.entrada?.id },
      "Pronto: virou transferência e saiu do resultado do mês. Dá para desfazer abaixo."
    );
  }

  function aplicarFatura(c: Candidato) {
    agir(
      c.chave,
      {
        acao: "aplicar",
        tipo: "pagamento_fatura",
        chave: c.chave,
        saidaId: c.saida.id,
        cartaoId: c.fatura?.cartaoId,
        mesFatura: c.fatura?.mesFatura,
      },
      "Pronto: vinculado à fatura. A despesa saiu do resultado e a fatura consta paga."
    );
  }

  function aplicarDuplicado(c: Candidato) {
    agir(
      c.chave,
      {
        acao: "aplicar",
        tipo: "duplicado",
        chave: c.chave,
        saidaId: c.saida.id,
        cartaoId: c.fatura?.cartaoId,
        mesFatura: c.fatura?.mesFatura,
      },
      "Duplicado excluído e saldo devolvido. Dá para desfazer abaixo."
    );
  }

  function manterSeparado(c: Candidato) {
    agir(
      c.chave,
      { acao: "recusar", chave: c.chave },
      "Entendido: fica como está e não sugerimos de novo."
    );
  }

  return (
    <div className="min-h-screen">
      <NavBar />
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-8">
        <header className="space-y-2">
          <h1 className="text-2xl font-semibold text-ink">Reparar importações</h1>
          <p className="text-sm text-sage">
            Algumas importações antigas gravaram transferências entre suas contas como
            receita e despesa, e pagamentos de fatura como gasto novo. Isso infla o
            resultado do mês. Abaixo estão os candidatos: confirme item a item o que
            é transferência ou pagamento de fatura. Nada muda sem a sua confirmação,
            os saldos das contas não mudam, e tudo tem Desfazer.
          </p>
        </header>

        {erro && <ErroBanner mensagem={erro} />}
        {aviso && (
          <p className="rounded-lg border border-pine/30 bg-pine/[0.06] px-4 py-3 text-sm text-ink">{aviso}</p>
        )}

        {!dados && !erro && <SkeletonCandidatos />}

        {dados && dados.candidatos.length === 0 && (
          <p className="rounded-lg border border-pine/20 bg-pine/[0.04] px-4 py-3 text-sm text-ink">
            Nenhum par para reparar agora. Suas importações estão consistentes.
          </p>
        )}

        {dados && dados.resumoMeses.length > 0 && (
          <section className="space-y-2">
            <h2 className="eyebrow">Se confirmar todos</h2>
            <div className="space-y-1 rounded-lg border border-pine/20 bg-pine/[0.04] px-4 py-3 text-sm text-ink">
              {dados.resumoMeses.map((r) => (
                <p key={r.mes}>
                  <strong className="capitalize">{nomeMes(r.mes)}</strong> — Entrou{" "}
                  <Money valor={r.entrouAntes} /> → <Money valor={r.entrouDepois} /> · Saiu{" "}
                  <Money valor={r.saiuAntes} /> → <Money valor={r.saiuDepois} /> · Resultado{" "}
                  <Money valor={r.entrouAntes - r.saiuAntes} /> →{" "}
                  <Money valor={r.entrouDepois - r.saiuDepois} />
                </p>
              ))}
              <p className="text-xs text-sage">
                Meses com importação ainda parcial fecham por completo quando o restante do histórico entrar.
              </p>
            </div>
          </section>
        )}

        {dados && dados.candidatos.length > 0 && (
          <section className="space-y-3">
            <h2 className="eyebrow">Candidatos ({dados.candidatos.length})</h2>
            {dados.candidatos.map((c) => (
              <div key={c.chave} className="space-y-3 rounded-lg border border-honey/40 bg-honey/[0.06] px-4 py-3 text-sm">
                <p className="text-ink">
                  {(c.tipo === "transferencia" || c.tipo === "ambiguo") && c.entrada && (
                    <>
                      <strong>{c.saida.descricao}</strong> ({c.saida.contaNome}, {dataBR(c.saida.data)}) e{" "}
                      <strong>{c.entrada.descricao}</strong> ({c.entrada.contaNome}, {dataBR(c.entrada.data)}) —{" "}
                      <Money valor={c.valor} />. {c.motivo}.
                    </>
                  )}
                  {(c.tipo === "fatura" || c.tipo === "duplicado") && c.fatura && (
                    <>
                      <strong>{c.saida.descricao}</strong> ({c.saida.contaNome}, {dataBR(c.saida.data)}) —{" "}
                      <Money valor={c.valor} />. {c.motivo} Fatura de {nomeMes(c.fatura.mesFatura)} do{" "}
                      {c.fatura.cartaoNome} (total <Money valor={c.fatura.total} />, falta{" "}
                      <Money valor={c.fatura.restante} />, vence {dataBR(c.fatura.vencimento)}).
                    </>
                  )}
                  {c.tipo === "ambiguo" && c.fatura && (
                    <>
                      {" "}Também casa com a fatura de {nomeMes(c.fatura.mesFatura)} do {c.fatura.cartaoNome}{" "}
                      (falta <Money valor={c.fatura.restante} />).
                    </>
                  )}
                </p>
                <div className="flex flex-wrap gap-2">
                  {(c.tipo === "transferencia" || c.tipo === "ambiguo") && (
                    <button disabled={agindo === c.chave} onClick={() => aplicarTransferencia(c)} className="btn-primary">
                      É transferência
                    </button>
                  )}
                  {(c.tipo === "fatura" || c.tipo === "ambiguo") && (
                    <button disabled={agindo === c.chave} onClick={() => aplicarFatura(c)} className="btn-primary">
                      É pagamento de fatura
                    </button>
                  )}
                  {c.tipo === "duplicado" && (
                    <button disabled={agindo === c.chave} onClick={() => aplicarDuplicado(c)} className="btn-primary">
                      Excluir duplicado
                    </button>
                  )}
                  <button disabled={agindo === c.chave} onClick={() => manterSeparado(c)} className="btn-ghost">
                    Manter separado
                  </button>
                </div>
              </div>
            ))}
          </section>
        )}

        {dados && dados.revisaoManual.length > 0 && (
          <section className="space-y-2">
            <h2 className="eyebrow">Precisa de revisão manual</h2>
            <div className="space-y-1 rounded-lg border border-pine/20 px-4 py-3 text-sm text-sage">
              {dados.revisaoManual.map((r) => (
                <p key={r.id}>
                  <strong className="text-ink">{r.descricao}</strong> ({r.contaNome}, {dataBR(r.data)}) —{" "}
                  <Money valor={r.valor} />: {r.motivo}.
                </p>
              ))}
            </div>
          </section>
        )}

        {dados && dados.conversoes.length > 0 && (
          <section className="space-y-2">
            <h2 className="eyebrow">Reparos feitos</h2>
            <div className="space-y-2">
              {dados.conversoes.map((conv) => (
                <div key={conv.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-pine/20 px-4 py-3 text-sm">
                  <p className="text-ink">
                    {conv.descricao ?? conv.tipo}
                    {conv.valor != null && <> — <Money valor={conv.valor} /></>}
                    {conv.desfeitoEm && <span className="text-sage"> (desfeito)</span>}
                  </p>
                  {!conv.desfeitoEm && (
                    <button
                      disabled={agindo === conv.id}
                      onClick={() => agir(conv.id, { acao: "desfazer", conversaoId: conv.id }, "Reparo desfeito: voltou ao estado anterior.")}
                      className="btn-ghost"
                    >
                      Desfazer
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
