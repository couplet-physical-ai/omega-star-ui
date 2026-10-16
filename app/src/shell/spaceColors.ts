import type { SpaceColor } from "../omega";

/** Each space colour as a solid swatch (the chips, the colour picker, the update pill's ink): the
 * design system's Raycast-toned hues. Same as the html[data-color] tints in styles/app.css. */
export const SWATCH: Record<SpaceColor, string> = {
  orange: "#ff8a4c", amber: "#ffc533", green: "#59d499", blue: "#57c1ff",
  purple: "#9d7bff", pink: "#ff6fb5", slate: "#78787c", red: "#ff6363",
};
