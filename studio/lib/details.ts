// Fills in who preached and which series it was, from what was said in the sermon and
// from past guides. Everything it fills carries a note saying why, for the reviewer.

import { likelyMeant } from "./checks";
import { suggest, type GuideSummary } from "./suggest";
import { containsExcerpt } from "./transcript";

/** What the AI says it heard. The quotes are checked against the transcript before use. */
export type Heard = {
  preacher?: string;
  preacher_quote?: string;
  series?: string;
  series_quote?: string;
  starts_series?: boolean;
};

export type Filled = {
  series?: string;
  part?: string;
  preacher?: string;
  notes: { series?: string; preacher?: string };
};

const plain = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const says = (quote: string, words: string) => Boolean(plain(words)) && ` ${plain(quote)} `.includes(` ${plain(words)} `);

const INTRODUCES = /\b(?:my name is|my name['’]s|i am|i['’]m)\b(.*)/is;
const TITLE = /^(?:pastor|dr|rev|reverend|elder|professor|prof)\.?$/i;

/** A past preacher who introduces themselves by name. Never a new name: transcripts misspell them. */
function whoPreached(heard: Heard, known: string[], transcript: string): string | null {
  const quote = heard.preacher_quote ?? "";
  const name = known.find((k) => plain(k) === plain(heard.preacher ?? ""));
  const after = INTRODUCES.exec(quote)?.[1];
  if (!name || !after || !containsExcerpt(transcript, quote)) return null;
  return name.split(/\s+/).some((w) => !TITLE.test(w) && says(after, w)) ? name : null;
}

export function fillDetails(
  heard: Heard | undefined,
  guides: GuideSummary[],
  date: string,
  transcript: string,
): Filled {
  const { series: known, preachers, next } = suggest(guides, date);
  const out: Filled = { notes: {} };

  const preacher = heard && whoPreached(heard, preachers, transcript);
  if (preacher) {
    out.preacher = preacher;
    out.notes.preacher = `Filled in from the sermon: “${heard.preacher_quote}”`;
  }

  const said = (heard?.series ?? "").trim();
  const quote = heard?.series_quote ?? "";
  if (said && said.length <= 60 && says(quote, said) && containsExcerpt(transcript, quote)) {
    const name = known.find((k) => plain(k) === plain(said)) ?? likelyMeant(said, known) ?? said;
    out.series = name;
    let why = "Add the part if it has one.";
    if (next && next.series === name) {
      out.part = next.part;
      why = next.because;
    } else if (!known.includes(name) && heard?.starts_series) {
      out.part = "Part 1";
      why = "It sounds like a new series.";
    }
    out.notes.series = `Filled in from the sermon: “${quote}” ${why}`;
  } else if (next) {
    out.series = next.series;
    out.part = next.part;
    out.notes.series = `This is a guess. ${next.because} The series wasn't clearly named in the sermon.`;
  }
  return out;
}
