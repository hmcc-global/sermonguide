import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { toGuide } from "@/lib/guides";
import { clean, downloadName, handoutOf, madeBy, numberedQuestions, verseRuns } from "@/lib/handout";
import { guideDocx } from "@/lib/handout-docx";
import { guidePdf, pageCount, pdfAtSize } from "@/lib/handout-pdf";

const dir = path.join(process.cwd(), "..", "content");
const files = fs.readdirSync(dir).filter((f) => /^[^_.].*\.ya?ml$/.test(f));
const load = (file: string) =>
  toGuide(file.replace(/\.ya?ml$/, ""), fs.readFileSync(path.join(dir, file), "utf-8"));

const sample = (extra = "") =>
  toGuide(
    "sample",
    `series: Blessed\npart: "Part 1: Who’s “Blessed”?"\ndate: "2026-12-06"\nrecap: ["One.", "Two."]\n${extra}`,
  );
const QUESTIONS = `discussion_questions:\n  Connecting: ["A?", "B?"]\n  Considering: []\n  Committing: ["C?"]\n`;

// The site leaves a file out rather than fail to publish, so this is what would notice.
describe.each(files)("%s", (file) => {
  it("can be downloaded", async () => {
    const guide = load(file);
    const [pdf, docx] = await Promise.all([guidePdf(guide), guideDocx(guide)]);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pageCount(pdf)).toBeGreaterThan(0);
    expect(pageCount(pdf)).toBeLessThanOrEqual(4);
    expect(docx.subarray(0, 2).toString()).toBe("PK");
  }, 20_000);
});

describe("what goes in a file", () => {
  it("numbers questions straight through and skips empty groups", () => {
    expect(numberedQuestions(sample(QUESTIONS)).map((q) => [q.category, q.start])).toEqual([
      ["Connecting", 1],
      ["Committing", 3],
    ]);
  });
  it("always says a person reviewed it", () => {
    expect(madeBy(sample())).toBe("Reviewed by a human.");
    expect(madeBy(sample("ai_drafted: true"))).toBe(
      "Drafted with AI from the sermon and reviewed by a human.",
    );
    expect(madeBy(sample("ai_drafted: true\nreviewed_by: Sam"))).toBe(
      "Drafted with AI from the sermon and reviewed by Sam.",
    );
  });
  it("has a name every computer accepts", () => {
    expect(downloadName(sample(), "pdf")).toBe("Blessed, Part 1 - Who's Blessed.pdf");
  });
  it("drops invisible characters and finds the verse numbers", () => {
    expect(clean("\u202dGod\u200b is\n good\u202c ")).toBe("God is good");
    expect(verseRuns("^3 Blessed be ^4 even as")).toEqual([
      { verse: true, text: "3" },
      { verse: false, text: " Blessed be " },
      { verse: true, text: "4" },
      { verse: false, text: " even as" },
    ]);
  });
  it("links to a passage it doesn't have", () => {
    expect(handoutOf(sample("scripture_ref: John 9")).passage).toBe("missing");
    expect(handoutOf(sample()).passage).toBe("none");
  });
});

describe("pages", () => {
  it("puts the questions on their own page, and needs only one without them", async () => {
    expect(pageCount(await guidePdf(sample(QUESTIONS)))).toBe(2);
    expect(pageCount(await guidePdf(sample("sensitive: true")))).toBe(1);
  });
  // These lengths end right at the foot of page 1, where the library used to push the whole
  // passage to page 2 and leave page 1 nearly blank.
  it.each([
    [10, 732],
    [9.5, 818],
    [9, 912],
  ])("fills the first page at %spt", async (size, words) => {
    const line =
      "the people of the land came to him and he spoke with them there about what they had seen".split(" ");
    const guide = load("bible-shorts-part-16.yaml");
    guide.scripture_passage = [
      `^1 ${Array.from({ length: words }, (_, i) => line[i % line.length]).join(" ")}`,
    ];
    expect(pageCount(await pdfAtSize(guide, size))).toBe(3);
  });
});
