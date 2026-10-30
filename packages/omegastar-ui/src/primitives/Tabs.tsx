// WAI-ARIA tabs: a tablist of buttons (one in the Tab order), ←/→/Home/End move and select, and one tabpanel
// labelled by its tab. Controlled (`value` + `onChange`) or not (`defaultValue`).
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "./util";

export interface TabItem {
  id: string;
  label: ReactNode;
  disabled?: boolean;
}

export interface TabsProps {
  tabs: readonly TabItem[];
  /** Names the tablist ("Request views"). */
  label: string;
  value?: string;
  defaultValue?: string;
  onChange?(id: string): void;
  /** The selected tab's panel. */
  children(id: string): ReactNode;
  className?: string;
}

function step(tabs: readonly TabItem[], from: number, key: string): number | null {
  const on = tabs.map((t, i) => (t.disabled ? -1 : i)).filter((i) => i >= 0);
  if (!on.length) return null;
  const pos = Math.max(on.indexOf(from), 0);
  const moves: Record<string, number> = { ArrowRight: pos + 1, ArrowLeft: pos - 1, Home: 0, End: on.length - 1 };
  const to = moves[key];
  return to === undefined ? null : on[(to + on.length) % on.length];
}

export function Tabs({ tabs, label, value, defaultValue, onChange, children, className }: TabsProps) {
  const base = useId();
  const list = useRef<HTMLDivElement>(null);
  const [own, setOwn] = useState(defaultValue ?? tabs.find((t) => !t.disabled)?.id ?? "");
  const current = tabs.some((t) => t.id === (value ?? own)) ? (value ?? own) : (tabs.find((t) => !t.disabled)?.id ?? "");
  const tabId = (id: string) => `${base}-tab-${id}`;
  const select = (id: string) => {
    if (value === undefined) setOwn(id);
    onChange?.(id);
  };
  const onKey = (e: KeyboardEvent) => {
    const to = step(tabs, tabs.findIndex((t) => t.id === current), e.key);
    if (to === null) return;
    e.preventDefault();
    select(tabs[to].id);
    list.current?.ownerDocument.getElementById(tabId(tabs[to].id))?.focus();
  };
  return (
    <div className={cx("osui-tabs", className)}>
      <div role="tablist" aria-label={label} className="osui-tablist" ref={list} onKeyDown={onKey}>
        {tabs.map((t) => {
          const on = t.id === current;
          return (
            <button
              key={t.id}
              id={tabId(t.id)}
              type="button"
              role="tab"
              aria-selected={on}
              aria-controls={on ? `${base}-panel` : undefined}
              tabIndex={on ? 0 : -1}
              disabled={t.disabled}
              className={cx("osui-tab", on && "is-on")}
              onClick={() => select(t.id)}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      {current && (
        <div role="tabpanel" id={`${base}-panel`} aria-labelledby={tabId(current)} tabIndex={0} className="osui-tabpanel">
          {children(current)}
        </div>
      )}
    </div>
  );
}
