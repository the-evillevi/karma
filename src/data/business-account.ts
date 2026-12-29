export type Account = { accountId: string; email: string };

export type SignInFailure =
  | "wrong-credentials"
  | "offline"
  | "not-configured"
  | "unavailable"
  | "other-account";

export class AccountSignInError extends Error {
  readonly reason: SignInFailure;

  constructor(reason: SignInFailure, options?: ErrorOptions) {
    super(`Business sign-in failed: ${reason}`, options);
    this.name = "AccountSignInError";
    this.reason = reason;
  }
}

export type Authenticate = (
  email: string,
  password: string,
) => Promise<Account>;

export const ACCOUNT_KEY = "karma.account.v1";

function parseAccount(text: string | null): Account | null {
  if (text === null) return null;
  try {
    const { accountId, email } = JSON.parse(text) as Partial<Account>;
    return typeof accountId === "string" && typeof email === "string"
      ? { accountId, email }
      : null;
  } catch {
    return null;
  }
}

export class BusinessAccount {
  private readonly listeners = new Set<() => void>();
  private text: string | null = null;
  private account: Account | null = null;

  constructor(
    private readonly storage: Pick<Storage, "getItem" | "setItem">,
    private readonly authenticate: Authenticate,
  ) {}

  current(): Account | null {
    const text = this.storage.getItem(ACCOUNT_KEY);
    if (text !== this.text) {
      this.text = text;
      this.account = parseAccount(text);
    }
    return this.account;
  }

  subscribe(listener: () => void): () => void {
    const hearOtherTab = (event: StorageEvent) => {
      if (event.key === ACCOUNT_KEY || event.key === null) listener();
    };
    this.listeners.add(listener);
    window.addEventListener("storage", hearOtherTab);
    return () => {
      this.listeners.delete(listener);
      window.removeEventListener("storage", hearOtherTab);
    };
  }

  async confirm(email: string, password: string): Promise<Account> {
    const confirmed = await this.authenticate(email, password);
    if (confirmed.accountId !== this.current()?.accountId) {
      throw new AccountSignInError("other-account");
    }
    return confirmed;
  }

  async signIn(email: string, password: string): Promise<void> {
    const { accountId, email: confirmed } = await this.authenticate(
      email,
      password,
    );
    this.storage.setItem(
      ACCOUNT_KEY,
      JSON.stringify({ accountId, email: confirmed }),
    );
    for (const listener of this.listeners) listener();
  }
}
