export type Account = { accountId: string; email: string };

export type SignInFailure =
  | "wrong-credentials"
  | "offline"
  | "not-configured"
  | "unavailable"
  | "other-account"
  | "team-not-received";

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

export interface BusinessConnection {
  authenticate: Authenticate;
  keepSession(accountId: string): Promise<void>;
  isConnected(): boolean;
  accountId(): Promise<string | null>;
  subscribe(listener: () => void): () => void;
}
