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
import { findUserByPinDigest } from "../domain/access.ts";
import type { User } from "../domain/access.ts";
import type { Catalog } from "../domain/catalog.ts";
import type {
  Actor,
  CommandBatch,
  CommandMeta,
  PosState,
} from "../domain/journal.ts";
import { menuFor } from "../domain/menu.ts";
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
  const { users } = useSyncExternalStore(
    (onChange) => store.subscribe(onChange),
    () => store.getState(),
  );
  const [user, setUser] = useState<User | null>(
    () => users.find((candidate) => candidate.userId === initialUserId) ?? null,
  );
  const createAdmin = useCallback(async (pin: string) => {
    throw new Error(`not implemented: ${pin.length}`);
  }, []);
  const problem = useSyncExternalStore(
    (onChange) => store.subscribe(onChange),
    () => store.getProblem(),
  );
  const signIn = useCallback(
    async (pin: string) => {
      const found = findUserByPinDigest(users, await pinDigest(pin));
      setUser(found);
      return found !== null;
    },
    [users],
  );
  const signOut = useCallback(() => setUser(null), []);
  const value = useMemo(
    () => ({ store, account, user, problem, signIn, createAdmin, signOut }),
    [store, account, user, problem, signIn, createAdmin, signOut],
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
  const { user, signIn, createAdmin, signOut } = useApp();
  return { user, signIn, createAdmin, signOut };
}

export function useBusinessAccount(): {
  account: Account | null;
  authorize: (email: string, password: string) => Promise<void>;
} {
  throw new Error("not implemented");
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
  return useCallback(
    async (
      decide: (state: PosState, meta: CommandMeta) => CommandBatch,
    ): Promise<PosState> => {
      if (!user) throw new Error("No user is signed in");
      const meta: CommandMeta = {
        commandId: newId(),
        at: localIso(),
        actor: { userId: user.userId, name: user.name, role: user.role },
        deviceId: deviceId(),
      };
      return store.run((state) => decide(state, meta));
    },
    [store, user],
  );
}
