// Checks a guide before it's published, whichever way it was written. Pure, so the
// review screen runs it live and the publish route runs the same thing again.

import { chapterLabel, citedChapters, overlaps, parseReference } from "./bible";
import { CATEGORIES, cleanPart, type Draft, type Meta } from "./studio";

export type Issue = {
  level: "block" | "warn";
  field: "series" | "part" | "date" | "preacher" | "scripture" | "reviewed_by" | "video_url" | "guide";
  message: string;
  fix?: { field: "series" | "preacher"; value: string };
  filled?: "series" | "preacher"; // filled in for the reviewer, who can say it's right
};

export type CheckContext = {
  knownSeries?: string[];
  knownPreachers?: string[];
  recentQuestions?: { text: string; from: string }[];
};

// "[N]", "[date]", "[Preacher]", "[Pastor Name]": template text nobody filled in.
const PLACEHOLDER = /\[(?:n|x|#|date|title|series|subtitle|preacher|pastor(?: name)?|name|firstname|passage[^\]]*|primary[^\]]*)\]/i;

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

export function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length];
}

/** The known name this was probably meant to be, or null if it's fine as typed. */
export function likelyMeant(value: string, known: string[]): string | null {
  const v = value.trim();
  if (!v || known.includes(v)) return null;
  const low = v.toLowerCase();
  const sameLetters = known.find((k) => k.toLowerCase() === low);
  if (sameLetters) return sameLetters;
  if (v.length < 6) return null;
  return known.find((k) => Math.abs(k.length - v.length) <= 2 && editDistance(k.toLowerCase(), low) <= 2) ?? null;
}

const STOP = new Set(
  "a an the and or of to in on for with is are was were be do does did you your we our i me my it its this that what who how when where which one can could would will have has had as at by from about week".split(" "),
);
const contentWords = (s: string) =>
  new Set(s.toLowerCase().match(/[a-z']+/g)?.filter((w) => w.length > 2 && !STOP.has(w)) ?? []);

/** 0..1 overlap of the meaningful words in two questions. */
export function similarity(a: string, b: string): number {
  const A = contentWords(a);
  const B = contentWords(b);
  if (!A.size || !B.size) return 0;
  let shared = 0;
  for (const w of A) if (B.has(w)) shared++;
  return shared / (A.size + B.size - shared);
}

export function checkGuide(meta: Meta, draft: Draft, ctx: CheckContext = {}): Issue[] {
  const issues: Issue[] = [];
  const block = (field: Issue["field"], message: string) => issues.push({ level: "block", field, message });
  const warn = (field: Issue["field"], message: string, fix?: Issue["fix"]) =>
    issues.push({ level: "warn", field, message, fix });

  // ---- Details ----
  if (!meta.series.trim()) block("series", "Add the series.");
  if (!meta.preacher.trim()) block("preacher", "Choose who preached.");
  if (!meta.reviewed_by.trim()) block("reviewed_by", "Add who reviewed this guide.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.date)) block("date", "Add the sermon date.");

  if (PLACEHOLDER.test(meta.series)) block("series", `"${meta.series}" still has a blank to fill in.`);
  if (PLACEHOLDER.test(cleanPart(meta.part))) block("part", `"${meta.part}" still has a blank to fill in.`);

  for (const [field, known, noun] of [
    ["series", ctx.knownSeries ?? [], "series"],
    ["preacher", ctx.knownPreachers ?? [], "preacher"],
  ] as const) {
    const meant = likelyMeant(meta[field], known);
    if (meant) {
      warn(field, `"${meta[field]}" isn't a ${noun} used before. Did you mean "${meant}"?`, {
        field,
        value: meant,
      });
    }
  }

  const video = meta.video_url.trim();
  if (video && !isVideoUrl(video)) block("video_url", "The video link should start with https://");

  // ---- Passage ----
  const questions = CATEGORIES.flatMap((c) => draft.questions[c]).filter((q) => q.trim());
  const ref = parseReference(meta.scripture);
  if (!meta.scripture.trim()) {
    warn("scripture", "No passage yet. The guide will be published without Scripture.");
  } else if (ref.error) {
    block("scripture", ref.error);
  } else {
    const cited = citedChapters([...draft.recap, ...draft.questions.Considering].join("\n"));
    const passage = ref.spans.map((s) => chapterLabel(s.book, s.from)).join(" and ");
    const text = draft.recap.join(" ").toLowerCase();
    const named = ref.spans.some((s) => text.includes(chapterLabel(s.book, 0).replace(/ 0$/, "").toLowerCase()));
    const wrongChapter = cited.find((c) => ref.spans.some((s) => s.book === c.book));
    // Naming the book without a chapter ("in 3 John...") is fine; citing a different
    // chapter of it, or only other books, is not.
    if (
      cited.length &&
      !cited.some((c) => ref.spans.some((s) => overlaps(c, s))) &&
      (wrongChapter || !named)
    ) {
      const about = wrongChapter ?? cited[0];
      const other = chapterLabel(about.book, about.from);
      warn("scripture", `The passage is ${passage}, but the guide talks about ${other}. Check which is right.`);
    } else {
      const strays = citedChapters(draft.questions.Considering.join("\n")).filter(
        (c) => !ref.spans.some((s) => overlaps(c, s)),
      );
      if (strays.length) {
        const list = [...new Set(strays.map((c) => chapterLabel(c.book, c.from)))].join(", ");
        warn("scripture", `A Considering question uses ${list}, which isn't printed on the guide.`);
      }
    }
  }

  // ---- Text ----
  const all = [...draft.recap, draft.one_thing, ...questions, ...draft.next_steps, draft.next_steps_intro];
  const blank = all.map((s) => PLACEHOLDER.exec(s)?.[0]).find(Boolean);
  if (blank) block("guide", `The text still says ${blank}. Replace it before publishing.`);
  if (!draft.recap.some((p) => p.trim())) block("guide", "The recap is empty.");

  const recapWords = words(draft.recap.join(" "));
  if (recapWords > 480) warn("guide", `The recap is ${recapWords} words. Around 400 reads better on a phone.`);

  const long = questions.find((q) => words(q) > 32);
  if (long) warn("guide", `This question is long: "${long.slice(0, 60)}…"`);
  const double = questions.find((q) => (q.match(/\?/g) ?? []).length > 1);
  if (double) warn("guide", `This asks two things at once: "${double.slice(0, 60)}…"`);

  if (!meta.sensitive) {
    const missing = CATEGORIES.filter((c) => !draft.questions[c].some((q) => q.trim()));
    if (missing.length) warn("guide", `No questions under ${missing.join(", ")}.`);
  }

  for (const q of questions) {
    const again = ctx.recentQuestions?.find((r) => similarity(q, r.text) >= 0.7);
    if (again) {
      warn("guide", `"${q.slice(0, 60)}…" is close to a question in ${again.from}.`);
      break;
    }
  }
  return issues;
}

export function isVideoUrl(raw: string): boolean {
  try {
    return new URL(raw).protocol === "https:";
  } catch {
    return false;
  }
}
