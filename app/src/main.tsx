import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/app.css";
import "./styles/human.css";
// ?asOf / ?replay / ?present: captured before the shell rewrites the URL (omega/replay).
import "./omega/replay/boot";
import "./platform/host/boot";
import { probeDevProxy } from "./omega/connect";
import { App } from "./shell/App";
import { AppGate } from "./shell/AppGate";
import { startDeepLinks } from "./shell/deepLink";
import { isDesktop } from "./omega";
import { isWebDeploy } from "./omega/platform";

// Pages handle their own context menus; everywhere else the webview's default menu is noise.
addEventListener("contextmenu", (e) => {
  const t = e.target as HTMLElement;
  if (!t.closest("input, textarea, [contenteditable], .page")) e.preventDefault();
});

// Links start waiting before the sign-in gate: a cold-start or signed-out link opens once the shell is up.
startDeepLinks({ desktop: isDesktop, web: isWebDeploy, loc: window.location });

// On the dev server, find out first whether its proxy is on (pages read it while they render).
void probeDevProxy().finally(() =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <AppGate>
        <App />
      </AppGate>
    </StrictMode>,
  ),
);
