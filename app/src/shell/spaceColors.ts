import type { SpaceColor } from "../omega";

/** Each space colour as a solid swatch (the chips, the update pill's ink). Same hues as the
 * html[data-color] tints in styles/app.css. */
export const SWATCH: Record<SpaceColor, string> = {
  orange: "#ff7212", amber: "#f59e0b", green: "#22a06b", blue: "#3b82f6",
  purple: "#8b5cf6", pink: "#ec4899", slate: "#64748b", red: "#e11d48",
};
