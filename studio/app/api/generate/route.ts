import { NextResponse, type NextRequest } from "next/server";
import { del } from "@vercel/blob";
import { checkPasscode } from "@/lib/auth";
import { generateFromAudio, generateGuideFromTranscript, MAX_REVISION_NOTES, MODEL } from "@/lib/gemini";
import { questionsToAvoid } from "@/lib/draft";
import { fail } from "@/lib/errors";
import type { GuideContent } from "@/lib/guide";
import type { PromptInput } from "@/lib/prompt";

export const runtime = "nodejs";
export const maxDuration = 300; // requires Fluid compute; audio + transcript can take 1-2 min

// SSRF guard: only ever fetch/del a Vercel Blob URL. Without this, a caller could point
// blobUrl at an internal address (e.g. cloud metadata) and have the server fetch it.
function isVercelBlobUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && u.hostname.endsWith(".public.blob.vercel-storage.com");
  } catch {
    return false;
  }
}

type GenerateBody = {
  scripture?: string; // only if a leader typed one
  sensitive?: boolean;
  transcript?: string;
  blobUrl?: string; // audio
  mimeType?: string;
  revisionNotes?: string; // revise an existing draft
  previousGuide?: GuideContent;
};

// A revision needs both halves: what to change, and what to change. Missing
// either one would quietly fall through to a plain regeneration and throw away
// the editor's manual edits, so treat a half-specified revision as an error.
function readRevision(
  body: GenerateBody,
): { ok: true; revision?: { notes: string; previous: GuideContent } } | { ok: false; error: string } {
  const notes = (body.revisionNotes ?? "").trim();
  const previous = body.previousGuide;

  if (!notes && !previous) return { ok: true };
  if (!notes) return { ok: false, error: "Describe the changes you want before regenerating." };
  if (notes.length > MAX_REVISION_NOTES) {
    return { ok: false, error: `Keep the requested changes under ${MAX_REVISION_NOTES} characters.` };
  }
  if (!previous || typeof previous !== "object" || !Array.isArray(previous.recap)) {
    return { ok: false, error: "Missing the draft to revise." };
  }
  return { ok: true, revision: { notes, previous } };
}

export async function POST(req: NextRequest) {
  if (!checkPasscode(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: GenerateBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const revision = readRevision(body);
  if (!revision.ok) {
    return NextResponse.json({ error: revision.error }, { status: 400 });
  }

  try {
    const input: PromptInput = {
      scripture: body.scripture?.trim().slice(0, 100) || undefined,
      sensitive: body.sensitive === true,
      recentQuestions: revision.revision || body.sensitive ? undefined : await questionsToAvoid(),
    };

    // --- Audio path ---
    if (body.blobUrl) {
      const blobUrl = body.blobUrl;
      if (!isVercelBlobUrl(blobUrl)) {
        return NextResponse.json({ error: "Invalid audio URL" }, { status: 400 });
      }
      try {
        const bytes = await fetchBlobBytes(blobUrl);
        const result = await generateFromAudio(bytes, body.mimeType || "audio/mp3", input);
        return NextResponse.json({ ...result, model: MODEL });
      } finally {
        // Always delete the blob (Gemini has its own copy) — even on failure, to stay on free storage.
        try {
          await del(blobUrl);
        } catch {
          /* best effort */
        }
      }
    }

    // --- Transcript path ---
    const transcript = (body.transcript ?? "").trim();
    if (!transcript) {
      return NextResponse.json(
        { error: "Provide a transcript or an audio file" },
        { status: 400 },
      );
    }
    // A revision always comes through here, never the audio path: by the time
    // there is a draft to revise the transcript already exists, so there is no
    // reason to re-upload and re-transcribe the audio.
    const guide = await generateGuideFromTranscript(transcript, input, revision.revision);
    return NextResponse.json({ guide, transcript, transcriptFailed: false, model: MODEL });
  } catch (e) {
    return fail("ai", e, "The draft couldn't be written.");
  }
}

async function fetchBlobBytes(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not read the uploaded audio (${res.status})`);
  return res.arrayBuffer();
}
