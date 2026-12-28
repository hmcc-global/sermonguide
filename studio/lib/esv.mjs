// ESV passage lookup. Plain JavaScript so both the app and the build script
// (scripts/fetch-passages.mjs) can use it. The text is never sent to the AI.
import fs from "node:fs";
import path from "node:path";

const PARAMS = {
  "include-passage-references": "false",
  "include-verse-numbers": "true",
  "include-first-verse-numbers": "true",
  "include-footnotes": "false",
  "include-headings": "false",
  "include-short-copyright": "false",
  "include-passage-horizontal-lines": "false",
  "include-heading-horizontal-lines": "false",
  "indent-poetry": "false",
  "line-length": "0",
};

// Vercel keeps .next/cache between builds, so a build only asks for new passages.
// Crossway asks that caches be cleared from time to time, so entries expire.
const CACHE_DAYS = 30;
const CACHE_DIR = path.join(process.cwd(), ".next", "cache", "esv");

const cacheFile = (reference) =>
  path.join(
    CACHE_DIR,
    `${reference.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase()}.json`,
  );

export function readCached(reference) {
  try {
    const saved = JSON.parse(fs.readFileSync(cacheFile(reference), "utf-8"));
    const fresh = Date.now() - Date.parse(saved.fetchedAt) < CACHE_DAYS * 86_400_000;
    if (fresh && Array.isArray(saved.passages) && saved.passages.length) {
      return { canonical: saved.canonical, passages: saved.passages };
    }
  } catch {
    /* not cached */
  }
  return null;
}

export function writeCached(reference, found) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(
    cacheFile(reference),
    JSON.stringify({ canonical: found.canonical, passages: found.passages, fetchedAt: new Date().toISOString() }),
  );
}

// Split ESV plain text into paragraphs and turn its "[26]" markers into "^26".
export function parseEsv(text) {
  return text
    .trim()
    .split(/\n\s*\n/)
    .map((p) => p.trim().replace(/\s*\n\s*/g, " ").replace(/\[(\d+)\]\s*/g, "^$1 ").trim())
    .filter(Boolean);
}

// How long the ESV API wants us to wait: Retry-After, or "available in 23 seconds".
export function waitSeconds(header, body) {
  const n = Number(header) || Number(/(\d+)\s*second/i.exec(body ?? "")?.[1]);
  return n > 0 ? Math.min(n + 1, 90) : 15;
}

/**
 * status: "ok" | "notfound" (no such passage) | "unavailable" (try again later).
 * `patience` is how many times to wait and retry when the API is busy.
 */
export async function fetchPassage(reference, key, { patience = 0 } = {}) {
  const base = process.env.ESV_API_URL || "https://api.esv.org";
  const url = `${base}/v3/passage/text/?${new URLSearchParams({ ...PARAMS, q: reference })}`;
  for (let tries = 0; ; tries++) {
    let wait = 5;
    try {
      const res = await fetch(url, {
        headers: { Authorization: `Token ${key}` },
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) {
        const data = await res.json();
        const passages = parseEsv((data.passages ?? []).join("\n\n"));
        if (!passages.length) return { status: "notfound" };
        return { status: "ok", canonical: data.canonical || reference, passages };
      }
      if (res.status === 401 || res.status === 403) return { status: "unavailable" };
      if (res.status === 400 || res.status === 404) return { status: "notfound" };
      if (res.status === 429) wait = waitSeconds(res.headers.get("retry-after"), await res.text());
    } catch {
      /* network trouble: wait and retry */
    }
    if (tries >= patience) return { status: "unavailable" };
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
}
