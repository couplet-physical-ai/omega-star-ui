// Features that plug into the shell through ./extensions register themselves on import.
// Add one import per feature in load() below.
//
// They load just after the shell's first frame rather than in the entry chunk or alongside it:
// the shell re-renders when a feature registers (useExtensions), so commands, panels, overlays
// and settings sections appear a moment later, and the window paints without waiting for them
// (the agent pane alone brings marked and ~80 kB of code; loading it during startup pushed the
// shell's first paint back by ~60–80 ms).
// The web build loads ./agent too: its brain runs in the browser there (./agent/web).
let loading: Promise<unknown> | null = null;
const load = () => Promise.all([import("./agent"), import("./settings")]);

export function loadFeatures(): Promise<unknown> {
  return (loading ??= load().catch((e) => {
    console.error("A shell feature failed to load", e);
  }));
}

/** Resolves once the features have registered (App starts loading them after its first frame). */
export const featuresReady = (): Promise<unknown> => loadFeatures();
