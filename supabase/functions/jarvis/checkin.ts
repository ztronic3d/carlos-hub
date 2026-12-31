// The morning check-in: one text about what is stuck, due or waiting for Zara. No AI, and no text when there is nothing to say.
// The database asks every 15 minutes (supabase/jarvis-checkin.sql); this decides if it is time.
import { asksZara, jobName } from "./jobs.ts";
import { byDue, day, type Store } from "./brain.ts";

export const CHECKIN_AT = "07:15"; // Eastern, until Zara picks another time
const LATE = 120; // minutes after that time when it is no longer worth sending
const AGAIN = 3; // days before the same news is sent again

type Saved = { at?: string; off?: boolean; day?: string; key?: string; sent?: string };
const load = async (store: Store): Promise<Saved> => JSON.parse((await store.setting("checkin")) ?? "{}");
const save = (store: Store, s: Saved) => store.saveSetting("checkin", JSON.stringify(s));
const minutes = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const clock = (now: Date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
};
const spoken = (t: string) => `${+t.slice(0, 2) % 12 || 12}:${t.slice(3)} ${+t.slice(0, 2) < 12 ? "AM" : "PM"}`;
const some = (lines: string[]) => lines.slice(0, 3).join("; ") + (lines.length > 3 ? `; and ${lines.length - 3} more` : "");

export async function whatNeedsZara(store: Store, now: Date, texting: boolean): Promise<{ text: string; key: string } | null> {
  const today = clock(now).date, tomorrow = clock(new Date(now.getTime() + 86_400_000)).date;
  const [jobs, paused] = await Promise.all([store.jobs(), store.teamPaused()]);
  const stuck = jobs.filter((j) => j.kind === "task" && j.status === "blocked");
  // While the team is paused, the questions on the hub wait too. A job that needs an OK always counts.
  const waiting = jobs.filter((j) => j.status === "needs_approval" || (j.kind === "item" && !paused));
  const due = jobs.filter((j) => j.kind === "task" && j.assigned_to === "Zara" && !["blocked", "needs_approval"].includes(j.status) && !!j.due && j.due <= tomorrow).sort(byDue);
  if (!stuck.length && !waiting.length && !due.length) return null;
  const parts = [];
  if (stuck.length) {
    parts.push(`Stuck: ${some(stuck.map((j) => {
      const since = Date.parse(j.updated_at), days = Number.isNaN(since) ? 0 : daysBetween(clock(new Date(since)).date, today);
      return jobName(j) + (days > 0 ? ` (${days} ${days === 1 ? "day" : "days"})` : "");
    }))}.${texting && stuck.some(asksZara) ? ` Text "what do you need" and I'll ask you.` : ""}`);
  }
  if (due.length) parts.push(`Due: ${some(due.map((j) => `${jobName(j)}, ${j.due! < today ? "was due " + day(j.due!) : j.due === today ? "today" : "tomorrow"}`))}.`);
  if (waiting.length) parts.push(`Waiting for you: ${some(waiting.map(jobName))}.${texting && waiting.some((j) => j.kind === "task") ? ` You can just say "yes to" and which one, or tell me what to change.` : ""}`);
  const key = [...stuck, ...due, ...waiting].map((j) => `${j.kind[0]}${j.id}${j.status}${due.includes(j) ? j.due! < today ? "late" : j.due === today ? "today" : "soon" : ""}`).join(",");
  return { text: parts.join(texting ? "\n" : " "), key };
}

// Finished jobs aren't urgent, so they wait for the morning text. False when check-ins are off: then the news goes now.
export async function saveForMorning(store: Store, name: string): Promise<boolean> {
  if ((await load(store)).off) return false;
  const done: string[] = JSON.parse((await store.setting("done_news")) || "[]");
  await store.saveSetting("done_news", JSON.stringify([...done.filter((n) => n !== name), name].slice(-20)));
  return true;
}

// Asked by the database. Saved only after the text went out, so a failed one is tried again 15 minutes later.
export async function morningCheckIn(store: Store, text: (message: string) => Promise<void>, now = new Date()): Promise<"sent" | "quiet" | "not now"> {
  const s = await load(store), { date, time } = clock(now), late = minutes(time) - minutes(s.at ?? CHECKIN_AT);
  if (s.off || s.day === date || late < 0 || late > LATE) return "not now";
  const news = await whatNeedsZara(store, now, true), done: string[] = JSON.parse((await store.setting("done_news")) || "[]");
  const old = !news || (news.key === s.key && !!s.sent && daysBetween(s.sent, date) < AGAIN);
  if (old && !done.length) {
    await save(store, { ...s, day: date, ...(news ? {} : { key: "", sent: undefined }) });
    return "quiet";
  }
  const finished = done.length ? `Done: ${some(done)}.` : "";
  await text(["Good morning, Zara.", finished, old ? "" : news!.text].filter(Boolean).join("\n"));
  if (done.length) await store.saveSetting("done_news", "");
  await save(store, { ...s, day: date, ...(old ? {} : { key: news!.key, sent: date }) });
  return "sent";
}

const NAME = "(?:my |the |your |a )?(?:morning |daily )?check[- ]?ins?";
export async function checkInCommand(store: Store, said: string, now: Date, texting: boolean): Promise<string | null> {
  const text = said.replace(/[\s.,!?]+$/, "");
  if (new RegExp(`^(?:(?:give me|do|read|send|run) )?${NAME}(?: (?:now|please|with me))*$`, "i").test(text) || /^what(?:'s| is|'s been| has been) (?:stuck|stalling|stalled|sitting too long)$/i.test(text)) {
    return (await whatNeedsZara(store, now, texting))?.text ?? "Nothing is stuck, due or waiting for you.";
  }
  if (new RegExp(`^(?:stop|pause|cancel|turn off|switch off|no more) ${NAME}$|^turn ${NAME} off$`, "i").test(text)) {
    await save(store, { ...(await load(store)), off: true });
    return `Okay, no more morning check-ins. Say "turn on my check-ins" to get them back.`;
  }
  if (new RegExp(`^(?:start|resume|turn on|switch on) ${NAME}$|^turn ${NAME} on$`, "i").test(text)) {
    const s = await load(store);
    await save(store, { ...s, off: false });
    return `Check-ins are on. I'll text you at ${spoken(s.at ?? CHECKIN_AT)} when something needs you.`;
  }
  const m = text.match(new RegExp(`^(?:check in(?: with me)?|(?:move|change|set|do|send) ${NAME})(?: every (?:day|morning))? (?:at|to|for) (\\d{1,2})(?::?([0-5]\\d))?\\s*([ap])?\\.?(?:m\\.?)?$`, "i"));
  if (!m) return null;
  const hour = +m[1];
  if (hour < 5 || hour > 11 || m[3]?.toLowerCase() === "p") return "Pick a time between 5 and 11:59 in the morning, like \"check in at 6:45\".";
  const at = `${String(hour).padStart(2, "0")}:${m[2] ?? "00"}`;
  await save(store, { ...(await load(store)), at, off: false });
  return `Okay, I'll check in at ${spoken(at)}, and only when something needs you.`;
}
