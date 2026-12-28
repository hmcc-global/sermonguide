import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";
import { parseReference } from "@/lib/bible";
import { isValidSlug } from "@/lib/guide";
import { toGuide } from "@/lib/guides";

// Every published guide, checked on every change. A mistake here would be live.
const dir = path.join(process.cwd(), "..", "content");
const files = fs.readdirSync(dir).filter((f) => /^[^_.].*\.ya?ml$/.test(f));
const slugs = new Set(files.map((f) => f.replace(/\.ya?ml$/, "")));

describe.each(files)("%s", (file) => {
  const slug = file.replace(/\.ya?ml$/, "");
  const raw = fs.readFileSync(path.join(dir, file), "utf-8");
  const data = yaml.load(raw, { schema: yaml.JSON_SCHEMA }) as Record<string, unknown>;
  const guide = toGuide(slug, raw);

  it("has a usable address, date and recap", () => {
    expect(isValidSlug(slug)).toBe(true);
    expect(guide.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(guide.recap?.length).toBeGreaterThan(0);
  });

  it("points to a real passage", () => {
    for (const ref of [guide.scripture_ref, guide.scripture_title]) {
      if (ref) expect(parseReference(ref).error).toBeUndefined();
    }
  });

  it("has no leftover blanks or cut-off text", () => {
    expect(raw).not.toMatch(/\[(N|date|name|preacher|pastor( name)?|title|series)\]/i);
    expect(guide.recap!.at(-1)!.trim()).toMatch(/[.!?"”’')]$/);
  });

  it("has old addresses that don't belong to another guide", () => {
    for (const a of (data.aliases as string[] | undefined) ?? []) expect(slugs.has(a)).toBe(false);
  });
});
