import { NextResponse, type NextRequest } from "next/server";
import { signedInPerson } from "@/lib/auth";
import { missingSettings, usesGoogle } from "@/lib/session";

export const runtime = "nodejs";

// Tells the sign-in screen what to show. Says nothing about anyone but the caller.
export async function GET(req: NextRequest) {
  const body = usesGoogle()
    ? { mode: "google", person: signedInPerson(req), missing: missingSettings() }
    : { mode: "passcode" };
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
