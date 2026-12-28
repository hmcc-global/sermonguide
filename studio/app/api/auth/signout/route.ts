import { NextResponse, type NextRequest } from "next/server";
import { endSession } from "@/lib/session";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const res = NextResponse.json({ ok: true });
  endSession(req, res);
  return res;
}
