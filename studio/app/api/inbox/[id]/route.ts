import { NextResponse, type NextRequest } from "next/server";
import { checkPasscode } from "@/lib/auth";
import { fail } from "@/lib/errors";
import { commitChanges, makeStore } from "@/lib/github";
import { existingInboxPaths, getInboxItem, isValidInboxId } from "@/lib/inbox";

export const runtime = "nodejs";

// GET /api/inbox/<id> — full transcript + metadata, loaded when a leader picks an item.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!checkPasscode(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  if (!isValidInboxId(id)) {
    return NextResponse.json({ error: "Invalid transcript id" }, { status: 400 });
  }
  try {
    const target = makeStore();
    const item = await getInboxItem(target, id);
    if (!item) {
      return NextResponse.json({ error: "Transcript not found" }, { status: 404 });
    }
    return NextResponse.json(item);
  } catch (e) {
    return fail("inbox", e, "Couldn't read the transcript.");
  }
}

// DELETE /api/inbox/<id> — delete an item without publishing (removes its files; a private store keeps them in its history).
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!checkPasscode(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  if (!isValidInboxId(id)) {
    return NextResponse.json({ error: "Invalid transcript id" }, { status: 400 });
  }
  try {
    const target = makeStore();
    const deletes = await existingInboxPaths(target, id);
    if (deletes.length === 0) {
      return NextResponse.json({ ok: true }); // already gone — nothing to do
    }
    await commitChanges(target, `inbox: delete '${id}'`, { deletes });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail("inbox", e, "Couldn't delete the transcript.");
  }
}
