import type { GuideSummary } from "./suggest";

/** The most recent Sunday as YYYY-MM-DD, counting today. */
export function lastSunday(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  return d.toISOString().slice(0, 10);
}

export function weeklyProblems(x: {
  sunday: string;
  guides: GuideSummary[];
  waiting: { date?: string; title: string }[];
  latestPassage: "shown" | "missing" | "none" | "unknown";
}): string[] {
  const out: string[] = [];
  if (!x.guides.some((g) => g.date && g.date >= x.sunday)) {
    const arrived = x.waiting.some((w) => w.date && w.date >= x.sunday);
    out.push(
      arrived
        ? `Sunday's sermon (${x.sunday}) has arrived but its guide isn't published yet.`
        : `There's no guide for Sunday ${x.sunday}, and no transcript has arrived. If there was no sermon to cover, ignore this.`,
    );
  }
  if (x.latestPassage === "missing") {
    out.push("The newest guide is live, but its Scripture passage didn't load. Check the reference, then rebuild the site.");
  }
  return out;
}
