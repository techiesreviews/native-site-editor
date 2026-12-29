import { lazyModule } from "./lazy-module";
import type { createVersionView, VersionViewPorts } from "./version-view";

// Only opening History needs the panel and its version tools. Preview updates,
// file changes and workspace teardown can all run before that first click.
export function createLazyVersionView(ports: VersionViewPorts): ReturnType<typeof createVersionView> {
  let versions: ReturnType<typeof createVersionView> | undefined;
  const load = lazyModule(() => import("./version-view"));
  let opening = 0;

  async function open(force = false) {
    if (!versions) {
      const request = ++opening, at = ports.workspaceSession.begin(), path = ports.appStore.openFile.value;
      const panel = document.getElementById("changes");
      const current = () => request === opening && at.holds() && path === ports.appStore.openFile.value && panel === document.getElementById("changes");
      try {
        const [module] = await Promise.all([load(), ports.loadHistory()]);
        if (!current()) return;
        versions = module.createVersionView(ports);
      } catch (error) {
        if (current()) throw error;
        return;
      }
    }
    await versions.history.open(force);
  }

  return {
    get view() { return versions?.view; },
    check: () => versions?.check(),
    end: refresh => versions?.end(refresh),
    history: {
      open,
      close() { opening++; versions?.history.close(); },
      destroy() { opening++; versions?.history.destroy(); },
      position: (...args) => versions?.history.position(...args),
      mark: () => versions?.history.mark(),
      refresh: () => versions?.history.refresh(),
    },
  };
}
