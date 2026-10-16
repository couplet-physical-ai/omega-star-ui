import { useCallback, useEffect, useRef, useState } from "react";
import { data } from "../../omega/data/client";
import { toOsError, uuidv7 } from "../../omega/data/backend";
import { actionSignature, receiptStore, SESSION_PATH, terminalReceiptFailure, type PendingWrite, type ReceiptStore } from "./receipts";

export type Stage = "planned" | "registered" | "enrolled" | "online" | "commissioned";

export interface DemoUnit {
  id: string;
  serial: string;
  slot: string;
  qr: string;
  stage: Stage;
  updatedAt: string;
  checklist: { code: string; status: string }[];
  registeredAt?: string | null;
  emsSiteId?: string | null;
  emsSystemId?: string | null;
  commissioningId?: string | null;
}

export interface DemoEvent {
  id: string;
  at: string;
  serial?: string | null;
  type: string;
  message: string;
  title: string;
  detail: string;
}

export interface DemoSession {
  id: string;
  title: string;
  siteCode: string;
  scenario: string;
  generation: number;
  revision: number;
  updatedAt: string;
  createdAt: string;
  units: DemoUnit[];
  events: DemoEvent[];
}

export type DemoAction = { type: "scan"; qr: string } | { type: "advance"; serial: string; expectedStage: Stage } | { type: "reset" };

const PATH = SESSION_PATH;
const POLL_MS = 1000;
const TIMEOUT_MS = 12_000;
const available = () => document.visibilityState !== "hidden" && navigator.onLine !== false;
const message = (e: unknown) => {
  const error = toOsError(e);
  return [error.message, error.hint].filter(Boolean).join(" ");
};

function newer(next: DemoSession, previous: DemoSession | null): boolean {
  if (!previous || next.id !== previous.id) return true;
  if (next.generation !== previous.generation) return next.generation > previous.generation;
  return next.revision >= previous.revision;
}

export function useDemoSession(id: string | undefined, visible: boolean) {
  const [session, setSession] = useState<DemoSession | null>(null);
  const [loading, setLoading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const current = useRef<DemoSession | null>(null);
  const selectedId = useRef(id);
  const alive = useRef(true);
  const writing = useRef(false);
  const writeController = useRef<AbortController | null>(null);
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  const revalidateRef = useRef<() => Promise<DemoSession | null>>(async () => null);
  selectedId.current = id;

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; writeController.current?.abort(); };
  }, []);

  useEffect(() => () => writeController.current?.abort(), [id]);

  const accept = useCallback((next: DemoSession) => {
    if (!alive.current) return;
    if (selectedId.current && next.id !== selectedId.current) return;
    if (!newer(next, current.current)) return;
    current.current = next;
    setSession(next);
  }, []);

  useEffect(() => {
    if (current.current?.id !== id) {
      current.current = null;
      setSession(null);
      setReadError(null);
      setWriteError(null);
    }
    setConnected(false);
    setLoading(Boolean(id && visible && available()));
    if (!id || !visible) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | null = null;
    let pending: Promise<DemoSession | null> | null = null;
    const active = () => !stopped && selectedId.current === id && available();

    const poll = (): Promise<DemoSession | null> => {
      clearTimeout(timer);
      if (!active()) return Promise.resolve(null);
      if (pending) return pending;
      controller = new AbortController();
      const signal = controller.signal;
      let timedOut = false;
      const timeout = setTimeout(() => {
        timedOut = true;
        controller?.abort();
      }, TIMEOUT_MS);
      pending = (async () => {
        try {
          const reply = await data.query<{ session: DemoSession }>(`${PATH}/${encodeURIComponent(id)}`, undefined, { networkOnly: true, signal });
          if (!active() || signal.aborted) return null;
          accept(reply.session);
          setConnected(true);
          setReadError(null);
          return reply.session;
        } catch (e) {
          if (!active()) return null;
          if (signal.aborted && !timedOut) return null;
          setConnected(false);
          setReadError(timedOut ? "The dashboard refresh timed out. Reconnecting…" : message(e));
          return null;
        } finally {
          clearTimeout(timeout);
          pending = null;
          controller = null;
          if (active()) {
            setLoading(false);
            timer = setTimeout(() => void poll(), POLL_MS);
          }
        }
      })();
      return pending;
    };

    const wake = () => {
      clearTimeout(timer);
      if (available()) void poll();
      else {
        controller?.abort();
        setConnected(false);
        setLoading(false);
      }
    };
    refreshRef.current = async () => { await poll(); };
    revalidateRef.current = async () => {
      if (pending) {
        controller?.abort();
        await pending;
      }
      return poll();
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    window.addEventListener("offline", wake);
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
      controller?.abort();
      refreshRef.current = async () => {};
      revalidateRef.current = async () => null;
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      window.removeEventListener("offline", wake);
    };
  }, [id, visible, accept]);

  const refresh = useCallback(() => refreshRef.current(), []);

  const write = useCallback(async (path: string, body: object, expectedId: string | undefined, signature: string) => {
    if (writing.current) throw new Error("Wait for the current demo action to finish.");
    writing.current = true;
    setBusy(true);
    setWriteError(null);
    const key = path === PATH ? "create" : expectedId!;
    let store: ReceiptStore | null = null;
    let activeReceipt: PendingWrite | null = null;
    const controller = new AbortController();
    writeController.current = controller;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    const send = async (pendingWrite: PendingWrite) => {
      await store!.verifyOwner();
      controller.signal.throwIfAborted();
      activeReceipt = pendingWrite;
      timeout = setTimeout(() => { timedOut = true; controller.abort(); }, TIMEOUT_MS);
      try {
        const reply = await data.write<{ session: DemoSession }>("POST", pendingWrite.path, pendingWrite.body, { idempotencyKey: pendingWrite.requestId, signal: controller.signal });
        await store!.verifyOwner();
        store!.remove(pendingWrite);
        activeReceipt = null;
        return reply;
      } finally { clearTimeout(timeout); }
    };
    const sameSelection = () => alive.current && selectedId.current === expectedId;
    const apply = (next: DemoSession) => {
      if (sameSelection()) {
        accept(next);
        setConnected(available());
      }
    };
    const recoverPending = async (): Promise<DemoSession | null> => {
      const pending = store!.list();
      if (!pending.length) return null;
      if (expectedId && !(await revalidateRef.current())) throw new Error("The previous action is awaiting confirmation. Reconnect before retrying.");
      let matching = false;
      let recovered: DemoSession | null = null;
      for (const previous of pending) {
        const reply = await send(previous);
        apply(reply.session);
        recovered = reply.session;
        matching = matching || previous.signature === signature;
      }
      return matching ? recovered : null;
    };
    const newRequestBody = (requestId: string) => {
      if (path === PATH) return body;
      if (!sameSelection()) throw new Error("The selected demo session changed. Reopen it before continuing.");
      const snapshot = current.current;
      if (!snapshot || snapshot.id !== expectedId) throw new Error("Open a shared demo session first.");
      return { ...body, generation: snapshot.generation, requestId };
    };
    const sendNew = async () => {
      controller.signal.throwIfAborted();
      const requestId = uuidv7();
      const receipt = { path, body: newRequestBody(requestId), requestId, signature };
      store!.save(receipt);
      activeReceipt = receipt;
      const reply = await send(receipt);
      apply(reply.session);
      return reply.session;
    };
    const reportFailure = async (e: unknown) => {
      const status = toOsError(e).status;
      if (activeReceipt && terminalReceiptFailure(status)) {
        store!.remove(activeReceipt);
        activeReceipt = null;
      }
      if (!sameSelection()) return;
      if (status === 409) await revalidateRef.current();
      const uncertain = Boolean(activeReceipt);
      const detail = timedOut ? "The action timed out before confirmation." : message(e);
      if (sameSelection()) setWriteError(uncertain ? `${detail} Its outcome is not yet confirmed. Reconnect and retry; the same request will be checked safely.` : detail);
    };
    const finish = () => {
      clearTimeout(timeout);
      if (writeController.current === controller) writeController.current = null;
      writing.current = false;
      if (alive.current) setBusy(false);
    };
    try {
      store = await receiptStore(key);
      controller.signal.throwIfAborted();
      const recovered = await recoverPending();
      if (recovered) return recovered;
      return await sendNew();
    } catch (e) {
      await reportFailure(e);
      throw e;
    } finally {
      finish();
    }
  }, [accept]);

  const create = useCallback(() => write(PATH, {}, selectedId.current, "create"), [write]);
  const act = useCallback((action: DemoAction) => {
    const snapshot = current.current;
    if (!snapshot || snapshot.id !== selectedId.current) return Promise.reject(new Error("Open a shared demo session first."));
    return write(`${PATH}/${encodeURIComponent(snapshot.id)}/actions`, action, snapshot.id, actionSignature(action));
  }, [write]);

  return { session, loading, error: writeError || readError, connected, busy, create, act, refresh };
}
