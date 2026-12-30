import { GoogleGenAI, FileState, createPartFromUri, type Part } from "@google/genai";
import type { Heard } from "@/lib/details";
import type { GuideContent } from "@/lib/guide";
import { guidePrompt, type PromptInput } from "@/lib/prompt";
import { containsExcerpt } from "@/lib/transcript";

// A specific stable model, not the "-latest" alias, which Google swaps underneath
// us. Change it here or with GEMINI_MODEL, then compare a few drafts before relying
// on it.
export const MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";

const TRANSCRIBE_PROMPT = `Transcribe this sermon audio verbatim into clean, readable paragraphs.
Include all spoken content. Do not summarize, add headings, timestamps, speaker labels, or commentary.
Output plain text only.`;

// What the model returns: the guide, the passage it heard, whether the subject needs
// extra care, and what was said about the preacher and series.
export type GeneratedGuide = GuideContent & { scripture?: string; sensitive_topic?: boolean; heard?: Heard };

const list = (min: number, max: number) => ({
  type: "array",
  items: { type: "string" },
  minItems: min,
  maxItems: max,
});

function guideSchema({ sensitive, known }: PromptInput) {
  const questions = sensitive ? list(0, 0) : list(2, 2);
  return {
    type: "object",
    properties: {
      scripture: { type: "string" },
      recap: sensitive ? list(2, 4) : list(4, 4),
      one_thing: { type: "string" },
      discussion_questions: {
        type: "object",
        properties: {
          Connecting: questions,
          Considering: questions,
          Confessing: questions,
          Committing: questions,
        },
        required: ["Connecting", "Considering", "Confessing", "Committing"],
      },
      next_steps: sensitive ? list(0, 0) : list(3, 3),
      sensitive_topic: { type: "boolean" },
      ...(known ? { heard: HEARD_SCHEMA } : {}),
    },
    required: [
      "scripture", "recap", "one_thing", "discussion_questions", "next_steps", "sensitive_topic",
      ...(known ? ["heard"] : []),
    ],
  };
}

const HEARD_SCHEMA = {
  type: "object",
  properties: {
    preacher: { type: "string" },
    preacher_quote: { type: "string" },
    series: { type: "string" },
    series_quote: { type: "string" },
    starts_series: { type: "boolean" },
  },
  required: ["preacher", "preacher_quote", "series", "series_quote", "starts_series"],
};

function client(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set");
  return new GoogleGenAI({ apiKey });
}

// The editor's own words, so a hard cap is about keeping the prompt sane rather
// than about trust. Enforced again at the route boundary.
export const MAX_REVISION_NOTES = 4000;

// A revision is the same job with two extra inputs: what we produced last time,
// and what the editor wants changed about it. Framed as an edit rather than a
// fresh generation so untouched sections stay put — otherwise every regenerate
// silently rewrites the parts the editor was happy with, including any manual
// edits they had already made.
function revisionPrompt(previous: GuideContent, notes: string): string {
  return `

--- PREVIOUS DRAFT ---
${JSON.stringify(previous, null, 2)}

--- REQUESTED CHANGES ---
${notes}

--- HOW TO REVISE ---
Return a complete guide in the same JSON shape, not a diff or a fragment.
Keep the previous draft's wording verbatim wherever the requested changes do
not touch it, including any wording the editor has already adjusted by hand.
Apply every requested change. Where a request conflicts with the general
guidance above, the request wins, except that you still may not invent quotes,
Scripture, statistics or stories, share private details about people, or use em
dashes. The draft may already use the preacher's real name; keep it as it is. If a request cannot be satisfied from the sermon,
leave that part as it was rather than inventing material to satisfy it.`;
}

// ---- Transcript -> guide ----

export async function generateGuideFromTranscript(
  transcript: string,
  input: PromptInput,
  revision?: { notes: string; previous: GuideContent },
): Promise<GeneratedGuide> {
  const base = `${guidePrompt(input)}\n\n--- TRANSCRIPT ---\n${transcript}`;
  const prompt = revision
    ? base + revisionPrompt(revision.previous, revision.notes.slice(0, MAX_REVISION_NOTES))
    : base;
  // A leader can ask for five questions or three paragraphs, so a revision isn't
  // held to the standard counts.
  return askForJson(prompt, revision ? undefined : guideSchema(input), parseGuide);
}

async function askForJson<T>(
  contents: string,
  schema: object | undefined,
  parse: (raw: string) => T,
): Promise<T> {
  const ai = client();
  return withRetry(async () => {
    const res = await ai.models.generateContent({
      model: MODEL,
      contents,
      config: {
        responseMimeType: "application/json",
        ...(schema ? { responseJsonSchema: schema } : {}),
        maxOutputTokens: 32768,
        temperature: 0.4,
      },
    });
    assertFinished(res.candidates?.[0]?.finishReason);
    if (!res.text) throw new RetryableError("The AI returned an empty response");
    return parse(res.text);
  });
}

// ---- Second pass: check the draft against the transcript ----

export type Flag = {
  kind: "unsupported" | "overstated" | "uncredited" | "private" | "missing";
  excerpt: string; // words from the draft; empty for a missing point
  note: string;
  evidence: string; // words from the transcript, verified to be there; may be empty
};

const KINDS = ["unsupported", "overstated", "uncredited", "private", "missing"];

const CHECK_PROMPT = `You are checking a sermon guide against the transcript it was written from. A church leader will read your notes, so be accurate and brief. Do not rewrite anything.

Report only real problems, at most 6, most serious first:
- unsupported: the guide says something the transcript does not.
- overstated: the preacher said "maybe" or gave one example, and the guide makes it certain or general.
- uncredited: the preacher was quoting or retelling someone else, and the guide presents it as the preacher's own.
- private: health, family, money or relationship details about someone other than the preacher.
- missing: a main point the preacher clearly stressed is absent from the guide.

For each, return kind; excerpt (5 to 20 words copied exactly from the guide, or empty for "missing"); note (one plain sentence for the leader); evidence (8 to 25 words copied exactly from the transcript, or empty if nothing there is relevant).
[Preacher] stands for the person preaching. Style, tone and small paraphrases are not problems. If the guide is faithful, return an empty list.`;

export async function checkDraft(transcript: string, guide: GuideContent): Promise<Flag[]> {
  const text = JSON.stringify({
    recap: guide.recap,
    one_thing: guide.one_thing,
    next_steps: guide.next_steps,
  });
  const schema = {
    type: "object",
    properties: {
      flags: {
        type: "array",
        maxItems: 6,
        items: {
          type: "object",
          properties: {
            kind: { type: "string", enum: KINDS },
            excerpt: { type: "string" },
            note: { type: "string" },
            evidence: { type: "string" },
          },
          required: ["kind", "excerpt", "note", "evidence"],
        },
      },
    },
    required: ["flags"],
  };
  return askForJson(
    `${CHECK_PROMPT}\n\n--- GUIDE ---\n${text}\n\n--- TRANSCRIPT ---\n${transcript}`,
    schema,
    (raw) => {
      const obj = extractJsonObject(raw);
      if (!obj || !Array.isArray(obj.flags)) throw new RetryableError("The AI's check wasn't readable");
      return keepVerifiable(obj.flags, transcript, guide);
    },
  );
}

/** The checker can be wrong too: drop flags about words that aren't in the guide, and evidence that isn't in the transcript. */
export function keepVerifiable(raw: unknown[], transcript: string, guide: GuideContent): Flag[] {
  const draft = [...guide.recap, guide.one_thing ?? "", ...guide.next_steps].join("\n");
  const out: Flag[] = [];
  for (const item of raw) {
    const f = (item ?? {}) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const kind = str(f.kind) as Flag["kind"];
    const note = str(f.note);
    if (!KINDS.includes(kind) || !note) continue;
    const excerpt = str(f.excerpt);
    if (kind !== "missing" && !containsExcerpt(draft, excerpt)) continue;
    const evidence = containsExcerpt(transcript, str(f.evidence)) ? str(f.evidence) : "";
    if (kind === "missing" && !evidence) continue;
    out.push({ kind, excerpt: kind === "missing" ? "" : excerpt, note, evidence });
  }
  return out.slice(0, 6);
}

// ---- Audio -> { guide, transcript } ----

export type AudioResult = {
  guide: GeneratedGuide;
  transcript: string | null;
  transcriptFailed: boolean;
};

export async function generateFromAudio(
  audioBytes: ArrayBuffer,
  mimeType: string,
  input: PromptInput,
): Promise<AudioResult> {
  const ai = client();
  const file = await uploadAndWait(ai, audioBytes, mimeType);
  const audioPart = createPartFromUri(file.uri as string, file.mimeType as string);

  // Guide is the critical artifact — let it throw if it fails.
  const guide = await streamGuide(ai, audioPart, input);

  // Transcript is best-effort — never let its failure lose the guide.
  let transcript: string | null = null;
  let transcriptFailed = false;
  try {
    transcript = await streamTranscript(ai, audioPart);
  } catch {
    transcriptFailed = true;
  }

  // Clean up the Gemini-side file (it would auto-expire in 48h anyway).
  try {
    if (file.name) await ai.files.delete({ name: file.name });
  } catch {
    /* best effort */
  }

  return { guide, transcript, transcriptFailed };
}

async function uploadAndWait(ai: GoogleGenAI, bytes: ArrayBuffer, mimeType: string) {
  const blob = new Blob([bytes], { type: mimeType });
  let file = await ai.files.upload({ file: blob, config: { mimeType } });

  const deadline = Date.now() + 120_000;
  while (file.state === FileState.PROCESSING && Date.now() < deadline) {
    await sleep(2000);
    if (!file.name) break;
    file = await ai.files.get({ name: file.name });
  }

  if (file.state === FileState.FAILED) {
    throw new Error("The AI couldn't read the audio file");
  }
  if (!file.uri || !file.mimeType) {
    throw new Error("The AI took too long to read the audio file");
  }
  return file;
}

async function streamGuide(
  ai: GoogleGenAI,
  audioPart: Part,
  input: PromptInput,
): Promise<GeneratedGuide> {
  return withRetry(async () => {
    const stream = await ai.models.generateContentStream({
      model: MODEL,
      contents: [{ role: "user", parts: [{ text: guidePrompt(input) }, audioPart] }],
      config: {
        responseMimeType: "application/json",
        responseJsonSchema: guideSchema(input),
        maxOutputTokens: 32768,
        temperature: 0.4,
      },
    });
    let text = "";
    let finish: string | undefined;
    for await (const chunk of stream) {
      if (chunk.text) text += chunk.text;
      finish = chunk.candidates?.[0]?.finishReason ?? finish;
    }
    assertFinished(finish);
    if (!text.trim()) throw new RetryableError("The AI returned an empty guide");
    return parseGuide(text);
  });
}

async function streamTranscript(ai: GoogleGenAI, audioPart: Part): Promise<string> {
  const stream = await ai.models.generateContentStream({
    model: MODEL,
    contents: [{ role: "user", parts: [{ text: TRANSCRIBE_PROMPT }, audioPart] }],
    config: {
      maxOutputTokens: 65536,
      temperature: 0,
    },
  });
  let text = "";
  let finish: string | undefined;
  for await (const chunk of stream) {
    if (chunk.text) text += chunk.text;
    finish = chunk.candidates?.[0]?.finishReason ?? finish;
  }
  assertFinished(finish); // a transcript cut off partway must not be saved as complete
  if (!text.trim()) throw new Error("Empty transcript");
  return text.trim();
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

class RetryableError extends Error {}

// STOP is the only finish that means the whole answer arrived.
function assertFinished(reason: string | undefined): void {
  if (!reason || reason === "STOP") return;
  if (reason === "MAX_TOKENS") throw new Error("The AI's answer was cut off before it finished.");
  throw new Error(`The AI declined to answer (${reason}).`);
}

export function isRetryable(e: unknown): boolean {
  if (e instanceof RetryableError) return true;
  const status = (e as { status?: number })?.status;
  if (typeof status === "number") return status === 408 || status === 429 || status >= 500;
  return e instanceof TypeError; // fetch() network failures
}

// Wait between tries: an immediate retry just hits the same limit again. A bad key
// or a cut-off answer won't improve with repetition, so those fail straight away.
const WAITS = [2_000, 8_000];

export async function withRetry<T>(fn: () => Promise<T>, waits: number[] = WAITS): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= waits.length || !isRetryable(e)) throw e;
      await sleep(waits[i]);
    }
  }
}

// ---- Shared JSON parsing ----

// The house style has no em dashes, and the model sometimes slips one in.
const tidy = (s: string) => s.replace(/\s*—\s*/g, ", ").trim();

function parseGuide(raw: string): GeneratedGuide {
  const obj = extractJsonObject(raw);
  if (!obj) throw new RetryableError("The AI's answer wasn't readable");

  const asStringList = (v: unknown): string[] =>
    Array.isArray(v) ? v.map((x) => tidy(String(x))).filter(Boolean) : [];

  const dqRaw = (obj.discussion_questions ?? {}) as Record<string, unknown>;
  const discussion_questions: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(dqRaw)) {
    const list = asStringList(v);
    if (list.length) discussion_questions[k] = list;
  }

  // A reference is short ("Song of Songs 4:12-5:1"). Anything long is the model
  // rambling, not a passage, so drop it rather than prefill the form with prose.
  const scripture =
    typeof obj.scripture === "string" && obj.scripture.trim().length <= 60
      ? obj.scripture.trim()
      : "";

  const guide: GeneratedGuide = {
    scripture: scripture || undefined,
    sensitive_topic: obj.sensitive_topic === true,
    heard: readHeard(obj.heard),
    recap: asStringList(obj.recap),
    one_thing: typeof obj.one_thing === "string" ? tidy(obj.one_thing) : "",
    discussion_questions,
    next_steps: asStringList(obj.next_steps),
    next_steps_intro:
      typeof obj.next_steps_intro === "string" ? obj.next_steps_intro.trim() : undefined,
    next_steps_title:
      typeof obj.next_steps_title === "string" ? obj.next_steps_title.trim() : undefined,
  };

  // Treat an empty result as a failure so withRetry can try again.
  if (!guide.recap.length && !Object.keys(guide.discussion_questions).length) {
    throw new RetryableError("The AI's answer was empty");
  }
  return guide;
}

function readHeard(raw: unknown): Heard | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const h = raw as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  return {
    preacher: str(h.preacher),
    preacher_quote: str(h.preacher_quote),
    series: str(h.series),
    series_quote: str(h.series_quote),
    starts_series: h.starts_series === true,
  };
}

// Pull a JSON object out of the model text, tolerating code fences or stray prose.
function extractJsonObject(raw: string): Record<string, unknown> | null {
  let text = raw.trim();
  if (text.startsWith("```")) {
    text = text
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
  }
  const direct = safeJsonObject(text);
  if (direct) return direct;

  // Fall back to the outermost { ... } span if the model added text around it.
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start !== -1 && end > start) {
    return safeJsonObject(text.slice(start, end + 1));
  }
  return null;
}

function safeJsonObject(s: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(s);
    return v && typeof v === "object" && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
