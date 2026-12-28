import { NextResponse, type NextRequest } from "next/server";
import { checkPasscode } from "@/lib/auth";
import { checkGuide } from "@/lib/checks";
import { fail } from "@/lib/errors";
import {
  addAlias,
  buildGuideYaml,
  buildTranscriptMd,
  guideVersion,
  isValidSlug,
  makeSlug,
  parseGuideForForm,
} from "@/lib/guide";
import {
  commitChanges,
  fileExists,
  getFileRaw,
  makeOctokit,
  makeStore,
  sameRepo,
  type CommitFile,
} from "@/lib/github";
import { existingInboxPaths, isValidInboxId } from "@/lib/inbox";
import { siteUrl } from "@/lib/site";
import { contentToDraft, draftToContent, emptyDraft, emptyMeta, metaToGuide, type Draft, type Meta } from "@/lib/studio";

export const runtime = "nodejs";
export const maxDuration = 60;

type PublishBody = {
  meta?: Partial<Meta>;
  draft?: Draft;
  transcript?: string;
  inboxId?: string;
  ai?: { drafted?: boolean; model?: string };
  // What to do when a guide already has this address. Without one, the caller is asked.
  onConflict?: "separate" | "replace";
  // Republishing a guide published a moment ago ("Fix something"): its address.
  updateSlug?: string;
};

export async function POST(req: NextRequest) {
  if (!checkPasscode(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: PublishBody;
  let meta: Meta;
  let draft: Draft;
  try {
    body = (await req.json()) as PublishBody;
    meta = { ...emptyMeta(), ...body.meta };
    draft = contentToDraft(draftToContent({ ...emptyDraft(), ...body.draft }));
  } catch {
    return NextResponse.json({ error: "The guide couldn't be read. Reload the page and try again." }, { status: 400 });
  }

  const blocked = checkGuide(meta, draft).filter((i) => i.level === "block");
  if (blocked.length) {
    return NextResponse.json({ error: blocked.map((i) => i.message).join(" ") }, { status: 400 });
  }

  const guideMeta = {
    ...metaToGuide(meta),
    ai_drafted: body.ai?.drafted === true,
    ai_model: typeof body.ai?.model === "string" ? body.ai.model.slice(0, 60) : undefined,
  };

  try {
    const target = makeOctokit();
    const store = makeStore();

    let slug = makeSlug(guideMeta.series, guideMeta.part);
    let yaml = buildGuideYaml(guideMeta, draftToContent(draft));

    if (body.updateSlug) {
      if (!isValidSlug(body.updateSlug)) return NextResponse.json({ error: "Invalid address" }, { status: 400 });
      slug = body.updateSlug; // its link may already be shared, so it stays put
    }

    const existing = await getFileRaw(target, `content/${slug}.yaml`);
    if (existing != null && !body.updateSlug) {
      if (body.onConflict === "separate") {
        slug = await freeSlug(slug, guideMeta.date, (s) => fileExists(target, `content/${s}.yaml`));
      } else if (body.onConflict !== "replace") {
        const was = parseGuideForForm(existing).meta;
        return NextResponse.json(
          { conflict: { slug, series: was.series, part: was.part, date: was.date, preacher: was.preacher } },
          { status: 409 },
        );
      }
    }
    // Replacing a file must not lose the old addresses that lead to it.
    if (existing != null && (body.updateSlug || body.onConflict === "replace")) {
      for (const a of aliasesOf(existing)) yaml = addAlias(yaml, a, slug);
    }

    const transcript = body.transcript?.trim();
    const privateFiles: CommitFile[] = transcript
      ? [{ path: `transcripts/${slug}.md`, content: buildTranscriptMd(guideMeta, transcript) }]
      : [];
    const cleared =
      body.inboxId && isValidInboxId(body.inboxId) ? await existingInboxPaths(store, body.inboxId) : [];

    const together = sameRepo(target, store);
    const commit = await commitChanges(target, `${body.updateSlug ? "Edit" : "Add"} guide '${slug}' via studio`, {
      upserts: [{ path: `content/${slug}.yaml`, content: yaml }, ...(together ? privateFiles : [])],
      deletes: together ? cleared : [],
    });

    // The guide is out. If tidying the private store fails, say so, don't fail the publish.
    let storeWarning = false;
    if (!together && (privateFiles.length || cleared.length)) {
      try {
        await commitChanges(store, `Archive transcript for '${slug}'`, { upserts: privateFiles, deletes: cleared });
      } catch (e) {
        console.error("[publish] could not archive the transcript", e);
        storeWarning = true;
      }
    }

    return NextResponse.json({
      slug,
      commit,
      version: guideVersion(yaml),
      liveUrl: `${siteUrl()}/${slug}.html`,
      storeWarning,
    });
  } catch (e) {
    return fail("publish", e, "Couldn't publish. Nothing was changed. Try again.");
  }
}

function aliasesOf(raw: string): string[] {
  const m = /^aliases:\n((?: *- .*\n?)+)/m.exec(raw);
  return m ? m[1].split("\n").map((l) => l.replace(/^ *- /, "").replace(/['"]/g, "").trim()).filter(Boolean) : [];
}

async function freeSlug(slug: string, date: string | undefined, taken: (s: string) => Promise<boolean>) {
  const base = date ? `${slug}-${date}` : slug;
  let candidate = date ? base : `${base}-2`;
  for (let n = 2; await taken(candidate); n++) candidate = `${base}-${n}`;
  return candidate;
}
