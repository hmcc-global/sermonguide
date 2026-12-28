// Bible reference parsing: just enough to catch a passage that doesn't exist,
// or a guide that prints one chapter and talks about another.

const CHAPTERS: Record<string, number> = {
  Genesis: 50, Exodus: 40, Leviticus: 27, Numbers: 36, Deuteronomy: 34, Joshua: 24, Judges: 21,
  Ruth: 4, "1 Samuel": 31, "2 Samuel": 24, "1 Kings": 22, "2 Kings": 25, "1 Chronicles": 29,
  "2 Chronicles": 36, Ezra: 10, Nehemiah: 13, Esther: 10, Job: 42, Psalms: 150, Proverbs: 31,
  Ecclesiastes: 12, "Song of Solomon": 8, Isaiah: 66, Jeremiah: 52, Lamentations: 5, Ezekiel: 48,
  Daniel: 12, Hosea: 14, Joel: 3, Amos: 9, Obadiah: 1, Jonah: 4, Micah: 7, Nahum: 3, Habakkuk: 3,
  Zephaniah: 3, Haggai: 2, Zechariah: 14, Malachi: 4, Matthew: 28, Mark: 16, Luke: 24, John: 21,
  Acts: 28, Romans: 16, "1 Corinthians": 16, "2 Corinthians": 13, Galatians: 6, Ephesians: 6,
  Philippians: 4, Colossians: 4, "1 Thessalonians": 5, "2 Thessalonians": 3, "1 Timothy": 6,
  "2 Timothy": 4, Titus: 3, Philemon: 1, Hebrews: 13, James: 5, "1 Peter": 5, "2 Peter": 3,
  "1 John": 5, "2 John": 1, "3 John": 1, Jude: 1, Revelation: 22,
};

const ALIASES: Record<string, string> = {
  psalm: "Psalms",
  "song of songs": "Song of Solomon",
  "songs of solomon": "Song of Solomon",
  revelations: "Revelation",
};

const canonical = new Map<string, string>();
for (const name of Object.keys(CHAPTERS)) canonical.set(name.toLowerCase(), name);
for (const [k, v] of Object.entries(ALIASES)) canonical.set(k, v);

// Longest first, so "1 John" is never read as "John".
const NAMES = [...canonical.keys()].sort((a, b) => b.length - a.length);
const BOOK = NAMES.map((n) => n.replace(/ /g, "\\s+")).join("|");

export type ChapterSpan = { book: string; from: number; to: number };

const label = (book: string) =>
  book === "Psalms" ? "Psalm" : book === "Song of Solomon" ? "Song of Songs" : book;
export const chapterLabel = (book: string, chapter: number): string =>
  CHAPTERS[book] === 1 ? label(book) : `${label(book)} ${chapter}`;

function bookOf(raw: string): string {
  return canonical.get(raw.toLowerCase().replace(/\s+/g, " ")) ?? raw;
}

/**
 * Chapters covered by a reference such as "Song of Songs 4:12-5:1",
 * "Habakkuk 1:1-4, 3" or "Philemon". `error` is set when it can't be a real passage.
 */
export function parseReference(ref: string): { spans: ChapterSpan[]; error?: string } {
  const spans: ChapterSpan[] = [];
  let book = "";
  const text = ref.replace(/[–—]/g, "-").trim();
  if (!text) return { spans };

  for (const piece of text.split(/\s*[;,]\s*/).filter(Boolean)) {
    const m = new RegExp(`^(${BOOK})\\b\\s*(.*)$`, "i").exec(piece);
    const startsBook = Boolean(m);
    if (m) book = bookOf(m[1]);
    if (!book) return { spans, error: `"${ref}" doesn't start with a book of the Bible.` };
    const rest = (m ? m[2] : piece).trim();
    const total = CHAPTERS[book];

    if (!rest) {
      spans.push({ book, from: 1, to: total });
      continue;
    }
    const n = /^(\d+)(?::(\d+)[a-z]?)?(?:\s*-\s*(\d+)(?::(\d+))?[a-z]?)?$/i.exec(rest);
    if (!n) return { spans, error: `"${piece}" isn't a passage the site can look up.` };
    let from = Number(n[1]);
    // "2 John 5-8" and "Jude 3" are verses, because the book has one chapter.
    if (total === 1 && !n[2]) from = 1;
    // "John 3:16, 18": a bare number after a verse is another verse of that chapter.
    const prev = spans[spans.length - 1];
    if (!startsBook && !n[2] && prev && from > total) {
      from = prev.to;
    }
    let to = from;
    if (n[3]) {
      if (n[4]) to = Number(n[3]); // 4:12-5:1
      else if (!n[2] && total > 1) to = Number(n[3]); // chapters 4-5
      if (n[2] && !n[4] && Number(n[3]) < Number(n[2])) {
        return { spans, error: `"${piece}" ends before it begins.` };
      }
    }
    if (from < 1 || to > total || from > total || to < from) {
      return {
        spans,
        error: `${label(book)} has ${total} chapter${total === 1 ? "" : "s"}, so "${piece}" can't be right.`,
      };
    }
    spans.push({ book, from, to });
  }
  return { spans };
}

/** Every "Book chapter[:verse]" mentioned in prose. */
export function citedChapters(text: string): ChapterSpan[] {
  const out: ChapterSpan[] = [];
  const re = new RegExp(
    `\\b(${BOOK})\\s+(\\d+)(?::\\d+[a-z]?(?:\\s*[-–]\\s*(?:(\\d+):)?\\d+[a-z]?)?)?`,
    "gi",
  );
  for (const m of text.matchAll(re)) {
    const book = bookOf(m[1]);
    const total = CHAPTERS[book];
    const from = total === 1 ? 1 : Number(m[2]);
    if (from < 1 || from > total) continue;
    out.push({ book, from, to: m[3] ? Math.min(Number(m[3]), total) : from });
  }
  return out;
}

export const overlaps = (a: ChapterSpan, b: ChapterSpan): boolean =>
  a.book === b.book && a.from <= b.to && b.from <= a.to;
