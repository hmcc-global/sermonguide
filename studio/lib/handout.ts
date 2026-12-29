import { factsOf, passageState, titleOf, type Guide, type GuideRef } from "@/lib/guides";
import { siteUrl } from "@/lib/site";

// What the page, the PDF and the Word file have in common.

export const FILE_TYPES = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const;
export type FileType = keyof typeof FILE_TYPES;

export const ESV_NOTICE =
  "Scripture quotations are from the ESV® Bible (The Holy Bible, English Standard Version®), © 2001 by " +
  "Crossway, a publishing ministry of Good News Publishers. Used by permission. All rights reserved. The ESV " +
  "text may not be quoted in any publication made available to the public by a Creative Commons license. The " +
  "ESV may not be translated into any other language. Users may not copy or download more than 500 verses of " +
  "the ESV Bible or more than one half of any book of the ESV Bible.";

export const CONTACT = { email: "annarbor@hmcc.net", phone: "(734) 662-4622", tel: "+17346624622" };

/** Numbered straight through, so "let's do number 5" means one thing to a group. */
export function numberedQuestions(g: Guide): { category: string; list: string[]; start: number }[] {
  let next = 1;
  return Object.entries(g.discussion_questions ?? {})
    .filter(([, list]) => list.length)
    .map(([category, list]) => {
      const start = next;
      next += list.length;
      return { category, list, start };
    });
}

/** Every guide is read by a person before it's published; name them when we know who. */
export const madeBy = (g: Guide): string => {
  const reviewer = g.reviewed_by || "a human";
  return g.ai_drafted
    ? `Drafted with AI from the sermon and reviewed by ${reviewer}.`
    : `Reviewed by ${reviewer}.`;
};

export const downloadPath = (slug: string, type: FileType): string => `/download/${slug}.${type}`;

/** What the file is called once saved: "Blessed, Part 1 - Blessed by God.pdf" */
export const downloadName = (g: GuideRef, type: FileType): string =>
  `${titleOf(g)
    // Plain letters only: some browsers give up on a curly quote and save it as "download".
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/\s*:\s*/g, " - ")
    .replace(/[\\/*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()}.${type}`;

/** "^26" markers split out, so each format can raise them its own way. */
export const verseRuns = (paragraph: string): { verse: boolean; text: string }[] =>
  clean(paragraph)
    .split(/\^(\d+)/)
    .map((text, i) => ({ verse: i % 2 === 1, text }))
    .filter((r) => r.text);

// Invisible characters from pasted text show up as boxes in print.
export const clean = (s: string): string =>
  s
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, "")
    .replace(/[ \t\r\n]+/g, " ")
    .trim();

/** Just the parts of a guide that go in a file, with the text tidied. */
export function handoutOf(g: Guide) {
  return {
    title: clean(titleOf(g)),
    series: clean(g.series),
    part: g.part && clean(g.part),
    facts: factsOf(g),
    url: `${siteUrl()}/${g.slug}.html`,
    video: g.video_url,
    sensitive: g.sensitive,
    passage: passageState(g),
    passageTitle: g.scripture_title || (g.scripture_ref ?? "").replace(/;\s*/g, "; "),
    verses: g.scripture_passage ?? [],
    recap: (g.recap ?? []).map(clean),
    oneThing: g.one_thing && clean(g.one_thing),
    questions: numberedQuestions(g).map((q) => ({ ...q, list: q.list.map(clean) })),
    stepsIntro: g.next_steps_intro && clean(g.next_steps_intro),
    stepsTitle: g.next_steps_title && clean(g.next_steps_title),
    steps: (g.next_steps ?? []).map(clean),
    madeBy: madeBy(g),
  };
}
