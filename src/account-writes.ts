// A write to GitHub names the account its tab shows (shared/account.ts). The Worker refuses it when this browser is
// signed in as another by then; the notice bar says so, with the way back (src/github-reads.ts `errorMessage`).
import { ACCOUNT_CHANGED, ACCOUNT_HEADER } from "../shared/account";

/** The header a write for `account` carries: the account shown when the write began. */
export const forAccount = (account: string) => ({ [ACCOUNT_HEADER]: account });

/** Refused: another account is signed in. `account` is the one the write was for. */
export class AccountChanged extends Error {
  constructor(message: string, readonly account: string) { super(message); }
}

/** The refusal in a write's answer `data`, if it is this one. */
export const accountChanged = (data: { code?: unknown; error?: unknown }, account: string) =>
  data.code === ACCOUNT_CHANGED ? new AccountChanged(String(data.error), account) : undefined;

/** The way to the account shown when it is no longer signed in: GitHub asks which account to sign in with (`add`). */
export const RECONNECT_OTHER: [label: string, href: string] = ["Reconnect GitHub", "/auth/login?add=1"];
