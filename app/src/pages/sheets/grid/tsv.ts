// Tab-separated text, the clipboard format Excel, Numbers and Google Sheets all read and write.

/** Rows of cells → TSV. Fields with tabs, newlines or quotes are quoted ("" escapes a quote). */
export function toTSV(rows: string[][]): string {
  return rows
    .map((r) => r.map((f) => (/[\t\n\r"]/.test(f) ? `"${f.replace(/"/g, '""')}"` : f)).join("\t"))
    .join("\n");
}

/** TSV → rows of cells. Understands quoted fields (Excel quotes cells containing newlines). */
export function parseTSV(text: string): string[][] {
  const s = text.replace(/\r\n?/g, "\n");
  const rows: string[][] = [];
  let row: string[] = [];
  let i = 0;
  while (i <= s.length) {
    let field = "";
    if (s[i] === '"') {
      // quoted field
      i++;
      for (;;) {
        if (i >= s.length) break;
        if (s[i] === '"') {
          if (s[i + 1] === '"') {
            field += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        field += s[i++];
      }
      // anything after the closing quote up to the delimiter belongs to the field (lenient)
      while (i < s.length && s[i] !== "\t" && s[i] !== "\n") field += s[i++];
    } else {
      while (i < s.length && s[i] !== "\t" && s[i] !== "\n") field += s[i++];
    }
    row.push(field);
    if (i >= s.length) {
      rows.push(row);
      break;
    }
    if (s[i] === "\t") {
      i++;
      if (i === s.length) {
        row.push("");
        rows.push(row);
        break;
      }
      continue;
    }
    // newline
    rows.push(row);
    row = [];
    i++;
    if (i === s.length) break; // a trailing newline does not start a new row
  }
  return rows.length ? rows : [[""]];
}
