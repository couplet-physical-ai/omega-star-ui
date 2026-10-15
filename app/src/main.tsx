import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/app.css";
import { App } from "./shell/App";
import { AppGate } from "./shell/AppGate";

// Pages handle their own context menus; everywhere else the webview's default menu is noise.
addEventListener("contextmenu", (e) => {
  const t = e.target as HTMLElement;
  if (!t.closest("input, textarea, [contenteditable], .page")) e.preventDefault();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppGate>
      <App />
    </AppGate>
  </StrictMode>,
);
