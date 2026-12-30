"use client";

import { useEffect, useState } from "react";
import { parseReference } from "@/lib/bible";
import type { Issue } from "@/lib/checks";
import { api, type Access } from "@/lib/client";
import type { Flag } from "@/lib/gemini";
import { CATEGORIES, type Draft, type Meta } from "@/lib/studio";
import type { Suggestions } from "@/lib/suggest";
import { clock, containsExcerpt } from "@/lib/transcript";
import { AutoTextarea, Field, Issues, PickOrType } from "./fields";

export type TimedFlag = Flag & { time?: number | null };

type DetailsProps = {
  access: Access;
  meta: Meta;
  issues: Issue[];
  suggestions: Suggestions | null;
  onChange: (patch: Partial<Meta>) => void;
  onPreacher: (name: string) => void; // called once the name is settled
  onConfirm?: (field: NonNullable<Issue["filled"]>) => void; // a filled-in detail is right
};

/** The facts about the sermon. */
export function GuideDetails({ access, meta, issues, suggestions, onChange, onPreacher, onConfirm }: DetailsProps) {
  const of = (field: Issue["field"]) => issues.filter((i) => i.field === field);
  const next = suggestions?.next;
  const showNext = next && !meta.series.trim() && !meta.part.trim();
  const fix = (f: NonNullable<Issue["fix"]>) => {
    onChange({ [f.field]: f.value });
    if (f.field === "preacher") onPreacher(f.value);
  };

  return (
    <>
      <Field label="Who preached?" issues={of("preacher")} onFix={fix} onConfirm={onConfirm}>
        {(id, by) => (
          <PickOrType
            id={id}
            describedBy={by}
            value={meta.preacher}
            options={(suggestions?.preachers ?? []).slice(0, 6)}
            placeholder="Or type a name"
            onChange={(preacher) => onChange({ preacher })}
            onCommit={onPreacher}
          />
        )}
      </Field>

      {showNext && (
        <div className="suggestion">
          <span>
            Is this <strong>{next.series}, {next.part}</strong>? {next.because}
          </span>
          <button
            type="button"
            className="secondary"
            onClick={() => onChange({ series: next.series, part: next.part })}
          >
            Yes, use it
          </button>
        </div>
      )}

      <div className="row">
        <Field label="Series" issues={of("series")} onFix={fix} onConfirm={onConfirm}>
          {(id, by) => (
            <PickOrType
              id={id}
              describedBy={by}
              value={meta.series}
              options={(suggestions?.series ?? []).slice(0, 4)}
              placeholder="Or type a new one"
              onChange={(series) => onChange({ series })}
            />
          )}
        </Field>
        <Field label="Part or title (optional)" issues={of("part")}>
          {(id, by) => (
            <input
              id={id}
              aria-describedby={by}
              type="text"
              value={meta.part}
              placeholder="Part 5: Worship with Joy"
              onChange={(e) => onChange({ part: e.target.value })}
            />
          )}
        </Field>
      </div>

      <div className="row">
        <Field label="Passage" issues={of("scripture")}>
          {(id, by) => (
            <>
              <input
                id={id}
                aria-describedby={by}
                type="text"
                value={meta.scripture}
                placeholder="Luke 2:1-20"
                onChange={(e) => onChange({ scripture: e.target.value })}
              />
              <PassagePreview access={access} reference={meta.scripture} />
            </>
          )}
        </Field>
        <Field label="Sermon date" issues={of("date")}>
          {(id, by) => (
            <input
              id={id}
              aria-describedby={by}
              type="date"
              value={meta.date}
              onChange={(e) => onChange({ date: e.target.value })}
            />
          )}
        </Field>
      </div>

      <div className="row">
        <Field label="Reviewed by" hint="Shown at the bottom of the guide." issues={of("reviewed_by")}>
          {(id, by) => (
            <input
              id={id}
              aria-describedby={by}
              type="text"
              autoComplete="name"
              value={meta.reviewed_by}
              placeholder="Your name"
              onChange={(e) => onChange({ reviewed_by: e.target.value })}
            />
          )}
        </Field>
        <Field label="Sermon video (optional)" hint="Adds a “Watch the sermon” link." issues={of("video_url")}>
          {(id, by) => (
            <input
              id={id}
              aria-describedby={by}
              type="url"
              inputMode="url"
              value={meta.video_url}
              placeholder="https://www.youtube.com/…"
              onChange={(e) => onChange({ video_url: e.target.value })}
            />
          )}
        </Field>
      </div>

      <label className="check">
        <input
          type="checkbox"
          checked={meta.sensitive}
          onChange={(e) => onChange({ sensitive: e.target.checked })}
        />
        <span>
          This sermon deals with something painful
          <span className="hint">Adds a note on how to reach a pastor and where to get crisis support.</span>
        </span>
      </label>
    </>
  );
}

/** The opening words of the passage, so a wrong chapter is obvious at a glance. */
function PassagePreview({ access, reference }: { access: Access; reference: string }) {
  const [text, setText] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const ref = reference.trim();
  useEffect(() => {
    setText(null);
    const parsed = parseReference(ref);
    if (!ref || parsed.error || !parsed.spans.length) return;
    let stopped = false;
    const timer = setTimeout(async () => {
      try {
        const r = await api<{ status: string; canonical?: string; preview?: string }>(
          `/api/passage?ref=${encodeURIComponent(ref)}`,
          access,
        );
        if (stopped) return;
        if (r.status === "ok") setText({ kind: "ok", text: `${r.canonical}: “${r.preview}”` });
        if (r.status === "notfound") {
          setText({ kind: "bad", text: "The ESV can't find this passage. Check how it's typed." });
        }
      } catch {
        /* the preview is a help, not a requirement */
      }
    }, 700);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [access, ref]);
  if (!text) return null;
  return <p className={text.kind === "ok" ? "passage-preview" : "passage-preview bad"}>{text.text}</p>;
}

type BodyProps = {
  draft: Draft;
  issues: Issue[];
  flags?: TimedFlag[];
  onChange: (draft: Draft) => void;
  onDismiss?: (flag: TimedFlag) => void;
};

/** The guide itself, in the order readers see it, every piece editable in place. */
export function GuideBody({ draft, issues, flags = [], onChange, onDismiss }: BodyProps) {
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const general = issues.filter((i) => i.field === "guide");
  const flagsOn = (text: string) => flags.filter((f) => f.excerpt && containsExcerpt(text, f.excerpt));
  const missing = flags.filter((f) => f.kind === "missing");
  const notes = (list: TimedFlag[]) => <Flags flags={list} onDismiss={onDismiss} />;

  return (
    <div className="guide">
      {general.length > 0 && <Issues issues={general} />}

      <h2>Recap</h2>
      {notes(missing)}
      <EditableList
        items={draft.recap}
        noun="paragraph"
        split={/\n\s*\n/}
        onChange={(recap) => set({ recap })}
        after={(text) => notes(flagsOn(text))}
      />

      <h2>One thing</h2>
      <AutoTextarea
        label="One thing"
        className="line"
        value={draft.one_thing}
        placeholder="The sermon in one sentence"
        onChange={(v) => set({ one_thing: v.replace(/\n+/g, " ") })}
      />
      {notes(flagsOn(draft.one_thing))}

      <h2>Discussion questions</h2>
      {CATEGORIES.map((c) => (
        <section key={c} aria-label={c}>
          <h3>{c}</h3>
          <EditableList
            items={draft.questions[c]}
            noun="question"
            split={/\n+/}
            onChange={(list) => set({ questions: { ...draft.questions, [c]: list } })}
          />
        </section>
      ))}

      <h2>Next steps</h2>
      {(draft.next_steps_intro || draft.next_steps_title) && (
        <>
          <AutoTextarea
            label="Next steps introduction"
            className="line"
            value={draft.next_steps_intro}
            placeholder="Introduction (optional)"
            onChange={(v) => set({ next_steps_intro: v })}
          />
          <AutoTextarea
            label="Next steps heading"
            className="line"
            value={draft.next_steps_title}
            placeholder="Heading (optional)"
            onChange={(v) => set({ next_steps_title: v.replace(/\n+/g, " ") })}
          />
        </>
      )}
      <EditableList
        items={draft.next_steps}
        noun="step"
        split={/\n+/}
        onChange={(next_steps) => set({ next_steps })}
        after={(text) => notes(flagsOn(text))}
      />
    </div>
  );
}

function EditableList({
  items,
  noun,
  split,
  onChange,
  after,
}: {
  items: string[];
  noun: string;
  split: RegExp; // pasting several at once makes several boxes
  onChange: (items: string[]) => void;
  after?: (text: string) => React.ReactNode;
}) {
  return (
    <div className="list">
      {items.map((text, i) => (
        <div key={i}>
          <div className="list-item">
            <AutoTextarea
              label={`${noun[0].toUpperCase()}${noun.slice(1)} ${i + 1}`}
              className="line"
              value={text}
              onChange={(v) => {
                const parts = v.split(split);
                const extra = parts.length > 1 && parts.slice(1).some((p) => p.trim());
                onChange(items.flatMap((x, j) => (j === i ? (extra ? parts.filter((p) => p.trim()) : [v]) : [x])));
              }}
              onBlur={() => {
                const tidy = text.trim();
                if (tidy !== text) onChange(items.map((x, j) => (j === i ? tidy : x)));
              }}
            />
            <button
              type="button"
              className="remove"
              aria-label={`Remove ${noun} ${i + 1}`}
              title={`Remove this ${noun}`}
              onClick={() => onChange(items.filter((_, j) => j !== i))}
            >
              ×
            </button>
          </div>
          {after?.(text)}
        </div>
      ))}
      <button type="button" className="link" onClick={() => onChange([...items, ""])}>
        Add a {noun}
      </button>
    </div>
  );
}

const FLAG_LABEL: Record<Flag["kind"], string> = {
  unsupported: "Not in the sermon?",
  overstated: "Stronger than the sermon?",
  uncredited: "Someone else's words?",
  private: "Too personal?",
  missing: "Left out?",
};

function Flags({ flags, onDismiss }: { flags: TimedFlag[]; onDismiss?: (f: TimedFlag) => void }) {
  if (!flags.length) return null;
  return (
    <ul className="flags">
      {flags.map((f) => (
        <li key={f.kind + f.excerpt + f.note}>
          <strong>{FLAG_LABEL[f.kind]}</strong> {f.note}
          {f.evidence && (
            <span className="evidence">
              In the sermon{typeof f.time === "number" ? ` at ${clock(f.time)}` : ""}: “{f.evidence}”
            </span>
          )}
          {onDismiss && (
            <button type="button" className="link" onClick={() => onDismiss(f)}>
              It&apos;s fine
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Flags still worth showing: once the flagged words are edited, the flag is done. */
export function openFlags(flags: TimedFlag[], draft: Draft): TimedFlag[] {
  const text = [...draft.recap, draft.one_thing, ...draft.next_steps];
  return flags.filter((f) => f.kind === "missing" || text.some((t) => containsExcerpt(t, f.excerpt)));
}
