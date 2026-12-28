import { NextResponse, type NextRequest } from "next/server";
import { secretsMatch } from "@/lib/auth";
import { loadGuides, makeOctokit, makeStore, summarize, type StoredGuide } from "@/lib/github";
import { listInbox } from "@/lib/inbox";
import { sendMail } from "@/lib/notify";
import { siteUrl } from "@/lib/site";
import { lastSunday, weeklyProblems } from "@/lib/weekly";

export const runtime = "nodejs";
export const maxDuration = 60;

// Monday morning (see vercel.json): email only if something needs a person.
export async function GET(req: NextRequest) {
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  if (!secretsMatch(given, process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const sunday = lastSunday(new Date());
  let problems: string[];
  try {
    const guides = await loadGuides(makeOctokit());
    const waiting = await listInbox(makeStore());
    problems = weeklyProblems({
      sunday,
      guides: guides.map(summarize),
      waiting: waiting.map((w) => ({ date: w.date, title: w.title })),
      latestPassage: await passageOnLatest(guides),
    });
  } catch (e) {
    console.error("[weekly]", e);
    problems = [
      "The studio can't reach its guide storage. Its GitHub access may have expired, so new sermons can't be saved or published.",
    ];
  }
  const emailed = problems.length
    ? await sendMail(
        "The sermon guides need a look",
        `${problems.map((p) => `- ${p}`).join("\n")}\n\nOpen the studio: ${siteUrl()}/create`,
      )
    : false;
  return NextResponse.json({ sunday, problems, emailed });
}

async function passageOnLatest(guides: StoredGuide[]): Promise<"shown" | "missing" | "none" | "unknown"> {
  if (!guides[0]) return "unknown";
  try {
    const res = await fetch(`${siteUrl()}/${guides[0].slug}.html`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    const found = /<meta name="guide-passage" content="(shown|missing|none)"/.exec(await res.text());
    return (found?.[1] as "shown" | "missing" | "none") ?? "unknown";
  } catch {
    return "unknown";
  }
}
