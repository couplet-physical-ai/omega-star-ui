// Cheap, synchronous markdown sniffing for paste (the parser itself loads lazily).
const BLOCK = /^(?:[ \t]{0,3}(?:[-*+][ \t]+\S|\d{1,9}[.)][ \t]+\S|#{1,6}[ \t]+\S|>[ \t]?\S|```|~~~)|[ \t]*\|.*\|[ \t]*$)/m;
const INLINE = /(\*\*\S(?:[^*\n]*\S)?\*\*|__\S(?:[^_\n]*\S)?__|~~\S(?:[^~\n]*\S)?~~|`[^`\n]+`|\[[^\]\n]+\]\(\S+?\)|(?:^|\s)_\S(?:[^_\n]*\S)?_(?=\s|$|[.,;:!?])|(?:^|\s)\*\S(?:[^*\n]*\S)?\*(?=\s|$|[.,;:!?]))/;

/** True when pasted plain text reads as markdown (lists, headings, code, `**`…). */
export function looksLikeMarkdown(text: string): boolean {
  return BLOCK.test(text) || INLINE.test(text);
}
