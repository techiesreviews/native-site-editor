// The same selectable text and copy action sit in the guest bar and the end note.
import "./ui/icon-button/icon-button.css";
import { setIcon } from "./icons";
import type { guestRecovery } from "./guest-recovery";

const LABEL = "Unconfirmed text";
const COPIED_MS = 2500;

export function guestCopy(recovery: ReturnType<typeof guestRecovery>) {
  const box = document.createElement("div");
  box.className = "live-guest__copy";
  box.hidden = true;
  const status = document.createElement("span");
  status.setAttribute("role", "status");
  const words = document.createElement("p");
  words.className = "live-guest__words";
  words.tabIndex = 0;
  words.setAttribute("role", "region");
  words.setAttribute("aria-label", LABEL);
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "icon-button";
  box.append(status, words, copy);

  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing = false;
  function show(copied = false, blocked = false) {
    const text = recovery.refused();
    if (text) copied = false;
    clearTimeout(timer);
    box.hidden = !text && !copied;
    words.hidden = !text;
    if (words.textContent !== text) words.textContent = text;
    const label = copied ? "Text copied" : blocked ? "Select the text to copy it" : LABEL;
    if (status.textContent !== label) status.textContent = label;
    copy.classList.toggle("is-done", copied);
    copy.setAttribute("aria-label", copied ? "Text copied" : "Copy unconfirmed text");
    copy.setAttribute("aria-disabled", String(copied));
    setIcon(copy, copied ? "check" : "copy", 16);
    if (copied) timer = setTimeout(() => show(), COPIED_MS);
  }
  copy.addEventListener("click", () => {
    if (writing || !recovery.refused()) return;
    writing = true;
    void recovery.copy(text => navigator.clipboard.writeText(text)).then(done => {
      writing = false;
      show(done, !done);
    });
  });
  return { box, show };
}
