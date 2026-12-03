import { addPluginListener, invoke, type PluginListener } from "@tauri-apps/api/core";
import { isMobileApp } from "../../omega/platform";

export type Unsupported = {
  status: "unsupported";
  reason: "not-mobile" | "plugin-missing";
};

export type DictationStatus = {
  supported?: boolean;
  ready: boolean;
  prepared?: boolean;
  preparing?: boolean;
  engine?: string;
  sizeBytes?: number;
  downloadBytes?: number;
  downloadedBytes?: number;
  bytesOnDisk?: number;
  preferOffline?: boolean;
};

export type DictationEvents = {
  partial: { text: string };
  final: { text: string };
  level: { rms: number };
  error: { message: string; code?: string | number };
};

export type DictationEvent = keyof DictationEvents;
export type ListenerResult = PluginListener | Unsupported;

const unsupported = (reason: Unsupported["reason"]): Unsupported => ({ status: "unsupported", reason });

function isMissingPlugin(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /(?:plugin[:\s`'"-]*phonon[\s\S]*(?:not found|not registered|does not exist|unknown)|unknown plugin[\s\S]*phonon)/i.test(message);
}

function nativeCall<T>(command: string, args?: Record<string, unknown>): Promise<T | Unsupported> {
  if (!isMobileApp) return Promise.resolve(unsupported("not-mobile"));
  return invoke<T>(`plugin:phonon|${command}`, args).catch((error: unknown) => {
    if (isMissingPlugin(error)) return unsupported("plugin-missing");
    throw error;
  });
}

/** Read model/engine availability without prompting for microphone permission. */
export function getStatus(): Promise<DictationStatus | Unsupported> {
  return nativeCall<DictationStatus>("status");
}

/** Download and prepare the platform's on-device speech engine. */
export function prepare(): Promise<DictationStatus | Unsupported> {
  return nativeCall<DictationStatus>("prepare");
}

/** Start microphone dictation. Dictionary terms are hints and are also used by JS post-correction. */
export async function start(options: { language?: string; dictionary?: string[] } = {}): Promise<void | Unsupported> {
  return nativeCall<void>("start", options);
}

/** Stop capture and return the final transcript. */
export function stop(): Promise<string | Unsupported> {
  return nativeCall<string>("stop");
}

/** Discard the current transcript and stop capture. */
export function cancel(): Promise<void | Unsupported> {
  return nativeCall<void>("cancel");
}

/** Subscribe to one native event. */
export async function addListener<K extends DictationEvent>(
  event: K,
  callback: (payload: DictationEvents[K]) => void,
): Promise<ListenerResult> {
  if (!isMobileApp) return unsupported("not-mobile");
  try {
    return await addPluginListener<DictationEvents[K]>("phonon", event, callback);
  } catch (error) {
    if (isMissingPlugin(error)) return unsupported("plugin-missing");
    throw error;
  }
}

export function isUnsupported(value: unknown): value is Unsupported {
  return typeof value === "object" && value !== null && "status" in value && value.status === "unsupported";
}

/** Free the Tauri plugin listener after a dictation session or component unmount. */
export function removeListener(listener: ListenerResult): Promise<void> {
  return isUnsupported(listener) ? Promise.resolve() : listener.unregister();
}
