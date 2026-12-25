import { describe, expect, it } from "vitest";
import {
  normalizarNomePessoa,
  normalizarTelefoneWhatsApp,
  pixDaMensagem,
} from "@/lib/pessoasContato";
import { linkWhatsApp, mensagemAcertoItem, mensagemAcertoMes } from "@/lib/divisao";

describe("contato da pessoa da divisão", () => {
  it("normaliza nome para casar contato com a divisão", () => {
    expect(normalizarNomePessoa("  Ana   Maria ")).toBe("ana maria");
  });

  it("telefone brasileiro sem DDI ganha 55; com DDI fica; curto é inválido", () => {
    expect(normalizarTelefoneWhatsApp("11 99999-0000")).toBe("5511999990000");
    expect(normalizarTelefoneWhatsApp("+55 (11) 99999-0000")).toBe("5511999990000");
    expect(normalizarTelefoneWhatsApp("123")).toBeNull();
    expect(normalizarTelefoneWhatsApp(null)).toBeNull();
  });

  it("link do WhatsApp abre direto na pessoa quando há telefone", () => {
    expect(linkWhatsApp("oi", "11 99999-0000")).toContain("wa.me/5511999990000?text=oi");
    expect(linkWhatsApp("oi")).toContain("wa.me/?text=oi");
    expect(linkWhatsApp("oi", "123")).toContain("wa.me/?text=oi");
  });

  it("Pix certo conforme quem deve: meu se ela deve, dela se eu devo", () => {
    expect(pixDaMensagem(100, "meu-pix-exemplo", "pix-dela-exemplo")).toBe("meu-pix-exemplo");
    expect(pixDaMensagem(-100, "meu-pix-exemplo", "pix-dela-exemplo")).toBe("pix-dela-exemplo");
    expect(pixDaMensagem(0, "meu-pix-exemplo", "pix-dela-exemplo")).toBeNull();
    expect(pixDaMensagem(-100, "meu-pix-exemplo", null)).toBeNull();
  });

  it("mensagem do mês com saldo negativo traz o Pix da pessoa, não o meu", () => {
    const msg = mensagemAcertoMes(
      {
        pessoa: "Ana",
        aReceberCents: 0,
        aPagarCents: 5000,
        saldoCents: -5000,
        acertadoCents: 0,
        itens: [
          {
            id: "1",
            pessoa: "Ana",
            descricao: "Freela",
            data: "2026-12-10",
            totalCents: 10000,
            parteCents: 5000,
            status: "pendente",
            direcao: "a_pagar",
          },
        ],
      },
      "2026-12",
      { incluirPix: true, pixKey: "meu-pix-exemplo", pixKeyPessoa: "pix-dela-exemplo" }
    );
    expect(msg).toContain("Seu Pix: pix-dela-exemplo");
    expect(msg).not.toContain("meu-pix-exemplo");
  });

  it("mensagem de item a pagar traz o Pix da pessoa", () => {
    const msg = mensagemAcertoItem(
      {
        id: "1",
        pessoa: "Ana",
        descricao: "Freela",
        data: "2026-12-10",
        totalCents: 10000,
        parteCents: 5000,
        status: "pendente",
        direcao: "a_pagar",
      },
      { incluirPix: true, pixKey: "meu-pix-exemplo", pixKeyPessoa: "pix-dela-exemplo" }
    );
    expect(msg).toContain("Seu Pix: pix-dela-exemplo");
  });
});
