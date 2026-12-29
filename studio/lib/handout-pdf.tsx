import path from "node:path";
import type { ComponentProps, ReactNode } from "react";
import {
  Canvas,
  Document,
  Font,
  Image,
  Link,
  Page,
  StyleSheet,
  Text,
  View,
  renderToBuffer,
} from "@react-pdf/renderer";
import { esvLink, type Guide } from "@/lib/guides";
import { CONTACT, ESV_NOTICE, handoutOf, numberedQuestions, verseRuns } from "@/lib/handout";

// The printable guide. Two-sided on one sheet for most sermons: the passage and recap on
// the front, and the questions always start a new page so a leader can print just that one.

const font = (name: string) => path.join(process.cwd(), "node_modules", "@fontsource", name);
Font.register({
  family: "Inter",
  fonts: [400, 600, 700].map((w) => ({
    src: font(`inter/files/inter-latin-${w}-normal.woff`),
    fontWeight: w,
  })),
});
Font.register({ family: "Bebas", src: font("bebas-neue/files/bebas-neue-latin-400-normal.woff") });
Font.registerHyphenationCallback((word) => [word]);

const LOGO = path.join(process.cwd(), "assets", "hmcc-logo-navy.png");
const INK = "#0c0c0c",
  MUTED = "#595959",
  RULE = "#d5d5d5",
  NAVY = "#0c2966",
  BLUE = "#2f62d0",
  CORAL = "#ff8069";

// The library multiplies lineHeight by the fontSize set on the same element, or by 18 if there
// isn't one, so the two always go together. Set on the page, they break the live page number.
const LEADING = 1.5;

const s = StyleSheet.create({
  page: { paddingTop: 44, paddingBottom: 62, paddingHorizontal: 54, fontFamily: "Inter", color: INK },
  head: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    borderBottomWidth: 1.5,
    borderBottomColor: NAVY,
    paddingBottom: 10,
  },
  headText: { flex: 1, paddingRight: 24 },
  logo: { width: 74, height: 28.8, marginTop: 2 },
  title: { fontFamily: "Bebas", fontSize: 32, lineHeight: 1, color: NAVY },
  part: { fontWeight: 600, fontSize: 11, lineHeight: 1.35, marginTop: 3 },
  facts: { lineHeight: LEADING, color: MUTED, fontSize: 9.5, marginTop: 4 },
  h2: { fontFamily: "Bebas", fontSize: 19, lineHeight: 1.1, color: NAVY, marginBottom: 6, marginTop: 14 },
  gap: { marginTop: 6 },
  verse: { fontSize: 6.5, fontWeight: 700, color: "#c2412a", verticalAlign: "super" },
  credit: { fontSize: 6.5, lineHeight: 1.4, color: MUTED, marginTop: 7 },
  one: { borderLeftWidth: 3, borderLeftColor: CORAL, paddingLeft: 10, marginTop: 10 },
  bold: { fontWeight: 700 },
  link: { color: BLUE, textDecoration: "none" },
  care: { backgroundColor: "#f1f5ff", padding: 10, marginTop: 14 },
  cat: { flexDirection: "row", borderTopWidth: 0.75, borderTopColor: RULE, paddingTop: 8, paddingBottom: 5 },
  catName: { width: 104, fontFamily: "Bebas", fontSize: 14, lineHeight: 1.1, letterSpacing: 0.4 },
  catList: { flex: 1 },
  item: { flexDirection: "row", marginBottom: 5 },
  num: { width: 20, fontWeight: 700, color: BLUE },
  itemText: { flex: 1 },
  notes: { flexGrow: 1, marginTop: 4 },
  foot: {
    position: "absolute",
    bottom: 28,
    left: 54,
    right: 54,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 7.5,
    color: MUTED,
  },
});

// Two traps in how the library breaks pages. If a block fits but its bottom margin doesn't, or
// if a paragraph would leave one line over, the whole block moves and leaves a nearly blank
// page behind. So spacing always goes above a block, and paragraphs may break after any line.
const ANY_BREAK = { orphans: 1, widows: 1 };

// Must sit directly on the page, not inside a View: only then can the library move it to the
// next page along with the text it introduces.
const Heading = ({ children }: { children: ReactNode }) => (
  <Text style={s.h2} minPresenceAhead={40}>
    {children}
  </Text>
);

type Type = { fontSize: number; lineHeight: number };

function Item({ n, text, type }: { n: number; text: string; type: Type }) {
  return (
    <View style={s.item} wrap={false}>
      <Text style={[s.num, type]}>{n}.</Text>
      <Text style={[s.itemText, type]}>{text}</Text>
    </View>
  );
}

const LINE_GAP = 23;
type Paint = NonNullable<ComponentProps<typeof Canvas>["paint"]>;
const ruledLines: Paint = (pen, width, height) => {
  if (height < LINE_GAP * 3) return null; // too little room to be useful
  pen.lineWidth(0.5).strokeColor("#b9b9b9");
  for (let y = LINE_GAP; y <= height; y += LINE_GAP) pen.moveTo(0, y).lineTo(width, y).stroke();
  return null;
};

function Handout({ guide, size }: { guide: Guide; size: number }) {
  const h = handoutOf(guide);
  const type: Type = { fontSize: size, lineHeight: LEADING };
  const foot = (
    <View style={s.foot} fixed>
      <Link src={h.url} style={{ color: MUTED, textDecoration: "none" }}>
        {h.url.replace(/^https?:\/\//, "")}
      </Link>
      <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
    </View>
  );
  const steps = (h.steps.length > 0 || h.stepsIntro) && (
    <>
      <Heading>Next Steps</Heading>
      {h.stepsIntro && <Text style={type}>{h.stepsIntro}</Text>}
      {h.stepsTitle && <Text style={[s.bold, type, { marginVertical: 6 }]}>{h.stepsTitle}</Text>}
      {h.steps.map((t, i) => (
        <Item key={i} n={i + 1} text={t} type={type} />
      ))}
    </>
  );
  const madeBy = h.madeBy && (
    <Text style={s.credit}>
      {h.madeBy} Spot a mistake? Tell us at {CONTACT.email}.
    </Text>
  );
  const split = h.questions.length > 0;

  return (
    <Document title={h.title} author="Harvest Mission Community Church" subject={h.facts} language="en-US">
      <Page size="LETTER" style={s.page}>
        <View style={s.head}>
          <View style={s.headText}>
            <Text style={s.title}>{h.series}</Text>
            {h.part && <Text style={s.part}>{h.part}</Text>}
            {h.facts && <Text style={s.facts}>{h.facts}</Text>}
            {h.video && (
              <Text style={s.facts}>
                Watch the sermon:{" "}
                <Link src={h.video} style={s.link}>
                  {h.video.replace(/^https:\/\/(www\.)?/, "")}
                </Link>
              </Text>
            )}
          </View>
          {/* eslint-disable-next-line jsx-a11y/alt-text -- a PDF image has no alt */}
          <Image src={LOGO} style={s.logo} />
        </View>

        {h.sensitive && (
          <Text style={[s.care, type]}>
            This sermon touches on something painful. If you&apos;d like to talk or pray with someone, reach
            out to a pastor at {CONTACT.email} or {CONTACT.phone}. In an emergency, call 911. In the US, you
            can call or text 988 at any hour for crisis support.
          </Text>
        )}

        {h.passage !== "none" && (
          <>
            <Heading>
              {h.passageTitle}
              {h.passage === "shown" ? " (ESV)" : ""}
            </Heading>
            {h.passage === "shown" ? (
              <>
                {h.verses.map((p, i) => (
                  <Text key={i} style={[i > 0 ? s.gap : {}, type]} {...ANY_BREAK}>
                    {verseRuns(p).map((r, j) =>
                      r.verse ? (
                        <Text key={j} style={s.verse}>
                          {r.text}{" "}
                        </Text>
                      ) : (
                        r.text
                      ),
                    )}
                  </Text>
                ))}
                <Text style={s.credit}>
                  {ESV_NOTICE}{" "}
                  <Link src="https://www.esv.org" style={s.link}>
                    www.esv.org
                  </Link>
                </Text>
              </>
            ) : (
              <Text style={type}>
                Read this passage in your Bible or at{" "}
                <Link src={esvLink(guide.scripture_ref || h.passageTitle)} style={s.link}>
                  esv.org
                </Link>
                .
              </Text>
            )}
          </>
        )}

        {h.recap.length > 0 && (
          <>
            <Heading>Sermon Recap</Heading>
            {h.recap.map((p, i) => (
              <Text key={i} style={[i > 0 ? s.gap : {}, type]} {...ANY_BREAK}>
                {p}
              </Text>
            ))}
            {h.oneThing && (
              <View style={s.one} wrap={false}>
                <Text style={type}>
                  <Text style={s.bold}>One Thing: </Text>
                  {h.oneThing}
                </Text>
              </View>
            )}
          </>
        )}
        {!split && steps}
        {!split && madeBy}
        {foot}
      </Page>

      {split && (
        <Page size="LETTER" style={s.page}>
          <Text style={[s.facts, { marginTop: 0, marginBottom: 6 }]}>{h.title}</Text>
          <Text style={[s.h2, { fontSize: 24, marginTop: 0 }]}>Discussion Questions</Text>
          <View>
            {h.questions.map(({ category, list, start }) => (
              <View key={category} style={s.cat} wrap={false}>
                <Text style={s.catName}>{category}</Text>
                <View style={s.catList}>
                  {list.map((q, i) => (
                    <Item key={i} n={start + i} text={q} type={type} />
                  ))}
                </View>
              </View>
            ))}
          </View>
          {steps}
          {madeBy}
          {/* Whatever is left of the page is for writing on. */}
          <Canvas style={s.notes} paint={ruledLines} />
          {foot}
        </Page>
      )}
    </Document>
  );
}

// Sizes to try. Inter is a large face: 9pt reads like 10.5pt Times.
const SIZES = [10, 9.5, 9];
export const pageCount = (pdf: Buffer) => pdf.toString("latin1").match(/\/Type \/Page\b/g)?.length ?? 0;

export const pdfAtSize = (guide: Guide, size: number): Promise<Buffer> =>
  renderToBuffer(<Handout guide={guide} size={size} />);

/** The largest text that uses the fewest pages, so a few leftover lines never cost a sheet. */
export async function guidePdf(guide: Guide): Promise<Buffer> {
  const fewest = numberedQuestions(guide).length ? 2 : 1;
  let best: Buffer | null = null;
  for (const size of SIZES) {
    const pdf = await pdfAtSize(guide, size);
    if (!best || pageCount(pdf) < pageCount(best)) best = pdf;
    if (pageCount(best) <= fewest) break;
  }
  return best!;
}
