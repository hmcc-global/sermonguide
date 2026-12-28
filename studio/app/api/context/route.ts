import { NextResponse, type NextRequest } from "next/server";
import { checkPasscode } from "@/lib/auth";
import { fail } from "@/lib/errors";
import { hasPrivateStore, loadGuides, makeOctokit, recentQuestions, summarize } from "@/lib/github";
import { siteUrl } from "@/lib/site";

export const runtime = "nodejs";

// What the review screen needs from past guides: names, dates and recent questions.
export async function GET(req: NextRequest) {
  if (!checkPasscode(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const guides = await loadGuides(makeOctokit());
    return NextResponse.json({
      guides: guides.map(summarize),
      recentQuestions: recentQuestions(guides),
      siteUrl: siteUrl(),
      privateStore: hasPrivateStore(),
    });
  } catch (e) {
    return fail("context", e, "Couldn't load past guides.");
  }
}
