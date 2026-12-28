// A guide as Markdown: for pasting in an answer from another AI, and for copying a
// guide out. Anything not recognised is reported, never silently dropped.

import { CATEGORIES, cleanPart, emptyDraft, type Draft, type Meta } from "./studio";

export type ParsedGuide = {
  draft: Draft;
  meta: Partial<Pick<Meta, "series" | "part" | "date" | "preacher" | "scripture">>;
  ignored: string[]; // lines that didn't fit anywhere
};

const bullet = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/;
const plain = (s: string) => s.replace(/\*\*(.+?)\*\*/g, "$1").replace(/\s+/g, " ").trim();

export function parseGuideMarkdown(raw: string): ParsedGuide {
  const text = raw.replace(/\r\n?/g, "\n").replace(/^```\w*\s*$/gm, "");
  const draft = emptyDraft();
  const meta: ParsedGuide["meta"] = {};
  const ignored: string[] = [];
  let section = "";
  let category: (typeof CATEGORIES)[number] | null = null;
  let paragraph: string[] = [];

  const endParagraph = () => {
    const p = plain(paragraph.join(" "));
    paragraph = [];
    if (!p) return;
    if (section === "recap") draft.recap.push(p);
    else if (section === "one thing") draft.one_thing = [draft.one_thing, p].filter(Boolean).join(" ");
    else if (section === "next steps") draft.next_steps_intro = [draft.next_steps_intro, p].filter(Boolean).join(" ");
    else ignored.push(p);
  };

  for (const line of text.split("\n")) {
    const heading = /^(#{1,4})\s+(.*?)\s*#*$/.exec(line);
    if (heading) {
      endParagraph();
      const name = plain(heading[2]).replace(/:$/, "");
      const key = name.toLowerCase();
      const cat = CATEGORIES.find((c) => c.toLowerCase() === key);
      if (cat) {
        section = "questions";
        category = cat;
      } else if (/^(sermon )?recap$/.test(key)) section = "recap";
      else if (/^(the )?one thing$/.test(key)) section = "one thing";
      else if (/^discussion questions$/.test(key)) {
        section = "questions";
        category = null;
      } else if (/^next steps$/.test(key)) section = "next steps";
      else if (heading[1] === "#" && !section) {
        const m = /^(.*?)\s+[—–-]\s+(.*)$/.exec(name);
        meta.series = m ? m[1].trim() : name;
        if (m) meta.part = m[2].trim();
        section = "header";
      } else {
        section = "";
        ignored.push(name);
      }
      continue;
    }

    const field = /^\s*[*_]*(date|scripture|preacher)[*_]*\s*:[*_]*\s*(.+?)\s*[*_]*$/i.exec(line);
    if (field && (section === "header" || section === "")) {
      const key = field[1].toLowerCase() as "date" | "scripture" | "preacher";
      if (key !== "date" || /^\d{4}-\d{2}-\d{2}$/.test(field[2])) meta[key] = field[2];
      else ignored.push(line.trim());
      continue;
    }

    const item = bullet.exec(line);
    if (item && section === "questions" && category) draft.questions[category].push(plain(item[1]));
    else if (item && section === "next steps") {
      endParagraph();
      draft.next_steps.push(plain(item[1]));
    } else if (!line.trim()) endParagraph();
    else paragraph.push(line);
  }
  endParagraph();
  return { draft, meta, ignored };
}

export function draftToMarkdown(meta: Meta, draft: Draft): string {
  const part = cleanPart(meta.part);
  const out = [`# ${meta.series.trim() || "Guide"}${part ? ` — ${part}` : ""}`];
  if (meta.date) out.push(`Date: ${meta.date}`);
  if (meta.scripture.trim()) out.push(`Scripture: ${meta.scripture.trim()}`);
  if (meta.preacher.trim()) out.push(`Preacher: ${meta.preacher.trim()}`);
  out.push("", "## Recap", draft.recap.join("\n\n"), "", "## One Thing", draft.one_thing);
  out.push("", "## Discussion Questions");
  for (const c of CATEGORIES) {
    out.push(`### ${c}`, ...draft.questions[c].map((q) => `- ${q}`));
  }
  out.push("", "## Next Steps");
  if (draft.next_steps_intro.trim()) out.push(draft.next_steps_intro.trim(), "");
  out.push(...draft.next_steps.map((s) => `- ${s}`));
  return `${out.join("\n").trimEnd()}\n`;
}
