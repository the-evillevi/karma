import type {
  Account,
  Authenticate,
  BusinessConnection,
} from "./business-account.ts";

export const carlos: Account = {
  accountId: "cuenta-carlos",
  email: "carlos@ejemplo.com",
};

export function fakeConnection({
  authenticate = async () => carlos,
  kept = carlos.accountId,
}: {
  authenticate?: Authenticate;
  kept?: string | null;
} = {}): BusinessConnection & { closeSession: () => void } {
  let session = kept;
  const listeners = new Set<() => void>();
  function change(accountId: string | null) {
    session = accountId;
    for (const listener of listeners) listener();
  }
  return {
    authenticate,
    keepSession: async (accountId) => change(accountId),
    isConnected: () => session !== null,
    accountId: async () => session,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    closeSession: () => change(null),
  };
}
