import { after, NextResponse, type NextRequest } from "next/server";
import { checkDeliveryKey, checkLeader } from "@/lib/auth";
import { draftInboxItem } from "@/lib/draft";
import { fail } from "@/lib/errors";
import { commitChanges, fileExists, hasPrivateStore, makeStore } from "@/lib/github";
import { draftPath, listInbox, makeInboxId, metaPath, sermonDate, shouldAutoDraft, vttPath, type InboxMeta } from "@/lib/inbox";

export const runtime = "nodejs";
export const maxDuration = 300; // the draft is written after the reply is sent

// A sermon VTT is tens to hundreds of KB.
const MAX_VTT_BYTES = 5 * 1024 * 1024;

// GET /api/inbox: transcripts waiting for a leader.
export async function GET(req: NextRequest) {
  if (!checkLeader(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return NextResponse.json({ items: await listInbox(makeStore()) });
  } catch (e) {
    return fail("inbox", e, "Couldn't check for new sermons.");
  }
}

type PostBody = {
  vtt?: string;
  title?: string;
  date?: string;
  preacher?: string;
  source?: string;
  sourceJobId?: string;
  words?: number;
};

// POST /api/inbox: SermonClipper delivers a finished transcript.
export async function POST(req: NextRequest) {
  if (!checkDeliveryKey(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: PostBody;
  try {
    body = (await req.json()) as PostBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const vtt = (body.vtt ?? "").trim();
  if (!vtt) return NextResponse.json({ error: "vtt is required" }, { status: 400 });
  if (Buffer.byteLength(vtt, "utf8") > MAX_VTT_BYTES) {
    return NextResponse.json({ error: "Transcript is too large" }, { status: 413 });
  }
  const title = (body.title ?? "").trim() || "Untitled sermon";
  const date = (body.date ?? "").trim() || undefined;
  const sourceJobId = (body.sourceJobId ?? "").trim() || undefined;
  const id = makeInboxId(title, date, sourceJobId);
  const now = new Date();

  const meta: InboxMeta = {
    title,
    date: sermonDate(date, now),
    preacher: (body.preacher ?? "").trim() || undefined,
    source: (body.source ?? "").trim() || undefined,
    sourceJobId,
    receivedAt: now.toISOString(),
    words:
      typeof body.words === "number" && body.words > 0
        ? body.words
        : vtt.split(/\s+/).filter(Boolean).length,
  };
  const autoDraft = hasPrivateStore() && shouldAutoDraft(meta, now);
  if (autoDraft) {
    meta.draft = "drafting";
    meta.draftAt = meta.receivedAt;
  }

  try {
    const store = makeStore();
    // A re-sent recording replaces the transcript, so a draft of the old one goes too.
    const deletes = (await fileExists(store, draftPath(id))) ? [draftPath(id)] : [];
    await commitChanges(store, `inbox: add transcript '${id}'`, {
      upserts: [
        { path: vttPath(id), content: `${vtt}\n` },
        { path: metaPath(id), content: `${JSON.stringify(meta, null, 2)}\n` },
      ],
      deletes,
    });
    // SermonClipper gives up after 10 seconds, so answer now and draft afterwards.
    if (autoDraft) after(() => draftInboxItem(id));
    return NextResponse.json({ id, meta });
  } catch (e) {
    return fail("inbox", e, "Couldn't save the transcript.");
  }
}
