// The one set of writing rules, used for the built-in draft and for the prompt a
// leader can copy into another AI. Bump PROMPT_VERSION when the rules change.

export const PROMPT_VERSION = "2026-12-30";

const RULES = `RECAP. Exactly 4 paragraphs, 350 to 450 words in total.
- A warm, clear narrative, like explaining the sermon to a friend who missed Sunday. Not bullets, not an outline.
- Open with the sermon's idea or its first story. Do not open with series housekeeping such as "Continuing the series" or "This week".
- Then walk through the passage and the main points with their key illustrations, and finish with the application the preacher closed on. If the preacher ends on a warning, a promise or a wider hope, keep it. Do not drop a main point to save words; drop an extra illustration instead.
- Mention Scripture by reference and paraphrase it. Never write out the passage; the site adds it.
- Keep the preacher's own strength of claim. If they said "maybe", "perhaps" or "often", keep it. Do not turn a possibility into a fact or an example into a rule.
- If the preacher was quoting or retelling someone else, say so. If you are not sure how a name is spelled, write "one author" or "a friend" instead of guessing.

ONE THING. The core takeaway in a single sentence. If the preacher stated a "one thing" or bottom line, use their wording as closely as you can.

PEOPLE'S PRIVACY. This is published on the open web.
- Never include health, family, money, immigration or relationship details about anyone other than the preacher, even without a name.
- Stories the preacher tells about their own life may be mentioned briefly and kindly.
- Do not name members of the congregation.

WRITING STYLE.
- Plain, friendly, church-bulletin reading level. No academic or heavy theological language.
- Vary sentence length. Do not over-qualify. Do not use em dashes; use commas, periods, or a new sentence.
- Describe what was said, not how well it was said. No praise of the preaching, no hype ("a powerful reminder", "sobering"), no commentary on the sermon's structure.

DISCUSSION QUESTIONS. Exactly 2 in each category. Every question is ONE sentence of roughly 10 to 25 words that asks exactly one thing. Never name the preacher or refer to "the sermon" in a question.
- Connecting: light and easy. Anyone can answer without having heard the sermon and without sharing anything personal. Find an angle that suits this theme, not a stock icebreaker.
- Considering: about the main passage, and only verses inside it, because those are the verses printed on the page. The first question helps people notice something in the text. The second asks what it means or why it matters, and must not be answerable by reading a phrase aloud. The two must use different verses.
- Confessing: one honest, inward question about where this hits home.
- Committing: one specific step someone could actually take. Vary how these start; at most one may begin with "What is one" or "Who is one", and not every one needs "this week".

NEXT STEPS. Exactly 3, each one short line, drawn from the sermon. If the preacher gave explicit challenges, use those.

Base everything strictly on the transcript. Do NOT invent quotes, Scripture, statistics or stories. If the transcript is messy, ignore filler and tangents. If there is no clear passage, ask the Considering questions about the ideas instead.`;

const SCRIPTURE_RULE = `SCRIPTURE. The main passage the preacher teaches from, as one standard reference such as "Luke 2:1-20", "Song of Songs 4:12-5:1" or "Titus 2". Use the range the preacher announces or reads aloud, usually near the start. If several are read, give the main one. If you cannot tell, use an empty string. Never guess.`;

const CAREFUL = `

THIS SERMON DEALS WITH A SENSITIVE SUBJECT. A leader has asked for extra care.
- Return empty lists for every discussion question category and for next_steps. A leader will write those by hand.
- Keep the recap factual, gentle and short, 2 to 4 paragraphs. Do not name or hint at the identity of anyone involved. Do not speculate, and do not describe harm in detail.
- If the preacher offered pastoral care, counselling or a way to come forward, include it clearly.`;

export type PromptInput = {
  scripture?: string;
  recentQuestions?: string[];
  sensitive?: boolean;
  /** Names used on past guides. When given, the AI also reports who preached and the series. */
  known?: { preachers: string[]; series: string[] };
};

const heardRule = ({ preachers, series }: NonNullable<PromptInput["known"]>) => `HEARD. Separately from the guide, report what the transcript says about the preacher and the series. A leader checks it. Use empty strings when it isn't said. Never guess.
- preacher: only if the person preaching says their own name, as in "my name is" or "I'm". Give the matching name from this list, exactly as written: ${preachers.join("; ") || "(empty)"}. If two could match, use what else they say about themselves; if it is still unclear or they aren't listed, use an empty string. Someone they thank or mention is not the preacher.
- preacher_quote: 5 to 20 words copied exactly from the transcript where they say it.
- series: the name of the sermon series this message belongs to, if it is said. Not the title of this one message, and not "Sunday Celebration", which is what the church calls its service. Recent series, for spelling: ${series.join("; ") || "(none)"}.
- series_quote: 5 to 20 words copied exactly from the transcript that include the series name.
- starts_series: true only if the preacher says this message begins a new series.`;

export function guidePrompt({ scripture, recentQuestions, sensitive, known }: PromptInput): string {
  const parts = [
    `You write the weekly sermon recap and small-group discussion guide for HMCC (Harvest Mission Community Church). Write plainly and specifically, so it could only be about THIS sermon. A church leader reviews it before it is published.

The title, date and preacher are handled separately. Return a JSON object with: scripture, recap (list of paragraphs), one_thing, discussion_questions (Connecting, Considering, Confessing, Committing), next_steps, ${known ? "sensitive_topic and heard" : "and sensitive_topic"}.

THE PREACHER. Wherever you name the person preaching this sermon, write exactly [Preacher], with the brackets, and nothing else. Do not add a title to it and do not guess the name. Use a real name only for other people the preacher mentions.

${SCRIPTURE_RULE}${
      scripture ? `\nA leader has already entered: ${scripture}. If the preacher clearly teaches from a different passage, return the one actually preached.` : ""
    }`,
    RULES,
    `SENSITIVE_TOPIC. true if the sermon deals at length with abuse, suicide, self-harm, sexual misconduct, a recent death, church discipline or wrongdoing by a leader. Otherwise false.`,
  ];
  if (known) parts.push(heardRule(known));
  if (recentQuestions?.length) {
    parts.push(
      `ALREADY ASKED in recent weeks. Do not repeat or lightly reword any of these:\n${recentQuestions
        .map((q) => `- ${q}`)
        .join("\n")}`,
    );
  }
  return parts.join("\n\n") + (sensitive ? CAREFUL : "");
}

/** The same rules for pasting into another AI, which answers in Markdown. */
export function externalPrompt(transcript: string): string {
  return `You write a sermon recap and small-group discussion guide for a church, from the transcript below. A leader reviews it before it is published.

Reply with Markdown in EXACTLY this structure, with these headings in this order, and nothing before or after it:

## Recap
Four paragraphs, with a blank line between them.
## One Thing
One sentence.
## Discussion Questions
### Connecting
- Two questions
### Considering
- Two questions
### Confessing
- Two questions
### Committing
- Two questions
## Next Steps
- Three steps

Wherever you name the person preaching, write exactly [Preacher], with the brackets.

${RULES}

--- TRANSCRIPT ---

${transcript.trim()}`;
}
