import type { Filled } from "./details";
import { slugify } from "./guide";
import type { Flag, GeneratedGuide } from "./gemini";
import { fileExists, getFileRaw, isStatus, mapLimit, type RepoTarget } from "./github";

// Transcripts delivered by SermonClipper, waiting for a leader. Files share an id:
//   inbox/<id>.vtt         the raw transcript
//   inbox/<id>.json        title, date, draft status, ...
//   inbox/<id>.draft.json  the AI draft, once written (private store only)
// Publishing clears them; the transcript is kept as transcripts/<slug>.md.

export const INBOX_DIR = "inbox";

export type InboxMeta = {
  title: string;
  date?: string; // ISO YYYY-MM-DD
  preacher?: string;
  source?: string; // e.g. "sermonClipper"
  sourceJobId?: string;
  receivedAt?: string; // ISO timestamp, set when the item lands
  words?: number;
  draft?: "drafting" | "ready" | "failed";
  draftAt?: string; // ISO timestamp of the last change to `draft`
};

export type StoredDraft = {
  guide: GeneratedGuide;
  flags: Flag[];
  details?: Filled; // missing on drafts from before 2026-12-30
  model: string;
  promptVersion: string;
  createdAt: string;
};

export type InboxRow = InboxMeta & { id: string };
export type InboxItem = { id: string; meta: InboxMeta; vtt: string; draft: StoredDraft | null };

// id = "<date>-<slug(title)>[-<jobid>]", e.g. "2026-07-13-adore-part-5-a1b2c3d4".
// The sourceJobId suffix (when present) keeps two different sermons that share a
// date+title from colliding, while a re-delivery of the SAME job stays idempotent
// (same id → overwrites its own item rather than duplicating). Always matches
// isValidInboxId().
export function makeInboxId(title: string, date?: string, sourceJobId?: string): string {
  const base = [date, title].filter((s) => s && s.trim()).join(" ");
  let id = slugify(base);
  const suffix = sourceJobId ? slugify(sourceJobId).slice(-8) : "";
  if (suffix) id = `${id}-${suffix}`;
  return id;
}

// Guards the id coming from a URL path segment against traversal / odd input.
// slugify() only ever emits [a-z0-9-] (never leading/trailing/doubled in a way
// that matters here), so a legitimate id always passes.
export function isValidInboxId(id: string): boolean {
  return typeof id === "string" && id.length > 0 && id.length <= 200 && /^[a-z0-9-]+$/.test(id);
}

export const vttPath = (id: string) => `${INBOX_DIR}/${id}.vtt`;
export const metaPath = (id: string) => `${INBOX_DIR}/${id}.json`;
export const draftPath = (id: string) => `${INBOX_DIR}/${id}.draft.json`;
export const inboxPaths = (id: string): string[] => [vttPath(id), metaPath(id), draftPath(id)];

/** Today's date at church, as YYYY-MM-DD. The server's own clock is in UTC. */
export const churchDay = (now: Date): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Detroit", dateStyle: "short" }).format(now);

const isSunday = (day: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(day) && new Date(`${day}T00:00:00Z`).getUTCDay() === 0;

/** SermonClipper dates a sermon in UTC, so one sent on Sunday evening says Monday. */
export function sermonDate(date: string | undefined, now: Date): string | undefined {
  const today = churchDay(now);
  return isSunday(today) && date === now.toISOString().slice(0, 10) ? today : date;
}

// Drafted without being asked: a full-length Sunday sermon that arrives on a Sunday.
// Anything else (weeknights, test clips, baptisms, old recordings) waits for a leader.
export function shouldAutoDraft(meta: InboxMeta, now: Date): boolean {
  return (meta.words ?? 0) >= 3000 && isSunday(meta.date ?? "") && isSunday(churchDay(now));
}

// Lists pending transcripts, newest first. An empty list means nothing is waiting;
// if GitHub can't be reached this throws, so the two never look alike.
export async function listInbox(t: RepoTarget): Promise<InboxRow[]> {
  let entries: Array<{ type: string; name: string }>;
  try {
    const { data } = await t.octokit.rest.repos.getContent({
      owner: t.owner,
      repo: t.repo,
      path: INBOX_DIR,
      ref: t.branch,
    });
    if (!Array.isArray(data)) return [];
    entries = data;
  } catch (e) {
    if (isStatus(e, 404) && (await repoReachable(t))) return []; // folder not created yet
    throw e;
  }

  const ids = entries
    .filter((it) => it.type === "file" && it.name.endsWith(".json") && !it.name.endsWith(".draft.json"))
    .map((it) => it.name.replace(/\.json$/, ""));

  // Bounded fan-out: each sidecar is a separate GitHub API call, so cap concurrency.
  const rows = await mapLimit(ids, 8, async (id): Promise<InboxRow> => {
    const raw = await getFileRaw(t, `${INBOX_DIR}/${id}.json`);
    let meta: InboxMeta = { title: id };
    if (raw) {
      try {
        meta = JSON.parse(raw) as InboxMeta;
      } catch {
        /* keep the fallback */
      }
    }
    return { id, ...meta, title: meta.title || id };
  });

  rows.sort((a, b) => {
    const ka = String(a.receivedAt ?? a.date ?? "");
    const kb = String(b.receivedAt ?? b.date ?? "");
    return kb < ka ? -1 : kb > ka ? 1 : 0; // newest first
  });
  return rows;
}

// GitHub also answers 404 for a repo the token can't see, so check which it is.
async function repoReachable(t: RepoTarget): Promise<boolean> {
  await t.octokit.rest.repos.get({ owner: t.owner, repo: t.repo });
  return true;
}

function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

// Reads a single item, or null if it's gone.
export async function getInboxItem(t: RepoTarget, id: string): Promise<InboxItem | null> {
  const [metaRaw, vtt, draftRaw] = await Promise.all([
    getFileRaw(t, metaPath(id)),
    getFileRaw(t, vttPath(id)),
    getFileRaw(t, draftPath(id)),
  ]);
  if (metaRaw == null && vtt == null) return null;
  const meta = parseJson<InboxMeta>(metaRaw, { title: id });
  return { id, meta, vtt: vtt ?? "", draft: parseJson<StoredDraft | null>(draftRaw, null) };
}

// Returns only the inbox paths that actually exist, so a commit that deletes them
// never fails on an already-removed file (e.g. a double publish).
export async function existingInboxPaths(t: RepoTarget, id: string): Promise<string[]> {
  const paths = inboxPaths(id);
  const present = await Promise.all(paths.map((p) => fileExists(t, p)));
  return paths.filter((_, i) => present[i]);
}
