import { useEffect, useState } from "react";
import { toOsError } from "../../omega/data";
import { browserMediaUrl, desktopMediaUrl, isDesktop, type MediaBlob } from "./media";

const problem = (error: unknown) => {
  const e = toOsError(error);
  return [e.message, e.hint].filter(Boolean).join(" ");
};

/** One recorded clip from Omegastar; nothing loads while the tab is hidden. */
export function MediaPlayer({ documentId, blob, label, visible, onTime }: {
  documentId: string; blob: MediaBlob; label: string; visible: boolean; onTime?: (seconds: number) => void;
}) {
  const [media, setMedia] = useState<{ url?: string; error?: string }>({});
  const [attempt, setAttempt] = useState(0);
  const desktop = isDesktop();
  const { blobId, sha256, size, contentType } = blob;
  useEffect(() => {
    setMedia({});
    if (!visible) return;
    if (!desktop) {
      try { setMedia({ url: browserMediaUrl(blobId) }); } catch (error) { setMedia({ error: problem(error) }); }
      return;
    }
    const ctl = new AbortController();
    let owned: string | undefined;
    desktopMediaUrl(documentId, { blobId, sha256, size, contentType }, ctl.signal).then((url) => {
      if (ctl.signal.aborted) return URL.revokeObjectURL(url);
      owned = url;
      setMedia({ url });
    }).catch((error) => { if (!ctl.signal.aborted) setMedia({ error: problem(error) }); });
    return () => { ctl.abort(); if (owned) URL.revokeObjectURL(owned); };
  }, [documentId, blobId, sha256, size, contentType, visible, desktop, attempt]);
  if (!visible) return null;
  return <>
    {media.url && <video key={media.url} controls playsInline preload="metadata" src={media.url} aria-label={label}
      onLoadedMetadata={(event) => onTime?.(event.currentTarget.currentTime)}
      onTimeUpdate={(event) => onTime?.(event.currentTarget.currentTime)}
      onEnded={(event) => onTime?.(event.currentTarget.duration)}
      onError={() => setMedia({ error: "The clip could not load from Omegastar; check the sign-in and retry." })} />}
    {media.error && <p className="scene-warning" role="status">{media.error}{" "}
      <button className="btn ghost" onClick={() => { onTime?.(0); setAttempt((n) => n + 1); }}>Retry</button></p>}
    {!media.url && !media.error && <p className="muted" role="status">Loading the clip…</p>}
  </>;
}
