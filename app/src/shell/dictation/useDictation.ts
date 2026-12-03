import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addListener,
  cancel as cancelNative,
  getStatus,
  isUnsupported,
  prepare,
  removeListener,
  start as startNative,
  stop as stopNative,
  type DictationStatus,
  type ListenerResult,
  type Unsupported,
} from "./dictation";
import { correctTranscript, createDictationDictionary } from "./dictionary";
import type { HubVocabulary, UserWord } from "./vocabulary";

export type DictationPhase = "idle" | "preparing" | "listening" | "processing";

export type UseDictationOptions = {
  language?: string;
  /** Canonical names known to this composer; Phonon also uses these as recognition hints where supported. */
  dictionary?: string[];
  /** Optional local dictionary entries with explicit heard-as spellings. */
  userWords?: UserWord[];
  /** Optional cached device vocabulary used by the ported slash-command/name corrector. */
  hubs?: HubVocabulary[];
};

const EMPTY_TERMS: string[] = [];
const EMPTY_USER_WORDS: UserWord[] = [];
const EMPTY_HUBS: HubVocabulary[] = [];

export type UseDictationResult = {
  phase: DictationPhase;
  text: string;
  level: number;
  error: string | null;
  supported: boolean | null;
  availability: DictationStatus | Unsupported | null;
  start: () => Promise<boolean>;
  stop: () => Promise<string>;
  cancel: () => Promise<void>;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function unsupportedMessage(result: Unsupported): string {
  return result.reason === "not-mobile"
    ? "Dictation is available in the iOS and Android app."
    : "The Phonon dictation plugin is not installed in this app build.";
}

export function useDictation(options: UseDictationOptions = {}): UseDictationResult {
  const { language } = options;
  const terms = options.dictionary ?? EMPTY_TERMS;
  const userWords = options.userWords ?? EMPTY_USER_WORDS;
  const hubs = options.hubs ?? EMPTY_HUBS;
  const compiled = useMemo(() => createDictationDictionary(terms, hubs, userWords), [terms, hubs, userWords]);
  const correct = useCallback((text: string) => correctTranscript(text, compiled, language), [compiled, language]);

  const [phase, setPhase] = useState<DictationPhase>("idle");
  const phaseRef = useRef<DictationPhase>("idle");
  const [text, setText] = useState("");
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [supported, setSupported] = useState<boolean | null>(null);
  const [availability, setAvailability] = useState<DictationStatus | Unsupported | null>(null);
  const listeners = useRef<ListenerResult[]>([]);
  const generation = useRef(0);

  const changePhase = useCallback((next: DictationPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const clearListeners = useCallback(async () => {
    const old = listeners.current.splice(0);
    await Promise.all(old.map((listener) => removeListener(listener).catch(() => undefined)));
  }, []);

  useEffect(() => {
    let active = true;
    void getStatus()
      .then((result) => {
        if (!active) return;
        setAvailability(result);
        if (isUnsupported(result)) {
          setSupported(false);
          setError(unsupportedMessage(result));
        } else if (result.supported === false) {
          setSupported(false);
          setError("No speech recognition service is available on this device.");
        } else {
          setSupported(true);
        }
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setSupported(false);
        setError(errorMessage(cause));
      });

    return () => {
      active = false;
      generation.current += 1;
      const old = listeners.current.splice(0);
      for (const listener of old) void removeListener(listener);
      if (phaseRef.current !== "idle") void cancelNative();
    };
  }, []);

  const start = useCallback(async (): Promise<boolean> => {
    if (phaseRef.current !== "idle") return false;
    const run = ++generation.current;
    changePhase("preparing");
    setText("");
    setLevel(0);
    setError(null);

    try {
      const status = await getStatus();
      if (run !== generation.current) return false;
      setAvailability(status);
      if (isUnsupported(status)) {
        setSupported(false);
        setError(unsupportedMessage(status));
        changePhase("idle");
        return false;
      }
      if (status.supported === false) {
        setSupported(false);
        setError("No speech recognition service is available on this device.");
        changePhase("idle");
        return false;
      }
      setSupported(true);

      if (!(status.prepared ?? status.ready)) {
        const prepared = await prepare();
        if (run !== generation.current) return false;
        if (isUnsupported(prepared)) {
          setSupported(false);
          setError(unsupportedMessage(prepared));
          changePhase("idle");
          return false;
        }
        if (prepared.supported === false || !prepared.ready) {
          setError("The on-device speech engine is not ready.");
          changePhase("idle");
          return false;
        }
        setAvailability(prepared);
      }

      const partial = await addListener("partial", ({ text: next }) => {
        if (run === generation.current) setText(correct(next));
      });
      if (isUnsupported(partial)) throw new Error(unsupportedMessage(partial));
      listeners.current.push(partial);

      const final = await addListener("final", ({ text: next }) => {
        if (run === generation.current) setText(correct(next));
      });
      if (isUnsupported(final)) throw new Error(unsupportedMessage(final));
      listeners.current.push(final);

      const meter = await addListener("level", ({ rms }) => {
        if (run === generation.current) setLevel(Number.isFinite(rms) ? Math.max(0, Math.min(1, rms)) : 0);
      });
      if (isUnsupported(meter)) throw new Error(unsupportedMessage(meter));
      listeners.current.push(meter);

      const nativeError = await addListener("error", ({ message }) => {
        if (run === generation.current) setError(message);
      });
      if (isUnsupported(nativeError)) throw new Error(unsupportedMessage(nativeError));
      listeners.current.push(nativeError);

      const result = await startNative({ language, dictionary: terms });
      if (run !== generation.current) return false;
      if (isUnsupported(result)) {
        setSupported(false);
        setError(unsupportedMessage(result));
        await clearListeners();
        changePhase("idle");
        return false;
      }
      changePhase("listening");
      return true;
    } catch (cause) {
      if (run === generation.current) {
        setError(errorMessage(cause));
        setLevel(0);
        await clearListeners();
        changePhase("idle");
      }
      return false;
    }
  }, [changePhase, clearListeners, correct, language, terms]);

  const stop = useCallback(async (): Promise<string> => {
    if (phaseRef.current !== "listening") return text;
    const run = generation.current;
    changePhase("processing");
    setError(null);
    try {
      const result = await stopNative();
      if (run !== generation.current) return "";
      if (isUnsupported(result)) {
        setSupported(false);
        setError(unsupportedMessage(result));
        await clearListeners();
        setLevel(0);
        changePhase("idle");
        return "";
      }
      const transcript = correct(result);
      setText(transcript);
      setLevel(0);
      await clearListeners();
      changePhase("idle");
      return transcript;
    } catch (cause) {
      if (run === generation.current) {
        setError(errorMessage(cause));
        setLevel(0);
        await clearListeners();
        changePhase("idle");
      }
      return "";
    }
  }, [changePhase, clearListeners, correct, text]);

  const cancel = useCallback(async (): Promise<void> => {
    const run = ++generation.current;
    changePhase("idle");
    setText("");
    setLevel(0);
    setError(null);
    try {
      await cancelNative();
    } catch (cause) {
      if (run === generation.current) setError(errorMessage(cause));
    } finally {
      await clearListeners();
    }
  }, [changePhase, clearListeners]);

  return { phase, text, level, error, supported, availability, start, stop, cancel };
}
