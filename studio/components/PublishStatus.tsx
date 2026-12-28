"use client";

import { useEffect, useState, type ReactNode } from "react";
import { api, copyText, type Access } from "@/lib/client";

export type Published = { slug: string; commit: string; version: string; liveUrl: string };

type State = "building" | "live" | "failed" | "slow";

// After publishing or saving: says "Live" only once the change really is.
export function PublishStatus({
  access,
  published,
  title,
  children,
}: {
  access: Access;
  published: Published;
  title: string;
  children?: ReactNode; // what to do next
}) {
  const [state, setState] = useState<State>("building");
  const [passage, setPassage] = useState("");
  const [copied, setCopied] = useState(false);
  const { slug, commit, version, liveUrl } = published;

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const started = Date.now();
    setState("building");
    const check = async () => {
      try {
        const q = new URLSearchParams({ slug, commit, version });
        const s = await api<{ state: State; passage?: string }>(`/api/status?${q}`, access);
        if (stopped) return;
        if (s.state !== "building") {
          setPassage(s.passage ?? "");
          return setState(s.state);
        }
      } catch {
        /* a missed check isn't news; try again */
      }
      if (stopped) return;
      const waited = Date.now() - started;
      if (waited > 5 * 60_000) setState("slow"); // keep checking, less often
      timer = setTimeout(check, waited > 5 * 60_000 ? 30_000 : 6_000);
    };
    timer = setTimeout(check, 6_000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [access, slug, commit, version]);

  const canShare = typeof navigator !== "undefined" && "share" in navigator;

  return (
    <section className="card published" aria-live="polite">
      <h2>
        {state === "live" ? "Live" : state === "failed" ? "Saved, but not live" : "Going live…"}
      </h2>
      {state === "building" && <p>{title} is saved. The site is rebuilding, which takes a few minutes.</p>}
      {state === "slow" && (
        <p>
          {title} is saved, but the site is taking longer than usual. You can close this page. The link below
          will work once it finishes.
        </p>
      )}
      {state === "failed" && (
        <p>
          {title} is saved, but the site couldn&apos;t rebuild. Tell whoever looks after the studio. Nothing
          you wrote is lost.
        </p>
      )}
      {state === "live" && <p>{title} is ready to share.</p>}
      {state === "live" && passage === "missing" && (
        <p className="warn">
          The Scripture passage didn&apos;t load, so the page links to esv.org instead. Check that the
          passage is typed correctly.
        </p>
      )}
      <p>
        <a href={liveUrl} target="_blank" rel="noreferrer">
          {liveUrl.replace(/^https?:\/\//, "")}
        </a>
      </p>
      <div className="actions">
        {canShare && (
          <button
            type="button"
            disabled={state !== "live"}
            onClick={() => void navigator.share({ title, url: liveUrl }).catch(() => {})}
          >
            Share
          </button>
        )}
        <button
          type="button"
          className={canShare ? "secondary" : undefined}
          onClick={async () => {
            if (await copyText(liveUrl)) {
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }
          }}
        >
          {copied ? "Copied" : "Copy link"}
        </button>
        {children}
      </div>
    </section>
  );
}
