import { LoaderCircle, Mic, Square } from "lucide-react";
import { useId, useRef } from "react";
import type { RefObject } from "react";
import { isMobileApp } from "../../omega/platform";
import type { HubVocabulary, UserWord } from "./vocabulary";
import { useDictation } from "./useDictation";
import "./DictateButton.css";

export type DictationTarget = HTMLInputElement | HTMLTextAreaElement | HTMLElement;

type CommonProps = {
  language?: string;
  dictionary?: string[];
  userWords?: UserWord[];
  hubs?: HubVocabulary[];
  disabled?: boolean;
  className?: string;
  label?: string;
};

type DestinationProps =
  | { targetRef: RefObject<DictationTarget | null>; onText?: (text: string) => void }
  | { targetRef?: undefined; onText: (text: string) => void };

export type DictateButtonProps = CommonProps & DestinationProps;

type SavedCaret =
  | { target: HTMLInputElement | HTMLTextAreaElement; start: number; end: number }
  | { target: HTMLElement; range: Range | null };

function isEditable(target: HTMLElement): boolean {
  const mode = target.getAttribute("contenteditable") ?? target.contentEditable;
  return target.isContentEditable || mode === "true" || mode === "plaintext-only";
}

function rememberCaret(target: DictationTarget | null | undefined): SavedCaret | null {
  if (!target) return null;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    return {
      target,
      start: target.selectionStart ?? target.value.length,
      end: target.selectionEnd ?? target.value.length,
    };
  }
  if (!isEditable(target)) return null;
  const selection = target.ownerDocument.getSelection();
  return { target, range: selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null };
}

function setNativeValue(target: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), "value")?.set;
  if (setter) setter.call(target, value);
  else target.value = value;
}

function sendInput(target: HTMLElement | HTMLInputElement | HTMLTextAreaElement, text: string): void {
  const event = typeof InputEvent === "undefined"
    ? new Event("input", { bubbles: true })
    : new InputEvent("input", { bubbles: true, inputType: "insertText", data: text });
  target.dispatchEvent(event);
}

function insertAtCaret(target: DictationTarget | null | undefined, text: string, saved: SavedCaret | null): boolean {
  if (!target || !text) return false;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    const remembered = saved?.target === target && "start" in saved ? saved : null;
    const start = remembered?.start ?? target.selectionStart ?? target.value.length;
    const end = remembered?.end ?? target.selectionEnd ?? start;
    const next = target.value.slice(0, start) + text + target.value.slice(end);
    target.focus();
    setNativeValue(target, next);
    const caret = start + text.length;
    try {
      target.setSelectionRange(caret, caret);
    } catch {
      // Some input types do not expose a text selection; the value is still updated.
    }
    sendInput(target, text);
    return true;
  }

  if (!isEditable(target)) return false;
  const document = target.ownerDocument;
  const selection = document.getSelection();
  if (!selection) return false;

  const remembered = saved?.target === target && "range" in saved ? saved.range : null;
  const savedIsInside = remembered && (remembered.commonAncestorContainer === target || target.contains(remembered.commonAncestorContainer));
  if (savedIsInside) {
    selection.removeAllRanges();
    selection.addRange(remembered);
  }

  let range: Range;
  const currentIsInside = selection.rangeCount > 0 &&
    (selection.getRangeAt(0).commonAncestorContainer === target || target.contains(selection.getRangeAt(0).commonAncestorContainer));
  if (currentIsInside) {
    range = selection.getRangeAt(0);
  } else {
    range = document.createRange();
    range.selectNodeContents(target);
    range.collapse(false);
  }

  range.deleteContents();
  const node = document.createTextNode(text);
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
  target.focus();
  sendInput(target, text);
  return true;
}

/** Mobile-only mic control. Inserts into a target at its saved caret, or returns the final text via onText. */
export function DictateButton(props: DictateButtonProps) {
  const { language, dictionary, userWords, hubs, disabled = false, className = "", label = "dictation" } = props;
  const targetRef = props.targetRef;
  const dictation = useDictation({ language, dictionary, userWords, hubs });
  const caret = useRef<SavedCaret | null>(null);
  const errorId = useId();

  if (!isMobileApp) return null;

  const working = dictation.phase === "preparing" || dictation.phase === "processing";
  const unavailable = dictation.supported === false;
  const buttonDisabled = disabled || working || unavailable;
  const accessibleLabel = dictation.phase === "listening"
    ? "Stop dictation"
    : dictation.phase === "preparing"
      ? "Preparing dictation"
      : dictation.phase === "processing"
        ? "Finishing dictation"
        : unavailable
          ? "Dictation unavailable"
          : `Start ${label}`;

  const finish = async () => {
    const transcript = await dictation.stop();
    if (!transcript) return;
    insertAtCaret(targetRef?.current, transcript, caret.current);
    props.onText?.(transcript);
    caret.current = null;
  };

  const handleClick = () => {
    if (dictation.phase === "listening") void finish();
    else if (dictation.phase === "idle") void dictation.start();
  };

  const meterSize = 5 + Math.round(dictation.level * 7);
  const stateText = dictation.phase === "listening"
    ? "Listening"
    : dictation.phase === "preparing"
      ? "Preparing"
      : dictation.phase === "processing"
        ? "Finishing"
        : dictation.supported === false
          ? "Unavailable"
          : null;

  return (
    <span className={`dictate-control ${className}`.trim()} data-phase={dictation.phase}>
      <button
        type="button"
        className={`btn icon ghost dictate-button${dictation.phase === "listening" ? " listening" : ""}`}
        aria-label={accessibleLabel}
        aria-pressed={dictation.phase === "listening"}
        aria-describedby={dictation.error ? errorId : undefined}
        title={dictation.error ?? accessibleLabel}
        disabled={buttonDisabled}
        onPointerDown={() => {
          if (dictation.phase === "idle") caret.current = rememberCaret(targetRef?.current);
        }}
        onKeyDown={(event) => {
          if (dictation.phase === "idle" && (event.key === "Enter" || event.key === " ") && !caret.current) {
            caret.current = rememberCaret(targetRef?.current);
          }
        }}
        onClick={handleClick}
      >
        {working ? <LoaderCircle className="dictate-spinner" aria-hidden /> : dictation.phase === "listening" ? <Square fill="currentColor" aria-hidden /> : <Mic aria-hidden />}
      </button>
      {dictation.phase === "listening" && (
        <span className="dictate-level" aria-hidden="true">
          <i style={{ width: `${meterSize}px`, height: `${meterSize}px` }} />
        </span>
      )}
      {stateText && <span className="dictate-state" role="status" aria-live="polite">{stateText}</span>}
      {dictation.error && <span className="dictate-error" id={errorId} role="alert">{dictation.error}</span>}
    </span>
  );
}
