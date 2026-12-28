import { NextResponse } from "next/server";
import { isStatus } from "./github";

// One place that turns a failure into words a volunteer can act on. The technical
// detail goes to the server log.
export function fail(where: string, e: unknown, fallback: string): NextResponse {
  console.error(`[${where}]`, e);
  const message = e instanceof Error ? e.message : String(e);
  if (/is not set|are not set/.test(message)) {
    return reply("The studio isn't fully set up. Ask whoever looks after it to check its settings.", 500);
  }
  if (where === "ai") {
    if (isStatus(e, 429)) return reply("The AI is busy right now. Your transcript is safe. Try again in a minute.", 503);
    if (isStatus(e, 400) || isStatus(e, 401) || isStatus(e, 403) || isStatus(e, 404)) {
      return reply("The AI refused the request. Ask whoever looks after the studio to check the Gemini key and model.", 502);
    }
    const plain = /^The AI /.test(message) ? message : "The AI couldn't finish.";
    return reply(`${plain} Your transcript is safe. Try again.`, 502);
  }
  if (isStatus(e, 401) || isStatus(e, 403) || isStatus(e, 404)) {
    return reply(
      "Can't reach the guide storage. Its GitHub access may have expired. Ask whoever looks after the studio to renew it.",
      502,
    );
  }
  return reply(fallback, 500);
}

const reply = (error: string, status: number) => NextResponse.json({ error }, { status });
