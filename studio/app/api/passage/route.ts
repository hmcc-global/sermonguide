import { NextResponse, type NextRequest } from "next/server";
import { checkAdminPasscode, checkPasscode } from "@/lib/auth";
import { fetchPassage } from "@/lib/esv.mjs";

export const runtime = "nodejs";

// The opening words of a passage, so a leader can see at a glance it's the right one.
export async function GET(req: NextRequest) {
  if (!checkPasscode(req) && !checkAdminPasscode(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const ref = (req.nextUrl.searchParams.get("ref") ?? "").trim();
  if (!ref || ref.length > 100) return NextResponse.json({ error: "A reference is needed" }, { status: 400 });
  const key = (process.env.ESV_API_KEY || "").trim();
  if (!key) return NextResponse.json({ status: "unavailable" });
  const found = await fetchPassage(ref, key, { patience: 0 });
  if (found.status !== "ok") return NextResponse.json({ status: found.status });
  const text = found.passages.join(" ").replace(/\^\d+\s*/g, "");
  const preview = text.length > 160 ? `${text.slice(0, 160).replace(/\s+\S*$/, "")}…` : text;
  return NextResponse.json({ status: "ok", canonical: found.canonical, preview });
}
