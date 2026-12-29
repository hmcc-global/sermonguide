import fs from "node:fs";
import path from "node:path";
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  LineRuleType,
  Packer,
  PageNumber,
  Paragraph,
  TabStopType,
  TextRun,
  type IParagraphOptions,
  type ParagraphChild,
} from "docx";
import { esvLink, type Guide } from "@/lib/guides";
import { CONTACT, ESV_NOTICE, handoutOf, verseRuns } from "@/lib/handout";

// The editable guide. Real heading styles and real numbered lists, and only fonts that Word
// already has, so a leader can change it without the layout falling apart.

const NAVY = "0C2966",
  BLUE = "2F62D0",
  MUTED = "595959",
  CORAL = "FF8069",
  RED = "C2412A";
const LOGO = path.join(process.cwd(), "assets", "hmcc-logo-navy.png");
const IN = 1440; // Word measures in twentieths of a point
const TEXT_WIDTH = 7 * IN;

const text = (t: string, more: object = {}) => new TextRun({ text: t, ...more });
const para = (children: ParagraphChild[], more: IParagraphOptions = {}) =>
  new Paragraph({ ...more, children });
const link = (to: string, label: string, more: object = {}) =>
  new ExternalHyperlink({ link: to, children: [text(label, { color: BLUE, ...more })] });
const heading = (t: string, more: IParagraphOptions = {}) =>
  para([text(t)], { heading: HeadingLevel.HEADING_1, ...more });
const small = { size: 14, color: MUTED };

const numbering = (reference: string) => ({
  reference,
  levels: [
    {
      level: 0,
      format: LevelFormat.DECIMAL,
      text: "%1.",
      alignment: AlignmentType.LEFT,
      style: { paragraph: { indent: { left: 400, hanging: 400 } }, run: { bold: true, color: BLUE } },
    },
  ],
});
const item = (t: string, reference: string) =>
  para([text(t)], { numbering: { reference, level: 0 }, spacing: { after: 80 }, keepLines: true });

export async function guideDocx(guide: Guide): Promise<Buffer> {
  const h = handoutOf(guide);
  const body: Paragraph[] = [
    para(
      [
        new ImageRun({
          type: "png",
          data: fs.readFileSync(LOGO),
          transformation: { width: 72, height: 28 },
          altText: { name: "HMCC", title: "HMCC", description: "HMCC logo" },
        }),
      ],
      { spacing: { after: 40 } },
    ),
    para([text(h.series)], { heading: HeadingLevel.TITLE }),
  ];
  if (h.part) body.push(para([text(h.part, { bold: true, size: 24 })], { spacing: { after: 60 } }));
  if (h.facts) body.push(para([text(h.facts, { color: MUTED })], { spacing: { after: 60 } }));
  if (h.video)
    body.push(
      para(
        [
          text("Watch the sermon: ", { color: MUTED }),
          link(h.video, h.video.replace(/^https:\/\/(www\.)?/, "")),
        ],
        { spacing: { after: 60 } },
      ),
    );

  if (h.sensitive) {
    body.push(
      para(
        [
          text(
            "This sermon touches on something painful. If you'd like to talk or pray with someone, reach out to a " +
              `pastor at ${CONTACT.email} or ${CONTACT.phone}. In an emergency, call 911. In the US, you can call or ` +
              "text 988 at any hour for crisis support.",
          ),
        ],
        { shading: { fill: "F1F5FF" }, spacing: { before: 160, after: 160 } },
      ),
    );
  }

  if (h.passage !== "none") {
    body.push(heading(`${h.passageTitle}${h.passage === "shown" ? " (ESV)" : ""}`));
    if (h.passage === "shown") {
      for (const p of h.verses) {
        body.push(
          para(
            verseRuns(p).map((r) =>
              r.verse ? text(`${r.text}\u00a0`, { superScript: true, bold: true, color: RED }) : text(r.text),
            ),
          ),
        );
      }
      body.push(
        para([text(`${ESV_NOTICE} `, small), link("https://www.esv.org", "www.esv.org", { size: 14 })]),
      );
    } else {
      body.push(
        para([
          text("Read this passage in your Bible or at "),
          link(esvLink(guide.scripture_ref || h.passageTitle), "esv.org"),
          text("."),
        ]),
      );
    }
  }

  if (h.recap.length) {
    body.push(heading("Sermon Recap"), ...h.recap.map((p) => para([text(p)])));
    if (h.oneThing) {
      body.push(
        para([text("One Thing: ", { bold: true }), text(h.oneThing)], {
          border: { left: { style: BorderStyle.SINGLE, size: 24, color: CORAL, space: 8 } },
          indent: { left: 200 },
          keepLines: true,
        }),
      );
    }
  }

  // As in the PDF, the questions start a new page so they can be printed alone.
  if (h.questions.length) {
    body.push(heading("Discussion Questions", { pageBreakBefore: true }));
    for (const { category, list } of h.questions) {
      body.push(
        para([text(category)], { heading: HeadingLevel.HEADING_2 }),
        ...list.map((q) => item(q, "questions")),
      );
    }
  }
  if (h.steps.length || h.stepsIntro) {
    body.push(heading("Next Steps"));
    if (h.stepsIntro) body.push(para([text(h.stepsIntro)]));
    if (h.stepsTitle) body.push(para([text(h.stepsTitle, { bold: true })], { keepNext: true }));
    body.push(...h.steps.map((t) => item(t, "steps")));
  }
  if (h.madeBy) {
    body.push(
      para([text(`${h.madeBy} Spot a mistake? Tell us at ${CONTACT.email}.`, small)], {
        spacing: { before: 200 },
      }),
    );
  }

  const font = "Calibri";
  const doc = new Document({
    title: h.title,
    creator: "Harvest Mission Community Church",
    subject: h.facts,
    styles: {
      default: {
        document: {
          run: { font, size: 21, language: { value: "en-US" } },
          paragraph: { spacing: { after: 100, line: 254, lineRule: LineRuleType.AUTO } },
        },
        title: {
          run: { font, size: 52, bold: true, color: NAVY, allCaps: true },
          paragraph: { spacing: { after: 40, line: 240, lineRule: LineRuleType.AUTO } },
        },
        heading1: {
          run: { font, size: 30, bold: true, color: NAVY },
          paragraph: { spacing: { before: 200, after: 80 }, keepNext: true },
        },
        heading2: {
          run: { font, size: 24, bold: true, color: "0C0C0C" },
          paragraph: { spacing: { before: 140, after: 50 }, keepNext: true },
        },
      },
    },
    numbering: { config: [numbering("questions"), numbering("steps")] },
    sections: [
      {
        properties: {
          page: {
            size: { width: 8.5 * IN, height: 11 * IN },
            margin: { top: 0.7 * IN, bottom: 0.85 * IN, left: 0.75 * IN, right: 0.75 * IN, footer: 0.4 * IN },
          },
        },
        footers: {
          default: new Footer({
            children: [
              para(
                [
                  link(h.url, h.url.replace(/^https?:\/\//, ""), { size: 16, color: MUTED }),
                  new TextRun({
                    ...small,
                    size: 16,
                    children: ["\tPage ", PageNumber.CURRENT, " of ", PageNumber.TOTAL_PAGES],
                  }),
                ],
                { tabStops: [{ type: TabStopType.RIGHT, position: TEXT_WIDTH }] },
              ),
            ],
          }),
        },
        children: body,
      },
    ],
  });
  return Packer.toBuffer(doc);
}
