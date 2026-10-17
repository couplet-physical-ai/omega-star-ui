// Photos attached to a record (a fault's `photo_blob_ids`, an NCR's evidence): thumbnails that open a
// lightbox (Escape or a click closes it). The desktop app, which can't load blobs same-origin, lists files.

import { X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { BlobFile, blobUrl, useBlob } from "./File";

function Thumb({ blobId, n, onOpen }: { blobId: string; n: number; onOpen(): void }) {
  const meta = useBlob(blobId).data;
  const url = blobUrl(blobId)!;
  const isImage = !meta || (meta.content_type ?? "").startsWith("image/");
  if (url.external || !isImage) return <BlobFile blobId={blobId} />;
  return (
    <button type="button" className="rec-thumb" onClick={onOpen} aria-label={`Open photo ${n}${meta?.filename ? `, ${meta.filename}` : ""}`}>
      <img src={url.href} alt="" loading="lazy" />
    </button>
  );
}

function Lightbox({ blobId, onClose }: { blobId: string; onClose(): void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      back?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="rec-lightbox" role="dialog" aria-modal="true" aria-label="Photo" onClick={onClose}>
      <img src={blobUrl(blobId)!.href} alt="" onClick={(e) => e.stopPropagation()} />
      <button ref={close} type="button" className="btn" onClick={onClose} aria-label="Close photo">
        <X size={14} aria-hidden /> Close
      </button>
    </div>
  );
}

export function Photos({ ids }: { ids: readonly string[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const shut = useCallback(() => setOpen(null), []);
  const valid = ids.filter((id) => blobUrl(id));
  if (!valid.length) return null;
  return (
    <>
      <div className="rec-photos">
        {valid.map((id, i) => <Thumb key={id} blobId={id} n={i + 1} onOpen={() => setOpen(id)} />)}
      </div>
      {open && <Lightbox blobId={open} onClose={shut} />}
    </>
  );
}
