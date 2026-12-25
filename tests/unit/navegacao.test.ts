import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ABAS_MOBILE,
  GRUPOS_MAIS,
  GRUPOS_SIDEBAR,
  ITEM_DASHBOARD,
  ITEM_LANCAR,
  ITENS_MAIS,
  ROTAS_PREFETCH_IDLE,
  filtrarGruposNav,
  itemNavAtivo,
  normalizarBusca,
} from "@/lib/navegacao";
import { traduzir } from "@/lib/i18n";

const pt = (chave: Parameters<typeof traduzir>[0]) => traduzir(chave, "pt-BR");

describe("navegacao - abas do celular", () => {
  it("abas laterais sao Inicio, Extrato e Contas e cartoes; centro e Lancar", () => {
    expect(ABAS_MOBILE.map((i) => i.href)).toEqual(["/inicio", "/extrato", "/contas"]);
    expect(ITEM_LANCAR.href).toBe("/novo");
  });

  it("prefetch em idle so das abas + lancar (nao pesa no servidor)", () => {
    expect(ROTAS_PREFETCH_IDLE).toEqual(["/inicio", "/extrato", "/novo", "/contas"]);
  });

  it("Mais nao repete aba e preserva casa/divisao", () => {
    const hrefs = ITENS_MAIS.map((i) => i.href);
    for (const aba of ABAS_MOBILE) expect(hrefs).not.toContain(aba.href);
    // Casa/divisao continuam alcancaveis: dividir, casa e pessoas, minha casa.
    expect(hrefs).toContain("/dividir");
    expect(hrefs).toContain("/casa-e-pessoas");
    expect(hrefs).toContain("/minha-casa");
    // Um item so para vencimentos + recorrencias.
    expect(hrefs).toContain("/vencimentos");
    expect(hrefs).not.toContain("/a-pagar");
    expect(hrefs).not.toContain("/recorrencias");
  });

  it("sidebar tem todas as telas do Mais mais as abas, sem duplicar", () => {
    const hrefs = GRUPOS_SIDEBAR.flatMap((g) => g.itens.map((i) => i.href));
    expect(new Set(hrefs).size).toBe(hrefs.length);
    for (const item of ITENS_MAIS) expect(hrefs).toContain(item.href);
    for (const aba of ABAS_MOBILE) expect(hrefs).toContain(aba.href);
  });

  it("Dashboard e topico proprio no Mais e na sidebar, sem redirect interceptando", () => {
    expect(ITENS_MAIS.map((i) => i.href)).toContain("/dashboard");
    expect(GRUPOS_SIDEBAR.flatMap((g) => g.itens.map((i) => i.href))).toContain("/dashboard");
    expect(itemNavAtivo(ITEM_DASHBOARD, "/dashboard")).toBe(true);
    expect(itemNavAtivo(ITEM_DASHBOARD, "/inicio")).toBe(false);
    // Regressao: /dashboard era apelido antigo do Inicio; o redirect no
    // next.config interceptava a pagina nova e o menu acendia sem navegar.
    const config = readFileSync(new URL("../../next.config.mjs", import.meta.url), "utf8");
    expect(config).not.toMatch(/source:\s*["']\/dashboard["']/);
    // Nenhum item de menu pode ser origem de redirect.
    for (const item of [...ABAS_MOBILE, ITEM_LANCAR, ...ITENS_MAIS]) {
      expect(config).not.toContain(`source: "${item.href}"`);
    }
  });

  it("todo item tem icone e rotulo simples traduzido", () => {
    const todos = [...ABAS_MOBILE, ITEM_LANCAR, ...ITENS_MAIS];
    for (const item of todos) {
      expect(item.icone).toBeTruthy();
      expect(pt(item.label)).not.toBe(item.label);
    }
  });
});

describe("navegacao - busca do Mais", () => {
  it("normaliza acento e caixa", () => {
    expect(normalizarBusca("  Cartões ")).toBe("cartoes");
  });

  it("acha por nome sem acento e mantem o grupo", () => {
    const achados = filtrarGruposNav(GRUPOS_MAIS, "dividir", pt);
    expect(achados).toHaveLength(1);
    expect(achados[0].itens.map((i) => i.href)).toEqual(["/dividir"]);
  });

  it("acha pela descricao e some com grupo vazio", () => {
    const achados = filtrarGruposNav(GRUPOS_MAIS, "pix", pt);
    expect(achados.flatMap((g) => g.itens.map((i) => i.href))).toContain("/minha-casa");
    expect(filtrarGruposNav(GRUPOS_MAIS, "xyzzy", pt)).toEqual([]);
  });

  it("acha vencimentos e recorrencias por sinonimo (fixa, salario, assinatura)", () => {
    for (const termo of ["vencimento", "a pagar", "recorrencia", "fixa", "salario", "assinatura"]) {
      const achados = filtrarGruposNav(GRUPOS_MAIS, termo, pt);
      expect(achados.flatMap((g) => g.itens.map((i) => i.href))).toContain("/vencimentos");
    }
  });

  it("rotas antigas acendem o item unico", () => {
    const item = ITENS_MAIS.find((i) => i.href === "/vencimentos")!;
    expect(pt(item.label)).toBe("A pagar / Fixos e Recorrentes");
    for (const rota of ["/vencimentos", "/a-pagar", "/recorrencias"]) {
      expect(itemNavAtivo(item, rota)).toBe(true);
    }
    expect(itemNavAtivo(item, "/extrato")).toBe(false);
  });

  it("busca vazia devolve todos os grupos", () => {
    expect(filtrarGruposNav(GRUPOS_MAIS, "  ", pt)).toBe(GRUPOS_MAIS);
  });
});
