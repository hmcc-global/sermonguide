import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createFake, envFor, sampleVtt } from "./fake-services.mjs";

// The real route handlers, talking to stand-ins for GitHub, Gemini and the ESV.
const later: (() => Promise<unknown>)[] = [];
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (fn: () => Promise<unknown>) => later.push(fn),
}));

const fake = createFake();
const LEADER = { "x-app-passcode": "demo-leader" };
const ADMIN = { "x-admin-passcode": "demo-admin" };

beforeAll(async () => {
  Object.assign(process.env, envFor(await fake.listen()));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterAll(() => fake.close());
afterEach(() => void vi.useRealTimers());
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-27T17:08:00Z") }); // Sunday, just after church
  later.length = 0;
  fake.state.prompts.length = 0;
  fake.state.gemini = null;
  fake.state.githubDown = false;
  process.env.GITHUB_PRIVATE_REPO = "private";
  fake.seed("guides", {
    "content/sunday-celebration.yaml":
      "series: Sunday Celebration\ndate: '2026-11-22'\npreacher: Danny Bang\naliases:\n  - old-link\nrecap:\n  - Hello.\n",
    "content/risen-part-1.yaml": "series: Risen\npart: Part 1\ndate: '2026-04-05'\nrecap:\n  - He is risen.\n",
  });
  fake.seed("private", { "transcripts/risen-part-1.md": "words" });
});

const req = (path: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) =>
  new NextRequest(`http://localhost${path}`, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: init.headers,
    body: init.body ? JSON.stringify(init.body) : undefined,
  });

const guide = (over = {}) => ({
  meta: {
    series: "Sunday Celebration",
    date: "2026-12-27",
    preacher: "Pastor Sam Beck",
    scripture: "Mark 4:35-41",
    reviewed_by: "Bo",
    ...over,
  },
  draft: {
    recap: ["A storm in Mark 4:35."],
    one_thing: "He is in the boat.",
    questions: { Connecting: ["Boats?"], Considering: ["What happens in Mark 4:38?"], Confessing: ["Afraid?"], Committing: ["Who?"] },
    next_steps: ["Pray."],
  },
  transcript: "the words",
  ai: { drafted: true, model: "m" },
});

describe("publishing", () => {
  it("asks before touching an existing guide, then keeps both", async () => {
    const { POST } = await import("@/app/api/publish/route");
    const first = await POST(req("/api/publish", { headers: LEADER, body: guide() }));
    expect(first.status).toBe(409);
    expect((await first.json()).conflict).toMatchObject({ slug: "sunday-celebration", preacher: "Danny Bang" });
    expect(fake.files("guides")["content/sunday-celebration.yaml"]).toContain("Danny Bang");

    const second = await POST(req("/api/publish", { headers: LEADER, body: { ...guide(), onConflict: "separate" } }));
    const done = await second.json();
    expect(done.slug).toBe("sunday-celebration-2026-12-27");
    expect(fake.files("guides")["content/sunday-celebration.yaml"]).toContain("Danny Bang");
    const saved = fake.files("guides")["content/sunday-celebration-2026-12-27.yaml"];
    expect(saved).toContain("reviewed_by: Bo");
    expect(saved).toContain("ai_drafted: true");
  });

  it("keeps the transcript out of the public repo and clears the inbox", async () => {
    const { POST } = await import("@/app/api/publish/route");
    const id = "2026-12-27-x";
    fake.seed("private", { [`inbox/${id}.vtt`]: "v", [`inbox/${id}.json`]: "{}" });
    const res = await POST(req("/api/publish", { headers: LEADER, body: { ...guide({ series: "New" }), inboxId: id } }));
    expect(res.status).toBe(200);
    expect(Object.keys(fake.files("guides")).filter((f) => f.startsWith("transcripts/"))).toEqual([]);
    expect(Object.keys(fake.files("private"))).toEqual(["transcripts/new.md"]);
  });

  it("keeps old links when replacing, and the address when fixing", async () => {
    const { POST } = await import("@/app/api/publish/route");
    await POST(req("/api/publish", { headers: LEADER, body: { ...guide(), onConflict: "replace" } }));
    expect(fake.files("guides")["content/sunday-celebration.yaml"]).toMatch(/Sam Beck[\s\S]*- old-link/);
    const fix = await POST(
      req("/api/publish", { headers: LEADER, body: { ...guide({ series: "Renamed" }), updateSlug: "sunday-celebration" } }),
    );
    expect((await fix.json()).slug).toBe("sunday-celebration");
  });

  it("refuses blanks, wrong passcodes and unreadable input", async () => {
    const { POST } = await import("@/app/api/publish/route");
    expect((await POST(req("/api/publish", { headers: LEADER, body: guide({ preacher: "" }) }))).status).toBe(400);
    expect((await POST(req("/api/publish", { headers: { "x-app-passcode": "no" }, body: guide() }))).status).toBe(401);
    expect((await POST(req("/api/publish", { headers: LEADER, body: { meta: {} } }))).status).toBe(400);
  });

  it("says when the site has caught up", async () => {
    const publish = await import("@/app/api/publish/route");
    const status = await import("@/app/api/status/route");
    const done = await (await publish.POST(req("/api/publish", { headers: LEADER, body: guide({ series: "New" }) }))).json();
    const ask = (version: string) =>
      status.GET(req(`/api/status?slug=${done.slug}&commit=${done.commit}&version=${version}`, { headers: LEADER }));
    expect(await (await ask(done.version)).json()).toEqual({ state: "live", passage: "shown" });
    expect(await (await ask("0".repeat(16))).json()).toEqual({ state: "building" });
  });
});

describe("deliveries", () => {
  const delivery = { vtt: sampleVtt(), title: "Sunday", date: "2026-12-27", words: 5000, sourceJobId: "abc12345" };

  it("accepts the delivery key here and nowhere else", async () => {
    const inbox = await import("@/app/api/inbox/route");
    const key = { "x-app-passcode": "demo-inbox" };
    expect((await inbox.POST(req("/api/inbox", { headers: key, body: delivery }))).status).toBe(200);
    expect((await inbox.GET(req("/api/inbox", { headers: key }))).status).toBe(401);
    const { POST } = await import("@/app/api/publish/route");
    expect((await POST(req("/api/publish", { headers: key, body: guide() }))).status).toBe(401);
  });

  it("still accepts the leaders' passcode, so today's setup keeps working", async () => {
    const { POST } = await import("@/app/api/inbox/route");
    expect((await POST(req("/api/inbox", { headers: LEADER, body: delivery }))).status).toBe(200);
  });

  it("writes a checked draft into the private store", async () => {
    const { POST, GET } = await import("@/app/api/inbox/route");
    const { id } = await (await POST(req("/api/inbox", { headers: LEADER, body: delivery }))).json();
    expect((await (await GET(req("/api/inbox", { headers: LEADER }))).json()).items[0].draft).toBe("drafting");
    expect(later).toHaveLength(1);
    await later[0]();
    const row = (await (await GET(req("/api/inbox", { headers: LEADER }))).json()).items[0];
    expect(row.draft).toBe("ready");
    const draft = JSON.parse(fake.files("private")[`inbox/${id}.draft.json`]);
    expect(draft.guide.scripture).toBe("Mark 4:35-41");
    expect(draft.flags).toHaveLength(1); // the one it could verify
    expect(Object.keys(fake.files("guides")).some((f) => f.includes("inbox"))).toBe(false);
  });

  it("fills in who preached and the series", async () => {
    fake.seed("guides", {
      "content/brave-1.yaml": "series: Brave\npart: Part 1\ndate: '2026-12-20'\npreacher: Pastor Sam Beck\n",
    });
    const { POST } = await import("@/app/api/inbox/route");
    const { id } = await (await POST(req("/api/inbox", { headers: LEADER, body: delivery }))).json();
    await later[0]();
    expect(fake.state.prompts[0]).toContain("Pastor Sam Beck");
    const { details } = JSON.parse(fake.files("private")[`inbox/${id}.draft.json`]);
    expect(details).toMatchObject({ preacher: "Pastor Sam Beck", series: "Brave", part: "Part 2" });
  });

  it("waits for a leader on any other day", async () => {
    vi.setSystemTime(new Date("2026-12-28T17:08:00Z"));
    const { POST } = await import("@/app/api/inbox/route");
    const { id } = await (await POST(req("/api/inbox", { headers: LEADER, body: delivery }))).json();
    expect(later).toHaveLength(0);
    expect(JSON.parse(fake.files("private")[`inbox/${id}.json`]).draft).toBeUndefined();
  });

  it("records a failed draft, and drops the old draft when a sermon is re-sent", async () => {
    const { POST } = await import("@/app/api/inbox/route");
    fake.state.gemini = () => ({ status: 400 });
    const { id } = await (await POST(req("/api/inbox", { headers: LEADER, body: delivery }))).json();
    await later[0]();
    expect(JSON.parse(fake.files("private")[`inbox/${id}.json`]).draft).toBe("failed");
    fake.state.gemini = null;
    await POST(req("/api/inbox", { headers: LEADER, body: delivery }));
    await later[1]();
    expect(fake.files("private")[`inbox/${id}.draft.json`]).toBeTruthy();
    await POST(req("/api/inbox", { headers: LEADER, body: delivery }));
    expect(fake.files("private")[`inbox/${id}.draft.json`]).toBeUndefined();
  });

  it("never drafts by itself without a private store", async () => {
    delete process.env.GITHUB_PRIVATE_REPO;
    const { POST } = await import("@/app/api/inbox/route");
    expect((await POST(req("/api/inbox", { headers: LEADER, body: delivery }))).status).toBe(200);
    expect(later).toHaveLength(0);
  });

  it("tells an empty inbox apart from a broken one", async () => {
    const { GET } = await import("@/app/api/inbox/route");
    expect((await (await GET(req("/api/inbox", { headers: LEADER }))).json()).items).toEqual([]);
    fake.state.githubDown = true;
    const down = await GET(req("/api/inbox", { headers: LEADER }));
    expect(down.status).toBe(502);
    expect((await down.json()).error).toMatch(/Can't reach/);
    fake.state.githubDown = false;
    process.env.GITHUB_PRIVATE_REPO = "not-allowed";
    expect((await GET(req("/api/inbox", { headers: LEADER }))).status).toBe(502);
  });
});

describe("drafting", () => {
  it("passes recent questions on, but never Scripture text", async () => {
    fake.seed("guides", {
      "content/a.yaml":
        "series: A\ndate: '2026-12-20'\nscripture_passage:\n  - ESV WORDS\ndiscussion_questions:\n  Connecting:\n    - Asked last week?\n",
    });
    const { POST } = await import("@/app/api/generate/route");
    const res = await POST(req("/api/generate", { headers: LEADER, body: { transcript: "hello there" } }));
    expect(res.status).toBe(200);
    expect((await res.json()).guide.recap).toHaveLength(4);
    expect(fake.state.prompts[0]).toContain("Asked last week?");
    expect(fake.state.prompts[0]).not.toContain("ESV WORDS");
  });

  it("explains an AI failure in plain words", async () => {
    fake.state.gemini = () => ({ status: 403 });
    const { POST } = await import("@/app/api/generate/route");
    const res = await POST(req("/api/generate", { headers: LEADER, body: { transcript: "hello there" } }));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/Gemini key and model/);
  });
});

describe("managing", () => {
  const edit = { slug: "risen-part-1", ...guide({ series: "Risen", part: "Part 1: Hope", date: "2026-04-05" }) };

  it("keeps the address unless asked, then leaves a forwarding one", async () => {
    const { POST } = await import("@/app/api/admin/save/route");
    expect((await (await POST(req("/s", { headers: ADMIN, body: edit }))).json()).slug).toBe("risen-part-1");
    const moved = await (await POST(req("/s", { headers: ADMIN, body: { ...edit, changeAddress: true } }))).json();
    expect(moved.slug).toBe("risen-part-1-hope");
    expect(fake.files("guides")["content/risen-part-1-hope.yaml"]).toMatch(/aliases:\n\s+- risen-part-1\n/);
    expect(fake.files("guides")["content/risen-part-1.yaml"]).toBeUndefined();
    expect(Object.keys(fake.files("private"))).toEqual(["transcripts/risen-part-1-hope.md"]);
  });

  it("never writes over another guide", async () => {
    const { POST } = await import("@/app/api/admin/save/route");
    const body = { slug: "risen-part-1", ...guide(), changeAddress: true };
    expect((await POST(req("/s", { headers: ADMIN, body }))).status).toBe(409);
    expect(fake.files("guides")["content/sunday-celebration.yaml"]).toContain("Danny Bang");
  });

  it("deletes a guide and its transcript, for admins only", async () => {
    const { POST } = await import("@/app/api/admin/delete/route");
    expect((await POST(req("/d", { headers: LEADER, body: { slug: "risen-part-1" } }))).status).toBe(401);
    expect((await POST(req("/d", { headers: ADMIN, body: { slug: "risen-part-1" } }))).status).toBe(200);
    expect(Object.keys(fake.files("private"))).toEqual([]);
  });
});

describe("the Monday check", () => {
  it("needs its secret and reports trouble", async () => {
    const { GET } = await import("@/app/api/cron/weekly/route");
    expect((await GET(req("/c"))).status).toBe(401);
    const auth = { authorization: "Bearer demo-cron" };
    expect((await (await GET(req("/c", { headers: auth }))).json()).problems.length).toBeGreaterThan(0);
    fake.state.githubDown = true;
    expect((await (await GET(req("/c", { headers: auth }))).json()).problems[0]).toMatch(/can't reach/);
  });
});

describe("two people at once", () => {
  it("keeps both changes", async () => {
    const { commitChanges, makeOctokit } = await import("@/lib/github");
    const t = makeOctokit();
    await Promise.all(
      ["a", "b", "c"].map((x) => commitChanges(t, x, { upserts: [{ path: `content/${x}.yaml`, content: x }] })),
    );
    expect(Object.keys(fake.files("guides"))).toHaveLength(5);
  });
});
