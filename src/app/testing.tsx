import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import type {
  Account,
  Authenticate,
  BusinessConnection,
} from "../data/business-account.ts";
import { PosStore, createMemoryStorage } from "../data/pos-store.ts";
import type { JournalStorage } from "../data/pos-store.ts";
import type { Role, User } from "../domain/access.ts";
import type { CommandBatch } from "../domain/journal.ts";
import { AppProvider } from "./context.tsx";
import { resetDraftCache } from "./draft.ts";
import { ToastProvider } from "./toast.tsx";

export const PILOT_USERS: readonly User[] = [
  {
    userId: "u-admin",
    name: "Admin",
    role: "admin",
    pinDigest:
      "e27aa2a5c116742b80903e208a4b650fc073318b83e9eccd64354e43f557b6f4",
    active: true,
  },
  {
    userId: "u-barra",
    name: "Barra",
    role: "barra",
    pinDigest:
      "cd57ba41ea510858f239c96d46144fc7b9758d002e9f5556127fb00b7f71282e",
    active: true,
  },
  {
    userId: "u-mesero",
    name: "Mesero",
    role: "mesero",
    pinDigest:
      "ae54c64095c2ee77dcdec6ad728dd1c1a69ec614a1d62cd157c465b3bf37454a",
    active: true,
  },
];

export const carlos: Account = {
  accountId: "cuenta-carlos",
  email: "carlos@ejemplo.com",
};

export const CAFE_USERS: readonly User[] = PILOT_USERS.map((user) =>
  user.role === "admin" ? { ...user, userId: carlos.accountId } : user,
);

export async function typePin(pin: string) {
  for (const digit of pin) {
    await userEvent.click(screen.getByRole("button", { name: digit }));
  }
}

function pilotUserId(role: Role): string {
  const user = PILOT_USERS.find((candidate) => candidate.role === role);
  if (!user) throw new Error(`No pilot user with role ${role}`);
  return user.userId;
}

export function usersBatch(users: readonly User[] = PILOT_USERS): CommandBatch {
  return {
    commandId: "usuarios-de-prueba",
    at: "2026-11-15T08:00:00.000-06:00",
    actor: { userId: "u-admin", name: "Admin", role: "admin" },
    deviceId: "caja-1",
    events: users.map((user) => ({ type: "user-created", user })),
  };
}

async function storeUsers(storage: JournalStorage, users: readonly User[]) {
  const { commandId, ...rest } = usersBatch(users);
  const stored = await storage.load();
  if (
    users.length === 0 ||
    stored.some((batch) => batch.commandId === commandId)
  ) {
    return;
  }
  await storage.append({ commandId, ...rest });
}

export function fakeConnection(
  authenticate: Authenticate = async () => carlos,
  keptAccount: string | null = carlos.accountId,
): BusinessConnection & { closeSession: () => void } {
  let kept = keptAccount;
  const listeners = new Set<() => void>();
  function change(accountId: string | null) {
    kept = accountId;
    for (const listener of listeners) listener();
  }
  return {
    authenticate,
    keepSession: async (accountId) => change(accountId),
    isConnected: () => kept !== null,
    accountId: async () => kept,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    closeSession: () => change(null),
  };
}

type RenderAppOptions = {
  as?: Role;
  storage?: JournalStorage;
  users?: readonly User[];
  authenticate?: Authenticate;
  business?: BusinessConnection;
};

export async function renderApp(ui: ReactNode, options: RenderAppOptions = {}) {
  resetDraftCache();
  const storage = options.storage ?? createMemoryStorage();
  await storeUsers(storage, options.users ?? PILOT_USERS);
  const store = await PosStore.open(storage);
  const view = render(
    <AppProvider
      store={store}
      business={options.business ?? fakeConnection(options.authenticate)}
      initialUserId={options.as ? pilotUserId(options.as) : undefined}
    >
      <ToastProvider>{ui}</ToastProvider>
    </AppProvider>,
  );
  return { ...view, store, storage };
}
