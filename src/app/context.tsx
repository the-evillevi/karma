import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactNode } from "react";
import { AccountSignInError } from "../data/business-account.ts";
import type { Backup } from "../data/backup.ts";
import type { Account, BusinessConnection } from "../data/business-account.ts";
import { pinDigest } from "../data/pin.ts";
import type { PosStore } from "../data/pos-store.ts";
import { findUserByPinDigest } from "../domain/access.ts";
import type { User } from "../domain/access.ts";
import type { Catalog } from "../domain/catalog.ts";
import { CommandRejectedError } from "../domain/commands.ts";
import type {
  Actor,
  CommandBatch,
  CommandMeta,
  PosState,
} from "../domain/journal.ts";
import { menuFor } from "../domain/menu.ts";
import {
  accountActor,
  activeUser,
  isKnownUser,
  registerAdmin,
  resetAdminPin,
} from "../domain/users.ts";
import { catalog } from "./catalog.ts";
import { commandMeta } from "./command-meta.ts";

type AppContextValue = {
  store: PosStore;
  business: BusinessConnection;
  backup: Backup;
  user: User | null;
  problem: Error | null;
  signIn: (pin: string) => Promise<boolean>;
  createAdmin: (confirmed: Account, pin: string) => Promise<void>;
  resetPin: (confirmed: Account, pin: string) => Promise<void>;
  signOut: () => void;
};

const AppContext = createContext<AppContextValue | null>(null);

function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error("AppProvider is missing");
  return value;
}

type AppProviderProps = {
  store: PosStore;
  business: BusinessConnection;
  backup: Backup;
  initialUserId?: string;
  children: ReactNode;
};

export function AppProvider({
  store,
  business,
  backup,
  initialUserId,
  children,
}: AppProviderProps) {
  const [userId, setUserId] = useState<string | null>(initialUserId ?? null);
  const endSessionWithUser = useCallback(
    (onChange: () => void) =>
      store.subscribe(() => {
        const state = store.getState();
        setUserId((id) => activeUser(state, id)?.userId ?? null);
        onChange();
      }),
    [store],
  );
  const user = useSyncExternalStore(
    endSessionWithUser,
    () => activeUser(store.getState(), userId) ?? null,
  );
  const problem = useSyncExternalStore(
    (onChange) => store.subscribe(onChange),
    () => store.getProblem(),
  );
  const signIn = useCallback(
    async (pin: string) => {
      const digest = await pinDigest(pin);
      const { users } = await store.refresh();
      const found = findUserByPinDigest(users, digest);
      setUserId(found?.userId ?? null);
      return found !== null;
    },
    [store],
  );
  const createAdmin = useCallback(
    async ({ accountId }: Account, pin: string) => {
      const digest = await pinDigest(pin);
      await store.run((state) =>
        registerAdmin(state, commandMeta(accountActor(state, accountId)), {
          pinDigest: digest,
        }),
      );
      await backup.connect(accountId);
      setUserId(accountId);
    },
    [store, backup],
  );
  const resetPin = useCallback(
    async ({ accountId }: Account, pin: string) => {
      const digest = await pinDigest(pin);
      await store.run((state) => {
        const meta = commandMeta(accountActor(state, accountId));
        return resetAdminPin(state, meta, { pinDigest: digest });
      });
      await backup.connect(accountId);
      setUserId(accountId);
    },
    [store, backup],
  );
  const signOut = useCallback(() => setUserId(null), []);
  const value = useMemo(
    () => ({
      store,
      business,
      backup,
      user,
      problem,
      signIn,
      createAdmin,
      resetPin,
      signOut,
    }),
    [
      store,
      business,
      backup,
      user,
      problem,
      signIn,
      createAdmin,
      resetPin,
      signOut,
    ],
  );
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function usePosState(): PosState {
  const { store } = useApp();
  return useSyncExternalStore(
    (onChange) => store.subscribe(onChange),
    () => store.getState(),
  );
}

export function useMenu(): Catalog {
  const { menu } = usePosState();
  return useMemo(() => menuFor(catalog, menu), [menu]);
}

export function useSession() {
  const { user, signIn, createAdmin, resetPin, signOut } = useApp();
  return { user, signIn, createAdmin, resetPin, signOut };
}

export function useBusinessAccount() {
  const { store, business, backup } = useApp();
  const { authenticate } = business;
  const confirmOwner = useCallback(
    async (email: string, password: string) => {
      const confirmed = await authenticate(email, password);
      if (!isKnownUser(store.getState().users, confirmed.accountId)) {
        throw new AccountSignInError("other-account");
      }
      return confirmed;
    },
    [authenticate, store],
  );
  const connect = useCallback(
    async (email: string, password: string) => {
      const { accountId } = await confirmOwner(email, password);
      await backup.connect(accountId);
    },
    [backup, confirmOwner],
  );
  const connected = useSyncExternalStore(business.subscribe, () =>
    business.isConnected(),
  );
  return { authenticate, confirmOwner, connect, connected };
}

export function useStoreProblem(): Error | null {
  return useApp().problem;
}

export function useActor(): Actor {
  const { user } = useApp();
  if (!user) throw new Error("No user is signed in");
  return { userId: user.userId, name: user.name, role: user.role };
}

export function useCommand() {
  const { store, user } = useApp();
  const userId = user?.userId ?? null;
  return useCallback(
    async (
      decide: (state: PosState, meta: CommandMeta) => CommandBatch | null,
    ): Promise<PosState> => {
      if (!userId) throw new Error("No user is signed in");
      return store.run((state) => {
        const current = activeUser(state, userId);
        if (!current) throw new CommandRejectedError("not-allowed");
        return decide(state, commandMeta(current));
      });
    },
    [store, userId],
  );
}
