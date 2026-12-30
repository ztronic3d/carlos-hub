// "Email my stage crew that rehearsal moved": Jarvis writes it and the laptop opens it as a draft.
// Nothing is sent or saved here, and no Google key is needed. Zara reads it and presses Send or Save.
const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[]) =>
  ({ type: "function", function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } } });
const text = { type: "string" };

export const DRAFT_TOOLS = [
  tool("draft_email", "Open a new Gmail draft on the laptop, written for Zara. Nothing is sent. Give 'to' only as an email address Zara said; otherwise leave it out.", { to: text, subject: text, body: text }, ["subject", "body"]),
  tool("draft_event", "Open a new Google Calendar event on the laptop, filled in. Nothing is saved. start is Eastern time as YYYY-MM-DDTHH:MM. Only use a date and time Zara gave.", { title: text, start: text, minutes: { type: "number" }, details: text }, ["title", "start"]),
];

export function draft(name: string, a: Record<string, unknown>): { say: string; link: string } {
  const s = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
  if (name === "draft_email") {
    const to = s(a.to, 200), q = new URLSearchParams({ view: "cm", fs: "1", su: s(a.subject, 200), body: s(a.body, 1500) });
    if (/^[^\s@,]+@[^\s@,]+\.[a-z]{2,}$/i.test(to)) q.set("to", to);
    return { say: "I opened the email as a draft. Check it and press Send yourself.", link: "https://mail.google.com/mail/?" + q };
  }
  const m = s(a.start, 30).match(/^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)/);
  if (!m) throw new Error("Ask Zara for the date and time");
  const begin = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]), length = Math.min(Math.max(Number(a.minutes) || 60, 5), 24 * 60);
  const stamp = (t: number) => new Date(t).toISOString().replace(/[-:]/g, "").slice(0, 15);
  const q = new URLSearchParams({ action: "TEMPLATE", text: s(a.title, 200), dates: `${stamp(begin)}/${stamp(begin + length * 60_000)}`, details: s(a.details, 1000), ctz: "America/New_York" });
  return { say: "I opened the event. Check it and press Save yourself.", link: "https://calendar.google.com/calendar/render?" + q };
}
