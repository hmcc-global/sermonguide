import { Octokit } from "@octokit/rest";
import yaml from "js-yaml";
import type { GuideSummary } from "./suggest";

export type RepoTarget = {
  octokit: Octokit;
  owner: string;
  repo: string;
  branch: string;
};

export type CommitFile = { path: string; content: string };
// A published guide as stored, with its raw text for edits and its parsed fields for lists.
export type StoredGuide = { slug: string; raw: string; data: Record<string, unknown> };

function env(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

function client(token: string): Octokit {
  const baseUrl = env("GITHUB_API_URL");
  return new Octokit({ auth: token, ...(baseUrl ? { baseUrl } : {}) });
}

// The public repo: published guides only.
export function makeOctokit(): RepoTarget {
  const token = env("GITHUB_TOKEN");
  if (!token) throw new Error("GITHUB_TOKEN is not set");
  const owner = env("GITHUB_OWNER");
  const repo = env("GITHUB_REPO");
  if (!owner || !repo) throw new Error("GITHUB_OWNER / GITHUB_REPO are not set");
  return { octokit: client(token), owner, repo, branch: env("GITHUB_BRANCH") || "main" };
}

export const hasPrivateStore = (): boolean => Boolean(env("GITHUB_PRIVATE_REPO"));

// Where transcripts, the inbox and unreviewed drafts live. A separate private repo
// once GITHUB_PRIVATE_REPO is set; until then the public one, as before, and the
// studio says so on screen.
export function makeStore(): RepoTarget {
  const repo = env("GITHUB_PRIVATE_REPO");
  if (!repo) return makeOctokit();
  const token = env("GITHUB_PRIVATE_TOKEN") || env("GITHUB_TOKEN");
  if (!token) throw new Error("GITHUB_TOKEN is not set");
  const owner = env("GITHUB_PRIVATE_OWNER") || env("GITHUB_OWNER");
  if (!owner) throw new Error("GITHUB_OWNER is not set");
  return { octokit: client(token), owner, repo, branch: env("GITHUB_PRIVATE_BRANCH") || "main" };
}

export const sameRepo = (a: RepoTarget, b: RepoTarget): boolean =>
  a.owner === b.owner && a.repo === b.repo && a.branch === b.branch;

export async function fileExists(t: RepoTarget, path: string): Promise<boolean> {
  try {
    await t.octokit.rest.repos.getContent({ owner: t.owner, repo: t.repo, path, ref: t.branch });
    return true;
  } catch (e: unknown) {
    if (isStatus(e, 404)) return false;
    throw e;
  }
}

// Fetch a file's UTF-8 text, or null if it doesn't exist.
export async function getFileRaw(t: RepoTarget, path: string): Promise<string | null> {
  try {
    const { data } = await t.octokit.rest.repos.getContent({
      owner: t.owner,
      repo: t.repo,
      path,
      ref: t.branch,
    });
    if (!Array.isArray(data) && "content" in data && typeof data.content === "string") {
      if ((data.encoding as string) === "none") {
        // Over 1 MB, GitHub leaves the text out and it has to be fetched as a blob.
        const blob = await t.octokit.rest.git.getBlob({ owner: t.owner, repo: t.repo, file_sha: data.sha });
        return Buffer.from(blob.data.content, "base64").toString("utf-8");
      }
      return Buffer.from(data.content, "base64").toString("utf-8");
    }
    return null;
  } catch (e: unknown) {
    if (isStatus(e, 404)) return null;
    throw e;
  }
}

// Every published guide in one GraphQL request, newest first. Throws if GitHub
// can't be reached: an empty list must always mean "no guides", never "no access".
export async function loadGuides(t: RepoTarget): Promise<StoredGuide[]> {
  type Reply = {
    repository: { object: { entries?: { name: string; object: { text?: string | null } | null }[] } | null } | null;
  };
  const reply = await t.octokit.graphql<Reply>(
    `query($owner: String!, $repo: String!, $expr: String!) {
      repository(owner: $owner, name: $repo) {
        object(expression: $expr) {
          ... on Tree { entries { name object { ... on Blob { text } } } }
        }
      }
    }`,
    { owner: t.owner, repo: t.repo, expr: `${t.branch}:content` },
  );
  const guides: StoredGuide[] = [];
  for (const e of reply.repository?.object?.entries ?? []) {
    if (!/\.ya?ml$/.test(e.name) || e.name.startsWith("_") || !e.object?.text) continue;
    const slug = e.name.replace(/\.ya?ml$/, "");
    let data: Record<string, unknown> = {};
    try {
      data = (yaml.load(e.object.text, { schema: yaml.JSON_SCHEMA }) as Record<string, unknown>) || {};
    } catch {
      /* listed by its address so it can still be found and fixed */
    }
    guides.push({ slug, raw: e.object.text, data });
  }
  const date = (g: StoredGuide) => String(g.data.date ?? "");
  return guides.sort((a, b) => (date(b) < date(a) ? -1 : date(b) > date(a) ? 1 : 0));
}

export function summarize(g: StoredGuide): GuideSummary {
  const str = (v: unknown) => (v == null || v === "" ? undefined : String(v));
  return {
    slug: g.slug,
    series: str(g.data.series) ?? g.slug,
    part: str(g.data.part),
    date: str(g.data.date),
    preacher: str(g.data.preacher),
    scripture: str(g.data.scripture_title) ?? str(g.data.scripture_ref),
  };
}

/** Questions from the last few guides, so new ones don't repeat them. */
export function recentQuestions(guides: StoredGuide[], count = 8): { text: string; from: string }[] {
  return guides.slice(0, count).flatMap((g) => {
    const s = summarize(g);
    const from = [s.series, s.part].filter(Boolean).join(", ");
    const dq = (g.data.discussion_questions ?? {}) as Record<string, unknown>;
    return Object.values(dq).flatMap((v) => (Array.isArray(v) ? v.map((q) => ({ text: String(q), from })) : []));
  });
}

// Atomic commit: upsert files and/or delete paths in one commit. If someone else
// commits at the same moment, rebuilds on top of theirs and tries again.
export async function commitChanges(
  t: RepoTarget,
  message: string,
  changes: { upserts?: CommitFile[]; deletes?: string[] },
): Promise<string> {
  const upserts = changes.upserts ?? [];
  const deletes = changes.deletes ?? [];
  if (upserts.length === 0 && deletes.length === 0) {
    throw new Error("commitChanges called with no changes");
  }

  type TreeItem = {
    path: string;
    mode: "100644";
    type: "blob";
    content?: string;
    sha?: string | null;
  };
  const tree: TreeItem[] = [
    ...upserts.map((f) => ({
      path: f.path,
      mode: "100644" as const,
      type: "blob" as const,
      content: f.content,
    })),
    // sha: null tells the Git Data API to delete the path.
    ...deletes.map((p) => ({ path: p, mode: "100644" as const, type: "blob" as const, sha: null })),
  ];

  let lastErr: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const { data: ref } = await t.octokit.rest.git.getRef({
        owner: t.owner,
        repo: t.repo,
        ref: `heads/${t.branch}`,
      });
      const parentSha = ref.object.sha;

      const { data: baseCommit } = await t.octokit.rest.git.getCommit({
        owner: t.owner,
        repo: t.repo,
        commit_sha: parentSha,
      });

      const { data: newTree } = await t.octokit.rest.git.createTree({
        owner: t.owner,
        repo: t.repo,
        base_tree: baseCommit.tree.sha,
        tree,
      });

      const { data: commit } = await t.octokit.rest.git.createCommit({
        owner: t.owner,
        repo: t.repo,
        message,
        tree: newTree.sha,
        parents: [parentSha],
      });

      await t.octokit.rest.git.updateRef({
        owner: t.owner,
        repo: t.repo,
        ref: `heads/${t.branch}`,
        sha: commit.sha,
        force: false,
      });

      return commit.sha;
    } catch (e: unknown) {
      lastErr = e;
      // 409, or 422 when the branch moved between reading it and updating it.
      const moved = isStatus(e, 409) || (isStatus(e, 422) && /fast.?forward|reference/i.test(String(e)));
      if (!moved || attempt === 3) throw e;
      await new Promise((r) => setTimeout(r, 200 * 2 ** attempt + Math.random() * 200));
    }
  }
  throw lastErr;
}

export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) || 1 }, async () => {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return results;
}

export function isStatus(e: unknown, status: number): boolean {
  return typeof e === "object" && e !== null && (e as { status?: number }).status === status;
}
