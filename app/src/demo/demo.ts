// Enter/exit demo mode. A reload is the boundary that throws away every local write.
import { mirror } from "../omega/data/mirror";
import { setDataBackend } from "../omega/data/client";
import { clearQueries } from "../omega/data/query";
import { setDocsTransport } from "../docs/data/store";
import { createDemoBackend } from "./demoBackend";
import { isDemoMode, persistDemoMode } from "./mode";
import type { FakeDocsServer } from "../docs/data/fake";

let docsReady: Promise<void> | null = null;
let docsServer: FakeDocsServer | null = null;

async function activateDemo(): Promise<void> {
  mirror.dispose();
  clearQueries();
  setDataBackend(createDemoBackend());
  docsReady ??= import("./docsSeed").then(({ createDemoDocsServer }) => {
    docsServer = createDemoDocsServer();
    setDocsTransport(docsServer);
  });
  await docsReady;
  await mirror.ready();
}

/** Persist first, then swap both clients. No authentication or network request is made. */
export async function enterDemo(): Promise<void> {
  persistDemoMode(true);
  await activateDemo();
}

/** Recreate the backend and docs transport if this page was restored from a saved demo flag. */
export function ensureDemoActive(): Promise<void> {
  return isDemoMode() ? activateDemo() : Promise.resolve();
}

/** Clear the durable switch and reload so no in-memory demo records survive into real mode. */
export function exitDemo(reload: () => void = () => window.location.reload()): void {
  persistDemoMode(false);
  docsReady = null;
  docsServer = null;
  setDocsTransport(null);
  setDataBackend(null);
  reload();
}

export function getDemoDocsServer() {
  return docsServer;
}

// DemoChip is in the shell on every route, so a stored flag also restores the local Docs transport.
if (isDemoMode()) void ensureDemoActive();
