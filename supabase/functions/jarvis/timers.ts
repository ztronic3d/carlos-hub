// Timed reminders and timers, in fixed phrases, with no AI. The Echo says them when it next asks for news (about once a minute).
import type { Store } from "./brain.ts";

export type Timer = { at: number; what: string };
const ZONE = "America/New_York";
const WORDS = ["a", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "fifteen", "twenty", "thirty", "forty five"];
const VALUES = [1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15, 20, 30, 45];
const COUNT = `(\\d{1,3}|an|${WORDS.join("|")}|half an)`, UNIT = "(minute|min|hour)s?";
const load = async (store: Store): Promise<Timer[]> => JSON.parse((await store.setting("timers")) ?? "[]");
const save = (store: Store, list: Timer[]) => store.saveSetting("timers", JSON.stringify(list));
const clock = (at: number) => new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit" }).format(at);

function span(count: string, unit: string): number {
  const c = count.toLowerCase(), n = c === "half an" ? 0.5 : c === "an" ? 1 : /^\d+$/.test(c) ? +c : VALUES[WORDS.indexOf(c)];
  return n * (unit.toLowerCase() === "hour" ? 60 : 1) * 60_000;
}
// The next time the clock in New York shows this. Without am or pm it is whichever comes first.
function atClock(h: number, m: number, half: string | undefined, now: Date): number | null {
  if (h < 1 || h > 12 || m > 59) return null;
  const [nh, nm] = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).format(now).split(":").map(Number);
  const hours = half ? [h % 12 + (/^p/i.test(half) ? 12 : 0)] : [h % 12, h % 12 + 12];
  const wait = Math.min(...hours.map((x) => ((x * 60 + m - nh * 60 - nm + 1439) % 1440) + 1));
  return now.getTime() - now.getTime() % 60_000 + wait * 60_000;
}

export async function timerCommand(store: Store, said: string, now = new Date()): Promise<string | null> {
  const text = said.trim().replace(/[\s.!?]+$/, "").replace(/-/g, " ").replace(/^(?:please |can you |could you )/i, "");
  if (/^(?:cancel|stop|clear|delete) (?:the |my |all (?:my |the )?)?(?:timers?|reminders?)$/i.test(text)) {
    const n = (await load(store)).length;
    await save(store, []);
    return n ? `Cancelled ${n === 1 ? "it" : `all ${n}`}.` : "There's no timer or timed reminder set.";
  }
  if (/^(?:what|which|list|any)\b.*\btimers?\b/i.test(text)) {
    const list = await load(store);
    return list.length ? list.map((t) => `${t.what || "A timer"} at ${clock(t.at)}`).join(". ") + "." : "No timers are set.";
  }
  let m: RegExpMatchArray | null, at: number | null = null, what = "";
  const IN = `in ${COUNT} ${UNIT}`, AT = "at (\\d{1,2})(?::(\\d\\d))?(?: ?([ap])\\.?m\\.?| o'?clock)?";
  if ((m = text.match(new RegExp(`^(?:set|start) (?:a |an )?(?:timer for ${COUNT} ${UNIT}|${COUNT} ${UNIT} timer)$`, "i")))) {
    at = now.getTime() + span(m[1] ?? m[3], m[2] ?? m[4]);
  } else if ((m = text.match(new RegExp(`^remind me ${IN}(?: (?:to |that )?(.+))?$`, "i")))) {
    [at, what] = [now.getTime() + span(m[1], m[2]), m[3] ?? ""];
  } else if ((m = text.match(new RegExp(`^remind me (?:to |that )?(.+?) ${IN}$`, "i")))) {
    [at, what] = [now.getTime() + span(m[2], m[3]), m[1]];
  } else if ((m = text.match(new RegExp(`^remind me ${AT}(?: (?:to |that )?(.+))?$`, "i")))) {
    [at, what] = [atClock(+m[1], +(m[2] ?? 0), m[3], now), m[4] ?? ""];
  } else if (!/\b(tomorrow|tonight|on \w+day)\b/i.test(text) && (m = text.match(new RegExp(`^remind me (?:to |that )?(.+?) ${AT}$`, "i")))) {
    [at, what] = [atClock(+m[2], +(m[3] ?? 0), m[4], now), m[1]];
  }
  if (at === null || !(at > now.getTime())) return null;
  await save(store, [...await load(store), { at, what }].sort((a, b) => a.at - b.at).slice(0, 20));
  return `Okay, ${what ? "I'll remind you" : "timer set"} for ${clock(at)}. I'll say it on the Echo.`;
}

// What is due now. It is taken off the list only here, as it is handed over to be said.
export async function dueTimers(store: Store, now: Date): Promise<string | null> {
  const list = await load(store), due = list.filter((t) => t.at <= now.getTime());
  if (!due.length) return null;
  await save(store, list.filter((t) => t.at > now.getTime()));
  return due.map((t) => t.what ? `Zara, reminder: ${t.what.replace(/\bmy\b/gi, "your")}.` : "Zara, your timer is done.").join(" ");
}
