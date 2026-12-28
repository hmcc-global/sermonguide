"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { checkGuide } from "@/lib/checks";
import { api, messageOf, type Access } from "@/lib/client";
import type { GuideFormData } from "@/lib/guide";
import { contentToDraft, fmtDate, guideTitle, type Draft, type Meta } from "@/lib/studio";
import { suggest, type GuideSummary } from "@/lib/suggest";
import { GuideBody, GuideDetails } from "./GuideEditor";
import { PublishStatus, type Published } from "./PublishStatus";

type Editing = { slug: string; meta: Meta; draft: Draft; original: string };

const snapshot = (meta: Meta, draft: Draft) => JSON.stringify([meta, draft]);

export function Manager({ access }: { access: Access }) {
  const [guides, setGuides] = useState<GuideSummary[] | null>(null);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [changeAddress, setChangeAddress] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState<(Published & { title: string; moved: boolean }) | null>(null);

  const load = useCallback(async () => {
    try {
      setGuides((await api<{ guides: GuideSummary[] }>("/api/admin/guides", access)).guides);
      setError(null);
    } catch (e) {
      setError(messageOf(e));
    }
  }, [access]);
  useEffect(() => void load(), [load]);

  const dirty = editing !== null && snapshot(editing.meta, editing.draft) !== editing.original;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Back returns to the list, unless there are changes to lose.
  useEffect(() => {
    const onPop = () => {
      if (new URLSearchParams(window.location.search).has("edit") || !editing) return;
      if (dirty && !window.confirm("Leave without saving your changes?")) {
        window.history.pushState(null, "", `/manage?edit=${editing.slug}`);
        return;
      }
      setEditing(null);
      setError(null);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [dirty, editing]);

  async function open(slug: string) {
    setBusy(slug);
    setError(null);
    setNotice(null);
    setSaved(null);
    try {
      const { meta, content } = await api<GuideFormData>(
        `/api/admin/guide?slug=${encodeURIComponent(slug)}`,
        access,
      );
      const draft = contentToDraft(content);
      setEditing({ slug, meta, draft, original: snapshot(meta, draft) });
      setChangeAddress(false);
      window.history.pushState(null, "", `/manage?edit=${slug}`);
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }

  function close() {
    setEditing(null);
    window.history.replaceState(null, "", "/manage");
    window.scrollTo({ top: 0 });
    void load();
  }

  async function save() {
    if (!editing) return;
    setBusy("save");
    setError(null);
    try {
      const done = await api<Published & { moved: boolean }>("/api/admin/save", access, {
        body: { slug: editing.slug, meta: editing.meta, draft: editing.draft, changeAddress },
      });
      setSaved({ ...done, title: guideTitle(editing.meta) });
      close();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!editing) return;
    const title = guideTitle(editing.meta);
    const sure = window.confirm(
      `Delete ${title}?\n\nIt comes off the site and its link stops working. A copy stays in the GitHub history, which anyone can see, so this doesn't erase private information.`,
    );
    if (!sure) return;
    setBusy("delete");
    setError(null);
    try {
      await api("/api/admin/delete", access, { body: { slug: editing.slug } });
      setNotice(`${title} is deleted. It disappears from the site in a few minutes.`);
      close();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }

  const suggestions = useMemo(
    () => (guides ? { ...suggest(guides, editing?.meta.date ?? ""), next: null } : null),
    [guides, editing?.meta.date],
  );

  if (editing) {
    const { slug, meta, draft } = editing;
    // Older guides were written to other rules, so only point out what's actually wrong:
    // not a missing reviewer, and not matters of style.
    const issues = checkGuide(meta, draft, {
      knownSeries: suggestions?.series.filter((s) => guides?.some((g) => g.series === s && g.slug !== slug)),
      knownPreachers: suggestions?.preachers.filter((p) => guides?.some((g) => g.preacher === p && g.slug !== slug)),
    }).filter((i) =>
      i.level === "block" ? !["reviewed_by", "preacher", "date"].includes(i.field) : i.field !== "guide",
    );
    const old = guides?.find((g) => g.slug === slug);
    const renamed = old && (old.series !== meta.series.trim() || (old.part ?? "") !== meta.part.trim());

    return (
      <main className="wrap has-bar">
        <header className="page-head">
          <h1>Edit guide</h1>
          <button type="button" className="link" onClick={() => window.history.back()}>
            Back to the list
          </button>
        </header>
        <section className="card">
          <h2>Details</h2>
          <GuideDetails
            access={access}
            meta={meta}
            issues={issues}
            suggestions={suggestions}
            onChange={(m) => setEditing((e) => (e ? { ...e, meta: { ...e.meta, ...m } } : e))}
            onPreacher={() => {}}
          />
          {renamed && (
            <label className="check">
              <input type="checkbox" checked={changeAddress} onChange={(e) => setChangeAddress(e.target.checked)} />
              <span>
                Also change the web address to match
                <span className="hint">
                  Now {slug}.html. Links people already have keep working either way.
                </span>
              </span>
            </label>
          )}
        </section>
        <section className="card">
          <GuideBody
            draft={draft}
            issues={issues}
            onChange={(d) => setEditing((e) => (e ? { ...e, draft: d } : e))}
          />
        </section>
        <section className="card">
          <h2>Delete this guide</h2>
          <p className="muted">Takes it off the site for everyone.</p>
          <button type="button" className="secondary danger" disabled={busy !== null} onClick={() => void remove()}>
            {busy === "delete" ? "Deleting…" : "Delete the guide"}
          </button>
        </section>
        <div className="bar">
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="bar-row">
            <span className="muted">{dirty ? "You have unsaved changes." : "No changes yet."}</span>
            <button type="button" disabled={!dirty || busy !== null} onClick={() => void save()}>
              {busy === "save" ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      </main>
    );
  }

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (guides ?? []).filter((g) => {
    const text = [g.series, g.part, g.preacher, g.scripture, g.slug, fmtDate(g.date)].join(" ").toLowerCase();
    return words.every((w) => text.includes(w));
  });
  const groups = new Map<string, GuideSummary[]>();
  for (const g of matches) groups.set(g.series, [...(groups.get(g.series) ?? []), g]);

  return (
    <main className="wrap">
      <header className="page-head">
        <h1>Manage guides</h1>
        <a href="/create">Create a guide</a>
      </header>
      {saved && (
        <PublishStatus access={access} published={saved} title={saved.title}>
          <button type="button" className="secondary" onClick={() => setSaved(null)}>
            Done
          </button>
        </PublishStatus>
      )}
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}{" "}
          <button type="button" className="link" onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}
      {!guides && !error && <p className="muted">Loading the guides…</p>}
      {guides && (
        <>
          <div className="field">
            <label htmlFor="search">Find a guide</label>
            <input
              id="search"
              type="search"
              value={query}
              placeholder="Series, passage, preacher or date"
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {matches.length === 0 && <p className="muted">No guides match.</p>}
          {[...groups].map(([series, list]) => (
            <section className="card" key={series}>
              <h2>{series}</h2>
              <ul className="rows">
                {list.map((g) => (
                  <li key={g.slug}>
                    <div className="row-main">
                      <span className="row-title">{g.part || g.scripture || g.slug}</span>
                      <span className="muted">
                        {[fmtDate(g.date), g.preacher, g.part ? g.scripture : ""].filter(Boolean).join(" · ")}
                      </span>
                    </div>
                    <div className="actions">
                      <button
                        type="button"
                        className="secondary"
                        disabled={busy !== null}
                        aria-label={`Edit ${guideTitle(g)}`}
                        onClick={() => void open(g.slug)}
                      >
                        {busy === g.slug ? "Opening…" : "Edit"}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </main>
  );
}
