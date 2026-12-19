// Orquestracao do sync Pluggy, separada da rota para ser testavel com
// respostas gravadas (fixtures) sem rede (2.1.0, Fatia 2).
//
// Garantias que esta camada + o repo dao juntas:
//   * nenhuma transacao e escrita sem a conta E a casa resolvidas - a
//     conta Pluggy e vinculada a casa do sync antes de qualquer
//     lancamento, e o upsert confere a casa de novo;
//   * conta Pluggy ja vinculada a outra casa interrompe o sync com
//     erro claro (409), sem importar extrato alheio;
//   * lancamento que ja existe em outra casa e ignorado, nunca
//     atualizado nem duplicado;
//   * a categoria vinda da Pluggy nasce NA CASA do sync (ou reusa a
//     padrao) - nao polui a lista das outras casas;
//   * rodar o sync duas vezes nao duplica: o dedup e o
//     pluggy_transaction_id unico, com update no lugar.

import {
  listItems,
  listAccounts,
  listTransactions,
  mapAccountType,
  normalizeBalance,
  type PluggyAccount,
  type PluggyItem,
  type PluggyTransaction,
} from "./pluggy";
import {
  upsertPluggyAccount,
  upsertCategoryByName,
  upsertPluggyTransaction,
  type ResultadoPluggyTx,
} from "./repo";

export type PluggySyncDeps = {
  listItems: () => Promise<PluggyItem[]>;
  listAccounts: (itemId: string) => Promise<PluggyAccount[]>;
  listTransactions: (accountId: string) => Promise<PluggyTransaction[]>;
  upsertPluggyAccount: typeof upsertPluggyAccount;
  upsertCategoryByName: typeof upsertCategoryByName;
  upsertPluggyTransaction: typeof upsertPluggyTransaction;
};

export const depsReaisPluggy: PluggySyncDeps = {
  listItems,
  listAccounts,
  listTransactions,
  upsertPluggyAccount,
  upsertCategoryByName,
  upsertPluggyTransaction,
};

export type ResultadoSyncPluggy = {
  accountsSynced: number;
  transactionsSynced: number;
  transactionsUpdated: number;
  transactionsIgnoredOtherHousehold: number;
};

export async function sincronizarPluggy(
  householdId: string,
  deps: PluggySyncDeps = depsReaisPluggy
): Promise<ResultadoSyncPluggy> {
  const items = await deps.listItems();
  let accountsSynced = 0;
  let transactionsSynced = 0;
  let transactionsUpdated = 0;
  let transactionsIgnoredOtherHousehold = 0;

  for (const item of items) {
    const pluggyAccounts = await deps.listAccounts(item.id);

    for (const pa of pluggyAccounts) {
      // Primeiro resolve a conta NA CASA do sync. Se a conta Pluggy ja
      // for de outra casa, upsertPluggyAccount lanca 409 e o sync para
      // aqui - nenhuma transacao foi escrita.
      const account = await deps.upsertPluggyAccount(householdId, {
        name: pa.name,
        type: mapAccountType(pa.type, pa.subtype),
        balance: normalizeBalance(pa.type, pa.balance),
        currency: pa.currencyCode || "BRL",
        institution: item.connector?.name || null,
        pluggyItemId: item.id,
        pluggyAccountId: pa.id,
      });
      accountsSynced += 1;

      const transactions = await deps.listTransactions(pa.id);
      for (const t of transactions) {
        let categoryId: string | null = null;
        if (t.category) {
          categoryId = (await deps.upsertCategoryByName(t.category, "💸", false, householdId)).id;
        }
        const resultado: ResultadoPluggyTx = await deps.upsertPluggyTransaction(householdId, {
          accountId: account.id,
          description: t.description,
          amount: t.amount,
          date: t.date,
          categoryId,
          pluggyTransactionId: t.id,
        });
        if (resultado === "criada") transactionsSynced += 1;
        else if (resultado === "atualizada") transactionsUpdated += 1;
        else transactionsIgnoredOtherHousehold += 1;
      }
    }
  }

  return {
    accountsSynced,
    transactionsSynced,
    transactionsUpdated,
    transactionsIgnoredOtherHousehold,
  };
}
