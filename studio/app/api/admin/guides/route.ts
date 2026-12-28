import { NextResponse, type NextRequest } from "next/server";
import { checkAdminPasscode } from "@/lib/auth";
import { fail } from "@/lib/errors";
import { loadGuides, makeOctokit, summarize } from "@/lib/github";
import { siteUrl } from "@/lib/site";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  if (!checkAdminPasscode(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const guides = await loadGuides(makeOctokit());
    return NextResponse.json({ guides: guides.map(summarize), siteUrl: siteUrl() });
  } catch (e) {
    return fail("manage", e, "Couldn't load the guides.");
  }
}
