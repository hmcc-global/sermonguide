import { createHash } from "crypto";
import yaml from "js-yaml";

// ---- Types ----

export type GuideMeta = {
  series: string;
  part?: string;
  date?: string; // ISO YYYY-MM-DD; defaulted to today if absent
  preacher?: string;
  scripture?: string; // one field on screen; stored as scripture_title + scripture_ref
  video_url?: string;
  reviewed_by?: string;
  sensitive?: boolean;
  ai_drafted?: boolean;
  ai_model?: string;
};

export type GuideContent = {
  recap: string[];
  one_thing?: string;
  discussion_questions: Record<string, string[]>;
  next_steps: string[];
  next_steps_intro?: string;
  next_steps_title?: string;
};

// ---- Slug: a guide's web address. Existing links depend on it, so don't change the rule. ----

export function slugify(text: string): string {
  const slug = text
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .replace(/-+$/, "")
    .toLowerCase();
  return slug || "guide";
}

export function makeSlug(series: string, part?: string): string {
  const base = `${series} ${part ?? ""}`.trim();
  return slugify(base);
}

// Guards a slug that arrives from a request (admin edit/delete, inbox id) against
// path traversal before it's interpolated into a repo path. slugify() only ever
// emits [a-z0-9-], so a legitimate slug always passes.
export function isValidSlug(slug: unknown): slug is string {
  return typeof slug === "string" && slug.length > 0 && slug.length <= 200 && /^[a-z0-9-]+$/.test(slug);
}

// ---- Date: always ISO ----

export function normalizeDate(input?: string): string {
  const raw = (input ?? "").trim();
  if (!raw) return todayIso();
  // <input type="date"> already yields YYYY-MM-DD; accept a few extra forms defensively.
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (iso.test(raw)) return raw;
  const d = new Date(raw);
  if (!isNaN(d.getTime())) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }
  return todayIso();
}

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// ---- Discussion question ordering (canonical HMCC order; unknowns appended in place) ----

const CATEGORY_ORDER = ["connecting", "considering", "confessing", "committing"];

export function orderQuestions(dq: Record<string, string[]>): Record<string, string[]> {
  const entries = Object.entries(dq).filter(([, v]) => Array.isArray(v) && v.length > 0);
  const rank = (name: string) => {
    const i = CATEGORY_ORDER.indexOf(name.toLowerCase());
    return i === -1 ? CATEGORY_ORDER.length : i;
  };
  // Array.prototype.sort is stable in Node 20, so unknown categories keep their original order.
  entries.sort((a, b) => rank(a[0]) - rank(b[0]));
  return Object.fromEntries(entries);
}

// ---- YAML assembly. The passage text is fetched from the ESV at build time. ----

export function buildGuideYaml(meta: GuideMeta, content: GuideContent): string {
  const obj: Record<string, unknown> = {};
  obj.series = meta.series;
  if (meta.part) obj.part = meta.part;
  obj.date = normalizeDate(meta.date);
  if (meta.preacher) obj.preacher = meta.preacher;
  if (meta.reviewed_by) obj.reviewed_by = meta.reviewed_by;
  if (meta.ai_drafted) obj.ai_drafted = true;
  if (meta.ai_drafted && meta.ai_model) obj.ai_model = meta.ai_model;
  if (meta.sensitive) obj.sensitive = true;
  if (meta.video_url) obj.video_url = meta.video_url;
  if (meta.scripture) {
    obj.scripture_title = meta.scripture;
    obj.scripture_ref = meta.scripture;
  }
  if (content.recap?.length) obj.recap = content.recap;
  if (content.one_thing) obj.one_thing = content.one_thing;
  const dq = orderQuestions(content.discussion_questions || {});
  if (Object.keys(dq).length) obj.discussion_questions = dq;
  if (content.next_steps_intro) obj.next_steps_intro = content.next_steps_intro;
  if (content.next_steps_title) obj.next_steps_title = content.next_steps_title;
  if (content.next_steps?.length) obj.next_steps = content.next_steps;

  // lineWidth: -1 keeps long paragraph strings on one line (no wrapping); insertion order preserved.
  return yaml.dump(obj, { lineWidth: -1, noRefs: true });
}

// ---- Manage view: parse an existing guide into form fields, and merge edits back ----

export type GuideFormData = {
  meta: {
    series: string;
    part: string;
    date: string;
    preacher: string;
    scripture: string;
    video_url: string;
    reviewed_by: string;
    sensitive: boolean;
  };
  content: {
    recap: string[];
    one_thing: string;
    discussion_questions: Record<string, string[]>;
    next_steps: string[];
    next_steps_intro: string;
    next_steps_title: string;
  };
};

export function parseGuideForForm(raw: string): GuideFormData {
  const d = (yaml.load(raw, { schema: yaml.JSON_SCHEMA }) as Record<string, unknown>) || {};
  const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
  const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x)) : []);
  const dq: Record<string, string[]> = {};
  for (const [k, v] of Object.entries((d.discussion_questions ?? {}) as Record<string, unknown>)) {
    dq[k] = list(v);
  }
  return {
    meta: {
      series: str(d.series),
      part: str(d.part),
      date: d.date != null ? String(d.date) : "",
      preacher: str(d.preacher),
      scripture: str(d.scripture_title) || str(d.scripture_ref),
      video_url: str(d.video_url),
      reviewed_by: str(d.reviewed_by),
      sensitive: d.sensitive === true,
    },
    content: {
      recap: list(d.recap),
      one_thing: str(d.one_thing),
      discussion_questions: dq,
      next_steps: list(d.next_steps),
      next_steps_intro: str(d.next_steps_intro),
      next_steps_title: str(d.next_steps_title),
    },
  };
}

// Overlay edited fields onto the ORIGINAL YAML so untouched keys (order,
// scripture_passage, aliases, ...) are preserved. Clearing a field removes its key.
//
// The lookup reference can differ from the title on purpose ("Habakkuk 1:1-4, 3"
// is looked up as "Habakkuk 1:1-4;Habakkuk 3"), so both are left alone unless the
// Scripture field was actually edited.
export function mergeGuideYaml(originalRaw: string, meta: GuideMeta, content: GuideContent): string {
  const obj = (yaml.load(originalRaw, { schema: yaml.JSON_SCHEMA }) as Record<string, unknown>) || {};
  const shown = String(obj.scripture_title ?? obj.scripture_ref ?? "").trim();

  const set = (k: string, v: unknown) => {
    const empty =
      v === undefined || v === "" || v === false || (Array.isArray(v) && v.length === 0);
    if (empty) delete obj[k];
    else obj[k] = v;
  };

  set("series", meta.series);
  set("part", meta.part);
  // A guide without a date stays that way: normalizeDate would stamp today on it.
  if (meta.date) obj.date = normalizeDate(meta.date);
  set("preacher", meta.preacher);
  set("reviewed_by", meta.reviewed_by);
  set("sensitive", meta.sensitive);
  set("video_url", meta.video_url);
  if ((meta.scripture ?? "").trim() !== shown) {
    set("scripture_title", meta.scripture);
    set("scripture_ref", meta.scripture);
    delete obj.scripture_passage;
  }
  set("recap", content.recap);
  set("one_thing", content.one_thing);
  const dq = orderQuestions(content.discussion_questions || {});
  set("discussion_questions", Object.keys(dq).length ? dq : undefined);
  set("next_steps_intro", content.next_steps_intro);
  set("next_steps_title", content.next_steps_title);
  set("next_steps", content.next_steps);

  return yaml.dump(obj, { lineWidth: -1, noRefs: true });
}

/** Record an address the guide used to have, so its old links keep working. */
export function addAlias(raw: string, oldSlug: string, newSlug: string): string {
  const obj = (yaml.load(raw, { schema: yaml.JSON_SCHEMA }) as Record<string, unknown>) || {};
  const had = Array.isArray(obj.aliases) ? obj.aliases.map(String) : [];
  obj.aliases = [...new Set([...had, oldSlug])].filter((s) => s !== newSlug);
  return yaml.dump(obj, { lineWidth: -1, noRefs: true });
}

/** Fingerprint of a guide file. The live page carries it, so we can tell when an edit is live. */
export function guideVersion(raw: string): string {
  return createHash("sha256").update(raw).digest("hex").slice(0, 16);
}

export function buildTranscriptMd(meta: GuideMeta, transcript: string): string {
  const title = [meta.series, meta.part].filter(Boolean).join(" — ");
  const lines = [
    `# ${title || meta.series} — transcript`,
    "",
    `- Date: ${normalizeDate(meta.date)}`,
  ];
  if (meta.preacher) lines.push(`- Preacher: ${meta.preacher}`);
  if (meta.scripture) lines.push(`- Scripture: ${meta.scripture}`);
  lines.push("", "---", "", transcript.trim(), "");
  return lines.join("\n");
}
