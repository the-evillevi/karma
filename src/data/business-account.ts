export type Account = { accountId: string; email: string };

export type SignInFailure =
  "wrong-credentials" | "offline" | "not-configured" | "unavailable";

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

export class BusinessAccount {
  constructor(
    private readonly storage: Pick<Storage, "getItem" | "setItem">,
    private readonly authenticate: Authenticate,
  ) {}

  current(): Account | null {
    throw new Error(`not implemented: ${this.storage}`);
  }

  subscribe(listener: () => void): () => void {
    throw new Error(`not implemented: ${listener}`);
  }

  async signIn(email: string, password: string): Promise<void> {
    throw new Error(
      `not implemented: ${email} ${password} ${this.authenticate}`,
    );
  }
}
