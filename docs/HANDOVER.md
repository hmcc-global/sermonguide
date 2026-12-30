# Handover

Everything someone needs to take this over. Names, passwords and account owners are **not** here,
because this repository is public. Keep those in the church's password manager.

## How it works

1. **SermonClipper** (a separate project) sends the sermon transcript to the studio.
2. The studio saves it in the **private** GitHub repo. If it's a full sermon arriving on a Sunday (Ann Arbor
   time), **Gemini** drafts a guide, then checks the draft against the transcript, and **Resend** emails the
   reviewer. On other days it waits for someone to press **Write the draft**.
3. A leader reviews it at `/create` and publishes. That saves a file in this repo.
4. **Vercel** sees the new file and rebuilds the site, fetching the Bible text from the **ESV API**.
5. On Monday the studio checks that Sunday has a guide, and emails only if something is wrong.

## Accounts to hand over

| Account | What it does | If it lapses |
|---|---|---|
| GitHub (`hmcc-global`) | Stores guides and transcripts | Nothing can be saved or published |
| Vercel | Runs the site and studio | The site goes down |
| Google Cloud | Lets people sign in to the studio | Nobody can open the studio |
| Google AI Studio (billing on) | Writes drafts | Use a blank guide until it's fixed |
| ESV API | Bible text | Guides link to esv.org instead |
| Resend | Emails | No emails; everything else works |
| SermonClipper | Sends transcripts | Paste a transcript or upload audio |

Each needs at least two people who can sign in.

## Each week

- The reviewer publishes the guide. See [ADD-A-GUIDE.md](ADD-A-GUIDE.md).
- If Monday's email arrives, do what it says.

## Each year

- **Renew the GitHub token before it expires.** Put the date in a shared calendar. When it lapses the
  studio says it can't reach the guide storage.
- Check the lists of leaders and admins, and take people off as soon as they step down.
- Check that the AI model in use hasn't been retired.

## When something breaks

| What you see | What to do |
|---|---|
| "Can't reach the guide storage" | The token has expired or lost access. Make a new one and update `GITHUB_TOKEN`. |
| Someone can't sign in | Check their full @hmcc.net address is in `STUDIO_LEADERS` or `STUDIO_ADMINS`, then redeploy. |
| Google says `redirect_uri_mismatch` | The address in the Google client must match the site's exactly. See below. |
| No transcript arrived | Check SermonClipper. Its key must match `INBOX_TOKEN`. |
| The draft fails every time | Check Gemini billing. If the model was retired, set `GEMINI_MODEL` to a current one. |
| A guide says "Read … at esv.org" with no text | Check the reference in `/manage`, then `ESV_API_KEY`, then redeploy. |
| "Going live" never finishes | In Vercel, open the latest deployment and read the error. |
| A bad guide is live | Edit or delete it in `/manage`. If the site is broken, use Vercel's **Instant Rollback**. |
| Something private was published | Delete it in `/manage`, then treat it as seen: the text stays in this repo's public history. |

Settings are in Vercel under **Settings > Environment Variables**. Changes need a redeploy.
[studio/.env.example](../studio/.env.example) explains each one.

## Rules that must not be broken

- **Never send text from the ESV API to an AI.** Crossway's terms forbid it. The AI is given only the
  reference, and the site adds the verses. The draft request in [CROSSWAY-REQUEST.md](CROSSWAY-REQUEST.md)
  asks about verses read aloud in the sermon.
- Keep the ESV copyright notice and the link to www.esv.org on every page that shows the text.
- Keep billing on for the Gemini project. Without it, Google may use the transcripts to improve its products.

## Who can use the studio

Two lists in Vercel, with full @hmcc.net addresses separated by commas:

- `STUDIO_LEADERS`: can draft and publish at `/create`
- `STUDIO_ADMINS`: can do that, and edit, rename and delete at `/manage`

After changing a list, redeploy. Someone taken off is out as soon as that finishes. The lists aren't kept in
this repo because it's public.

## Setting up Google sign-in

Do this once. Until step 4 is live, the old passcodes keep working.

1. In [Google Cloud](https://console.cloud.google.com), signed in with an **@hmcc.net** account, create a project.
   Open **Google Auth Platform** and set the audience to **Internal**, so Google itself turns away other accounts.
2. Under **Clients**, create a **Web application** client. Add this **authorized redirect URI**, exactly:
   `https://sermonguide-hmcc.vercel.app/api/auth/callback`
3. In Vercel, add `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `STUDIO_ADMINS` and `STUDIO_LEADERS`. Choose **all
   environments**, so previews refuse passcodes too. (Google sign-in itself works only on the main address.)
4. Redeploy and sign in at `/manage`. To go back to passcodes, remove `GOOGLE_CLIENT_ID` and redeploy.
5. Give SermonClipper its own key: put the same long random value in `INBOX_TOKEN` here and in SermonClipper's
   settings, redeploy, and check that a transcript arrives.
6. Delete `APP_PASSCODE` and `ADMIN_PASSCODE` from Vercel and redeploy.
7. Make a new `GITHUB_TOKEN`, redeploy, then delete the old one on GitHub. Vercel keeps earlier versions of the
   site online with their old settings, and those still accept the old passcodes. Without a working token they
   can't read or change anything.

## Setting up private storage

Do this once, in this order. Until it's done, transcripts are public and drafts aren't written on arrival.

1. Create a **private** repo in `hmcc-global`, for example `sermonguide-private`.
2. Give the studio's GitHub token access to that repo too, with Contents set to read and write. If the
   token can't be changed, make a new one that covers both repos and update `GITHUB_TOKEN`.
3. Run `scripts/move-to-private.sh hmcc-global/sermonguide-private`. It copies everything across and
   opens a pull request that removes it from here. Don't merge that yet.
4. In Vercel, set `GITHUB_PRIVATE_REPO` to `sermonguide-private` and redeploy.
5. Open `/create` and check that waiting sermons still show. Then merge the pull request.
6. Decide whether to erase the old copies from this repo's history. That is permanent. Running
   `scripts/erase-public-history.sh` on its own only practises, and the top of the file explains the rest.

Keep **this** repo public: Vercel's free plan can't deploy a private repo that belongs to an organization.
