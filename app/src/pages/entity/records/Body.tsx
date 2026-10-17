// A document's body, rendered by what it is: markdown rendered (sanitized), JSON as a short summary
// (facts, the records it names, its files, its caveats) with the pretty-printed raw JSON folded away,
// CSV as a small table, anything else as paragraphs.

import { useMemo } from "react";
import { mirror } from "../../../omega/data";
import { renderMarkdown } from "../../../shell/agent/markdown";
import { bytes, cellTime, MoreDetails } from "../../../ui/human";
import { isEntityType } from "../kinds";
import { EntityChip } from "../parts";
import { BlobFile } from "./File";
import { summarizeJson, type JsonSummary } from "./json";
import { bodyKind, parseCsv, parseJson, siteTitle } from "./text";

const MAX_BODY = 65_536;
const FMT = { time: (iso: string) => cellTime(iso), bytes: (n: number) => bytes(n) };

export interface RawView {
  /** The raw JSON is open (deep-linkable as `raw=1`). */
  raw?: boolean;
  onRaw?(open: boolean): void;
}

export function DocBody({ body, contentType, raw, onRaw }: { body: string; contentType?: string | null } & RawView) {
  const text = body.length > MAX_BODY ? body.slice(0, MAX_BODY) : body;
  const kind = bodyKind(text, contentType);
  return (
    <div className="rec-body">
      {kind === "markdown" && <Markdown text={text} />}
      {kind === "json" && <JsonBody text={text} raw={raw} onRaw={onRaw} />}
      {kind === "csv" && <CsvBody body={text} />}
      {kind === "text" && <p className="rec-text">{text}</p>}
      {body.length > MAX_BODY && <p className="rec-caveat">Showing the first {bytes(MAX_BODY)} of {bytes(body.length)}.</p>}
    </div>
  );
}

function Markdown({ text }: { text: string }) {
  const html = useMemo(() => renderMarkdown(text), [text]);
  // Sanitized by renderMarkdown (escaped raw HTML + allowlist): see shell/agent/markdown.ts.
  return <div className="rec-md" dangerouslySetInnerHTML={{ __html: html }} />;
}

function JsonBody({ text, raw, onRaw }: { text: string } & RawView) {
  const value = useMemo(() => parseJson(text), [text]);
  const pretty = useMemo(() => JSON.stringify(value, null, 2), [value]);
  const s = useMemo(() => summarizeJson(value, FMT), [value]);
  return (
    <>
      {s ? <JsonSummaryView s={s} /> : null}
      <details className="rec-raw" open={!s || raw} onToggle={(e) => s && onRaw?.((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>{s ? "For developers: the raw JSON" : "JSON"}</summary>
        <pre>{pretty}</pre>
      </details>
    </>
  );
}

function JsonSummaryView({ s }: { s: JsonSummary }) {
  const entities = s.entities.filter((e) => isEntityType(e.type));
  // Where the evidence came from in the code ("…/evidence.ts SCENE_ORDER on mvp 9d61537") is for developers.
  const dev = s.facts.filter(([, v]) => devText(v));
  const facts = s.facts.filter(([, v]) => !devText(v));
  return (
    <>
      {entities.length > 0 && (
        <p className="rec-line">
          About {entities.map((e) => isEntityType(e.type) && <EntityChip key={e.id} type={e.type} id={e.id} label={e.type === "site" ? siteTitle((mirror.row("sites", e.id) as { name?: string } | null)?.name) || undefined : undefined} />)}
        </p>
      )}
      {facts.length > 0 && <Kv facts={facts} />}
      {dev.length > 0 && (
        <MoreDetails label="For developers: where this came from">
          <Kv facts={dev} mono />
        </MoreDetails>
      )}
      {s.files.filter((f) => f.blobId).map((f) => (
        <div key={f.blobId!} className="rec-gap">
          <BlobFile blobId={f.blobId!} name={f.name} label={f.label || null} contentType={f.contentType} size={f.size} />
        </div>
      ))}
      {s.limits.length > 0 && (
        <>
          <p className="rec-caveat">Limits of this evidence</p>
          <ul className="rec-limits">{s.limits.slice(0, 8).map((l) => <li key={l}>{l}</li>)}</ul>
        </>
      )}
    </>
  );
}

/** A repo path or a commit: "client/app/src/pages/scenes/evidence.ts", "on mvp 9d61537". */
const devText = (v: string) => /(?:^|\s)[\w.-]+(?:\/[\w.-]+)+\.(?:tsx?|jsx?|rs|py|json|md|ya?ml|toml)\b/.test(v) || /\bon [\w./-]+ [0-9a-f]{7,40}\b/.test(v);

function Kv({ facts, mono }: { facts: readonly [string, string][]; mono?: boolean }) {
  return (
    <dl className="rec-kv">
      {facts.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd className={mono ? "mono" : undefined}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function CsvBody({ body }: { body: string }) {
  const t = useMemo(() => parseCsv(body), [body]);
  return (
    <div className="ent-table-wrap">
      <table className="table ent-table rec-csv">
        <thead><tr>{t.head.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead>
        <tbody>{t.rows.map((r, i) => <tr key={i}>{t.head.map((_, j) => <td key={j}>{r[j] ?? ""}</td>)}</tr>)}</tbody>
      </table>
      {t.total > t.rows.length && <p className="rec-caveat">Showing {t.rows.length} of {t.total.toLocaleString("en-US")} rows.</p>}
    </div>
  );
}
