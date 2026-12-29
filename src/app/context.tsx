import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactNode } from "react";
import type { Account, BusinessAccount } from "../data/business-account.ts";
import { pinDigest } from "../data/pin.ts";
import type { PosStore } from "../data/pos-store.ts";
import { ROLE_LABELS, findUserByPinDigest } from "../domain/access.ts";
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
import { activeUser, registerAdmin, resetAdminPin } from "../domain/users.ts";
import { catalog } from "./catalog.ts";
import { localIso } from "./clock.ts";
import { newId } from "./ids.ts";

type AppContextValue = {
  store: PosStore;
  account: BusinessAccount;
  user: User | null;
  problem: Error | null;
  signIn: (pin: string) => Promise<boolean>;
  createAdmin: (pin: string) => Promise<void>;
  resetPin: (confirmed: Account, pin: string) => Promise<void>;
  signOut: () => void;
};

const AppContext = createContext<AppContextValue | null>(null);

function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error("AppProvider is missing");
  return value;
}

const DEVICE_KEY = "karma.device.v1";

export function deviceId(): string {
  try {
    const stored = window.localStorage.getItem(DEVICE_KEY);
    if (stored) return stored;
    const created = `dev-${newId()}`;
    window.localStorage.setItem(DEVICE_KEY, created);
    return created;
  } catch {
    return "dev-unknown";
  }
}

function commandMeta({ userId, name, role }: Actor): CommandMeta {
  return {
    commandId: newId(),
    at: localIso(),
    actor: { userId, name, role },
    deviceId: deviceId(),
  };
}

type AppProviderProps = {
  store: PosStore;
  account: BusinessAccount;
  initialUserId?: string;
  children: ReactNode;
};

export function AppProvider({
  store,
  account,
  initialUserId,
  children,
}: AppProviderProps) {
  const [userId, setUserId] = useState<string | null>(initialUserId ?? null);
  const user = useSyncExternalStore(
    (onChange) => store.subscribe(onChange),
    () => activeUser(store.getState(), userId) ?? null,
  );
  const problem = useSyncExternalStore(
    (onChange) => store.subscribe(onChange),
    () => store.getProblem(),
  );
  const signIn = useCallback(
    async (pin: string) => {
      const digest = await pinDigest(pin);
      const found = findUserByPinDigest(store.getState().users, digest);
      setUserId(found?.userId ?? null);
      return found !== null;
    },
    [store],
  );
  const createAdmin = useCallback(
    async (pin: string) => {
      const signedIn = account.current();
      if (!signedIn) throw new Error("The device is not authorized");
      const meta = commandMeta({
        userId: signedIn.accountId,
        name: ROLE_LABELS.admin,
        role: "admin",
      });
      const digest = await pinDigest(pin);
      await store.run((state) =>
        registerAdmin(state, meta, { pinDigest: digest }),
      );
      setUserId(signedIn.accountId);
    },
    [account, store],
  );
  const resetPin = useCallback(
    async ({ accountId }: Account, pin: string) => {
      const digest = await pinDigest(pin);
      await store.run((state) => {
        const owner = state.users.find((known) => known.userId === accountId);
        const meta = commandMeta({
          userId: accountId,
          name: owner?.name ?? ROLE_LABELS.admin,
          role: "admin",
        });
        return resetAdminPin(state, meta, { pinDigest: digest });
      });
      setUserId(accountId);
    },
    [store],
  );
  const signOut = useCallback(() => setUserId(null), []);
  const value = useMemo(
    () => ({
      store,
      account,
      user,
      problem,
      signIn,
      createAdmin,
      resetPin,
      signOut,
    }),
    [store, account, user, problem, signIn, createAdmin, resetPin, signOut],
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
  const { account } = useApp();
  const signedIn = useSyncExternalStore(
    (onChange) => account.subscribe(onChange),
    () => account.current(),
  );
  const authorize = useCallback(
    (email: string, password: string) => account.signIn(email, password),
    [account],
  );
  const confirm = useCallback(
    (email: string, password: string) => account.confirm(email, password),
    [account],
  );
  return { signedIn, authorize, confirm };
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
      decide: (state: PosState, meta: CommandMeta) => CommandBatch,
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
