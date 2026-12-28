import { NextResponse, type NextRequest } from "next/server";
import { checkAdminPasscode } from "@/lib/auth";
import { fail } from "@/lib/errors";
import { commitChanges, fileExists, makeOctokit, makeStore, sameRepo } from "@/lib/github";
import { isValidSlug } from "@/lib/guide";

export const runtime = "nodejs";

// Admin-only: delete a guide and its transcript.
export async function POST(req: NextRequest) {
  if (!checkAdminPasscode(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { slug?: string } | null;
  const slug = body?.slug?.trim();
  if (!isValidSlug(slug)) return NextResponse.json({ error: "Invalid guide address" }, { status: 400 });

  try {
    const target = makeOctokit();
    const store = makeStore();
    const guide = `content/${slug}.yaml`;
    const transcript = `transcripts/${slug}.md`;
    if (!(await fileExists(target, guide))) {
      return NextResponse.json({ error: "This guide no longer exists." }, { status: 404 });
    }
    // Deleting a path that isn't there is an error, so look first.
    const inPublic = await fileExists(target, transcript);
    const commit = await commitChanges(target, `Delete guide '${slug}' via manage`, {
      deletes: inPublic ? [guide, transcript] : [guide],
    });
    if (!sameRepo(target, store) && (await fileExists(store, transcript))) {
      await commitChanges(store, `Delete transcript '${slug}'`, { deletes: [transcript] });
    }
    return NextResponse.json({ slug, commit });
  } catch (e) {
    return fail("manage", e, "Couldn't delete the guide. Try again.");
  }
}
