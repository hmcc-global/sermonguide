"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, type ReactNode } from "react";
import type { Issue } from "@/lib/checks";

type TextProps = {
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  id?: string;
  label?: string; // for screen readers, when there's no visible label
  describedBy?: string;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
};

/**
 * A textarea that grows to fit its text, so a whole draft can be read by scrolling
 * the page. `field-sizing: content` would do this natively but isn't in every
 * browser our leaders use yet.
 */
export function AutoTextarea({ value, onChange, onBlur, id, label, describedBy, placeholder, className, disabled }: TextProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const resize = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto"; // collapse first, or scrollHeight only reports the current height
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  }, []);
  useLayoutEffect(resize, [value, resize]);
  useEffect(() => {
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [resize]);

  return (
    <textarea
      ref={ref}
      id={id}
      rows={1}
      aria-label={label}
      aria-describedby={describedBy}
      className={className}
      value={value}
      placeholder={placeholder}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
    />
  );
}

/** A labelled control with its problems shown right underneath it. */
export function Field({
  label,
  hint,
  issues = [],
  onFix,
  onConfirm,
  children,
}: {
  label: string;
  hint?: ReactNode;
  issues?: Issue[];
  onFix?: (fix: NonNullable<Issue["fix"]>) => void;
  onConfirm?: (field: NonNullable<Issue["filled"]>) => void;
  children: (id: string, describedBy: string | undefined) => ReactNode;
}) {
  const id = useId();
  const notes = `${id}-notes`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && <p className="hint">{hint}</p>}
      {children(id, issues.length ? notes : undefined)}
      {issues.length > 0 && <Issues id={notes} issues={issues} onFix={onFix} onConfirm={onConfirm} />}
    </div>
  );
}

export function Issues({
  id,
  issues,
  onFix,
  onConfirm,
}: {
  id?: string;
  issues: Issue[];
  onFix?: (fix: NonNullable<Issue["fix"]>) => void;
  onConfirm?: (field: NonNullable<Issue["filled"]>) => void;
}) {
  return (
    <ul className="issues" id={id}>
      {issues.map((i) => (
        <li key={i.message} className={i.level}>
          <span>{i.message}</span>
          {i.fix && onFix && (
            <button type="button" className="link" onClick={() => onFix(i.fix!)}>
              Use “{i.fix.value}”
            </button>
          )}
          {i.filled && onConfirm && (
            <button type="button" className="link" onClick={() => onConfirm(i.filled!)}>
              It&apos;s right
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Type a value, or tap one used recently. */
export function PickOrType({
  id,
  describedBy,
  value,
  options,
  placeholder,
  onChange,
  onCommit,
}: {
  id: string;
  describedBy?: string;
  value: string;
  options: string[];
  placeholder?: string;
  onChange: (v: string) => void;
  onCommit?: (v: string) => void; // the value is settled: a tap, or leaving the box
}) {
  return (
    <>
      {options.length > 0 && (
        <div className="chips">
          {options.map((o) => (
            <button
              key={o}
              type="button"
              className="chip"
              aria-pressed={o === value.trim()}
              onClick={() => {
                onChange(o);
                onCommit?.(o);
              }}
            >
              {o}
            </button>
          ))}
        </div>
      )}
      <input
        id={id}
        type="text"
        aria-describedby={describedBy}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onBlur={(e) => onCommit?.(e.target.value)}
      />
    </>
  );
}
