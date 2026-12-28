// Shared types and small helpers for the create and manage screens.
// Client-safe: no Node APIs in here.

import type { GuideContent, GuideMeta } from "./guide";

export const CATEGORIES = ["Connecting", "Considering", "Confessing", "Committing"] as const;
export type Category = (typeof CATEGORIES)[number];

export type Meta = {
  series: string;
  part: string;
  date: string;
  preacher: string;
  scripture: string;
  video_url: string;
  reviewed_by: string;
  sensitive: boolean;
};

export type Draft = {
  recap: string[];
  one_thing: string;
  questions: Record<Category, string[]>;
  next_steps: string[];
  next_steps_intro: string;
  next_steps_title: string;
};

export const emptyDraft = (): Draft => ({
  recap: [],
  one_thing: "",
  questions: { Connecting: [], Considering: [], Confessing: [], Committing: [] },
  next_steps: [],
  next_steps_intro: "",
  next_steps_title: "",
});

export const emptyMeta = (): Meta => ({
  series: "",
  part: "",
  date: "",
  preacher: "",
  scripture: "",
  video_url: "",
  reviewed_by: "",
  sensitive: false,
});

export const isDraftEmpty = (d: Draft): boolean =>
  ![...d.recap, d.one_thing, ...CATEGORIES.flatMap((c) => d.questions[c]), ...d.next_steps].some((s) =>
    s.trim(),
  );

const clean = (list: string[]) => list.map((s) => s.trim()).filter(Boolean);

export function draftToContent(d: Draft): GuideContent {
  const discussion_questions: Record<string, string[]> = {};
  for (const c of CATEGORIES) {
    const list = clean(d.questions[c]);
    if (list.length) discussion_questions[c] = list;
  }
  return {
    recap: clean(d.recap),
    one_thing: d.one_thing.trim(),
    discussion_questions,
    next_steps: clean(d.next_steps),
    next_steps_intro: d.next_steps_intro.trim() || undefined,
    next_steps_title: d.next_steps_title.trim() || undefined,
  };
}

export function contentToDraft(c: Partial<GuideContent> | null | undefined): Draft {
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
  const dq = (c?.discussion_questions ?? {}) as Record<string, unknown>;
  const cat = (name: Category) =>
    list(dq[Object.keys(dq).find((k) => k.toLowerCase() === name.toLowerCase()) ?? ""]);
  return {
    recap: list(c?.recap),
    one_thing: c?.one_thing ?? "",
    questions: {
      Connecting: cat("Connecting"),
      Considering: cat("Considering"),
      Confessing: cat("Confessing"),
      Committing: cat("Committing"),
    },
    next_steps: list(c?.next_steps),
    next_steps_intro: c?.next_steps_intro ?? "",
    next_steps_title: c?.next_steps_title ?? "",
  };
}

export function metaToGuide(m: Meta): GuideMeta {
  const s = (v: string) => v.trim() || undefined;
  return {
    series: m.series.trim(),
    part: s(cleanPart(m.part)),
    date: s(m.date),
    preacher: s(m.preacher),
    scripture: s(m.scripture),
    video_url: s(m.video_url),
    reviewed_by: s(m.reviewed_by),
    sensitive: m.sensitive || undefined,
  };
}

// Local calendar date as YYYY-MM-DD (what <input type="date"> expects).
export function todayLocal(): string {
  const d = new Date();
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mo}-${day}`;
}

// A bare "Part" with no number means there is no part.
export function cleanPart(part: string): string {
  const p = part.trim();
  return /^part\s*:?$/i.test(p) ? "" : p;
}

export function fmtDate(iso?: string, month: "short" | "long" = "short"): string {
  if (!iso) return "";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", { year: "numeric", month, day: "numeric" });
}

export const guideTitle = (g: { series?: string; part?: string; slug?: string }): string =>
  [g.series, g.part].filter(Boolean).join(", ") || g.slug || "Untitled guide";

// ---- The speaker's name inside the draft ------------------------------------
//
// The AI never guesses who preached. It writes this token wherever it names the
// speaker, and the review screen swaps in the name the leader picks. Leftover
// tokens are caught by the placeholder check, so one can't be published.

export const PREACHER_TOKEN = "[Preacher]";

/** "Pastor Pete Dahlem" -> "Pastor Pete"; "Dr. Ron White" -> "Dr. White"; "Josh Cheng" -> "Josh". */
export function shortName(preacher: string): string {
  const words = preacher.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1) return words[0] ?? "";
  if (/^pastor$/i.test(words[0])) return `${words[0]} ${words[1]}`;
  if (/^(dr\.?|rev\.?|reverend|elder|professor|prof\.?)$/i.test(words[0])) {
    return `${words[0]} ${words[words.length - 1]}`;
  }
  return words[0];
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const nameRe = (name: string) => new RegExp(`(?<![A-Za-z])${escapeRe(name)}(?![A-Za-z])`, "g");

/** Swap one name for another across the whole draft; reports how many it changed. */
export function renameInDraft(d: Draft, from: string, to: string): { draft: Draft; count: number } {
  if (!from || !to || from === to) return { draft: d, count: 0 };
  let count = 0;
  const swap = (s: string) =>
    s.replace(nameRe(from), () => {
      count++;
      return to;
    });
  const questions = { ...d.questions };
  for (const c of CATEGORIES) questions[c] = d.questions[c].map(swap);
  const draft: Draft = {
    ...d,
    recap: d.recap.map(swap),
    one_thing: swap(d.one_thing),
    questions,
    next_steps: d.next_steps.map(swap),
    next_steps_intro: swap(d.next_steps_intro),
  };
  return { draft, count };
}
