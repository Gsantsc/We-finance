"use client";

// Popup imediato ao lançar despesa dividida: enviar a cobrança no
// WhatsApp agora (com prévia editável e Pix opcional) ou "Agora não"
// — a divisão fica no Acerto do mês de qualquer jeito. Quem envia é
// a pessoa, confirmando no WhatsApp; nada sai sozinho.
import { useEffect, useState } from "react";
import Modal from "./Modal";
import { getJson } from "@/lib/http";
import { mensagemAcertoItem, linkWhatsApp } from "@/lib/divisao";
import { moedaAtual, idiomaAtual } from "@/lib/dinheiro";
import CadastrarPixInline from "./CadastrarPixInline";

export type CobrancaDivisao = {
  descricao: string;
  data: string;
  totalCents: number;
  parcelas?: number;
  partes: { nome: string; shareCents: number }[];
};

type PessoaAcerto = { pessoa: string; telefone?: string | null; pixKey?: string | null };

export default function PopupCobrancaDivisao({
  cobranca,
  aoFechar,
}: {
  cobranca: CobrancaDivisao;
  aoFechar: () => void;
}) {
  const [pixKey, setPixKey] = useState<string | null>(null);
  const [pessoas, setPessoas] = useState<PessoaAcerto[]>([]);
  const [incluirPix, setIncluirPix] = useState(true);
  const [editadas, setEditadas] = useState<Record<string, string>>({});
  const [enviadas, setEnviadas] = useState<Record<string, boolean>>({});
  const [erroContatos, setErroContatos] = useState(false);
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    getJson<{ pessoas: PessoaAcerto[]; pixKey: string | null }>(
      `/api/dividir?mes=${cobranca.data.slice(0, 7)}`
    )
      .then((r) => {
        setPixKey(r.pixKey ?? null);
        setPessoas(r.pessoas ?? []);
        setErroContatos(false);
      })
      .catch(() => setErroContatos(true));
  }, [cobranca.data, tentativa]);

  const contato = (nome: string) =>
    pessoas.find((p) => p.pessoa.trim().toLowerCase() === nome.trim().toLowerCase());

  const mensagemDe = (parte: { nome: string; shareCents: number }) =>
    editadas[parte.nome] ??
    mensagemAcertoItem(
      {
        id: "",
        pessoa: parte.nome,
        descricao: cobranca.parcelas && cobranca.parcelas > 1
          ? `${cobranca.descricao} (${cobranca.parcelas}x)`
          : cobranca.descricao,
        data: cobranca.data,
        totalCents: cobranca.totalCents,
        parteCents: parte.shareCents,
        status: "pendente",
        direcao: "a_receber",
      },
      {
        incluirPix,
        pixKey,
        moeda: moedaAtual(),
        idioma: idiomaAtual(),
        linkAcompanhamento:
          typeof window !== "undefined"
            ? `${window.location.origin}/dividir?mes=${cobranca.data.slice(0, 7)}`
            : null,
      }
    );

  return (
    <Modal aberto titulo="Enviar cobrança no WhatsApp?" aoFechar={aoFechar}>
      <div className="space-y-4">
        <p className="text-sm text-ink/75">
          Despesa dividida lançada ✓. Quer avisar agora? A cobrança também fica no Acerto do mês.
        </p>
        {erroContatos && (
          <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-clay/25 bg-clay/8 px-3 py-2 text-sm text-clay">
            <span>⚠ Não consegui carregar telefone e Pix cadastrados — a mensagem pode sair sem eles.</span>
            <button type="button" onClick={() => setTentativa((n) => n + 1)} className="font-semibold underline underline-offset-2">
              Tentar de novo
            </button>
          </div>
        )}
        <label className="flex items-center gap-2 text-sm text-ink/80">
          <input
            type="checkbox"
            checked={incluirPix}
            onChange={(e) => {
              setIncluirPix(e.target.checked);
              setEditadas({});
            }}
          />
          Incluir minha chave Pix
          {!pixKey && <span className="text-sage">(nenhuma cadastrada ainda)</span>}
        </label>
        {incluirPix && !pixKey && (
          <CadastrarPixInline
            aoSalvar={(nova) => {
              setPixKey(nova);
              setIncluirPix(true);
              setEditadas({});
            }}
          />
        )}
        {cobranca.partes.map((parte) => {
          const tel = contato(parte.nome)?.telefone ?? null;
          const texto = mensagemDe(parte);
          return (
            <div key={parte.nome} className="space-y-2 rounded-xl border border-pine/15 bg-pine/[0.03] px-4 py-3">
              <p className="text-sm font-medium text-ink">Para {parte.nome}</p>
              <textarea
                value={texto}
                onChange={(e) => setEditadas({ ...editadas, [parte.nome]: e.target.value })}
                rows={5}
                className="input w-full text-sm"
                aria-label={`Prévia da cobrança para ${parte.nome}`}
              />
              <p className="text-xs text-sage">
                {tel
                  ? `Abre direto na conversa de ${parte.nome}; você confirma o envio lá.`
                  : "Sem telefone cadastrado, o WhatsApp pede para escolher a conversa."}
              </p>
              <a
                href={linkWhatsApp(texto, tel)}
                target="_blank"
                rel="noreferrer"
                onClick={() => setEnviadas({ ...enviadas, [parte.nome]: true })}
                className="btn-primary inline-block"
              >
                {enviadas[parte.nome] ? "Abrir WhatsApp de novo" : `Enviar para ${parte.nome}`}
              </a>
            </div>
          );
        })}
        <button type="button" onClick={aoFechar} className="btn-ghost w-full py-3">
          Agora não
        </button>
      </div>
    </Modal>
  );
}
