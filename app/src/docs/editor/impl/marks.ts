// Tiptap marks for every schema.json mark, with Omega Star's shortcut decisions (inline code = Mod-Shift-M).
import { Mark, type Extensions } from "@tiptap/core";
import Bold from "@tiptap/extension-bold";
import Italic from "@tiptap/extension-italic";
import Underline from "@tiptap/extension-underline";
import Strike from "@tiptap/extension-strike";
import Code from "@tiptap/extension-code";
import Subscript from "@tiptap/extension-subscript";
import Superscript from "@tiptap/extension-superscript";
import Link from "@tiptap/extension-link";
import { MARK_DOM } from "../dom";
import { markSpec } from "../../schema/spec";
import { urlAllowed } from "../../schema/url";
import type { ColorToken } from "../../schema/types";
import { markAttributes } from "./attrs";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    osColor: {
      setTextColor: (color: ColorToken) => ReturnType;
      unsetTextColor: () => ReturnType;
      setHighlight: (color: ColorToken) => ReturnType;
      unsetHighlight: () => ReturnType;
    };
  }
}

const LINK_SCHEMES = markSpec("link")!.attrs[0].schemes ?? ["http", "https", "mailto"];
export const safeHref = (href: string) => urlAllowed(href.trim(), LINK_SCHEMES);
const markDom = (name: string) => ({ mark }: { mark: { attrs: Record<string, unknown> } }) => MARK_DOM[name](mark.attrs);

// Mark input/paste rules live in features/blocks (CommonMark flanking, so `2 * 3 * 4` stays text).
const noRules = { addInputRules: () => [], addPasteRules: () => [] };
const OsBold = Bold.extend({ renderHTML: markDom("bold"), ...noRules });
const OsItalic = Italic.extend({ renderHTML: markDom("italic"), ...noRules });
const OsUnderline = Underline.extend({ renderHTML: markDom("underline") });
const OsStrike = Strike.extend({ renderHTML: markDom("strike"), ...noRules });
const OsCode = Code.extend({
  excludes: markSpec("code")!.excludes,
  renderHTML: markDom("code"),
  ...noRules,
  addKeyboardShortcuts() {
    return { "Mod-Shift-m": () => this.editor.commands.toggleCode() };
  },
});
// No sub/superscript keys: Tiptap's Mod-, is the app's Settings shortcut (toolbar and slash menu offer both).
const OsSubscript = Subscript.extend({ excludes: markSpec("subscript")!.excludes, renderHTML: markDom("subscript"), addKeyboardShortcuts: () => ({}) });
const OsSuperscript = Superscript.extend({ excludes: markSpec("superscript")!.excludes, renderHTML: markDom("superscript"), addKeyboardShortcuts: () => ({}) });

const OsLink = Link.extend({
  inclusive: false,
  addAttributes: () => markAttributes("link", { href: { parseHTML: (el) => el.getAttribute("href") } }),
  renderHTML: ({ mark }) => MARK_DOM.link({ href: typeof mark.attrs.href === "string" && safeHref(mark.attrs.href) ? mark.attrs.href : null }),
  addKeyboardShortcuts: () => ({}),
}).configure({
  openOnClick: false,
  autolink: true,
  linkOnPaste: true,
  defaultProtocol: "https",
  isAllowedUri: (url) => !!url && safeHref(url),
});

const colorMark = (name: "textColor" | "highlight") =>
  Mark.create({
    name,
    addAttributes: () => markAttributes(name),
    parseHTML: () => [{ tag: name === "highlight" ? "mark" : `span[data-type="textColor"]` }],
    renderHTML: markDom(name),
    addCommands() {
      const set = name === "textColor" ? "setTextColor" : "setHighlight";
      const unset = name === "textColor" ? "unsetTextColor" : "unsetHighlight";
      return {
        [set]: (color: ColorToken) => ({ commands }: { commands: { setMark: (n: string, a: object) => boolean } }) => commands.setMark(name, { color }),
        [unset]: () => ({ commands }: { commands: { unsetMark: (n: string) => boolean } }) => commands.unsetMark(name),
      } as never;
    },
  });

export const TextColor = colorMark("textColor");
export const Highlight = colorMark("highlight");

/** Mark order = schema.json order (mark rank decides nesting, so DocStatic must agree). */
export function markExtensions(): Extensions {
  return [OsLink, OsBold, OsItalic, OsUnderline, OsStrike, OsCode, TextColor, Highlight, OsSubscript, OsSuperscript];
}
