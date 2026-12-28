# HMCC Sermon Guides

Weekly sermon guides for personal study and Life Groups: <https://sermonguide-hmcc.vercel.app>

A sermon transcript arrives from SermonClipper, AI writes a draft, a leader checks and edits it,
and publishing puts it on the site a few minutes later.

| You want to | Go to |
|---|---|
| Write this week's guide | [docs/ADD-A-GUIDE.md](docs/ADD-A-GUIDE.md) |
| Look after the system, or fix it | [docs/HANDOVER.md](docs/HANDOVER.md) |
| Know what may be published about people | [docs/CONSENT-POLICY.md](docs/CONSENT-POLICY.md) |
| Change the code | [studio/README.md](studio/README.md) |

## What's here

- `content/`: one YAML file per guide. The file name is the web address. `_TEMPLATE.yaml` lists the fields.
- `studio/`: the website and the studio, one Next.js app on Vercel.
- `pages/`: the redirect at the old GitHub Pages address.
- `scripts/`: one-time jobs for moving transcripts to private storage.

**This repository is public.** Don't commit transcripts, drafts, passcodes or anything about a person
that isn't already on the site. Deleting a file later leaves it in the history.
