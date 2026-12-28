import { NextResponse, type NextRequest } from "next/server";
import { checkAdminPasscode, checkPasscode } from "@/lib/auth";
import { makeOctokit } from "@/lib/github";
import { isValidSlug } from "@/lib/guide";
import { siteUrl } from "@/lib/site";

export const runtime = "nodejs";

// Is a published change on the live site yet? The page carries a fingerprint of the
// file it was built from, so this is right for edits as well as new guides.
export async function GET(req: NextRequest) {
  if (!checkPasscode(req) && !checkAdminPasscode(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const q = req.nextUrl.searchParams;
  const slug = q.get("slug");
  const version = q.get("version") ?? "";
  const commit = q.get("commit") ?? "";
  if (!isValidSlug(slug) || !/^[0-9a-f]{16}$/.test(version)) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  try {
    const res = await fetch(`${siteUrl()}/${slug}.html?check=${Date.now()}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    if (res.ok) {
      const html = await res.text();
      if (html.includes(`content="${version}"`)) {
        const passage = /<meta name="guide-passage" content="(\w+)"/.exec(html)?.[1] ?? "none";
        return NextResponse.json({ state: "live", passage });
      }
    }
  } catch {
    /* try again on the next poll */
  }

  if (/^[0-9a-f]{40}$/.test(commit)) {
    try {
      const t = makeOctokit();
      const { data } = await t.octokit.rest.repos.getCombinedStatusForRef({
        owner: t.owner,
        repo: t.repo,
        ref: commit,
      });
      if (data.state === "failure") return NextResponse.json({ state: "failed" });
    } catch {
      /* the token may not be allowed to read this; the page check still works */
    }
  }
  return NextResponse.json({ state: "building" });
}
