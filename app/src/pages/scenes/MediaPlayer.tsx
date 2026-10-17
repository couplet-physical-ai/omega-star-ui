import { useEffect, useState } from "react";
import { ErrorNote, Problem } from "../../ui/human";
import { browserMediaUrl, desktopMediaUrl, isDesktop, type MediaBlob } from "./media";

/** One recorded clip from Omegastar; nothing loads while the tab is hidden. */
export function MediaPlayer({ documentId, blob, label, visible, start, onTime, onPlaying }: {
  documentId: string; blob: MediaBlob; label: string; visible: boolean;
  /** Seconds to open at (a shared link's `t`). */
  start?: number;
  onTime?: (seconds: number) => void;
  /** Playing or not (pause, end and errors report false). */
  onPlaying?: (playing: boolean) => void;
}) {
  const [media, setMedia] = useState<{ url?: string; error?: unknown; failed?: boolean }>({});
  const [ratio, setRatio] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const desktop = isDesktop();
  const { blobId, sha256, size, contentType } = blob;
  useEffect(() => {
    setMedia({});
    if (!visible) return;
    if (!desktop) {
      try { setMedia({ url: browserMediaUrl(blobId) }); } catch (error) { setMedia({ error }); }
      return;
    }
    const ctl = new AbortController();
    let owned: string | undefined;
    desktopMediaUrl(documentId, { blobId, sha256, size, contentType }, ctl.signal).then((url) => {
      if (ctl.signal.aborted) return URL.revokeObjectURL(url);
      owned = url;
      setMedia({ url });
    }).catch((error) => { if (!ctl.signal.aborted) setMedia({ error }); });
    return () => { ctl.abort(); if (owned) URL.revokeObjectURL(owned); };
  }, [documentId, blobId, sha256, size, contentType, visible, desktop, attempt]);
  if (!visible) return null;
  const retry = () => { onTime?.(0); onPlaying?.(false); setAttempt((n) => n + 1); };
  return <div className="scene-video">
    {media.url && !media.failed && <video key={media.url} controls playsInline preload="metadata" src={media.url} aria-label={label}
      style={ratio ? { aspectRatio: String(ratio) } : undefined}
      onLoadedMetadata={(event) => {
        const v = event.currentTarget;
        if (v.videoWidth && v.videoHeight) setRatio(v.videoWidth / v.videoHeight);
        if (start && start > 0 && start < (v.duration || Infinity) && !v.currentTime) v.currentTime = start;
        onTime?.(v.currentTime);
      }}
      onTimeUpdate={(event) => onTime?.(event.currentTarget.currentTime)}
      onPlay={() => onPlaying?.(true)}
      onPause={() => onPlaying?.(false)}
      onEnded={(event) => { onTime?.(event.currentTarget.duration); onPlaying?.(false); }}
      onError={() => { onPlaying?.(false); setMedia((m) => ({ ...m, failed: true })); }} />}
    {media.failed && <ErrorNote title="Couldn't play this clip" action={<button type="button" className="btn" onClick={retry}>Try again</button>}>
      Check your connection and that you're signed in, then try again.
    </ErrorNote>}
    {media.error !== undefined && <Problem error={media.error} what="this clip" title="Couldn't load this clip" onRetry={retry} />}
    {!media.url && media.error === undefined && <p className="muted scene-video-wait" role="status">Loading the clip…</p>}
  </div>;
}
