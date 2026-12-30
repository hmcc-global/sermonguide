"use client";

import { upload } from "@vercel/blob/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { checkGuide, type CheckContext, type Issue } from "@/lib/checks";
import { api, ApiError, copyText, messageOf, readStored, store, timeAgo, type Access } from "@/lib/client";
import type { Filled } from "@/lib/details";
import type { Flag, GeneratedGuide } from "@/lib/gemini";
import type { InboxItem } from "@/lib/inbox";
import { draftToMarkdown, parseGuideMarkdown } from "@/lib/markdown";
import {
  contentToDraft,
  draftToContent,
  emptyDraft,
  emptyMeta,
  fmtDate,
  guideTitle,
  isDraftEmpty,
  PREACHER_TOKEN,
  renameInDraft,
  shortName,
  todayLocal,
  type Draft,
  type Meta,
} from "@/lib/studio";
import { suggest, type GuideSummary } from "@/lib/suggest";
import { findTime, parseCues, parseTranscript } from "@/lib/transcript";
import { AutoTextarea } from "./fields";
import { GuideBody, GuideDetails, openFlags, type TimedFlag } from "./GuideEditor";
import { Inbox } from "./Inbox";
import { PublishStatus, type Published } from "./PublishStatus";
import { StartAnother, type Source } from "./StartAnother";

// Everything about the guide being worked on. Saved on this device after every
// change, so a closed tab or a dead battery loses nothing.
type Work = {
  meta: Meta;
  draft: Draft;
  speaker: string; // how the draft currently names the preacher
  transcript: string;
  captions: string; // the timed original, for finding moments
  flags: TimedFlag[];
  sensitiveTopic: boolean;
  filled?: Filled["notes"]; // why a detail was filled in, until someone confirms or changes it
  ai: { drafted: boolean; model?: string };
  inboxId?: string;
  updateSlug?: string; // set when fixing a guide that was just published
  savedAt: string;
};

type Context = {
  guides: GuideSummary[];
  recentQuestions: { text: string; from: string }[];
  siteUrl: string;
  privateStore: boolean;
};

type Conflict = { slug: string; series: string; part: string; date: string; preacher: string };
type Generated = { guide: GeneratedGuide; transcript?: string; transcriptFailed?: boolean; details?: Filled; model?: string };

const WORK_KEY = "studio_work";
const REVIEWER_KEY = "studio_reviewer";

export function Studio({ access }: { access: Access }) {
  // How each person likes their name shown, even on a shared computer.
  const reviewerKey = access.person ? `${REVIEWER_KEY}:${access.person.email}` : REVIEWER_KEY;
  const [context, setContext] = useState<Context | null>(null);
  const [contextError, setContextError] = useState<string | null>(null);
  const [work, setWork] = useState<Work | null>(null);
  const [saved, setSaved] = useState<Work | null>(null); // left unfinished earlier
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null); // full-screen work
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [revising, setRevising] = useState(false);
  const [notes, setNotes] = useState("");
  const [undo, setUndo] = useState<{ draft: Draft; flags: TimedFlag[]; speaker: string } | null>(null);
  const [tried, setTried] = useState(false); // pressed Publish at least once
  const [publishing, setPublishing] = useState(false);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [published, setPublished] = useState<Published | null>(null);
  const top = useRef<HTMLDivElement>(null);

  const patch = useCallback((change: Partial<Work>) => setWork((w) => (w ? { ...w, ...change } : w)), []);

  // ---- Load ----

  useEffect(() => {
    api<Context>("/api/context", access)
      .then(setContext)
      .catch((e) => setContextError(messageOf(e)));
    const unfinished = readStored<Work>(WORK_KEY);
    if (unfinished?.meta && unfinished.draft?.questions) setSaved(unfinished);
    const id = new URLSearchParams(window.location.search).get("inbox");
    if (id) void openInbox(id, unfinished);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The browser's Back button goes from the review to the list, not out of the studio.
  useEffect(() => {
    const onPop = () => setReviewing(new URLSearchParams(window.location.search).has("review"));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // ---- Autosave ----

  const [savedAt, setSavedAt] = useState("");
  const [saveBlocked, setSaveBlocked] = useState(false);
  useEffect(() => {
    if (!work || published) return;
    let waiting = true;
    const save = () => {
      if (!waiting) return;
      waiting = false;
      const now = { ...work, savedAt: new Date().toISOString() };
      setSaveBlocked(!store(WORK_KEY, now));
      setSaved(now);
      setSavedAt(now.savedAt);
    };
    const timer = setTimeout(save, 500);
    window.addEventListener("pagehide", save); // left right after typing
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pagehide", save);
    };
  }, [work, published]);

  // Leaving now would lose something: a draft being written, or edits this browser can't keep.
  const wouldLose = Boolean(busy) || revising || publishing || (saveBlocked && work !== null && !published);
  useEffect(() => {
    if (!wouldLose) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [wouldLose]);

  // ---- Open and generate ----

  function show(next: Work) {
    setWork(next);
    setError(null);
    setNotice(null);
    setUndo(null);
    setTried(false);
    setConflict(null);
    setPublished(null);
    setNotes("");
    setReviewing(true);
    if (!new URLSearchParams(window.location.search).has("review")) {
      window.history.pushState(null, "", "/create?review");
    }
    window.scrollTo({ top: 0 });
  }

  function start(): Work {
    let reviewer = access.person?.name ?? "";
    try {
      reviewer = localStorage.getItem(reviewerKey) || reviewer;
    } catch {
      /* they can type it */
    }
    return {
      meta: { ...emptyMeta(), reviewed_by: reviewer },
      draft: emptyDraft(),
      speaker: PREACHER_TOKEN,
      transcript: "",
      captions: "",
      flags: [],
      sensitiveTopic: false,
      ai: { drafted: false },
      savedAt: "",
    };
  }

  const okToReplace = (current: Work | null, what = "Start a new one and lose it?") =>
    !current ||
    isDraftEmpty(current.draft) ||
    window.confirm(`You have an unfinished guide on this device (${guideTitle(current.meta)}). ${what}`);

  /** Put an AI draft into the work, filling in whatever nobody has entered yet. */
  function withDraft(from: Work, guide: GeneratedGuide, flags: Flag[], model?: string, details?: Filled): Work {
    const w = { ...from, meta: { ...from.meta }, filled: {} as Filled["notes"] };
    if (details?.preacher && !w.meta.preacher.trim()) {
      w.meta.preacher = details.preacher;
      w.filled.preacher = details.notes.preacher;
    }
    if (details?.series && !w.meta.series.trim() && !w.meta.part.trim()) {
      w.meta.series = details.series;
      w.meta.part = details.part ?? "";
      w.filled.series = details.notes.series;
    }
    let draft = contentToDraft(guide);
    let speaker = PREACHER_TOKEN;
    const name = shortName(w.meta.preacher);
    if (name) {
      draft = renameInDraft(draft, PREACHER_TOKEN, name).draft;
      speaker = name;
    }
    return {
      ...w,
      draft,
      speaker,
      flags: timed(flags, w.captions),
      sensitiveTopic: guide.sensitive_topic === true,
      ai: { drafted: true, model },
      meta: { ...w.meta, scripture: w.meta.scripture || guide.scripture || "" },
    };
  }

  async function openInbox(id: string, unfinished: Work | null = saved) {
    // Someone's edits to this same sermon win over the original draft.
    if (unfinished?.inboxId === id) return show(unfinished);
    if (!okToReplace(unfinished)) return;
    setError(null);
    setBusy("Opening the sermon…");
    try {
      const item = await api<InboxItem>(`/api/inbox/${encodeURIComponent(id)}`, access);
      const w = start();
      w.inboxId = id;
      w.captions = item.vtt;
      w.transcript = parseTranscript(item.vtt);
      w.meta.date = item.meta.date ?? "";
      w.meta.preacher = item.meta.preacher ?? "";
      if (item.draft) {
        show(withDraft(w, item.draft.guide, item.draft.flags, item.draft.model, item.draft.details));
      } else {
        await generate(w, { transcript: w.transcript });
      }
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 404
          ? "That sermon isn't waiting any more. Someone may have published or removed it."
          : messageOf(e),
      );
    } finally {
      setBusy(null);
    }
  }

  async function startFrom(source: Source) {
    if (!okToReplace(saved)) return;
    const w = start();
    w.meta.sensitive = source.sensitive;
    w.meta.date = lastSundayLocal();
    if (source.kind !== "audio") {
      w.captions = source.raw;
      w.transcript = parseTranscript(source.raw);
    }
    if (source.kind === "blank") return show(w);
    setError(null);
    try {
      if (source.kind === "text") return await generate(w, { transcript: w.transcript });
      setBusy("Uploading the recording…");
      const { url } = await upload(source.file.name, source.file, {
        access: "public",
        handleUploadUrl: "/api/upload",
        clientPayload: access.passcode, // unused with Google sign-in, which travels as a cookie
        contentType: source.file.type || "audio/mpeg",
      });
      await generate(w, { blobUrl: url, mimeType: source.file.type || "audio/mp3" });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }

  async function generate(w: Work, from: { transcript: string } | { blobUrl: string; mimeType: string }) {
    setBusy("Writing the draft. This can take a minute or two, so keep this page open.");
    try {
      const data = await api<Generated>("/api/generate", access, {
        body: { ...from, scripture: w.meta.scripture, date: w.meta.date, sensitive: w.meta.sensitive },
      });
      const next = withDraft(
        { ...w, transcript: data.transcript || w.transcript },
        data.guide,
        [],
        data.model,
        data.details,
      );
      show(next);
      if (data.transcriptFailed) {
        setNotice("The guide is ready, but the transcript couldn't be made, so none will be saved.");
      }
      void check(next);
    } finally {
      setBusy(null);
    }
  }

  /** Second pass: compare the draft with the transcript, in the background. */
  async function check(w: Work) {
    if (!w.transcript.trim()) return;
    setChecking(true);
    try {
      const { flags } = await api<{ flags: Flag[] }>("/api/check", access, {
        body: { transcript: w.transcript, guide: draftToContent(w.draft) },
      });
      // They may have moved on to another sermon while this ran.
      setWork((now) =>
        now && now.transcript === w.transcript ? { ...now, flags: timed(flags, w.captions) } : now,
      );
    } catch {
      setNotice("The draft couldn't be checked against the sermon, so read it extra carefully.");
    } finally {
      setChecking(false);
    }
  }

  async function revise(request: string, sensitive = work?.meta.sensitive ?? false) {
    if (!work || !request.trim()) return;
    setRevising(true);
    setError(null);
    const before = { draft: work.draft, flags: work.flags, speaker: work.speaker };
    try {
      const data = await api<Generated>("/api/generate", access, {
        body: {
          transcript: work.transcript,
          scripture: work.meta.scripture,
          sensitive,
          revisionNotes: request,
          previousGuide: draftToContent(work.draft),
        },
      });
      let draft = contentToDraft(data.guide);
      // The rewrite may go back to the placeholder; put the name in again.
      if (work.speaker !== PREACHER_TOKEN) {
        draft = renameInDraft(draft, PREACHER_TOKEN, work.speaker).draft;
      }
      const next = { ...work, draft, flags: [], ai: { drafted: true, model: data.model } };
      patch({ draft, flags: [], ai: next.ai });
      setUndo(before);
      setNotes("");
      setNotice("The draft has been changed.");
      top.current?.scrollIntoView({ behavior: "smooth" });
      void check(next);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setRevising(false);
    }
  }

  // ---- Edit ----

  function namePreacher(name: string) {
    if (!work) return;
    const to = shortName(name);
    if (!to || to === work.speaker) return;
    const { draft, count } = renameInDraft(work.draft, work.speaker, to);
    patch({ draft, speaker: to });
    if (count) setNotice(`The guide now says “${to}” in ${count} ${count === 1 ? "place" : "places"}.`);
  }

  const suggestions = useMemo(
    () => (context ? suggest(context.guides, work?.meta.date ?? "") : null),
    [context, work?.meta.date],
  );
  const checkContext: CheckContext = useMemo(
    () => ({
      knownSeries: suggestions?.series,
      knownPreachers: suggestions?.preachers,
      // When fixing a published guide, its own questions aren't repeats.
      recentQuestions: work?.updateSlug ? [] : context?.recentQuestions,
    }),
    [suggestions, context, work?.updateSlug],
  );
  const issues = useMemo(
    () => (work ? [...filledIn(work.filled), ...checkGuide(work.meta, work.draft, checkContext)] : []),
    [work, checkContext],
  );
  const confirm = (...fields: (keyof Filled["notes"])[]) =>
    setWork((w) => {
      if (!w?.filled || !fields.some((f) => w.filled![f])) return w;
      return { ...w, filled: { ...w.filled, ...Object.fromEntries(fields.map((f) => [f, undefined])) } };
    });
  const flags = work ? openFlags(work.flags, work.draft) : [];
  const blocks = issues.filter((i) => i.level === "block");
  const toCheck = issues.length - blocks.length + flags.length;

  // ---- Publish ----

  async function publish(onConflict?: "separate" | "replace") {
    if (!work) return;
    setTried(true);
    setError(null);
    if (blocks.length) {
      top.current?.scrollIntoView({ behavior: "smooth" });
      return;
    }
    setPublishing(true);
    try {
      const done = await api<Published & { storeWarning?: boolean }>("/api/publish", access, {
        body: {
          meta: work.meta,
          draft: work.draft,
          transcript: work.transcript,
          inboxId: work.inboxId,
          ai: work.ai,
          updateSlug: work.updateSlug,
          onConflict,
        },
      });
      try {
        localStorage.setItem(reviewerKey, work.meta.reviewed_by.trim());
      } catch {
        /* only a convenience */
      }
      store(WORK_KEY, null);
      setSaved(null);
      setConflict(null);
      setPublished(done);
      setNotice(
        done.storeWarning ? "The guide is published, but its transcript couldn't be filed away." : null,
      );
      window.scrollTo({ top: 0 });
    } catch (e) {
      const clash = e instanceof ApiError ? (e.data.conflict as Conflict | undefined) : undefined;
      if (clash) setConflict(clash);
      else setError(messageOf(e));
    } finally {
      setPublishing(false);
    }
  }

  function backToStart() {
    setWork(null);
    setPublished(null);
    setReviewing(false);
    setNotice(null);
    setError(null);
    window.history.replaceState(null, "", "/create");
    window.scrollTo({ top: 0 });
    api<Context>("/api/context", access).then(setContext).catch(() => {});
  }

  // ---- Screens ----

  if (busy) {
    return (
      <main className="wrap">
        <h1>Sermon Guide Studio</h1>
        <p className="card working" role="status">
          <span className="spinner" aria-hidden="true" />
          {busy}
        </p>
      </main>
    );
  }

  if (published && work) {
    return (
      <main className="wrap">
        {notice && <p className="warn">{notice}</p>}
        <PublishStatus access={access} published={published} title={guideTitle(work.meta)}>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setPublished(null);
              setTried(false);
              patch({ updateSlug: published.slug, inboxId: undefined, filled: undefined });
            }}
          >
            Fix something
          </button>
          <button type="button" className="secondary" onClick={backToStart}>
            Done
          </button>
        </PublishStatus>
      </main>
    );
  }

  if (!reviewing || !work) {
    return (
      <main className="wrap">
        <header className="page-head">
          <h1>Sermon Guide Studio</h1>
        </header>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {contextError && !error && (
          <p className="error" role="alert">
            {contextError}
          </p>
        )}
        {context && !context.privateStore && (
          <p className="warn">
            Transcripts are being saved in a public place on GitHub, and drafts won&apos;t be written
            automatically. Whoever looks after the studio can fix this by setting up private storage.
          </p>
        )}
        {saved && !isDraftEmpty(saved.draft) && (
          <section className="card resume">
            <div>
              <h2>Pick up where you left off</h2>
              <p className="muted">
                {[
                  saved.meta.series.trim() ? guideTitle(saved.meta) : "Unnamed guide",
                  fmtDate(saved.meta.date),
                  `saved ${timeAgo(saved.savedAt)}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <div className="actions">
              <button type="button" onClick={() => show(saved)}>
                Continue
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  if (!window.confirm("Discard your edits to this guide? This can't be undone.")) return;
                  store(WORK_KEY, null);
                  setSaved(null);
                  setWork(null);
                }}
              >
                Discard
              </button>
            </div>
          </section>
        )}
        <Inbox access={access} privateStore={context?.privateStore ?? null} onOpen={(id) => void openInbox(id)} />
        <StartAnother onStart={(s) => void startFrom(s)} />
      </main>
    );
  }

  const shownIssues = tried ? issues : issues.filter((i) => i.level === "warn" || i.field === "scripture");

  return (
    <main className="wrap has-bar">
      <div ref={top} />
      <header className="page-head">
        <h1>{work.updateSlug ? "Fix the guide" : "Review the guide"}</h1>
        <button type="button" className="link" onClick={() => window.history.back()}>
          Back to the list
        </button>
      </header>

      {notice && (
        <p className="notice" role="status">
          {notice}
          {undo && notice.startsWith("The draft has been changed") && (
            <button
              type="button"
              className="link"
              onClick={() => {
                patch(undo);
                setUndo(null);
                setNotice("Changed back.");
              }}
            >
              Undo
            </button>
          )}
        </p>
      )}

      {work.sensitiveTopic && !work.meta.sensitive && (
        <p className="warn">
          This sermon seems to deal with something painful. If it does, tick the box at the end of “Check these
          first”.
        </p>
      )}

      <section className="card">
        <h2>Check these first</h2>
        <GuideDetails
          access={access}
          meta={work.meta}
          issues={shownIssues}
          suggestions={suggestions}
          onChange={(m) => {
            setWork((w) => (w ? { ...w, meta: { ...w.meta, ...m } } : w));
            if ("preacher" in m) confirm("preacher");
            if ("series" in m || "part" in m) confirm("series");
          }}
          onPreacher={namePreacher}
          onConfirm={confirm}
        />
        {work.meta.sensitive && work.ai.drafted && work.transcript && (
          <div className="suggestion">
            <span>You can have the AI rewrite this as a short, careful recap and leave the questions to you.</span>
            <button
              type="button"
              className="secondary"
              disabled={revising}
              onClick={() =>
                void revise(
                  "Rewrite this as a short, gentle, factual recap of 2 to 4 paragraphs. Remove every discussion question and next step.",
                  true,
                )
              }
            >
              {revising ? "Rewriting…" : "Rewrite it carefully"}
            </button>
          </div>
        )}
      </section>

      <section className="card">
        {checking && (
          <p className="muted" role="status">
            <span className="spinner" aria-hidden="true" />
            Comparing the draft with the sermon…
          </p>
        )}
        <GuideBody
          draft={work.draft}
          issues={shownIssues}
          flags={flags}
          onChange={(draft) => patch({ draft })}
          onDismiss={(f) => patch({ flags: work.flags.filter((x) => x !== f) })}
        />
      </section>

      {work.transcript && (
        <section className="card">
          <label htmlFor="revise">Ask for changes</label>
          <p className="hint">The AI rewrites the draft and keeps your edits. You can undo it.</p>
          <AutoTextarea
            id="revise"
            value={notes}
            onChange={setNotes}
            disabled={revising}
            placeholder="Shorten the third paragraph and make the Connecting questions lighter."
          />
          <div className="actions">
            <button
              type="button"
              className="secondary"
              disabled={revising || !notes.trim()}
              onClick={() => void revise(notes)}
            >
              {revising ? "Rewriting…" : "Rewrite the draft"}
            </button>
          </div>
        </section>
      )}

      <PasteGuide
        work={work}
        onPaste={(draft, meta, ignored) => {
          const name = shortName(meta.preacher ?? work.meta.preacher);
          const named = name ? renameInDraft(draft, PREACHER_TOKEN, name).draft : draft;
          setUndo({ draft: work.draft, flags: work.flags, speaker: work.speaker });
          patch({
            draft: named,
            flags: [],
            speaker: name || PREACHER_TOKEN,
            meta: { ...work.meta, ...meta },
            filled: {
              preacher: meta.preacher ? undefined : work.filled?.preacher,
              series: meta.series || meta.part ? undefined : work.filled?.series,
            },
            ai: { drafted: true },
          });
          setNotice(
            ignored.length
              ? `The draft has been changed. These lines didn't fit and were left out: ${ignored.join(" / ")}`
              : "The draft has been changed.",
          );
          top.current?.scrollIntoView({ behavior: "smooth" });
        }}
      />

      {conflict && (
        <section className="card conflict" role="alert">
          <h2>There&apos;s already a guide called {guideTitle(conflict)}</h2>
          <p>
            It&apos;s from {fmtDate(conflict.date, "long") || "an unknown date"}
            {conflict.preacher ? `, preached by ${conflict.preacher}` : ""}. If this is a different sermon,
            publish it separately. Both will stay on the site.
          </p>
          <div className="actions">
            <button type="button" disabled={publishing} onClick={() => void publish("separate")}>
              Publish as a separate guide
            </button>
            <button type="button" className="secondary" disabled={publishing} onClick={() => void publish("replace")}>
              Replace the old one
            </button>
          </div>
        </section>
      )}

      <div className="bar">
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {tried && blocks.length > 0 && (
          <p className="error" role="alert">
            {blocks.map((b) => b.message).join(" ")}
          </p>
        )}
        <div className="bar-row">
          <span className="muted">
            {toCheck > 0 ? `${toCheck} ${toCheck === 1 ? "thing" : "things"} to check. ` : ""}
            {saveBlocked
              ? "This browser can't save your work. Keep the page open."
              : savedAt
                ? "Saved on this device."
                : ""}
          </span>
          <button type="button" disabled={publishing || revising} onClick={() => void publish()}>
            {publishing ? "Publishing…" : work.updateSlug ? "Publish the fix" : "Publish"}
          </button>
        </div>
      </div>
    </main>
  );
}

function PasteGuide({
  work,
  onPaste,
}: {
  work: Work;
  onPaste: (
    draft: Draft,
    meta: ReturnType<typeof parseGuideMarkdown>["meta"],
    ignored: string[],
  ) => void;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  return (
    <details className="card">
      <summary>More options</summary>
      <div className="field">
        <label htmlFor="paste-guide">Paste a guide from another AI</label>
        <p className="hint">This replaces the text above. You can undo it.</p>
        <AutoTextarea id="paste-guide" className="transcript" value={text} onChange={setText} />
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="actions">
        <button
          type="button"
          className="secondary"
          disabled={!text.trim()}
          onClick={() => {
            const parsed = parseGuideMarkdown(text);
            if (isDraftEmpty(parsed.draft)) {
              return setError("No guide found in that text. It needs headings such as “## Recap” and “## Next Steps”.");
            }
            setError(null);
            setText("");
            onPaste(parsed.draft, parsed.meta, parsed.ignored);
          }}
        >
          Use this text
        </button>
        <button
          type="button"
          className="secondary"
          onClick={async () => {
            if (await copyText(draftToMarkdown(work.meta, work.draft))) {
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }
          }}
        >
          {copied ? "Copied" : "Copy the guide as text"}
        </button>
      </div>
    </details>
  );
}

/** Details filled in by the draft, listed with the other things to check. */
function filledIn(notes: Work["filled"]): Issue[] {
  return (["preacher", "series"] as const).flatMap((field) =>
    notes?.[field] ? [{ level: "warn", field, message: notes[field], filled: field } as const] : [],
  );
}

function timed(flags: Flag[], captions: string): TimedFlag[] {
  const cues = captions ? parseCues(captions) : [];
  return flags.map((f) => ({ ...f, time: f.evidence ? findTime(cues, f.evidence) : null }));
}

/** Sermons are on Sundays, so that's a better guess than today. */
function lastSundayLocal(): string {
  const d = new Date(`${todayLocal()}T12:00:00`);
  d.setDate(d.getDate() - d.getDay());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
