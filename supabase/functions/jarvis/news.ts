// Speaking first: the Echo says when a job starts waiting for Zara's OK, gets stuck or is finished, and when Jarvis has been updated. Home Assistant asks every minute (POST /news), because nothing on the internet can reach the Echo.
// Zara works late, so it speaks until "goodnight", or 1 AM if that is never said, and then not before the morning. The text always goes out as well.
import { jobName } from "./jobs.ts";
import { hubCommand } from "./hub.ts";
import { dueTimers } from "./timers.ts";
import type { Room, Store } from "./brain.ts";

const BED = 1, MORNING = 8; // Eastern hours when it is quiet even without a "goodnight"
const FRESH = 60 * 60_000; // older news stays with the text
const TALKING = 2 * 60_000; // Zara is in the middle of something
type Saved = { off?: boolean; night?: string; seen?: number[]; dueDay?: string; told?: number[] };
const DUE_FROM = 11; // Eastern: once a day after this, the Echo says what is due
const load = async (store: Store): Promise<Saved> => JSON.parse((await store.setting("speak_first")) ?? "{}");
const save = (store: Store, s: Saved) => store.saveSetting("speak_first", JSON.stringify(s));
const hour = (now: Date) => +new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(now);

// "again" is how many seconds Home Assistant waits before it asks the next time.
export async function news(store: Store, now = new Date(), doesRoom = false): Promise<{ say?: string; room?: Room; again: number }> {
  if (doesRoom) { // Home Assistant, new enough to run a command sent from the phone
    await store.saveSetting("home_room", now.toISOString());
    const waiting: { room: Room; at: number }[] = JSON.parse(await store.setting("room_queue") || "[]");
    if (waiting.length) {
      await store.saveSetting("room_queue", "");
      const fresh = waiting.filter((w) => now.getTime() - w.at < 3 * 60_000).map((w) => w.room); // an old one would surprise Zara
      if (fresh.length) return { room: fresh.length === 1 ? fresh[0] : { do: "all", what: [], each: fresh }, again: 30 };
    }
    const next = await news(store, now);
    return { ...next, again: Math.min(next.again, 30) };
  }
  const once = await store.setting("say_once"); // a sound test, set by hand in the database
  if (once) {
    await store.saveSetting("say_once", "");
    return { say: once, again: 60 };
  }
  const s = await load(store), h = hour(now);
  // "Goodnight" lasts until the next morning, or it was said more than half a day ago
  const asleep = !!s.night && now.getTime() - Date.parse(s.night) < 14 * 3600_000 && (h < MORNING || now.getTime() - Date.parse(s.night) < 5 * 3600_000);
  const quiet = asleep || (h >= BED && h < MORNING);
  // Timers and reminders Zara asked for, but not over the top of them talking
  if (now.getTime() - ((await store.state("echo")).at ?? 0) >= 30_000) {
    const due = await dueTimers(store, now, quiet);
    if (due) {
      await store.saveTurn({ device: "echo", said: "(Jarvis spoke first)", answered: due, used: "none" });
      return { say: due, again: 30 };
    }
  }
  // desk mode: Zara asked the Echo to stay quiet
  if (s.off || quiet || Date.parse(await store.setting("desk_until") ?? "") > now.getTime()) return { again: 60 };
  const waiting = (await store.jobs()).filter((j) => j.kind === "task" && ["needs_approval", "blocked"].includes(j.status)), seen = s.seen ?? [];
  const fresh = waiting.filter((j) => !seen.includes(j.id) && now.getTime() - Date.parse(j.updated_at) < FRESH);
  if (fresh.length && now.getTime() - ((await store.state("echo")).at ?? 0) < TALKING) return { again: 60 };
  const ids = waiting.map((j) => j.id);
  if (ids.join() !== seen.join()) await save(store, { ...s, seen: ids });
  if (!fresh.length) return await updates(store, seen, now) ?? await headsUp(store, { ...s, seen: ids }, h, now);
  const one = fresh.length === 1 ? fresh[0] : null;
  if (one) await store.saveState("echo", { at: now.getTime(), focus: { kind: one.kind, id: one.id } }); // so "read it" works
  const say = one ? `Zara, ${jobName(one)} ${one.status === "blocked" ? "is stuck" : "needs your OK"}. Say "Jarvis, read it" to hear it.`
    : fresh.some((j) => j.status === "blocked") ? `Zara, ${fresh.length} jobs need you. Say "Jarvis, check in" to hear which.` : `Zara, ${fresh.length} jobs need your OK. Say "Jarvis, go through my hub" to hear them.`;
  await store.saveTurn({ device: "echo", said: "(Jarvis spoke first)", answered: say, used: "none" });
  return { say, again: 60 };
}

// Jarvis's own updates (queued in the "announce" setting when one goes live), then work the team finished
async function updates(store: Store, wasWaiting: number[], now: Date): Promise<{ say: string; again: number } | null> {
  if (now.getTime() - ((await store.state("echo")).at ?? 0) < TALKING) return null;
  let say = await store.setting("announce") ?? "";
  if (say) await store.saveSetting("announce", "");
  else {
    const s = await load(store), told = s.told ?? [];
    const done = (await store.finished()).filter((j) => !told.includes(j.id) && now.getTime() - Date.parse(j.updated_at) < FRESH && j.assigned_to !== "Zara" &&
      !/^part of: #|^hire:/im.test(`${j.details}\n${j.title}`) && !/^dropped:/i.test(j.result));
    if (!done.length) return null;
    await save(store, { ...s, told: [...told, ...done.map((j) => j.id)].slice(-60) });
    const news = done.filter((j) => !wasWaiting.includes(j.id)); // one that was waiting on Zara finished because Zara said so
    if (!news.length) return null;
    say = news.length === 1 ? `Zara, ${jobName(news[0])} is done.` : `Zara, ${news.length} jobs are done: ${news.slice(0, 3).map(jobName).join(", ")}.`;
  }
  await store.saveTurn({ device: "echo", said: "(Jarvis spoke first)", answered: say, used: "none" });
  return { say, again: 60 };
}

// Once a day, if nothing needs a yes, say what is due
async function headsUp(store: Store, s: Saved, h: number, now: Date): Promise<{ say?: string; again: number }> {
  const day = now.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  if (h < DUE_FROM || s.dueDay === day || now.getTime() - ((await store.state("echo")).at ?? 0) < TALKING) return { again: 60 };
  await save(store, { ...(await load(store)), dueDay: day });
  const due = (await hubCommand(store, null, "echo", "what's due today", now))?.answer ?? "";
  if (!due || due.startsWith("Nothing is due")) return { again: 60 };
  await store.saveTurn({ device: "echo", said: "(Jarvis spoke first)", answered: due, used: "none" });
  return { say: `Zara, a heads up. ${due}`, again: 60 };
}

export async function newsCommand(store: Store, said: string): Promise<string | null> {
  const m = said.replace(/[\s.!?]+$/, "").match(/^(?:(stop|start) (?:speaking up|speaking first|announcing(?: things| jobs)?|(?:the |your )?announcements)|(don't) (?:speak up|speak first)|turn (on|off) (?:the |your |my )?announcements|turn (?:the |your |my )?announcements (on|off))$/i);
  if (!m) return null;
  const off = /^(stop|don't|off)$/i.test(m[1] ?? m[2] ?? m[3] ?? m[4]);
  await save(store, { ...(await load(store)), off });
  return off ? "Okay, I won't speak first. You still get the texts." : "Okay, I'll speak up on the Echo when a job needs you or gets done, and when I've been updated. Say goodnight and I stay quiet until morning.";
}

// Zara's goodnight, in their own words: bed lights off, the TV off if it is on, the fan on.
export const GOODNIGHT: Room = { do: "scene", what: [], off: ["tv", "bed lights"], on: ["fan"], say: "Goodnight, Zara." };
export const isGoodnight = (said: string) => /^(?:good ?night|night night)(?:,? (?:jarvis|everyone|buddy|sir))?[\s.!]*$/i.test(said.trim());
export const sleep = async (store: Store, now: Date) => save(store, { ...(await load(store)), night: now.toISOString() });
