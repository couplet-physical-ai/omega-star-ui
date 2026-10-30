// The window's resolved theme: shell/appearance.ts writes html[data-theme] and fires `omega:theme`.
import { useSyncExternalStore } from "react";

const subscribe = (f: () => void) => {
  addEventListener("omega:theme", f);
  return () => removeEventListener("omega:theme", f);
};

export const currentTheme = (): "light" | "dark" =>
  typeof document !== "undefined" && document.documentElement.dataset.theme === "dark" ? "dark" : "light";

export function useHostTheme(): { theme: "light" | "dark" } {
  return { theme: useSyncExternalStore(subscribe, currentTheme, () => "light" as const) };
}
