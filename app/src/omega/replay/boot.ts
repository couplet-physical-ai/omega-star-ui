// Imported first by main.tsx: snapshot ?asOf / ?replay / ?present before the web shell rewrites the
// URL, and put present mode (no chrome, bigger type) and &theme= on <html> straight away.

import { captureBootParams } from "./params";
import "./present.css";

/** &theme= wins over the saved appearance for this page load only (nothing is stored). */
function pinTheme(d: HTMLElement, theme: "dark" | "light") {
  const pin = () => {
    if (d.dataset.theme === theme) return;
    d.dataset.theme = theme;
    window.dispatchEvent(new Event("omega:theme"));
  };
  pin();
  new MutationObserver(pin).observe(d, { attributes: true, attributeFilter: ["data-theme"] });
}

const boot = captureBootParams();
if (boot && typeof document !== "undefined") {
  const d = document.documentElement;
  if (boot.params.present) {
    d.dataset.present = "1";
    d.style.setProperty("--present-zoom", String(boot.params.scale));
  }
  if (boot.params.replay || boot.params.asOf) d.dataset.replay = "1";
  if (boot.params.theme) pinTheme(d, boot.params.theme);
}
