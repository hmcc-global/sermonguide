import { describe, expect, it, vi } from "vitest";
import { citedChapters, parseReference } from "@/lib/bible";
import { checkGuide, likelyMeant, similarity } from "@/lib/checks";
import { parseEsv, waitSeconds } from "@/lib/esv.mjs";
import { isRetryable, keepVerifiable, withRetry } from "@/lib/gemini";
import { addAlias, buildGuideYaml, makeSlug, mergeGuideYaml, parseGuideForForm } from "@/lib/guide";
import { bySeries, passageState, toGuide, versesHtml } from "@/lib/guides";
import { fillDetails } from "@/lib/details";
import { sermonDate, shouldAutoDraft } from "@/lib/inbox";
import { draftToMarkdown, parseGuideMarkdown } from "@/lib/markdown";
import { externalPrompt, guidePrompt } from "@/lib/prompt";
import {
  contentToDraft,
  draftToContent,
  emptyDraft,
  emptyMeta,
  metaToGuide,
  PREACHER_TOKEN,
  renameInDraft,
  shortName,
  type Draft,
  type Meta,
} from "@/lib/studio";
import { suggest } from "@/lib/suggest";
import { clock, containsExcerpt, findTime, parseCues } from "@/lib/transcript";
import { lastSunday, weeklyProblems } from "@/lib/weekly";
import { sampleVtt } from "./fake-services.mjs";

const meta = (over: Partial<Meta> = {}): Meta => ({
  ...emptyMeta(),
  series: "Blessed",
  part: "Part 2",
  date: "2026-01-04",
  preacher: "Pastor Pete Dahlem",
  scripture: "Isaiah 54:1-3",
  reviewed_by: "Sam",
  ...over,
});
const draft = (over: Partial<Draft> = {}): Draft => ({
  ...emptyDraft(),
  recap: ["In Isaiah 54:1-3 the tent is made larger."],
  one_thing: "Make room.",
  questions: {
    Connecting: ["What is the biggest tent you have slept in?"],
    Considering: ["What is stretched in Isaiah 54:2?"],
    Confessing: ["Where are you holding back?"],
    Committing: ["Who could you invite this week?"],
  },
  next_steps: ["Invite one person."],
  ...over,
});
const messages = (m: Meta, d: Draft, ctx = {}) => checkGuide(m, d, ctx).map((i) => i.message).join("\n");

describe("passages", () => {
  it.each([
    ["Luke 2:1-20", "Luke", 2, 2],
    ["Song of Songs 4:12-5:1", "Song of Solomon", 4, 5],
    ["1 John 1:5-10", "1 John", 1, 1],
    ["Titus 2", "Titus", 2, 2],
    ["Jude 3", "Jude", 1, 1],
    ["Philippians 3:4b-7", "Philippians", 3, 3],
  ])("reads %s", (ref, book, from, to) => {
    const r = parseReference(ref);
    expect(r.error).toBeUndefined();
    expect(r.spans[0]).toEqual({ book, from, to });
  });
  it("reads several passages", () => {
    expect(parseReference("Habakkuk 1:1-4;Habakkuk 3").spans.map((s) => s.from)).toEqual([1, 3]);
    expect(parseReference("Habakkuk 1:1-4, 3").spans).toHaveLength(2);
  });
  it.each(["Isaiah 67:1", "Hezekiah 3", "Luke 2:20-1", "Titus 9"])("rejects %s", (ref) => {
    expect(parseReference(ref).error).toBeTruthy();
  });
  it("finds chapters mentioned in prose without mistaking 1 John for John", () => {
    expect(citedChapters("As 1 John 4:13 says")).toEqual([{ book: "1 John", from: 4, to: 4 }]);
  });
});

describe("checks before publishing", () => {
  it("passes a good guide", () => expect(checkGuide(meta(), draft())).toEqual([]));
  it("catches the wrong chapter, as happened with Deep and Wide", () => {
    expect(messages(meta({ scripture: "Isaiah 53:1-3" }), draft())).toMatch(/Isaiah 53, but the guide talks about Isaiah 54/);
  });
  it("doesn't mind a one-chapter book mentioned without a chapter", () => {
    const d = draft({ recap: ["In 3 John, Gaius is generous, like Philippians 2:3."], questions: { ...draft().questions, Considering: [] } });
    expect(messages(meta({ scripture: "3 John" }), d)).not.toMatch(/Check which/);
  });
  it("blocks blanks, wherever they are", () => {
    const blocked = (m: Meta, d: Draft) => checkGuide(m, d).some((i) => i.level === "block");
    expect(blocked(meta({ part: "Part [N]" }), draft())).toBe(true);
    expect(blocked(meta(), draft({ recap: [`${PREACHER_TOKEN} spoke.`] }))).toBe(true);
    expect(blocked(meta({ preacher: "" }), draft())).toBe(true);
    expect(blocked(meta({ reviewed_by: "" }), draft())).toBe(true);
  });
  it("offers the right spelling, as with Higher Callling", () => {
    expect(likelyMeant("Higher Callling", ["Higher Calling"])).toBe("Higher Calling");
    expect(likelyMeant("Risen", ["Blessed"])).toBeNull();
    const issue = checkGuide(meta({ series: "BLESSED" }), draft(), { knownSeries: ["Blessed"] })[0];
    expect(issue.fix).toEqual({ field: "series", value: "Blessed" });
  });
  it("notices a question asked recently", () => {
    const ctx = { recentQuestions: [{ text: "Who is someone you could invite this week?", from: "Risen" }] };
    expect(messages(meta(), draft({ questions: { ...draft().questions, Committing: ["Who is someone you could invite?"] } }), ctx)).toMatch(/Risen/);
    expect(similarity("What is in the tent?", "How do you pray?")).toBe(0);
  });
  it("lets a sensitive sermon go out without questions", () => {
    const none = draft({ questions: emptyDraft().questions });
    expect(messages(meta(), none)).toMatch(/No questions/);
    expect(messages(meta({ sensitive: true }), none)).toBe("");
  });
});

describe("the preacher's name", () => {
  it.each([
    ["Pastor Pete Dahlem", "Pastor Pete"],
    ["Dr. Ron White", "Dr. White"],
    ["Josh Cheng", "Josh"],
    ["", ""],
  ])("%s is called %s", (full, short) => expect(shortName(full)).toBe(short));
  it("replaces the placeholder, then the name, without touching other words", () => {
    const d = draft({ recap: [`${PREACHER_TOKEN} read Joshua. [Preacher]'s story.`] });
    const one = renameInDraft(d, PREACHER_TOKEN, "Josh");
    expect(one.count).toBe(2);
    const two = renameInDraft(one.draft, "Josh", "Pastor Pete");
    expect(two.draft.recap[0]).toBe("Pastor Pete read Joshua. Pastor Pete's story.");
  });
});

describe("guide files", () => {
  const original = buildGuideYaml(
    metaToGuide(meta({ scripture: "Habakkuk 1:1-4, 3" })),
    draftToContent(draft()),
  ).replace("scripture_ref: Habakkuk 1:1-4, 3", "scripture_ref: Habakkuk 1:1-4;Habakkuk 3\norder: 7");
  it("round-trips through the form", () => {
    const form = parseGuideForForm(original);
    expect(form.meta.series).toBe("Blessed");
    expect(contentToDraft(form.content)).toEqual(draft());
  });
  it("keeps a hand-set lookup reference when something else is edited", () => {
    const form = parseGuideForForm(original);
    const out = mergeGuideYaml(original, metaToGuide({ ...meta(), ...form.meta, preacher: "Danny Bang" }), form.content);
    expect(out).toContain("scripture_ref: Habakkuk 1:1-4;Habakkuk 3");
    expect(out).toContain("order: 7");
    expect(out).toContain("Danny Bang");
  });
  it("updates both when the passage itself is edited", () => {
    const form = parseGuideForForm(original);
    const out = mergeGuideYaml(original, metaToGuide({ ...meta(), ...form.meta, scripture: "Habakkuk 2" }), form.content);
    expect(out).toContain("scripture_ref: Habakkuk 2");
  });
  it("remembers old addresses", () => {
    const moved = addAlias(addAlias(original, "a", "b"), "b", "c");
    expect(toGuide("c", moved).slug).toBe("c");
    expect(moved).toMatch(/aliases:\n\s+- a\n\s+- b/);
    expect(addAlias(moved, "c", "a")).not.toMatch(/- a\n/);
  });
  it("keeps the address rule that existing links depend on", () => {
    expect(makeSlug("Generous God", "Part 3: God's Joy and Peace")).toBe("generous-god-part-3-god-s-joy-and-peace");
  });
});

describe("the site", () => {
  const g = toGuide("x", "series: Blessed\nscripture_title: Luke 2\ndate: 2026-01-04\n");
  it("knows when a passage is missing", () => {
    expect(passageState(g)).toBe("missing");
    expect(passageState({ ...g, scripture_title: undefined })).toBe("none");
  });
  it("escapes text around verse numbers", () => {
    expect(versesHtml("^1 a <b>")).toBe('<sup class="verse">1</sup> a &lt;b&gt;');
  });
  it("groups by series in order", () => {
    expect(bySeries([{ series: "B" }, { series: "A" }, { series: "B" }]).map((x) => x.guides.length)).toEqual([2, 1]);
  });
  it("only links to secure video addresses", () => {
    expect(toGuide("x", "series: A\nvideo_url: 'javascript:alert(1)'\n").video_url).toBeUndefined();
  });
});

describe("suggestions", () => {
  const guides = [
    { slug: "a", series: "Risen", part: "Part 1", date: "2026-03-01", preacher: "Sam" },
    { slug: "b", series: "Risen", part: "Part 2: Hope", date: "2026-03-08", preacher: "Pete" },
    { slug: "c", series: "Sunday Celebration", date: "2026-03-15", preacher: "Sam" },
  ];
  it("offers the next part, looking past a one-off Sunday", () => {
    expect(suggest(guides, "2026-03-22").next).toMatchObject({ series: "Risen", part: "Part 3" });
  });
  it("offers nothing once the series is long over", () => expect(suggest(guides, "2026-06-01").next).toBeNull());
  it("lists preachers by most recent", () => expect(suggest(guides, "").preachers).toEqual(["Sam", "Pete"]));
});

describe("filling in the details", () => {
  const guides = [
    { slug: "a", series: "Salt & Light", part: "Part 3", date: "2026-03-01", preacher: "Pastor Josh Yang" },
    { slug: "b", series: "Risen", part: "Part 1", date: "2026-03-08", preacher: "Dr. Ron White" },
  ];
  const text = "Hi, my name is Josh, one of the pastors here. Thank you Dr. White for last week. We are in our series called risen today. Today we start a new series called Brave Hearts.";
  const fill = (heard: object) => fillDetails(heard, guides, "2026-03-15", text);
  const josh = { preacher: "Pastor Josh Yang", preacher_quote: "my name is Josh, one of the pastors here" };

  it("names a preacher who says their own name", () => {
    const f = fill(josh);
    expect(f.preacher).toBe("Pastor Josh Yang");
    expect(f.notes.preacher).toContain("my name is Josh");
  });
  it("leaves the preacher blank when it can't be sure", () => {
    expect(fill({ preacher: "Dr. Ron White", preacher_quote: "Thank you Dr. White for last week" }).preacher).toBeUndefined();
    expect(fill({ ...josh, preacher: "Dr. Ron White" }).preacher).toBeUndefined(); // a different name
    expect(fill({ ...josh, preacher: "Josh Yong" }).preacher).toBeUndefined(); // nobody we know
    expect(fill({ ...josh, preacher_quote: "hello, my name is Josh Yang everyone" }).preacher).toBeUndefined(); // never said
  });
  it("counts on from the last part when the series is named", () => {
    const f = fill({ series: "risen", series_quote: "We are in our series called risen today" });
    expect(f).toMatchObject({ series: "Risen", part: "Part 2" });
    expect(f.notes.series).toMatch(/from the sermon/);
  });
  it("starts a new series at Part 1", () => {
    const quote = "Today we start a new series called Brave Hearts";
    expect(fill({ series: "Brave Hearts", series_quote: quote, starts_series: true })).toMatchObject({ series: "Brave Hearts", part: "Part 1" });
    expect(fill({ series: "Brave Hearts", series_quote: quote }).part).toBeUndefined();
  });
  it("says so when the series is only a guess", () => {
    const f = fill({ series: "Made Up", series_quote: "our series called Made Up is great" });
    expect(f).toMatchObject({ series: "Risen", part: "Part 2" });
    expect(f.notes.series).toMatch(/guess/);
    expect(fillDetails(undefined, guides, "2026-08-02", text)).toEqual({ notes: {} });
  });
});

describe("transcripts", () => {
  const cues = parseCues(sampleVtt());
  it("finds when something was said, even across captions", () => {
    expect(findTime(cues, "the storm is louder than the promise")).toBe(400);
    expect(findTime(cues, "than the promise this week. One writer said")).toBe(400);
    expect(findTime(cues, "nobody ever said this sentence")).toBeNull();
    expect(clock(3725)).toBe("1:02:05");
  });
  it("matches excerpts whatever the punctuation", () => {
    expect(containsExcerpt("He said, “Don't be afraid.”", "he said don't be afraid")).toBe(true);
  });
});

describe("AI answers", () => {
  const guide = { recap: ["Every believer faces a loud storm."], one_thing: "", discussion_questions: {}, next_steps: [] };
  const good = { kind: "overstated", excerpt: "every believer faces", note: "Check.", evidence: "maybe some of you feel" };
  it("drops flags it can't verify", () => {
    const text = "Well, maybe some of you feel that.";
    expect(keepVerifiable([good], text, guide)).toHaveLength(1);
    expect(keepVerifiable([{ ...good, excerpt: "words not in the guide" }], text, guide)).toHaveLength(0);
    expect(keepVerifiable([{ ...good, evidence: "never said this at all" }], text, guide)[0].evidence).toBe("");
    expect(keepVerifiable([null, "x", { kind: "rude" }], text, guide)).toHaveLength(0);
  });
  it("retries what might recover and nothing else", async () => {
    expect(isRetryable({ status: 503 })).toBe(true);
    expect(isRetryable({ status: 429 })).toBe(true);
    expect(isRetryable({ status: 400 })).toBe(false);
    const flaky = vi.fn().mockRejectedValueOnce({ status: 503 }).mockResolvedValue("ok");
    await expect(withRetry(flaky, [1, 1])).resolves.toBe("ok");
    const broken = vi.fn().mockRejectedValue({ status: 400 });
    await expect(withRetry(broken, [1, 1])).rejects.toEqual({ status: 400 });
    expect(broken).toHaveBeenCalledTimes(1);
  });
  it("asks for the placeholder, the privacy rules and no repeats", () => {
    const p = guidePrompt({ recentQuestions: ["Who is your neighbour?"] });
    expect(p).toContain(PREACHER_TOKEN);
    expect(p).toContain("Who is your neighbour?");
    expect(p).toContain("PRIVACY");
    expect(guidePrompt({ sensitive: true })).toContain("SENSITIVE SUBJECT");
    expect(externalPrompt("hello")).toContain("## Next Steps");
  });
});

describe("Markdown", () => {
  it("round-trips", () => {
    const { draft: back, meta: m, ignored } = parseGuideMarkdown(draftToMarkdown(meta(), draft()));
    expect(back).toEqual(draft());
    expect(m).toMatchObject({ series: "Blessed", part: "Part 2", scripture: "Isaiah 54:1-3" });
    expect(ignored).toEqual([]);
  });
  it("reports what it can't place", () => {
    const r = parseGuideMarkdown("Sure! Here's your guide.\n\n## Recap\nOne.\n\n## Prayer\nAmen.");
    expect(r.draft.recap).toEqual(["One."]);
    expect(r.ignored).toEqual(["Sure! Here's your guide.", "Prayer", "Amen."]);
  });
});

describe("Scripture service", () => {
  it("turns verse numbers into markers", () => expect(parseEsv("[1] In the\nbeginning\n\n[2] The earth")).toEqual(["^1 In the beginning", "^2 The earth"]));
  it("waits as long as it's told", () => {
    expect(waitSeconds("20")).toBe(21);
    expect(waitSeconds(null, "Expected available in 42 seconds.")).toBe(43);
    expect(waitSeconds(null, "")).toBe(15);
  });
});

describe("automation", () => {
  it("only drafts full Sunday sermons by itself", () => {
    const noon = new Date("2026-12-27T17:08:00Z");
    expect(shouldAutoDraft({ title: "", date: "2026-12-27", words: 6000 }, noon)).toBe(true);
    expect(shouldAutoDraft({ title: "", date: "2026-12-23", words: 6000 }, noon)).toBe(false);
    expect(shouldAutoDraft({ title: "", date: "2026-12-27", words: 400 }, noon)).toBe(false);
  });
  it("only does it on Sundays, by the clock in Ann Arbor", () => {
    const sunday = { title: "", date: "2026-12-27", words: 6000 };
    expect(shouldAutoDraft(sunday, new Date("2026-12-27T04:00:00Z"))).toBe(false); // Saturday 11 pm
    expect(shouldAutoDraft(sunday, new Date("2026-12-28T04:59:00Z"))).toBe(true); // Sunday 11:59 pm
    expect(shouldAutoDraft(sunday, new Date("2026-12-28T05:01:00Z"))).toBe(false); // Monday
  });
  it("corrects the date of a sermon sent on Sunday evening", () => {
    const evening = new Date("2026-12-28T01:00:00Z");
    expect(sermonDate("2026-12-28", evening)).toBe("2026-12-27");
    expect(sermonDate("2026-12-20", evening)).toBe("2026-12-20");
    expect(sermonDate("2026-12-28", new Date("2026-12-28T15:00:00Z"))).toBe("2026-12-28");
  });
  it("speaks up on Monday only when something's wrong", () => {
    const sunday = lastSunday(new Date("2026-12-28T14:00:00Z"));
    expect(sunday).toBe("2026-12-27");
    const done = { slug: "a", series: "A", date: sunday };
    expect(weeklyProblems({ sunday, guides: [done], waiting: [], latestPassage: "shown" })).toEqual([]);
    expect(weeklyProblems({ sunday, guides: [], waiting: [], latestPassage: "unknown" })[0]).toMatch(/no transcript/);
    expect(weeklyProblems({ sunday, guides: [], waiting: [{ title: "s", date: sunday }], latestPassage: "missing" })).toHaveLength(2);
  });
});
