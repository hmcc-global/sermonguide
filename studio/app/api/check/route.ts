import { NextResponse, type NextRequest } from "next/server";
import { checkPasscode } from "@/lib/auth";
import { fail } from "@/lib/errors";
import { checkDraft } from "@/lib/gemini";
import type { GuideContent } from "@/lib/guide";

export const runtime = "nodejs";
export const maxDuration = 120;

// Second pass: compare a draft with its transcript.
export async function POST(req: NextRequest) {
  if (!checkPasscode(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { transcript?: string; guide?: GuideContent } | null;
  const guide = body?.guide;
  if (!body?.transcript?.trim() || !guide || !Array.isArray(guide.recap) || !Array.isArray(guide.next_steps)) {
    return NextResponse.json({ error: "A transcript and a draft are needed" }, { status: 400 });
  }
  try {
    return NextResponse.json({ flags: await checkDraft(body.transcript, guide) });
  } catch (e) {
    return fail("ai", e, "Couldn't check the draft.");
  }
}
