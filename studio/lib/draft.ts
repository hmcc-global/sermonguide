import { checkDraft, generateGuideFromTranscript, MODEL, type Flag, type GeneratedGuide } from "./gemini";
import {
  commitChanges,
  hasPrivateStore,
  loadGuides,
  makeOctokit,
  makeStore,
  recentQuestions,
} from "./github";
import { draftPath, getInboxItem, metaPath, type InboxMeta, type StoredDraft } from "./inbox";
import { sendMail } from "./notify";
import { PROMPT_VERSION } from "./prompt";
import { siteUrl } from "./site";
import { parseTranscript } from "./transcript";

/** Questions asked lately, for the prompt. Never worth failing a draft over. */
export async function questionsToAvoid(): Promise<string[]> {
  try {
    return recentQuestions(await loadGuides(makeOctokit())).map((q) => q.text);
  } catch (e) {
    console.error("[draft] could not read recent questions", e);
    return [];
  }
}

/** The checks are a help to the reviewer; if they fail, the draft still stands. */
export async function safeCheck(transcript: string, guide: GeneratedGuide): Promise<Flag[]> {
  try {
    return await checkDraft(transcript, guide);
  } catch (e) {
    console.error("[draft] the check against the transcript failed", e);
    return [];
  }
}

/** Write the draft for a delivered transcript, store it privately, and tell the leader. */
export async function draftInboxItem(id: string): Promise<void> {
  if (!hasPrivateStore()) return; // an unreviewed draft must never land in the public repo
  const store = makeStore();
  const setStatus = async (draft: InboxMeta["draft"], extra: { path: string; content: string }[] = []) => {
    // Re-read, so a leader who deleted or published it meanwhile isn't overruled.
    const current = await getInboxItem(store, id);
    if (!current) return false;
    const meta: InboxMeta = { ...current.meta, draft, draftAt: new Date().toISOString() };
    await commitChanges(store, `inbox: draft ${draft} '${id}'`, {
      upserts: [{ path: metaPath(id), content: `${JSON.stringify(meta, null, 2)}\n` }, ...extra],
    });
    return true;
  };

  const link = `${siteUrl()}/create?inbox=${encodeURIComponent(id)}`;
  try {
    const item = await getInboxItem(store, id);
    if (!item?.vtt) return;
    const transcript = parseTranscript(item.vtt);
    const guide = await generateGuideFromTranscript(transcript, {
      recentQuestions: await questionsToAvoid(),
    });
    const flags = await safeCheck(transcript, guide);
    const draft: StoredDraft = {
      guide,
      flags,
      model: MODEL,
      promptVersion: PROMPT_VERSION,
      createdAt: new Date().toISOString(),
    };
    const saved = await setStatus("ready", [
      { path: draftPath(id), content: `${JSON.stringify(draft, null, 2)}\n` },
    ]);
    if (!saved) return;
    await sendMail(
      "The sermon guide is ready to review",
      `This week's guide has been drafted and is waiting for you.\n\nReview it: ${link}\n\nNothing is public until you publish it.`,
    );
  } catch (e) {
    console.error(`[draft] could not draft '${id}'`, e);
    await setStatus("failed").catch((err) => console.error("[draft] could not record the failure", err));
    await sendMail(
      "The sermon arrived, but the draft didn't work",
      `The transcript is safe. Open it and press "Write the draft" to try again: ${link}`,
    );
  }
}
