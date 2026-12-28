// Runs before `next build`. Fetches each guide's passage once and caches it, so the
// pages (built by several workers at once) never call the ESV API themselves and
// can't trip its 60-requests-a-minute limit. Never fails the build: a guide without
// its passage links to esv.org instead, and the weekly check reports it.
import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { fetchPassage, readCached, writeCached } from "../lib/esv.mjs";

const dir = path.join(process.cwd(), "..", "content");
const key = (process.env.ESV_API_KEY || "").trim();

const wanted = new Set();
for (const file of fs.readdirSync(dir).filter((f) => /^[^_.].*\.ya?ml$/.test(f))) {
  try {
    const guide = yaml.load(fs.readFileSync(path.join(dir, file), "utf-8"), { schema: yaml.JSON_SCHEMA });
    const reference = guide?.scripture_ref || guide?.scripture_title;
    if (reference && !readCached(String(reference))) wanted.add(String(reference));
  } catch {
    /* the page build reports malformed files */
  }
}

if (!key) {
  if (wanted.size) console.warn("[passages] ESV_API_KEY is not set; using the text stored in each guide.");
} else {
  const queue = [...wanted];
  const missing = [];
  const deadline = Date.now() + 5 * 60_000; // never hold a deploy up for longer than this
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let ref = queue.shift(); ref; ref = queue.shift()) {
        const found = await fetchPassage(ref, key, { patience: Date.now() < deadline ? 3 : 0 });
        if (found.status === "ok") writeCached(ref, found);
        else missing.push(`${ref} (${found.status})`);
      }
    }),
  );
  console.log(`[passages] fetched ${wanted.size - missing.length} of ${wanted.size} new passages.`);
  if (missing.length) console.error(`[passages] MISSING: ${missing.join("; ")}`);
}
