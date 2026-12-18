import { describe, it, expect } from "vitest";
import { lerBoleto, lerCarne, vencimentoDoFator, linhaDigitavelDoCodigo } from "@/lib/boleto";
import { lerNfce, chaveNfceValida, extrairValorDaPaginaSefaz } from "@/lib/nfce";

// Boleto de cobrança válido (banco 341): fator 1671 = 25/12/2026 no ciclo
// novo, valor R$ 120,00. DVs conferidos na montagem do exemplo.
const CODIGO = "34191167100000120001790001043510047910201500";
const LINHA = "34191790010104351004779102015009116710000012000";
const LINHA_2 = "34191790010104351004779102015009117020000005050"; // 25/01/2027, R$ 50,50
const HOJE = "2026-12-18";

describe("lerBoleto", () => {
  it("lê a linha digitável: valor, vencimento e DVs válidos", () => {
    const b = lerBoleto(LINHA, HOJE);
    expect(b).not.toBeNull();
    expect(b!.valorCents).toBe(12000);
    expect(b!.vencimento).toBe("2026-12-25");
    expect(b!.valido).toBe(true);
    expect(b!.codigoBarras).toBe(CODIGO);
    expect(b!.tipo).toBe("cobranca");
  });

  it("lê o código de barras direto (câmera)", () => {
    const b = lerBoleto(CODIGO, HOJE);
    expect(b!.valorCents).toBe(12000);
    expect(b!.vencimento).toBe("2026-12-25");
    expect(b!.valido).toBe(true);
  });

  it("aceita a linha com pontos e espaços", () => {
    const b = lerBoleto("34191.79001 01043.510047 79102.015009 1 16710000012000", HOJE);
    expect(b!.valorCents).toBe(12000);
    expect(b!.valido).toBe(true);
  });

  it("DV errado volta como inválido, sem inventar certeza", () => {
    const adulterada = LINHA.slice(0, 46) + "9";
    const b = lerBoleto(adulterada, HOJE);
    expect(b!.valido).toBe(false);
  });

  it("texto sem código retorna null", () => {
    expect(lerBoleto("pagar a conta de luz", HOJE)).toBeNull();
    expect(lerBoleto("12345", HOJE)).toBeNull();
  });

  it("linhaDigitavelDoCodigo reconstrói a linha", () => {
    expect(linhaDigitavelDoCodigo(CODIGO)).toBe(LINHA);
  });
});

describe("vencimentoDoFator", () => {
  it("fator 0000 = sem vencimento", () => {
    expect(vencimentoDoFator(0, HOJE)).toBeNull();
  });

  it("ciclo novo vence perto de hoje", () => {
    expect(vencimentoDoFator(1671, HOJE)).toBe("2026-12-25");
  });

  it("sem hoje, usa o ciclo clássico (desde 07/10/1997)", () => {
    expect(vencimentoDoFator(9000)).toBe("2022-05-29");
  });
});

describe("lerCarne", () => {
  it("lê várias parcelas, ordena por vencimento e numera", () => {
    const parcelas = lerCarne(`${LINHA_2}\n${LINHA}`, HOJE);
    expect(parcelas).toHaveLength(2);
    expect(parcelas[0]).toMatchObject({ numero: 1, valorCents: 12000, vencimento: "2026-12-25" });
    expect(parcelas[1]).toMatchObject({ numero: 2, valorCents: 5050, vencimento: "2027-01-25" });
  });

  it("não duplica a mesma parcela lida duas vezes", () => {
    expect(lerCarne(`${LINHA} ${LINHA}`, HOJE)).toHaveLength(1);
  });
});

const CHAVE = "35251212345678000195650010000001231123456782";

describe("lerNfce", () => {
  it("valida a chave de acesso pelo DV", () => {
    expect(chaveNfceValida(CHAVE)).toBe(true);
    expect(chaveNfceValida(CHAVE.slice(0, 43) + "0")).toBe(false);
  });

  it("extrai UF, mês, CNPJ e número da chave", () => {
    const n = lerNfce(CHAVE);
    expect(n).toMatchObject({
      uf: "SP",
      mesEmissao: "2025-12",
      cnpj: "12345678000195",
      modelo: "65",
      numero: "123",
    });
  });

  it("lê o valor do QR versão 2 (parâmetro p)", () => {
    const url = `https://www.nfce.fazenda.sp.gov.br/qrcode?p=${CHAVE}|2|1|20251218120000|135.50|0.00|ABC|1|HASH`;
    const n = lerNfce(url);
    expect(n!.valorCents).toBe(13550);
    expect(n!.url).toContain("nfce.fazenda.sp.gov.br");
  });

  it("texto sem chave válida retorna null", () => {
    expect(lerNfce("cupom do mercado")).toBeNull();
  });

  it("extrai valor total da página da SEFAZ (melhor esforço)", () => {
    expect(extrairValorDaPaginaSefaz("<p>Valor total R$ 1.234,56</p>")).toBe(123456);
    expect(extrairValorDaPaginaSefaz("<p>sem valor aqui</p>")).toBeNull();
  });
});
