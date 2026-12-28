import type { Metadata } from "next";
import { GuideIndex } from "@/components/GuideIndex";
import { factsOf, humandate, loadAllGuides, titleOf } from "@/lib/guides";

export const dynamic = "force-static";
export const metadata: Metadata = { alternates: { canonical: "/" } };

export default async function IndexPage() {
  const guides = await loadAllGuides();
  const latest = guides[0];
  const rows = guides.map((g) => ({
    slug: g.slug,
    series: g.series,
    part: g.part,
    date: humandate(g.date),
    preacher: g.preacher,
    scripture: g.scripture_title,
  }));

  return (
    <main className="wrap">
      <section className="index-hero">
        <h1>Sermon Guides</h1>
        <div className="tag">Weekly guides for personal study &amp; Life Groups</div>
      </section>

      {latest && (
        <a className="latest" href={`/${latest.slug}.html`}>
          <span className="eyebrow">Latest guide</span>
          <span className="latest-title">{titleOf(latest)}</span>
          <span className="latest-facts">{factsOf(latest)}</span>
          {latest.one_thing && <span className="latest-one">{latest.one_thing}</span>}
        </a>
      )}

      <GuideIndex guides={rows} />
    </main>
  );
}
