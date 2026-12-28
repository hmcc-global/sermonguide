import { NextResponse, type NextRequest } from "next/server";
import { checkAdminPasscode } from "@/lib/auth";
import { checkGuide } from "@/lib/checks";
import { fail } from "@/lib/errors";
import {
  commitChanges,
  fileExists,
  getFileRaw,
  makeOctokit,
  makeStore,
  type CommitFile,
} from "@/lib/github";
import { addAlias, guideVersion, isValidSlug, makeSlug, mergeGuideYaml } from "@/lib/guide";
import { siteUrl } from "@/lib/site";
import { contentToDraft, draftToContent, emptyDraft, emptyMeta, metaToGuide, type Draft, type Meta } from "@/lib/studio";

export const runtime = "nodejs";

type SaveBody = {
  slug?: string;
  meta?: Partial<Meta>;
  draft?: Draft;
  changeAddress?: boolean; // give the guide a new address; the old one redirects
};

export async function POST(req: NextRequest) {
  if (!checkAdminPasscode(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: SaveBody;
  let meta: Meta;
  let draft: Draft;
  try {
    body = (await req.json()) as SaveBody;
    meta = { ...emptyMeta(), ...body.meta };
    draft = contentToDraft(draftToContent({ ...emptyDraft(), ...body.draft }));
  } catch {
    return NextResponse.json({ error: "The guide couldn't be read. Reload the page and try again." }, { status: 400 });
  }
  const slug = body.slug?.trim();
  if (!isValidSlug(slug)) return NextResponse.json({ error: "Invalid guide address" }, { status: 400 });

  // Older guides may never have named a reviewer or had a passage, so an edit isn't
  // held up by what was already missing. Blanks and impossible passages still are.
  const blocked = checkGuide(meta, draft).filter(
    (i) => i.level === "block" && i.field !== "reviewed_by" && i.field !== "preacher" && i.field !== "date",
  );
  if (blocked.length) {
    return NextResponse.json({ error: blocked.map((i) => i.message).join(" ") }, { status: 400 });
  }

  try {
    const target = makeOctokit();
    const original = await getFileRaw(target, `content/${slug}.yaml`);
    if (original == null) return NextResponse.json({ error: "This guide no longer exists." }, { status: 404 });

    const guideMeta = metaToGuide(meta);
    let yaml = mergeGuideYaml(original, guideMeta, draftToContent(draft));
    const newSlug = body.changeAddress ? makeSlug(guideMeta.series, guideMeta.part) : slug;
    const upserts: CommitFile[] = [];
    const deletes: string[] = [];

    if (newSlug !== slug) {
      // Never written over: on July 26, 2026 a rename replaced another guide this way.
      if (await fileExists(target, `content/${newSlug}.yaml`)) {
        return NextResponse.json(
          { error: `Another guide already uses the address "${newSlug}". Change the part or title first.` },
          { status: 409 },
        );
      }
      yaml = addAlias(yaml, slug, newSlug);
      deletes.push(`content/${slug}.yaml`);
    }
    upserts.push({ path: `content/${newSlug}.yaml`, content: yaml });

    const commit = await commitChanges(
      target,
      newSlug === slug ? `Edit guide '${slug}' via manage` : `Move guide '${slug}' -> '${newSlug}' via manage`,
      { upserts, deletes },
    );

    if (newSlug !== slug) {
      try {
        const store = makeStore();
        const old = await getFileRaw(store, `transcripts/${slug}.md`);
        if (old != null) {
          await commitChanges(store, `Move transcript '${slug}' -> '${newSlug}'`, {
            upserts: [{ path: `transcripts/${newSlug}.md`, content: old }],
            deletes: [`transcripts/${slug}.md`],
          });
        }
      } catch (e) {
        console.error("[manage] the guide moved but its transcript didn't", e);
      }
    }

    return NextResponse.json({
      slug: newSlug,
      moved: newSlug !== slug,
      commit,
      version: guideVersion(yaml),
      liveUrl: `${siteUrl()}/${newSlug}.html`,
    });
  } catch (e) {
    return fail("manage", e, "Couldn't save. Nothing was changed. Try again.");
  }
}
