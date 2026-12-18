import { describe, it, expect } from "vitest";
import { parseOfx, dataOfx, valorOfx, pareceOfx } from "@/lib/ofx";

const OFX_SGML = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261217120000[-3:BRT]<TRNAMT>-13.50<FITID>abc123<MEMO>PASTELARIA DO ZE</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261218<TRNAMT>5000.00<FITID>sal001<NAME>SALARIO EMPRESA</STMTTRN>
<STMTTRN><TRNTYPE>PAYMENT<DTPOSTED>20261219<TRNAMT>89.90<FITID>pag77<MEMO>BOLETO ENERGIA</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

const OFX_XML = `<?xml version="1.0" encoding="UTF-8"?>
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261220</DTPOSTED><TRNAMT>-45,90</TRNAMT><FITID>x9</FITID><MEMO>UBER</MEMO></STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

describe("parseOfx", () => {
  it("lê OFX SGML (1.x): data, valor, FITID e descrição", () => {
    const linhas = parseOfx(OFX_SGML);
    expect(linhas).toHaveLength(3);
    expect(linhas[0]).toMatchObject({
      date: "2026-12-17",
      amount: -13.5,
      fitid: "abc123",
      description: "PASTELARIA DO ZE",
    });
    expect(linhas[1]).toMatchObject({ amount: 5000, fitid: "sal001" });
  });

  it("TRNTYPE de gasto corrige valor positivo do banco", () => {
    const linhas = parseOfx(OFX_SGML);
    expect(linhas[2].amount).toBe(-89.9);
  });

  it("lê OFX XML (2.x) com vírgula decimal", () => {
    const linhas = parseOfx(OFX_XML);
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ date: "2026-12-20", amount: -45.9, fitid: "x9" });
  });

  it("ignora blocos sem data ou sem valor", () => {
    expect(parseOfx("<STMTTRN><TRNTYPE>DEBIT</STMTTRN>")).toHaveLength(0);
    expect(parseOfx("arquivo qualquer")).toHaveLength(0);
  });

  it("pareceOfx reconhece o formato", () => {
    expect(pareceOfx(OFX_SGML)).toBe(true);
    expect(pareceOfx("data;descricao;valor")).toBe(false);
  });
});

describe("dataOfx e valorOfx", () => {
  it("converte DTPOSTED com hora e fuso", () => {
    expect(dataOfx("20261217120000[-3:BRT]")).toBe("2026-12-17");
    expect(dataOfx("20261301")).toBeNull();
    expect(dataOfx(null)).toBeNull();
  });

  it("converte TRNAMT", () => {
    expect(valorOfx("-13.50")).toBe(-13.5);
    expect(valorOfx("1500,00")).toBe(1500);
    expect(valorOfx("abc")).toBeNull();
  });
});
