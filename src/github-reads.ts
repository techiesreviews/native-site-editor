// The #status live region, the notice bar and the editor's GitHub reads
// (`/api/…` through fetchWithReadRetry) and writes. A read GitHub never
// answers, or answers 502/503 to every try (src/read-retry.ts), while a site
// opens is said in the notice bar, and the failed panel itself (or the notice, with no panel) carries Try again to repeat that open.

import { AccountChanged, accountChanged, forAccount } from "./account-writes";
import { readApiReceipt, type ApiReceipt } from "./boot-api-response";
import { fetchWithReadRetry, ReadUnansweredError, UNANSWERED } from "./read-retry";
import { button, link, node } from "./ui/dom";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Where to go next, as the notice offers it: a link, or a button that clears the notice and runs. */
type Way = [label: string, to: string | (() => void)];
/** A failure whose notice carries ways on. */
export class NoticeError extends Error {
  constructor(message: string, readonly ways: Way[]) { super(message); }
}
/** GitHub asks which account to sign in with (`add`). */
export const RECONNECT_OTHER: Way = ["Reconnect GitHub", "/auth/login?add=1"];

/** A read whose tries all failed: no answer, or a 502/503 to the last (src/read-retry.ts). */
export function unanswered(error: unknown) {
  return error instanceof ReadUnansweredError || (error instanceof ApiError && (error.status === 502 || error.status === 503));
}

export interface GitHubReadsPorts {
  app: HTMLElement;
  element: (id: string) => HTMLElement;
  explorer(): { isOpen(): boolean } | undefined;
  trackRead<T>(read: () => Promise<T>): Promise<T>;
  handleChunkLoadFailure(error: unknown): unknown;
  /** The GitHub session expired: the sign-in page says so. */
  expired(): void;
  /** Makes `login` the browser's account again. */
  switchTo(login: string): void;
}

export function createGitHubReads(ports: GitHubReadsPorts) {
  const { app, element } = ports;
  let lastStatus = "";
  function status(message: string) {
    const target = document.getElementById("status");
    if (target) target.textContent = lastStatus = message;
  }
  // A load-progress announcement ("Viewing…", "Up to date…") lands after async
  // work; if the user has acted meanwhile (a field edit, a section move writes
  // the live region directly) their announcement is newer and must stand.
  function settleStatus(message: string) {
    const target = document.getElementById("status");
    if (target && target.textContent === lastStatus) status(message);
  }
  function clearError() {
    element("notice").hidden = true;
  }
  function placeNotice(notice: HTMLElement) {
    const explorer = document.getElementById("explorer") as HTMLElement | null;
    if (ports.explorer()?.isOpen() && explorer) explorer.prepend(notice);
    else if (!app.classList.contains("login-page"))
      app.insertBefore(notice, document.querySelector(".workspace"));
  }
  // `retry` repeats the open that failed: a read whose tries all failed (no answer, or 502/503) is offered again with Try again,
  // a button on `panel` (the failed panel the caller drew), there until it is used or the open is made again.
  function errorMessage(error: unknown, retry?: () => void, panel?: HTMLElement) {
    if (ports.handleChunkLoadFailure(error)) return;
    const signedOut = error instanceof ApiError && error.status === 401;
    if (signedOut) ports.expired();
    const notice = element("notice");
    placeNotice(notice);
    notice.replaceChildren(
      node(
        "span",
        "",
        error instanceof Error
          ? error.message
          : "The request failed.",
      ),
    );
    const ways: Way[] = signedOut ? [["Reconnect GitHub", "/auth/login"]]
      : error instanceof AccountChanged ? [[`Switch to ${error.account}`, () => ports.switchTo(error.account)], RECONNECT_OTHER]
      : error instanceof NoticeError ? error.ways : [];
    for (const [label, to] of ways)
      notice.append(typeof to === "string" ? link(label, to, "text-link") : button(label, () => { clearError(); to(); }, "button primary"));
    notice.hidden = false;
    if (unanswered(error) && retry) {
      // The failed panel the caller drew carries the button, and so does the notice when the explorer is open (it covers
      // that panel, and the notice is placed in it) or when the caller drew none (a branch list refilling beside a shown page).
      // The open it repeats replaces the panel; a failure draws both again.
      const at = panel ? (ports.explorer()?.isOpen() ? [panel, notice] : [panel]) : [notice];
      const buttons = at.map(where => where.appendChild(button("Try again", () => { clearError(); retry(); }, "button primary")));
      // The keyboard's place: where the button it pressed went, the one drawn now takes it.
      if (document.activeElement === document.body) buttons.at(-1)!.focus();
      // Said as the user's own announcement, not a load progress line: a later settleStatus must not replace it.
      element("status").textContent = UNANSWERED;
    } else status("The last request did not complete.");
  }
  // `early`: the page's own first try of this read (src/boot-reads.ts EarlyReads); the tries after it, if it gets no answer or a 502/503, are this read's own.
  async function apiResponse<T>(path: string, params?: Record<string, string>, early?: Promise<Response>): Promise<ApiReceipt<T>> {
    return ports.trackRead(async () => {
      // `include`: a same-origin read sends what `same-origin` would, and so takes the page's preload (vite-preview-runtime.ts) when it asks first.
      const response = await fetchWithReadRetry(`/api/${path}${params ? `?${new URLSearchParams(params)}` : ""}`, { credentials: "include", cache: "no-store" }, { first: early });
      return await readApiReceipt<T>(response, (status, message) => new ApiError(status, message));
    });
  }
  async function api<T>(path: string, params?: Record<string, string>): Promise<T> {
    return (await apiResponse<T>(path, params)).value;
  }
  async function postApi<T>(
    path: string,
    params: Record<string, string>,
    body: unknown,
    account: string,
  ): Promise<T> {
    const response = await fetch(`/api/${path}?${new URLSearchParams(params)}`, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Content-Type": "application/json", ...forAccount(account) },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok)
      throw accountChanged(data, account) ?? new ApiError(
        response.status,
        data.error || "Could not update GitHub data.",
      );
    return data as T;
  }
  return { status, settleStatus, clearError, placeNotice, errorMessage, apiResponse, api, postApi };
}
