// A stored file as people see it: name, kind and size (GET /blobs/{id}), Open and Download, and an inline
// preview for images and video. Browser builds load /blobs/{id}/content same-origin (it redirects to
// storage); the desktop app opens it on the server, where the person is signed in.

import { useState } from "react";
import { Download, ExternalLink } from "lucide-react";
import { useQuery } from "../../../omega/data";
import { isWebDeploy } from "../../../omega/platform";
import { OMEGASTAR_URL } from "../../../omega/settings";
import { FileCard, fileKind } from "../../../ui/human";
import { useEntityNav } from "../parts";
import { openBlobInTab, previewType } from "./openBlob";

export interface BlobMeta {
  id: string;
  filename: string | null;
  content_type: string | null;
  size_bytes: number | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isDesktop = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Where the file's bytes are: same-origin in a browser, the server in the desktop app (null: not a blob id). */
export function blobUrl(blobId: string | null | undefined): { href: string; external: boolean } | null {
  if (!blobId || !UUID.test(blobId)) return null;
  if (isDesktop()) return { href: `${OMEGASTAR_URL}/api/v1/blobs/${blobId}/content`, external: true };
  return { href: `${isWebDeploy ? "/api/v1" : "/os-api"}/blobs/${blobId}/content`, external: false };
}

export function useBlob(blobId: string | null | undefined) {
  const ok = !!blobId && UUID.test(blobId);
  return useQuery<BlobMeta>(ok ? `/blobs/${blobId}` : null, undefined, { types: ["documents"], maxAgeMs: 10 * 60_000 });
}

/** "report.md · Notes · 46 KB" with Open / Download; images and video preview under it when `preview`. */
interface BlobFileProps {
  blobId: string;
  name?: string | null;
  label?: string | null;
  contentType?: string | null;
  size?: number | null;
  preview?: boolean;
}

/** What to show for a file: the blob's own metadata first, then what the caller knew. */
function fileFacts(p: BlobFileProps, meta: Partial<BlobMeta> = {}) {
  const fname = pick(meta.filename, p.name) ?? "File";
  const type = pick(meta.content_type, p.contentType);
  return { fname, type, size: pick(meta.size_bytes, p.size), title: pick(p.label) ?? fname, kind: fileKind(type, fname) };
}

/** The first value that's set (an empty string counts as unset). */
const pick = <T,>(...vals: (T | null | undefined)[]): T | null => vals.find((v) => v != null && v !== "") ?? null;

function Preview({ href, kind, title }: { href: string; kind: string; title: string }) {
  if (kind === "Image") return <img className="rec-preview" src={href} alt={title} loading="lazy" />;
  if (kind === "Video") return <video className="rec-preview" src={href} controls preload="metadata" aria-label={title} />;
  return null;
}

/** Desktop opens the file with the system (its own Open). A browser opens what it can show in a new
 *  tab (PDF, image, video, text) and downloads the rest. */
function FileAction({ url, fname, type }: { url: { href: string; external: boolean }; fname: string; type: string | null }) {
  const nav = useEntityNav();
  if (url.external) return <button type="button" className="btn" onClick={() => nav.openUrl(url.href, fname)}>Open</button>;
  const show = previewType(type, fname);
  return (
    <>
      {show && <OpenInTab href={url.href} type={show} fname={fname} />}
      <a className={show ? "btn ghost" : "btn"} href={url.href} download={fname} aria-label={`Download ${fname}`}>
        <Download size={14} aria-hidden /> Download
      </a>
    </>
  );
}

function OpenInTab({ href, type, fname }: { href: string; type: string; fname: string }) {
  const [trouble, setTrouble] = useState<string | null>(null);
  const open = () => {
    setTrouble(null);
    openBlobInTab(href, type).then(
      (ok) => ok || setTrouble("The browser blocked the new tab. Allow pop-ups for this site, or download it."),
      (e: Error) => setTrouble(`Couldn't open it (${e.message}). Download it instead.`),
    );
  };
  return (
    <>
      <button type="button" className="btn" onClick={open} aria-label={`Open ${fname} in a new tab`} title="Opens in a new browser tab">
        <ExternalLink size={14} aria-hidden /> Open
      </button>
      {trouble && (
        <span className="muted rec-file-trouble" role="status">
          {trouble}
        </span>
      )}
    </>
  );
}

export function BlobFile(p: BlobFileProps) {
  const meta = useBlob(p.blobId).data;
  const url = blobUrl(p.blobId);
  const f = fileFacts(p, meta ?? undefined);
  const web = url && !url.external ? url.href : null;
  return (
    <div className="rec-file">
      <div className="rec-file-row">
        <FileCard name={f.title} size={f.size} contentType={f.type} meta={f.title !== f.fname ? f.fname : undefined} />
        {url && <FileAction url={url} fname={f.fname} type={f.type} />}
      </div>
      {p.preview && web && <Preview href={web} kind={f.kind} title={f.title} />}
    </div>
  );
}
