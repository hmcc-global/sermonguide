// Email to the people who look after the guides, sent with Resend's API. Optional:
// without RESEND_API_KEY and NOTIFY_EMAIL nothing is sent. Never put transcript
// text, a draft or a passcode in a message.

export async function sendMail(subject: string, text: string): Promise<boolean> {
  const key = process.env.RESEND_API_KEY?.trim();
  const to = (process.env.NOTIFY_EMAIL ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!key || !to.length) return false;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.NOTIFY_FROM?.trim() || "Sermon Guides <onboarding@resend.dev>",
        to,
        subject,
        text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error(`[notify] email was refused (${res.status})`);
    return res.ok;
  } catch (e) {
    console.error("[notify] could not send email", e);
    return false;
  }
}
