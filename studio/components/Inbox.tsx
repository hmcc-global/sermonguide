"use client";

import { useCallback, useEffect, useState } from "react";
import { api, messageOf, timeAgo, type Access } from "@/lib/client";
import type { InboxRow } from "@/lib/inbox";
import { fmtDate } from "@/lib/studio";

// A draft normally takes a few minutes. After this long, assume it died.
const STALLED = 10 * 60_000;

export const isDrafting = (row: Pick<InboxRow, "draft" | "draftAt">): boolean =>
  row.draft === "drafting" && Date.now() - Date.parse(row.draftAt ?? "") < STALLED;

/** Sermons waiting for a guide. Never shows "nothing waiting" when it couldn't look. */
export function Inbox({
  access,
  privateStore,
  onOpen,
}: {
  access: Access;
  privateStore: boolean | null;
  onOpen: (id: string) => void;
}) {
  const [rows, setRows] = useState<InboxRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { items } = await api<{ items: InboxRow[] }>("/api/inbox", access);
      setRows(items);
      setError(null);
    } catch (e) {
      setError(messageOf(e));
    }
  }, [access]);

  useEffect(() => void load(), [load]);

  // While one is being drafted, look again now and then.
  const drafting = rows?.some(isDrafting) ?? false;
  useEffect(() => {
    if (!drafting) return;
    const timer = setInterval(() => void load(), 15_000);
    return () => clearInterval(timer);
  }, [drafting, load]);

  async function remove(row: InboxRow) {
    const kept = privateStore
      ? "A copy stays in the history of the private storage."
      : "This doesn't erase it. A copy stays in the public GitHub history, where anyone can find it.";
    if (!window.confirm(`Remove "${row.title}" from this list without publishing it?\n\n${kept}`)) return;
    setRemoving(row.id);
    try {
      await api(`/api/inbox/${encodeURIComponent(row.id)}`, access, { method: "DELETE" });
      setRows((list) => list?.filter((r) => r.id !== row.id) ?? null);
      setError(null);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setRemoving(null);
    }
  }

  return (
    <section className="card">
      <h2>Waiting for a guide</h2>
      {error && (
        <p className="error" role="alert">
          {error}{" "}
          <button type="button" className="link" onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}
      {!rows && !error && <p className="muted">Checking for new sermons…</p>}
      {rows?.length === 0 && !error && (
        <p className="muted">
          Nothing is waiting. New sermons from SermonClipper show up here on their own.
        </p>
      )}
      {rows && rows.length > 0 && (
        <ul className="rows">
          {rows.map((row) => {
            const busy = isDrafting(row);
            const facts = [
              fmtDate(row.date),
              row.words ? `${row.words.toLocaleString()} words` : "",
              row.receivedAt ? `arrived ${timeAgo(row.receivedAt)}` : "",
            ].filter(Boolean);
            return (
              <li key={row.id}>
                <div className="row-main">
                  <span className="row-title">{row.title}</span>
                  <span className="muted">{facts.join(" · ")}</span>
                  {busy && <span className="status">Writing the draft…</span>}
                  {row.draft === "ready" && <span className="status ready">Draft ready</span>}
                  {(row.draft === "failed" || (row.draft === "drafting" && !busy)) && (
                    <span className="status bad">The draft didn&apos;t finish</span>
                  )}
                </div>
                <div className="actions">
                  <button type="button" onClick={() => onOpen(row.id)} disabled={busy || removing !== null}>
                    {row.draft === "ready" ? "Review" : "Write the draft"}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => void remove(row)}
                    disabled={busy || removing !== null}
                  >
                    {removing === row.id ? "Removing…" : "Remove"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
