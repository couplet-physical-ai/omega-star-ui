import { useCallback, useEffect, useRef, useState } from "react";
import { toOsError, useOsStatus } from "../../omega/data";
import { isWebDeploy } from "../../omega/platform";
import { Section, Fields } from "../entity/parts";
import { desktopSurveyUrl, discoverSurvey, hostedSurveyUrl, surveyPerson, SURVEY_RUN, SURVEY_SITE, type SurveyVideo } from "./surveyEvidence";

export function NativeSurvey({ visible }: { visible: boolean }) {
  const status = useOsStatus();
  const allowed = surveyPerson(status);
  const refreshNative = useRef<(() => void) | undefined>(undefined);
  const [state, setState] = useState<{ videos?: SurveyVideo[]; error?: string; identity?: string; revision?: number }>({});
  const identity = `${status.serverUrl}:${status.account?.personId ?? ""}:${status.via}:${allowed}`;
  useEffect(() => {
    setState({});
    if (!visible || !allowed) return;
    let active: AbortController | undefined;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      active?.abort(); clearTimeout(deadline);
      const controller = new AbortController(); active = controller;
      deadline = setTimeout(() => { controller.abort(); setState({ error: "Native survey GET deadline expired; revalidate before playback", identity }); }, 60000);
      void discoverSurvey(status, controller.signal).then((videos) => {
        if (controller.signal.aborted) return;
        clearTimeout(expiry);
        setState((old) => ({ videos, identity, revision: (old.revision ?? 0) + 1 }));
        expiry = setTimeout(() => setState({ error: "Native survey metadata expired; refresh to revalidate", identity }), 120000);
      }).catch((error) => {
        if (!controller.signal.aborted) setState({ error: String(error), identity });
      }).finally(() => { if (active === controller) clearTimeout(deadline); });
    };
    refreshNative.current = refresh;
    refresh();
    const timer = setInterval(refresh, 60000);
    return () => {
      refreshNative.current = undefined;
      active?.abort(); clearInterval(timer); clearTimeout(expiry); clearTimeout(deadline);
    };
  }, [visible, identity]);
  return <section className="card"><Section title="Native survey evidence · actual OmegaStar">
    <p>Recorded simulation · DEXI-5 and Go2 cameras · 1280 × 720, 10 fps.</p>
    <p className="muted">Kinematic replay with simulated control points and a placeholder frame anchor; no field transform. Native vehicle In use and OS3 completion remain pending.</p>
    <Fields fields={[["Target site", `X04R1-SITE-SIM-MIDEAST-01 · ${SURVEY_SITE}`], ["Accepted capture", SURVEY_RUN]]} />
    {!allowed && <p className="scene-warning" role="status">Native survey needs the existing person sign-in to actual OmegaStar. This connection cannot establish main publication.</p>}
    {allowed && visible && !state.videos && !state.error && <p className="muted" role="status">Reading native site documents and blob metadata…</p>}
    {state.identity === identity && state.error && <p className="scene-warning" role="status">Native survey unavailable: {state.error}. No completion status changes.</p>}
    {allowed && state.identity === identity && state.videos && <SurveyPlayer key={identity} videos={state.videos} visible={visible} revision={state.revision ?? 0} />}
    {allowed && <button className="btn" onClick={() => refreshNative.current?.()}>Refresh native survey</button>}
    <p className="muted scene-note">Source documents preserve the original capture-time limitations, including its then-unpublished state. Current publication is established by these native GETs, separately from modeled resource usage.</p>
  </Section></section>;
}

function SurveyPlayer({ videos, visible, revision }: { videos: SurveyVideo[]; visible: boolean; revision: number }) {
  const [selected, setSelected] = useState(videos[0].documentId);
  const video = videos.find((item) => item.documentId === selected) ?? videos[0];
  return <div className="scene-media">
    <label>Native camera <select className="field" aria-label="Native survey camera" value={video.documentId} onChange={(event) => setSelected(event.target.value)}>
      {videos.map((item) => <option key={item.documentId} value={item.documentId}>{item.label}</option>)}
    </select></label>
    <NativeSurveyMedia key={video.documentId} video={video} visible={visible} revision={revision} />
    <p className="muted">{video.label} · recorded_simulation · native document {video.documentId} · blob {video.blobId}</p>
  </div>;
}

function NativeSurveyMedia({ video, visible, revision }: { video: SurveyVideo; visible: boolean; revision: number }) {
  const [media, setMedia] = useState<{ url?: string; error?: string }>({});
  const player = useCallback((node: HTMLVideoElement | null) => {
    if (!node) return;
    if (media.url) node.setAttribute("src", media.url);
    return () => { node.pause(); node.removeAttribute("src"); node.load(); };
  }, [media.url]);
  const owned = useRef<string | undefined>(undefined);
  const recover = useRef<(() => void) | undefined>(undefined);
  const fail = useRef<(() => void) | undefined>(undefined);
  const release = () => { if (owned.current) URL.revokeObjectURL(owned.current); owned.current = undefined; };
  const desktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  useEffect(() => {
    let controller: AbortController | undefined;
    let failed = false;
    const load = () => {
      controller?.abort(); release(); failed = false; setMedia({});
      if (!visible) return;
      if (isWebDeploy && !desktop) { setMedia({ url: hostedSurveyUrl(video) }); return; }
      if (!desktop) { failed = true; setMedia({ error: "Authenticated native media requires the hosted /app build or desktop app" }); return; }
      const active = new AbortController(); controller = active;
      void desktopSurveyUrl(video, active.signal).then((url) => {
        if (active.signal.aborted) URL.revokeObjectURL(url);
        else { owned.current = url; setMedia({ url }); }
      }).catch((error) => {
        if (!active.signal.aborted) {
          failed = true;
          const problem = toOsError(error);
          setMedia({ error: [problem.message, problem.hint].filter(Boolean).join(" ") });
        }
      });
    };
    recover.current = () => { if (failed) load(); };
    fail.current = () => {
      failed = true; controller?.abort(); release();
      setMedia({ error: "Authenticated native camera content could not load; recheck the session and publication" });
    };
    load();
    return () => { recover.current = undefined; fail.current = undefined; controller?.abort(); release(); };
  }, [video.documentId, visible, desktop]);
  useEffect(() => { recover.current?.(); }, [revision]);
  return <>
    {visible && media.url && <video ref={player} key={media.url} controls playsInline preload="metadata" src={media.url} aria-label="Native recorded survey simulation"
      onError={() => fail.current?.()} />}
    {media.error && <p className="scene-warning" role="status">{media.error}</p>}
    {!media.url && !media.error && visible && <p className="muted">Loading verified native camera content…</p>}
  </>;
}
