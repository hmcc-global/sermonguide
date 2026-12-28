// What this week's guide is probably called, worked out from published guides.
// Always shown as a suggestion the leader confirms: checked against past guides,
// "same series, next part" is right about two times in three.

export type GuideSummary = {
  slug: string;
  series: string;
  part?: string;
  date?: string;
  preacher?: string;
  scripture?: string;
};

export type Suggestions = {
  series: string[]; // most recent first
  preachers: string[]; // most recent first
  next: { series: string; part: string; because: string } | null;
};

const partNumber = (part?: string): number | null => {
  const m = /^part\s+(\d+)\b/i.exec(part ?? "");
  return m ? Number(m[1]) : null;
};

const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;

function uniqueRecent(values: (string | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    const key = v?.trim().toLowerCase();
    if (!v || !key || seen.has(key)) continue;
    seen.add(key);
    out.push(v.trim());
  }
  return out;
}

export function suggest(guides: GuideSummary[], sermonDate: string): Suggestions {
  const dated = guides
    .filter((g) => g.date)
    .sort((a, b) => (a.date! < b.date! ? 1 : a.date! > b.date! ? -1 : 0));
  const earlier = dated.filter((g) => !sermonDate || g.date! < sermonDate);

  // One-off Sundays interrupt a series, so look past them, but not far.
  const last = earlier.find(
    (g) => partNumber(g.part) !== null && (!sermonDate || daysBetween(g.date!, sermonDate) <= 28),
  );
  const n = last ? partNumber(last.part) : null;

  return {
    series: uniqueRecent(dated.map((g) => g.series)),
    preachers: uniqueRecent(dated.map((g) => g.preacher)),
    next:
      last && n !== null
        ? { series: last.series, part: `Part ${n + 1}`, because: `The last guide was Part ${n}.` }
        : null,
  };
}
