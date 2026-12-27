// The same selectable text and copy action sit in the guest bar and the end note.
import "./ui/icon-button/icon-button.css";
import "./ui/icon-button/standalone.css";
import { iconButton } from "./ui/icon-button/icon-button";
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
  const copy = iconButton("Copy unconfirmed text", null, { className: "live-guest__copy-button" });
  box.append(status, words, copy);

  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing = false;
  function show(blocked = false) {
    const text = recovery.refused();
    const copied = timer !== undefined;
    const gone = !text && !copied;
    // The button goes with the box: keep the keyboard's place in the bar or the note around it.
    if (gone && box.contains(document.activeElement) && box.parentElement) {
      box.parentElement.tabIndex = -1;
      box.parentElement.focus({ preventScroll: true });
    }
    box.hidden = gone;
    words.hidden = !text;
    if (words.textContent !== text) words.textContent = text;
    const label = copied ? "Text copied" : blocked ? "Select the text to copy it" : LABEL;
    if (status.textContent !== label) status.textContent = label;
    copy.title = copied ? "Text copied" : "Copy unconfirmed text";
    copy.setAttribute("aria-label", copy.title);
    copy.setAttribute("aria-disabled", String(copied));
    setIcon(copy, copied ? "check" : "copy", 16);
  }
  copy.addEventListener("click", () => {
    if (writing || timer !== undefined || !recovery.refused()) return;
    writing = true;
    void recovery.copy(text => navigator.clipboard.writeText(text)).then(done => {
      writing = false;
      if (done) timer = setTimeout(() => { timer = undefined; show(); }, COPIED_MS);
      show(!done);
    });
  });
  return { box, show };
}
