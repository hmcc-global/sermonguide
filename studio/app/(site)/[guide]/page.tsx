import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  esvLink,
  factsOf,
  getGuide,
  humandate,
  listGuideParams,
  passageState,
  titleOf,
  versesHtml,
} from "@/lib/guides";
import { CONTACT, ESV_NOTICE, downloadName, downloadPath, madeBy, numberedQuestions } from "@/lib/handout";

export const dynamic = "force-static";
export const dynamicParams = false;

type Props = { params: Promise<{ guide: string }> };

export async function generateStaticParams() {
  return listGuideParams();
}

const load = async ({ params }: Props) => getGuide((await params).guide.replace(/\.html$/, ""));

export async function generateMetadata(props: Props): Promise<Metadata> {
  const g = await load(props);
  if (!g) return {};
  const title = titleOf(g);
  const description = [humandate(g.date), g.preacher, g.scripture_title].filter(Boolean).join(" · ");
  return {
    title,
    description,
    alternates: { canonical: `/${g.slug}.html` },
    openGraph: {
      title,
      description,
      type: "article",
      url: `/${g.slug}.html`,
      siteName: "HMCC Sermon Guides",
      images: [{ url: "/og.png", width: 1200, height: 630, alt: "HMCC Sermon Guides" }],
    },
    twitter: { card: "summary_large_image", title, description, images: ["/og.png"] },
    other: { "guide-version": g.version, "guide-passage": passageState(g) },
  };
}

export default async function GuidePage(props: Props) {
  const g = await load(props);
  if (!g) notFound();

  const reference = g.scripture_ref || g.scripture_title;
  const passage = passageState(g);
  const facts = factsOf(g);
  const questions = numberedQuestions(g);
  const steps = g.next_steps ?? [];

  return (
    <main className="wrap">
      <section className="hero">
        <h1>{g.series}</h1>
        {g.part && <div className="part">{g.part}</div>}
        {facts && <p className="facts">{facts}</p>}
        <p className="jump">
          {questions.length > 0 && <a href="#questions">Jump to questions</a>}
          {g.video_url && (
            <a href={g.video_url} target="_blank" rel="noopener">
              Watch the sermon
            </a>
          )}
        </p>
        <p className="downloads">
          <a href={downloadPath(g.slug, "pdf")} download={downloadName(g, "pdf")}>
            Download PDF
          </a>
          <a href={downloadPath(g.slug, "docx")} download={downloadName(g, "docx")}>
            Download Word
          </a>
        </p>
      </section>

      {g.sensitive && (
        <p className="care col">
          This sermon touches on something painful. If you&apos;d like to talk or pray with someone, reach
          out to a pastor at <a href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a> or{" "}
          <a href={`tel:${CONTACT.tel}`}>{CONTACT.phone}</a>. In an emergency, call 911. In the US, you can call
          or text 988 at any hour for crisis support.
        </p>
      )}

      {passage !== "none" && (
        <section className="block col passage" id="scripture">
          <p className="eyebrow">Scripture (ESV)</p>
          {g.scripture_title && <h2>{g.scripture_title}</h2>}
          {passage === "shown" ? (
            <>
              {g.scripture_passage!.map((p, i) => (
                <p key={i} dangerouslySetInnerHTML={{ __html: versesHtml(p) }} />
              ))}
              <p className="scripture-credit">
                {ESV_NOTICE}{" "}
                <a href="https://www.esv.org" target="_blank" rel="noopener">
                  www.esv.org
                </a>
              </p>
            </>
          ) : (
            <p>
              <a href={esvLink(reference!)} target="_blank" rel="noopener">
                Read {g.scripture_title ?? reference} at esv.org
              </a>
            </p>
          )}
        </section>
      )}

      {g.recap && g.recap.length > 0 && (
        <section className="block col recap" id="recap">
          <p className="eyebrow">Sermon Recap</p>
          {g.recap.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
          {g.one_thing && (
            <p className="one-thing">
              <strong>One Thing:</strong> {g.one_thing}
            </p>
          )}
        </section>
      )}

      {questions.length > 0 && (
        <section className="section" id="questions">
          <h2 className="section-title">
            Discussion{" "}
            <br />
            Questions
          </h2>
          <div className="dq">
            {questions.map(({ category, list, start }) => (
              <div className="cat" key={category}>
                <h3>{category}</h3>
                <ol start={start}>
                  {list.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </section>
      )}

      {(steps.length > 0 || g.next_steps_intro) && (
        <section className="section" id="next-steps">
          <h2 className="section-title">Next Steps</h2>
          <div className="col">
            {g.next_steps_intro && <p>{g.next_steps_intro}</p>}
            {g.next_steps_title && <p className="ns-sub">{g.next_steps_title}</p>}
            {steps.length > 0 && (
              <ol className="ns-list">
                {steps.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ol>
            )}
          </div>
        </section>
      )}

      {madeBy(g) && (
        <p className="made-by">
          {madeBy(g)} Spot a mistake? Tell us at <a href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a>.
        </p>
      )}

      {(g.newer || g.older) && (
        <nav className="guide-nav" aria-label="More guides">
          {g.newer ? (
            <a className="gn gn-prev" href={`/${g.newer.slug}.html`}>
              <span className="gn-dir">← Newer</span>
              <span className="gn-title">{titleOf(g.newer)}</span>
            </a>
          ) : (
            <span></span>
          )}
          {g.older ? (
            <a className="gn gn-next" href={`/${g.older.slug}.html`}>
              <span className="gn-dir">Older →</span>
              <span className="gn-title">{titleOf(g.older)}</span>
            </a>
          ) : (
            <span></span>
          )}
        </nav>
      )}
    </main>
  );
}
