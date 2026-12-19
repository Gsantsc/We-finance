import { describe, expect, it } from "vitest";
import { sincronizarPluggy, type PluggySyncDeps } from "@/lib/pluggySync";
import { ApiError } from "@/lib/errors";
import fixture from "../fixtures/pluggy/respostas.json";

// Repo falso com a MESMA semantica do repo real (unicidade global dos
// ids Pluggy + travas de casa). A semantica real contra o Postgres e
// provada no roteiro de integracao com banco descartavel; aqui o que
// esta sob teste e a orquestracao com respostas gravadas, sem rede.
function criarRepoFalso() {
  const contas = new Map<string, { id: string; householdId: string; pluggyAccountId: string }>();
  const transacoes = new Map<string, { id: string; householdId: string; pluggyTransactionId: string; categoryId: string | null }>();
  const categorias = new Map<string, { id: string; householdId: string | null }>();
  let seq = 0;

  const deps: PluggySyncDeps = {
    listItems: async () => fixture.items as any,
    listAccounts: async (itemId) => (fixture.accounts as any)[itemId] ?? [],
    listTransactions: async (accountId) => (fixture.transactions as any)[accountId] ?? [],
    upsertPluggyAccount: (async (householdId: string, a: any) => {
      const existente = [...contas.values()].find((c) => c.pluggyAccountId === a.pluggyAccountId);
      if (existente && existente.householdId !== householdId) {
        throw new ApiError("Esta conta do banco já está vinculada a outra casa no WeFinance.", 409);
      }
      if (existente) return { id: existente.id };
      const conta = { id: `conta-${++seq}`, householdId, pluggyAccountId: a.pluggyAccountId };
      contas.set(conta.id, conta);
      return { id: conta.id };
    }) as any,
    upsertCategoryByName: (async (name: string, _icon: string, _inc: boolean, householdId?: string | null) => {
      const chave = `${householdId ?? "padrao"}:${name.toLowerCase()}`;
      if (!categorias.has(chave)) categorias.set(chave, { id: `cat-${++seq}`, householdId: householdId ?? null });
      return categorias.get(chave);
    }) as any,
    upsertPluggyTransaction: (async (householdId: string, t: any) => {
      const conta = contas.get(t.accountId);
      if (!conta || conta.householdId !== householdId) throw new ApiError("Conta não encontrada", 404);
      const existente = [...transacoes.values()].find((x) => x.pluggyTransactionId === t.pluggyTransactionId);
      if (existente) {
        if (existente.householdId !== householdId) return "ignorada-outra-casa";
        existente.categoryId = t.categoryId ?? null;
        return "atualizada";
      }
      transacoes.set(t.pluggyTransactionId, {
        id: `tx-${++seq}`,
        householdId,
        pluggyTransactionId: t.pluggyTransactionId,
        categoryId: t.categoryId ?? null,
      });
      return "criada";
    }) as any,
  };
  return { deps, contas, transacoes, categorias };
}

describe("sync Pluggy com respostas gravadas (sem rede)", () => {
  it("sincroniza contas e transacoes com classificacao por categoria", async () => {
    const { deps, transacoes, categorias } = criarRepoFalso();
    const r = await sincronizarPluggy("casa-a", deps);
    expect(r.accountsSynced).toBe(2);
    expect(r.transactionsSynced).toBe(4);
    expect(r.transactionsUpdated).toBe(0);
    expect(transacoes.size).toBe(4);
    // Categorias nascem na casa do sync (Salário, Compras, Saúde).
    expect([...categorias.values()].every((c) => c.householdId === "casa-a")).toBe(true);
    expect(categorias.size).toBe(3);
    // Transacao sem categoria da Pluggy fica sem categoria.
    expect(transacoes.get("tx-pluggy-4")?.categoryId).toBeNull();
  });

  it("rodar de novo nao duplica (dedup por pluggy_transaction_id)", async () => {
    const { deps, transacoes } = criarRepoFalso();
    await sincronizarPluggy("casa-a", deps);
    const r2 = await sincronizarPluggy("casa-a", deps);
    expect(r2.transactionsSynced).toBe(0);
    expect(r2.transactionsUpdated).toBe(4);
    expect(transacoes.size).toBe(4);
  });

  it("tentativa cross-household: conta de outra casa interrompe sem escrever nada", async () => {
    const { deps, transacoes, contas } = criarRepoFalso();
    await sincronizarPluggy("casa-a", deps);
    const antes = transacoes.size;

    // A casa B tenta sincronizar as MESMAS contas Pluggy (credenciais
    // globais): a primeira conta ja e da casa A -> 409, nada escrito.
    await expect(sincronizarPluggy("casa-b", deps)).rejects.toMatchObject({ status: 409 });
    expect(transacoes.size).toBe(antes);
    expect([...contas.values()].filter((c) => c.householdId === "casa-b")).toHaveLength(0);
    expect([...transacoes.values()].every((t) => t.householdId === "casa-a")).toBe(true);
  });

  it("transacao ja existente em outra casa e ignorada, nunca atualizada", async () => {
    const { deps, transacoes } = criarRepoFalso();
    await sincronizarPluggy("casa-a", deps);
    const original = transacoes.get("tx-pluggy-1");

    // Casa B com conta propria, mas recebendo um id de transacao que
    // ja existe na casa A: o upsert ignora em vez de atualizar.
    const depsB: PluggySyncDeps = {
      ...deps,
      listAccounts: async () => [
        { id: "acc-pluggy-b", itemId: "item-banco-x", type: "BANK", name: "Conta B", balance: 10 },
      ] as any,
      listTransactions: async () => [
        { id: "tx-pluggy-1", accountId: "acc-pluggy-b", description: "Tentativa de sobrescrever", amount: -999, date: "2026-12-20" },
      ] as any,
    };
    const r = await sincronizarPluggy("casa-b", depsB);
    expect(r.transactionsIgnoredOtherHousehold).toBe(1);
    expect(r.transactionsSynced).toBe(0);
    expect(transacoes.get("tx-pluggy-1")).toBe(original);
  });
});
