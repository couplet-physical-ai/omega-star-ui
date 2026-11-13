// What static paint needs to know about an embed without the URL parser (embeds.ts loads on the reader's click).
import type { EmbedProvider } from "../schema/types";

export interface EmbedProviderInfo {
  id: EmbedProvider;
  label: string;
  /** Height / width of the default frame before the URL is parsed (a Drive folder may differ after). */
  ratio: number;
  /** Players: a thumbnail poster at frame size. Others: a compact row that opens to the frame on click. */
  video: boolean;
}

export const EMBED_PROVIDERS: EmbedProviderInfo[] = [
  { id: "youtube", label: "YouTube", ratio: 9 / 16, video: true },
  { id: "loom", label: "Loom", ratio: 9 / 16, video: true },
  { id: "gdrive", label: "Google Drive", ratio: 9 / 16, video: false },
  { id: "gdocs", label: "Google Docs", ratio: 1.3, video: false },
  { id: "gsheets", label: "Google Sheets", ratio: 0.75, video: false },
  { id: "gslides", label: "Google Slides", ratio: 9 / 16 + 0.03, video: false },
  { id: "figma", label: "Figma", ratio: 9 / 16, video: false },
  { id: "canvas", label: "Omega Star canvas", ratio: 9 / 16, video: false },
];

export const embedProvider = (id: string | null | undefined): EmbedProviderInfo | undefined => EMBED_PROVIDERS.find((p) => p.id === id);

/** Sent to an embed's frame (Enter on a selected embed) to load it; views need no editor. */
export const EMBED_PLAY = "os-embed-play";
