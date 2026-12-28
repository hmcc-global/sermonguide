"use client";

import { useState } from "react";

type Row = {
  slug: string;
  series: string;
  part?: string;
  date: string;
  preacher?: string;
  scripture?: string;
};

// Every guide, grouped by series. The whole list is in the page itself, so it works
// without JavaScript; typing in the box only hides rows.
export function GuideIndex({ guides }: { guides: Row[] }) {
  const [query, setQuery] = useState("");
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = guides.filter((g) => {
    const text = [g.series, g.part, g.date, g.preacher, g.scripture].join(" ").toLowerCase();
    return words.every((w) => text.includes(w));
  });

  const groups = new Map<string, Row[]>();
  for (const g of matches) groups.set(g.series, [...(groups.get(g.series) ?? []), g]);

  return (
    <>
      <div className="filter">
        <label htmlFor="filter">Find a guide</label>
        <input
          id="filter"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Series, passage or preacher"
          autoComplete="off"
        />
      </div>
      <p className="filter-count" role="status">
        {words.length > 0 &&
          (matches.length === 0
            ? "No guides match. Try a book of the Bible or a series name."
            : `${matches.length} ${matches.length === 1 ? "guide" : "guides"}`)}
      </p>

      {[...groups].map(([series, list]) => (
        <section className="series" key={series}>
          <h2>{series}</h2>
          <ul className="guide-list">
            {list.map((g) => (
              <li key={g.slug}>
                <a href={`/${g.slug}.html`}>
                  <span className="g-date">{g.date}</span>
                  <span className="g-body">
                    <span className="g-title">{g.part || g.scripture || g.series}</span>
                    <span className="g-meta">
                      {[g.part ? g.scripture : null, g.preacher].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
