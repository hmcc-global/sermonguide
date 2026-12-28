import { NextResponse, type NextRequest } from "next/server";
import { googleAddress, missingSettings, rememberAttempt, safeNext, usesGoogle } from "@/lib/session";

export const runtime = "nodejs";

// Start signing in: off to Google, remembering where to come back to.
export async function GET(req: NextRequest) {
  const next = safeNext(req.nextUrl.searchParams.get("next"));
  if (!usesGoogle() || missingSettings().length) return NextResponse.redirect(new URL(next, req.nextUrl.origin));
  const { url, attempt } = await googleAddress(req, next);
  const res = NextResponse.redirect(url);
  res.headers.set("Cache-Control", "no-store");
  rememberAttempt(req, res, attempt);
  return res;
}
