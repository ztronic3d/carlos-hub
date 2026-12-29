// Timed reminders and timers, in fixed phrases, with no AI. The Echo says them when it asks for news, and reminders are
// also texted by a job that runs every minute (POST /tick). A reminder stays on the list until both are done.
import type { Store } from "./brain.ts";

export type Timer = { at: number; what: string; days?: number[]; echo?: boolean; text?: boolean };
const ZONE = "America/New_York", STALE = 12 * 3600_000; // older than this is no use to anyone
const WORDS = ["a", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "fifteen", "twenty", "thirty", "forty five"];
const VALUES = [1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15, 20, 30, 45];
const COUNT = `(\\d{1,3}|an|${WORDS.join("|")}|half an)`, UNIT = "(minute|min|hour)s?";
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const DAY = `(?:${DAYS.join("|")})s?`;
const REPEAT = `(?:every ?day|daily|(?:every|each) (?:day|night|morning|evening|weekday|week ?end|${DAY}(?:(?:,? and |, )${DAY})*)|on (?:weekdays|week ?ends))`;
const AT = "(?:at (\\d{1,2})(?::(\\d\\d))?(?: ?([ap])\\.? ?m\\.?| o'? ?clock)?)";
const WHEN = `(${REPEAT}|today|tonight|tomorrow(?: morning| night| evening)?|this evening)`;

const load = (raw: string | null): Timer[] => JSON.parse(raw ?? "[]");
// The echo and the texting job both change the list, so a change only counts if nobody else got there first
async function change<T>(store: Store, edit: (list: Timer[]) => { list: Timer[]; out: T }): Promise<T> {
  for (let tries = 0; tries < 5; tries++) {
    const old = await store.setting("timers"), { list, out } = edit(load(old)), value = JSON.stringify(list);
    if (value === (old ?? "[]") || await store.swapSetting("timers", old, value)) return out;
  }
  throw new Error("The reminder list is busy");
}

const local = (at: number) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hourCycle: "h23", weekday: "long", hour: "2-digit", minute: "2-digit" }).formatToParts(at).map((x) => [x.type, x.value]));
  return { dow: DAYS.indexOf(p.weekday.toLowerCase()), minutes: +p.hour * 60 + +p.minute };
};
// The first time after "now" that the New York clock shows this, on one of the wanted weekdays
function nextAt(minutes: number, now: number, days?: number[], from = 0): number {
  const start = now - now % 60_000, here = local(start);
  for (let d = from; d <= from + 8; d++) {
    let at = start + (d * 1440 + minutes - here.minutes) * 60_000;
    at += (minutes - local(at).minutes) * 60_000; // the clocks changed in between
    if (at > now && (!days || days.includes(local(at).dow))) return at;
  }
  throw new Error("No such day");
}
const clock = (at: number) => new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit" }).format(at);
const dayNames = (days: number[]) => days.length === 7 ? "every day" : days.join() === "1,2,3,4,5" ? "every weekday" : days.join() === "0,6" ? "every weekend" : "every " + days.map((i) => DAYS[i].replace(/^./, (c) => c.toUpperCase())).join(" and ");
const when = (t: Timer, now: number) => `${t.days ? dayNames(t.days) + " " : local(t.at).dow !== local(now).dow ? "tomorrow " : ""}at ${clock(t.at)}`;

function span(count: string, unit: string): number {
  const c = count.toLowerCase(), n = c === "half an" ? 0.5 : c === "an" ? 1 : /^\d+$/.test(c) ? +c : VALUES[WORDS.indexOf(c)];
  return n * (unit.toLowerCase() === "hour" ? 60 : 1) * 60_000;
}
function weekdays(phrase: string): number[] {
  if (/week ?end/.test(phrase)) return [0, 6];
  if (/weekday/.test(phrase)) return [1, 2, 3, 4, 5];
  const named = DAYS.flatMap((d, i) => phrase.includes(d) ? [i] : []);
  return named.length ? named : [0, 1, 2, 3, 4, 5, 6];
}
// "when" is tonight, every day and so on. Without am or pm, 1 to 6 means the afternoon.
function atTime(when: string, h: string | undefined, m: string | undefined, half: string | undefined, now: number): Timer | null {
  const w = when.toLowerCase(), days = new RegExp(`^${REPEAT}$`).test(w) ? weekdays(w) : undefined;
  const night = /tonight|night|evening/.test(w), morning = /morning/.test(w);
  let minutes: number;
  if (h === undefined) {
    if (!w || w === "today") return null;
    minutes = (night ? 20 : morning || w === "tomorrow" || days ? 9 : 20) * 60;
  } else {
    if (+h < 1 || +h > 12 || +(m ?? 0) > 59) return null;
    const pm = half ? /p/i.test(half) : night ? +h !== 12 : !morning && (+h <= 6 || +h === 12);
    let hour = +h % 12 + (pm ? 12 : 0);
    // 7 to 11 with nothing said: whichever comes first
    if (!half && !w && +h >= 7 && +h <= 11) hour = nextAt((+h + 12) * 60 + +(m ?? 0), now) < nextAt(+h * 60 + +(m ?? 0), now) ? +h + 12 : +h;
    minutes = hour * 60 + +(m ?? 0);
  }
  let at = nextAt(minutes, now, days, w.startsWith("tomorrow") ? 1 : 0);
  if (/^(today|tonight|this evening)$/.test(w) && local(at).dow !== local(now).dow) {
    if (h !== undefined) return null; // that time has gone by
    at = now + 60_000;
  }
  return { at, what: "", days };
}

export async function timerCommand(store: Store, said: string, now = new Date()): Promise<string | null> {
  const t0 = now.getTime();
  const text = said.trim().replace(/[\s.!?]+$/, "").replace(/-/g, " ").replace(/\s+/g, " ").replace(/^(?:hey )?(?:jarvis[, ]+)?(?:please |can you |could you )?/i, "");
  let m: RegExpMatchArray | null;
  if ((m = text.match(/^(?:cancel|stop|clear|delete) (?:the |my |all (?:of )?(?:my |the )?)?(.*?) ?(?:timers?|reminders?)$/i))) {
    const word = m[1].toLowerCase();
    const n = await change(store, (list) => {
      const keep = word ? list.filter((t) => !t.what.toLowerCase().includes(word)) : [];
      return { list: keep, out: list.length - keep.length };
    });
    return n ? `Cancelled ${n === 1 ? "it" : `${n} of them`}.` : "I didn't find one to cancel.";
  }
  if (/^(?:what|which|list|any)\b.*\b(?:timers?|(?:timed )?reminders)\b/i.test(text)) {
    const list = load(await store.setting("timers"));
    return list.length ? list.map((t) => `${t.what || "A timer"} ${when(t, t0)}`).join(". ") + "." : "No timers or reminders are set.";
  }
  let timer: Timer | null = null;
  const IN = `in ${COUNT} ${UNIT}`;
  if ((m = text.match(new RegExp(`^(?:set|start) (?:a |an )?(?:timer for ${COUNT} ${UNIT}|${COUNT} ${UNIT} timer)$`, "i")))) {
    timer = { at: t0 + span(m[1] ?? m[3], m[2] ?? m[4]), what: "" };
  } else if ((m = text.match(/^(?:set (?:a )?reminder|remind me)\b ?(.*)$/i))) {
    let rest = " " + m[1];
    const take = (pattern: string) => {
      const found = rest.match(new RegExp(` ${pattern}(?= |$)`, "i"));
      if (found) rest = rest.replace(found[0], "");
      return found;
    };
    const inside = take(IN);
    if (inside) timer = { at: t0 + span(inside[1], inside[2]), what: "" };
    else {
      const day = take(WHEN), time = take(AT);
      // a weekday or date Jarvis can't read stays an ordinary to-do, with its due date
      if ((day || time) && !new RegExp(`\\b(?:(?:on|next|this) ${DAY}|next week)\\b`, "i").test(rest)) timer = atTime(day?.[1] ?? "", time?.[1], time?.[2], time?.[3], t0);
    }
    if (timer) timer.what = rest.trim().replace(/^(?:to|that|about|for) /i, "") || "something";
  }
  if (!timer || !(timer.at > t0)) return null;
  const set: Timer = { ...timer, echo: true, text: !!timer.what };
  await change(store, (list) => ({ list: [...list, set].sort((a, b) => a.at - b.at).slice(0, 30), out: null }));
  return set.what ? `Okay, I'll remind you ${when(set, t0)}, on the Echo and by text.` : `Okay, timer set for ${clock(set.at)}. I'll say it on the Echo.`;
}

// Takes what is due for one way of telling Zara. One-offs leave the list once both ways are done; repeats move on.
function take(store: Store, now: Date, way: "echo" | "text", can: (t: Timer) => boolean): Promise<Timer[]> {
  const t0 = now.getTime();
  return change(store, (list) => {
    const out: Timer[] = [];
    const next = list.flatMap((old) => {
      if (old.at > t0) return [old];
      const t = { ...old };
      if (t.echo === undefined && t.text === undefined) t.echo = true; // set before texts were added
      const late = t0 - t.at > STALE;
      if (t[way] && can(t) && !late) { out.push(old); t[way] = false; }
      if (late) t.echo = t.text = false;
      if (t.echo || t.text) return [t];
      return t.days ? [{ ...t, at: nextAt(local(t.at).minutes, t0, t.days), echo: true, text: true }] : [];
    });
    return { list: next, out };
  });
}
const sentence = (t: Timer) => t.what ? `reminder: ${t.what.replace(/\bmy\b/gi, "your")}.` : "your timer is done.";

// What the Echo should say now. After "goodnight" only timers speak; reminders wait, and are texted all the same.
export async function dueTimers(store: Store, now: Date, quiet: boolean): Promise<string | null> {
  const due = await take(store, now, "echo", (t) => !quiet || !t.what);
  return due.length ? due.map((t) => "Zara, " + sentence(t)).join(" ") : null;
}
export async function textReminders(store: Store, send: (text: string) => Promise<unknown>, now = new Date()): Promise<number> {
  const due = await take(store, now, "text", () => true);
  for (const t of due) await send("R" + sentence(t).slice(1));
  return due.length;
}
