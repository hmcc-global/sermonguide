import { NextResponse, type NextRequest } from "next/server";
import { checkLeader } from "@/lib/auth";

export const runtime = "nodejs";

// Lets the sign-in screen test a passcode. The real check is on every other route.
export async function GET(req: NextRequest) {
  return checkLeader(req)
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}
