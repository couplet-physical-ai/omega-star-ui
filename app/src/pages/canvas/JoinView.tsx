// omegastar://canvas/join/<token>: show what the link opens, join once the person confirms, then
// open the board. A link to a canvas they're already on just opens it.

import { useEffect, useState } from "react";
import { canvasError, type CanvasApi, type CanvasProblem, type LinkPreview } from "./api";

interface Props {
  api: CanvasApi;
  token: string | null;
  onJoined(id: string): void;
  onCancel(): void;
}

type State = { kind: "loading" } | { kind: "preview"; preview: LinkPreview } | { kind: "joining" } | { kind: "error"; problem: CanvasProblem; preview?: LinkPreview };

/** No token: the link was opened before and the app has let it go. */
const NO_TOKEN: CanvasProblem = { title: "This link can't be opened from here", line: "Open the link again from the message you got it in.", details: "", action: null };

/** Joins through the link; resolves with the canvas id to open. */
export async function joinFlow(api: CanvasApi, token: string, preview: LinkPreview): Promise<string> {
  if (preview.member) return preview.canvas_id;
  return (await api.join(token)).id;
}

export function JoinView({ api, token, onJoined, onCancel }: Props) {
  const [state, setState] = useState<State>({ kind: "loading" });
  useEffect(() => {
    if (!token) return setState({ kind: "error", problem: NO_TOKEN });
    let dead = false;
    api.preview(token).then(
      (preview) => !dead && (preview.member ? onJoined(preview.canvas_id) : setState({ kind: "preview", preview })),
      (e) => !dead && setState({ kind: "error", problem: canvasError(e, "This link") }),
    );
    return () => void (dead = true);
  }, [api, token, onJoined]);

  const join = async (preview: LinkPreview) => {
    setState({ kind: "joining" });
    try {
      onJoined(await joinFlow(api, token!, preview));
    } catch (e) {
      setState({ kind: "error", problem: canvasError(e, "This canvas"), preview });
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

/** Link errors in words: an expired or turned-off link says who to ask. */
function linkProblem(p: CanvasProblem, owner?: string): { title: string; line: string } {
  if (/^404\b|link_not_found/.test(p.details) || p.title.startsWith("This link doesn't work"))
    return { title: "This link has expired or was turned off", line: owner ? `Ask ${owner} for a new one.` : "Ask whoever sent it for a new one." };
  return { title: p.title, line: p.line };
}

function JoinBody({ state, onJoin, onCancel }: { state: State; onJoin(p: LinkPreview): void; onCancel(): void }) {
  if (state.kind === "loading" || state.kind === "joining")
    return (
      <p className="muted" role="status">
        {state.kind === "loading" ? "Opening the link…" : "Joining…"}
      </p>
    );
  if (state.kind === "error") {
    const w = linkProblem(state.problem, state.preview?.owner.display_name);
    return (
      <>
        <h2>{w.title}</h2>
        {w.line && <p className="muted">{w.line}</p>}
        <div className="cv-join-actions">
          <button className="btn primary" onClick={onCancel}>
            Back to canvases
          </button>
        </div>
      </>
    );
  }
  const { preview } = state;
  return (
    <>
      <p className="muted cv-join-lede">{preview.owner.display_name || "Someone"} invited you to edit</p>
      <h2>{preview.name}</h2>
      <p className="muted">You'll find it under Shared with you.</p>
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
