import { NextResponse, type NextRequest } from "next/server";
import { attemptFrom, forgetAttempt, startSession, usesGoogle, whoSignedIn } from "@/lib/session";

export const runtime = "nodejs";

// Google sends people back here.
export async function GET(req: NextRequest) {
  const attempt = usesGoogle() ? attemptFrom(req) : null;
  const finish = (problem?: "refused" | "failed" | "cancelled") => {
    const to = new URL(attempt?.next ?? "/create", req.nextUrl.origin);
    if (problem) to.searchParams.set("signin", problem);
    const res = NextResponse.redirect(to);
    res.headers.set("Cache-Control", "no-store");
    forgetAttempt(req, res);
    return res;
  };

  const q = req.nextUrl.searchParams;
  // Must be the trip this browser started, or somebody could sign a leader in as someone else.
  if (!attempt || q.get("state") !== attempt.state) return finish("failed");
  if (q.get("error") === "access_denied") return finish("cancelled");
  const code = q.get("code");
  if (!code) return finish("failed");

  try {
    const who = await whoSignedIn(req, code, attempt.verifier);
    if (!who) return finish("refused");
    const res = finish();
    startSession(req, res, who);
    return res;
  } catch (e) {
    // The error object can carry the code and client secret, so log only its message.
    console.error("[sign-in]", e instanceof Error ? e.message : "failed");
    return finish("failed");
  }
}
