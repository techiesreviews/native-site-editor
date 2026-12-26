import type { DraftScope } from "./drafts";

export const uploadKey = (scope: DraftScope, sha: string) =>
  JSON.stringify([scope.account.toLowerCase(), scope.repoId, scope.branch, sha]);

export function reserveUpload(key: string) {
  // Queue the shared lock before a synchronous caller can drop the draft.
  // Staging waits for it too, so a deletion already under way finishes before the put.
  let unlock!: () => void, acquired!: () => void;
  const released = new Promise<void>(resolve => { unlock = resolve; });
  const ready = new Promise<void>(resolve => { acquired = resolve; });
  if (navigator.locks) void navigator.locks.request("upload:" + key, { mode: "shared" }, () => {
    acquired();
    return released;
  }).catch(acquired); // Storage can still be used when the browser denies locks.
  else acquired();
  return Object.assign(unlock, { ready });
}
