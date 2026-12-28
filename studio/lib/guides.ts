import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { parseReference } from "@/lib/bible";
import { readCached } from "@/lib/esv.mjs";
import { guideVersion } from "@/lib/guide";

// Build-time guide loader: reads content/*.yaml from the repo root (one level up).

const CONTENT_DIR = path.join(process.cwd(), "..", "content");

export type GuideRef = { slug: string; series: string; part?: string };

export type Guide = {
  slug: string;
  series: string;
  part?: string;
  date?: string;
  order?: number;
  preacher?: string;
  scripture_title?: string;
  scripture_ref?: string;
  scripture_passage?: string[];
  recap?: string[];
  one_thing?: string;
  discussion_questions?: Record<string, string[]>;
  next_steps?: string[];
  next_steps_intro?: string;
  next_steps_title?: string;
  video_url?: string;
  reviewed_by?: string;
  ai_drafted?: boolean;
  sensitive?: boolean;
  version: string; // fingerprint of the file, so the studio can tell when an edit is live
  newer: GuideRef | null;
  older: GuideRef | null;
};

let cached: Promise<Guide[]> | null = null;

export function loadAllGuides(): Promise<Guide[]> {
  if (!cached) cached = load();
  return cached;
}

export async function getGuide(slug: string): Promise<Guide | undefined> {
  const guides = await loadAllGuides();
  return guides.find((g) => g.slug === slug);
}

// For generateStaticParams: the dynamic segment is the literal "<slug>.html",
// which preserves the original URLs (e.g. /adore-2.html).
export async function listGuideParams(): Promise<{ guide: string }[]> {
  const guides = await loadAllGuides();
  return guides.map((g) => ({ guide: `${g.slug}.html` }));
}

async function load(): Promise<Guide[]> {
  let files: string[];
  try {
    files = fs
      .readdirSync(CONTENT_DIR)
      .filter((f) => (f.endsWith(".yaml") || f.endsWith(".yml")) && !f.startsWith("_"))
      .sort();
  } catch (e) {
    throw new Error(
      `Could not read guides from ${CONTENT_DIR}. On Vercel, set Root Directory to "studio" AND ` +
        `enable "Include files outside of the Root Directory in the Build Step". ` +
        `(${e instanceof Error ? e.message : String(e)})`,
    );
  }

  const guides: Guide[] = [];
  for (const f of files) {
    const raw = fs.readFileSync(path.join(CONTENT_DIR, f), "utf-8");
    try {
      guides.push(toGuide(f.replace(/\.ya?ml$/, ""), raw));
    } catch (e) {
      // One damaged file must not take down every other guide. The checks on each
      // change (test/content.test.ts) are what stop it being merged.
      console.error(`[guides] SKIPPED ${f}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // scripts/fetch-passages.mjs filled this cache just before the build. The ESV text
  // wins over any text stored in the guide, which is the fallback without a key.
  for (const g of guides) {
    const reference = g.scripture_ref || g.scripture_title;
    const found = reference ? readCached(reference) : null;
    if (found) g.scripture_passage = found.passages;
  }

  // Newest first; `order` only breaks ties between guides with the same date.
  guides.sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9));
  guides.sort((a, b) => {
    const da = String(a.date ?? "");
    const db = String(b.date ?? "");
    return db < da ? -1 : db > da ? 1 : 0;
  });

  guides.forEach((g, i) => {
    g.newer = i > 0 ? refOf(guides[i - 1]) : null;
    g.older = i < guides.length - 1 ? refOf(guides[i + 1]) : null;
  });

  return guides;
}

function refOf(g: Guide): GuideRef {
  return { slug: g.slug, series: g.series, part: g.part };
}

export function toGuide(slug: string, raw: string): Guide {
  // JSON_SCHEMA keeps ISO dates as strings.
  const data = yaml.load(raw, { schema: yaml.JSON_SCHEMA }) as Record<string, unknown> | null;
  if (!data || typeof data !== "object" || !data.series) throw new Error("no series");
  const text = (v: unknown) => (v == null || v === "" ? undefined : String(v));
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : undefined);
  const dq = data.discussion_questions as Record<string, unknown> | undefined;
  return {
    slug,
    series: String(data.series),
    part: text(data.part),
    date: text(data.date),
    order: typeof data.order === "number" ? data.order : undefined,
    preacher: text(data.preacher),
    scripture_title: text(data.scripture_title),
    scripture_ref: text(data.scripture_ref),
    scripture_passage: list(data.scripture_passage),
    recap: list(data.recap),
    one_thing: text(data.one_thing),
    discussion_questions:
      dq && typeof dq === "object"
        ? Object.fromEntries(Object.entries(dq).map(([k, v]) => [k, list(v) ?? []]))
        : undefined,
    next_steps: list(data.next_steps),
    next_steps_intro: text(data.next_steps_intro),
    next_steps_title: text(data.next_steps_title),
    video_url: text(data.video_url)?.startsWith("https://") ? text(data.video_url) : undefined,
    reviewed_by: text(data.reviewed_by),
    ai_drafted: data.ai_drafted === true,
    sensitive: data.sensitive === true,
    version: guideVersion(raw),
    newer: null,
    older: null,
  };
}

/** "Blessed, Part 1: Blessed by God" */
export const titleOf = (g: GuideRef): string => [g.series, g.part].filter(Boolean).join(", ");

/** "Dec 6, 2026 · Pastor Pete Dahlem · Isaiah 11:1-10", never breaking inside a date or passage. */
export const factsOf = (g: Guide): string =>
  [humandate(g.date), g.preacher, g.scripture_title]
    .filter(Boolean)
    .map((f) => f!.replace(/ /g, "\u00a0"))
    .join(" · ");

/** Guides grouped by series, the series with the newest guide first. */
export function bySeries<T extends { series: string }>(guides: T[]): { series: string; guides: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const g of guides) groups.set(g.series, [...(groups.get(g.series) ?? []), g]);
  return [...groups].map(([series, list]) => ({ series, guides: list }));
}

/** Where to read the passage when its text couldn't be loaded. */
export function esvLink(reference: string): string {
  return `https://www.esv.org/${encodeURIComponent(reference.replace(/;/g, "; ")).replace(/%20/g, "+")}/`;
}

/** Whether the page shows its passage: read by the studio and the weekly check. */
export function passageState(g: Guide): "shown" | "missing" | "none" {
  if (g.scripture_passage?.length) return "shown";
  const reference = g.scripture_ref || g.scripture_title;
  return reference && parseReference(reference).spans.length ? "missing" : "none";
}

// "2025-12-28" -> "Dec 28, 2025". Anything that isn't a date passes through unchanged.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function humandate(value?: string): string {
  if (!value) return "";
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(value).trim());
  if (!m) return String(value);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return String(value);
  return `${MONTHS[month - 1]} ${day}, ${m[1]}`;
}

// "^26" verse markers -> <sup class="verse">26</sup>, after HTML-escaping the
// surrounding text.
export function versesHtml(text: string): string {
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&#34;")
    .replace(/'/g, "&#39;");
  return escaped.replace(/\^(\d+)/g, '<sup class="verse">$1</sup>');
}
