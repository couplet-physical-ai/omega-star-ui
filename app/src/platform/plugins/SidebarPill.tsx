// owned by T-09
// The sidebar footer's pill (CONTRACT §6.6), like the update pill but quiet: "1 plugin available" /
// "Plugin update" → Settings › Plugins. Nothing while there is nothing to offer.
import { Blocks } from "lucide-react";
import { usePluginInputs } from "./inputs";
import "./register";
import "./plugins.css";

export const openPluginSettings = () => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section: "plugins" }, cancelable: true }));

/** The pill's words for these counts, or null for none. */
export function pillText(available: number, updates: number): string | null {
  if (updates > 0) return updates === 1 ? "Plugin update" : `${updates} plugin updates`;
  if (available > 0) return available === 1 ? "1 plugin available" : `${available} plugins available`;
  return null;
}

export function PluginPill() {
  const inputs = usePluginInputs();
  const text = pillText(inputs.filter((p) => p.status === "available").length, inputs.filter((p) => p.status === "update").length);
  if (!text) return null;
  return (
    <div className="plg-slot">
      <button type="button" className="plg-pill" onClick={openPluginSettings} title="Open Settings › Plugins">
        <Blocks size={15} aria-hidden className="plg-pill-mark" />
        <span className="plg-pill-label">{text}</span>
      </button>
    </div>
  );
}
