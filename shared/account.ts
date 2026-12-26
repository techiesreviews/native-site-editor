// The account a write is for: the tab names the one it shows, and the Worker refuses the write, before anything runs,
// when this browser is signed in as another (worker/app.ts `signIn`). Several accounts can be signed in on one browser.
export const ACCOUNT_HEADER = "X-Editor-Account";
/** The refusal's `code`. */
export const ACCOUNT_CHANGED = "account-changed";
