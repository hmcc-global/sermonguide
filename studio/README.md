# Sermon Guide Studio and site

One Next.js app on Vercel:

- `/` and `/<guide>.html`: the public site, built from `../content/*.yaml`
- `/create`: draft, review and publish (leaders and admins)
- `/manage`: edit, rename and delete (admins)

For how the whole system fits together, see [docs/HANDOVER.md](../docs/HANDOVER.md).

## Run it

Needs Node 22.

```bash
npm install
npm run demo     # http://localhost:3000, with a pretend Google sign-in, GitHub, Gemini and ESV
```

Nothing leaves your computer, so it's the safe way to try a change. (`npm run demo -- --passcode` uses the
old passcodes, `demo-leader` and `demo-admin`.) To use real services, copy `.env.example` to `.env.local`, fill it in and run `npm run dev`.
**That publishes to the live site** unless `GITHUB_BRANCH` points somewhere else.

```bash
npm test         # every guide file, the checks and the API routes
npm run build    # also type-checks
```

Both run on every pull request.

## Where things are

| | |
|---|---|
| `app/(site)` | Public pages and their styles |
| `components/Studio.tsx`, `Manager.tsx`, `GuideEditor.tsx` | The two leader screens and the form they share |
| `lib/prompt.ts` | What the AI is told. Change `PROMPT_VERSION` when you change it |
| `lib/gemini.ts` | Drafting, checking a draft against the transcript, and the pinned model |
| `lib/checks.ts` | Warnings that don't need AI: wrong passage, leftover `[brackets]`, misspelled series |
| `lib/session.ts`, `lib/auth.ts` | Google sign-in, the list of people, and the check every API route makes |
| `lib/github.ts`, `lib/inbox.ts` | Saving to the public and private repos |
| `lib/draft.ts` | Drafting when a transcript arrives on a Sunday |
| `lib/details.ts` | Filling in the preacher, series and part, with a note on why |
| `lib/weekly.ts`, `app/api/cron/weekly` | Monday's check |
| `lib/esv.mjs`, `scripts/fetch-passages.mjs` | Bible text, fetched before each build |
| `lib/handout*.ts(x)`, `app/download` | The PDF and Word version of each guide, made when the site builds |
| `next.config.mjs` | Redirects from old addresses (`aliases:` in a guide) |

## Worth knowing

- The PDF and Word files are rebuilt from the guide each time, so an edit changes them too. Copies people already
  downloaded don't change.
- A guide's file name is its address. Rename guides in `/manage`, which keeps the old link working.
- Edits keep any fields the form doesn't know about.
- If the ESV can't be reached, the build uses the text stored in the guide, or links to esv.org.
- SermonClipper sends to `POST /api/inbox` once and waits 10 seconds, so the reply goes out before drafting starts.
- Vercel skips the build unless `studio/` or `content/` changed.
