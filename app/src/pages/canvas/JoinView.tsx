// omegastar://canvas/join/<token>: show what the link opens, join once the person confirms, then
// open the board. A link to a canvas they're already on just opens it.

import { useEffect, useState } from "react";
import { failure, type CanvasApi, type LinkPreview } from "./api";

interface Props {
  api: CanvasApi;
  token: string | null;
  onJoined(id: string): void;
  onCancel(): void;
}

type State = { kind: "loading" } | { kind: "preview"; preview: LinkPreview } | { kind: "joining" } | { kind: "error"; message: string };

/** Joins through the link; resolves with the canvas id to open. */
export async function joinFlow(api: CanvasApi, token: string, preview: LinkPreview): Promise<string> {
  if (preview.member) return preview.canvas_id;
  return (await api.join(token)).id;
}

export function JoinView({ api, token, onJoined, onCancel }: Props) {
  const [state, setState] = useState<State>({ kind: "loading" });
  useEffect(() => {
    if (!token) return setState({ kind: "error", message: "This join link is no longer in memory. Click the link again to join." });
    let dead = false;
    api.preview(token).then(
      (preview) => !dead && (preview.member ? onJoined(preview.canvas_id) : setState({ kind: "preview", preview })),
      (e) => !dead && setState({ kind: "error", message: failure(e) }),
    );
    return () => void (dead = true);
  }, [api, token, onJoined]);

  const join = async (preview: LinkPreview) => {
    setState({ kind: "joining" });
    try {
      onJoined(await joinFlow(api, token!, preview));
    } catch (e) {
      setState({ kind: "error", message: failure(e) });
    }
  };

  return (
    <div className="empty cv-join">
      <div className="card cv-join-card">
        <JoinBody state={state} onJoin={(p) => void join(p)} onCancel={onCancel} />
      </div>
    </div>
  );
}

function JoinBody({ state, onJoin, onCancel }: { state: State; onJoin(p: LinkPreview): void; onCancel(): void }) {
  if (state.kind === "loading" || state.kind === "joining")
    return <p className="muted">{state.kind === "loading" ? "Reading the link…" : "Joining…"}</p>;
  if (state.kind === "error")
    return (
      <>
        <h2>This link didn’t work</h2>
        <p className="muted">{state.message}</p>
        <button className="btn" onClick={onCancel}>
          All canvases
        </button>
      </>
    );
  const { preview } = state;
  return (
    <>
      <p className="eyebrow">Join a canvas</p>
      <h2>{preview.name}</h2>
      <p className="muted">
        {preview.owner.display_name} shared this canvas. Joining adds you as an editor: you’ll see it under Shared with you and can edit it with everyone on it.
      </p>
      <div className="cv-join-actions">
        <button className="btn primary" autoFocus onClick={() => onJoin(preview)}>
          Join canvas
        </button>
        <button className="btn ghost" onClick={onCancel}>
          Not now
        </button>
      </div>
    </>
  );
}
