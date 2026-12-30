// Stand-ins for GitHub, Gemini, the ESV and the live site, all in memory. Used by the
// tests and by `npm run demo`, so nobody has to try things out on the real guides.
import { createHash, createSign, generateKeyPairSync } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const sha = (s) => createHash("sha1").update(s).digest("hex");

export function createFake({ publishDelay = 0 } = {}) {
  const repos = new Map(); // name -> { head, commits: Map(sha -> { files, message }), trees }
  const state = {
    repos,
    prompts: [], // every prompt sent to "Gemini"
    gemini: null, // (prompt) => object | { status } to override the canned answers
    githubDown: false,
    publishedAt: new Map(),
    claims: {}, // extra or changed ID-token claims, to try forgeries
  };
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
  const codes = new Map(); // code -> { person, challenge, redirect, client }

  const seed = (name, files = {}) => {
    const id = sha(`${name}-start`);
    repos.set(name, { head: id, commits: new Map([[id, { files, message: "start" }]]), trees: new Map() });
  };
  const files = (name) => {
    const r = repos.get(name);
    return r.commits.get(r.head).files;
  };

  async function handle(req, url, body) {
    const p = decodeURIComponent(url.pathname);

    // ---- Google sign-in ----
    if (p === "/signin") {
      const q = url.searchParams;
      const links = PEOPLE.map((person, i) => {
        const code = sha(`${i}${q.get("state")}`);
        codes.set(code, { person, challenge: q.get("code_challenge"), redirect: q.get("redirect_uri"), client: q.get("client_id") });
        return `<li><a href="${q.get("redirect_uri")}?state=${q.get("state")}&code=${code}">${person.email}</a> (${person.about})</li>`;
      });
      return [200, `<h1>Pretend Google</h1><ul>${links.join("")}<li><a href="${q.get("redirect_uri")}?state=${q.get("state")}&error=access_denied">Cancel</a></li></ul>`];
    }
    if (p === "/signin/certs") return [200, { demo: keys.publicKey }];
    if (p === "/signin/token") {
      const c = codes.get(body.code);
      codes.delete(body.code); // works once, like the real thing
      const verified = createHash("sha256").update(body.code_verifier ?? "").digest("base64url");
      if (!c || c.challenge !== verified || c.redirect !== body.redirect_uri) return [400, { error: "invalid_grant" }];
      const now = Math.floor(Date.now() / 1000);
      const { about, ...claims } = c.person;
      const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
      const unsigned = `${part({ alg: "RS256", kid: "demo" })}.${part({ iss: "https://accounts.google.com", aud: c.client, sub: sha(c.person.email), iat: now, exp: now + 3600, email_verified: true, ...claims, ...state.claims })}`;
      const id_token = `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(keys.privateKey, "base64url")}`;
      return [200, { access_token: "fake", token_type: "Bearer", expires_in: 3600, id_token }];
    }

    // ---- Gemini ----
    if (p.includes(":generateContent") || p.includes(":streamGenerateContent")) {
      const prompt = body.contents.flatMap((c) => c.parts.map((x) => x.text ?? "")).join("\n");
      state.prompts.push(prompt);
      const answer = state.gemini?.(prompt) ?? cannedAnswer(prompt);
      if (answer.status) return [answer.status, { error: { code: answer.status, message: "fake failure" } }];
      return [200, { candidates: [{ content: { role: "model", parts: [{ text: JSON.stringify(answer) }] }, finishReason: "STOP" }] }];
    }

    // ---- ESV ----
    if (p.startsWith("/v3/passage/text")) {
      const q = url.searchParams.get("q");
      if (/nowhere/i.test(q)) return [200, { passages: [], canonical: "" }];
      return [200, { canonical: q, passages: [`[1] This stands in for the text of ${q}. [2] It is not Scripture.`] }];
    }

    // ---- The live site, which catches up a little after each commit ----
    if (p.startsWith("/site/")) {
      const slug = p.slice(6).replace(/\.html$/, "");
      const raw = files("guides")[`content/${slug}.yaml`];
      const at = state.publishedAt.get(slug) ?? 0;
      if (!raw || Date.now() - at < publishDelay) return [404, "<h1>Not found</h1>"];
      const version = createHash("sha256").update(raw).digest("hex").slice(0, 16);
      return [200, `<meta name="guide-version" content="${version}"/><meta name="guide-passage" content="shown"/>`];
    }

    // ---- GitHub ----
    if (state.githubDown) return [401, { message: "Bad credentials" }];
    if (p === "/graphql") {
      const entries = Object.entries(files(body.variables.repo))
        .filter(([f]) => /^content\/[^/]+$/.test(f))
        .map(([f, text]) => ({ name: f.slice(8), object: { text } }));
      return [200, { data: { repository: { object: { entries } } } }];
    }
    const m = /^\/repos\/[^/]+\/([^/]+)(?:\/(.*))?$/.exec(p);
    const repo = m && repos.get(m[1]);
    if (!repo) return [404, { message: "Not Found" }];
    const rest = m[2] ?? "";
    if (!rest) return [200, { name: m[1] }];
    if (rest.startsWith("contents/")) {
      const f = rest.slice(9);
      const all = files(m[1]);
      if (f in all) {
        return [200, { type: "file", path: f, sha: sha(all[f]), encoding: "base64", content: Buffer.from(all[f]).toString("base64") }];
      }
      const inside = Object.keys(all).filter((x) => x.startsWith(`${f}/`) && !x.slice(f.length + 1).includes("/"));
      if (!inside.length) return [404, { message: "Not Found" }];
      return [200, inside.map((x) => ({ type: "file", name: path.basename(x), path: x, sha: sha(all[x]) }))];
    }
    if (rest.startsWith("git/ref/")) return [200, { object: { sha: repo.head } }];
    if (rest.startsWith("git/commits/")) return [200, { sha: rest.slice(12), tree: { sha: rest.slice(12) } }];
    if (rest === "git/trees") {
      const next = { ...repo.commits.get(body.base_tree).files };
      for (const t of body.tree) {
        if (t.sha === null) {
          if (!(t.path in next)) return [422, { message: "GitRPC::BadObjectState" }];
          delete next[t.path];
        } else next[t.path] = t.content;
      }
      const id = sha(JSON.stringify(next) + repo.commits.size);
      repo.trees.set(id, next);
      return [201, { sha: id }];
    }
    if (rest === "git/commits") {
      const id = sha(body.message + body.tree + body.parents[0]);
      repo.commits.set(id, { files: repo.trees.get(body.tree), message: body.message, parent: body.parents[0] });
      return [201, { sha: id }];
    }
    if (rest.startsWith("git/refs/")) {
      if (repo.commits.get(body.sha).parent !== repo.head) return [422, { message: "Update is not a fast forward" }];
      const before = files(m[1]);
      repo.head = body.sha;
      for (const [f, text] of Object.entries(files(m[1]))) {
        if (before[f] !== text) state.publishedAt.set(f.replace(/^content\/|\.yaml$/g, ""), Date.now());
      }
      return [200, { object: { sha: body.sha } }];
    }
    if (rest.endsWith("/status")) return [200, { state: "pending", statuses: [] }];
    return [404, { message: "Not Found" }];
  }

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString();
    let result;
    try {
      result = await handle(req, new URL(req.url, "http://fake"), parseBody(req, raw));
    } catch (e) {
      result = [500, { message: String(e) }];
    }
    const [status, out] = result;
    const html = typeof out === "string";
    res.writeHead(status, { "Content-Type": html ? "text/html" : "application/json" });
    res.end(html ? out : JSON.stringify(out));
  });

  return {
    ...state,
    state,
    seed,
    files,
    listen: (port = 0) => new Promise((r) => server.listen(port, "127.0.0.1", () => r(server.address().port))),
    close: () => new Promise((r) => server.close(r)),
  };
}

// Who "Google" offers. Only the first two are on the list in googleEnv.
export const PEOPLE = [
  { email: "leader@hmcc.net", name: "Lee Der", hd: "hmcc.net", about: "on the leaders list" },
  { email: "admin@hmcc.net", name: "Ada Min", hd: "hmcc.net", about: "on the admins list" },
  { email: "member@hmcc.net", name: "Mem Ber", hd: "hmcc.net", about: "not on a list" },
  { email: "leader@gmail.com", name: "Lee Der", about: "personal account" },
  { email: "leader@elsewhere.org", name: "Lee Der", hd: "elsewhere.org", about: "another organization" },
];
export function googleEnv(port) {
  return {
    GOOGLE_CLIENT_ID: "demo-client",
    GOOGLE_CLIENT_SECRET: "demo-secret",
    GOOGLE_SIGNIN_BASE_URL: `http://127.0.0.1:${port}`,
    STUDIO_LEADERS: "leader@hmcc.net, leader@elsewhere.org, leader@gmail.com",
    STUDIO_ADMINS: "admin@hmcc.net",
  };
}

const parseBody = (req, raw) => {
  if (!raw) return {};
  const form = (req.headers["content-type"] ?? "").includes("urlencoded");
  return form ? Object.fromEntries(new URLSearchParams(raw)) : JSON.parse(raw);
};

export function envFor(port) {
  const base = `http://127.0.0.1:${port}`;
  return {
    GITHUB_API_URL: base,
    GITHUB_TOKEN: "fake",
    GITHUB_OWNER: "demo",
    GITHUB_REPO: "guides",
    GITHUB_BRANCH: "main",
    GITHUB_PRIVATE_REPO: "private",
    GOOGLE_GEMINI_BASE_URL: base,
    GEMINI_API_KEY: "fake",
    ESV_API_URL: base,
    ESV_API_KEY: "fake",
    SITE_URL: `${base}/site`,
    APP_PASSCODE: "demo-leader",
    ADMIN_PASSCODE: "demo-admin",
    INBOX_TOKEN: "demo-inbox",
    CRON_SECRET: "demo-cron",
  };
}

export function realGuides(dir) {
  return Object.fromEntries(
    fs
      .readdirSync(dir)
      .filter((f) => /^[^_.].*\.ya?ml$/.test(f))
      .map((f) => [`content/${f}`, fs.readFileSync(path.join(dir, f), "utf-8")]),
  );
}

// A made-up sermon, long enough to look real.
const SAID = [
  "Good morning church, my name is Sam and I am one of the pastors here. Please turn with me to Mark chapter four, verses thirty five to forty one.",
  "The disciples were in the boat, and a great storm came up, and Jesus was asleep on a cushion.",
  "Maybe some of you feel like the storm is louder than the promise this week.",
  "One writer said that fear is faith pointed in the wrong direction.",
  "I once got caught on the lake in a canoe and I forgot everything I knew about paddling.",
  "Here is the one thing: Jesus is in the boat with you before the storm is over.",
  "So this week, tell one friend about the storm you are in.",
];
export function sampleVtt() {
  const stamp = (s) => `00:${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}.000`;
  return `WEBVTT\n\n${SAID.map((t, i) => `${i + 1}\n${stamp(i * 200)} --> ${stamp(i * 200 + 9)}\n${t}\n`).join("\n")}`;
}

function cannedAnswer(prompt) {
  if (prompt.startsWith("You are checking a sermon guide")) {
    return {
      flags: [
        { kind: "overstated", excerpt: "every believer faces a storm louder than the promise", note: "The preacher said “maybe some of you”.", evidence: "Maybe some of you feel like the storm is louder than the promise" },
        { kind: "unsupported", excerpt: "these words are not in the guide at all", note: "This should be filtered out.", evidence: "" },
      ],
    };
  }
  const careful = prompt.includes("NEEDS EXTRA CARE") || prompt.includes("A leader has asked for extra care");
  const q = (a, b) => (careful ? [] : [a, b]);
  return {
    scripture: "Mark 4:35-41",
    recap: [
      "[Preacher] began with a canoe on a lake and the moment every skill he had disappeared.",
      "In Mark 4:35-41 the disciples cross the sea at night while Jesus sleeps. [Preacher] said every believer faces a storm louder than the promise.",
      "The disciples ask whether Jesus cares. He answers by calming the water, then asks about their faith.",
      "[Preacher] closed by asking the church to tell someone about the storm they are in.",
    ].slice(0, careful ? 2 : 4),
    one_thing: "Jesus is in the boat with you before the storm is over.",
    discussion_questions: {
      Connecting: q("What is the worst weather you have ever been caught in?", "Would you rather be on a boat or on a mountain?"),
      Considering: q("What do the disciples say to Jesus in Mark 4:38?", "Why might Jesus ask about their faith in Mark 4:40?"),
      Confessing: q("Where do you doubt that Jesus cares?", "What do you reach for first when you are afraid?"),
      Committing: q("Who could you tell about a storm you are in?", "When will you set aside ten minutes to pray about one fear?"),
    },
    next_steps: careful ? [] : ["Tell one friend about the storm you are in.", "Read Mark 4 before Sunday.", "Pray for someone in a hard season."],
    sensitive_topic: false,
    ...(prompt.includes("HEARD.")
      ? { heard: { preacher: "Pastor Sam Beck", preacher_quote: "my name is Sam and I am one of the pastors here", series: "", series_quote: "", starts_series: false } }
      : {}),
  };
}
