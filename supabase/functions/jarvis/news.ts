// Speaking first: the Echo says when a job starts waiting for Zara's OK. Home Assistant asks every minute (POST /news), because nothing on the internet can reach the Echo.
// It is in a bedroom, so it stays quiet at night and after "goodnight". The text always goes out as well.
import type { Room, Store } from "./brain.ts";

const FROM = 8, UNTIL = 21; // Eastern hours when it may speak
const FRESH = 60 * 60_000; // older news stays with the text
const TALKING = 2 * 60_000; // Zara is in the middle of something
type Saved = { off?: boolean; night?: string; seen?: number[] };
const load = async (store: Store): Promise<Saved> => JSON.parse((await store.setting("speak_first")) ?? "{}");
const save = (store: Store, s: Saved) => store.saveSetting("speak_first", JSON.stringify(s));
const hour = (now: Date) => +new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(now);

// "again" is how many seconds Home Assistant waits before it asks the next time.
export async function news(store: Store, now = new Date()): Promise<{ say?: string; again: number }> {
  const s = await load(store), h = hour(now);
  // "Goodnight" lasts until the next morning, or it was said more than half a day ago
  const asleep = !!s.night && now.getTime() - Date.parse(s.night) < 14 * 3600_000 && (h < FROM || now.getTime() - Date.parse(s.night) < 5 * 3600_000);
  if (s.off || asleep || h < FROM || h >= UNTIL) return { again: 600 };
  const waiting = (await store.jobs()).filter((j) => j.kind === "task" && j.status === "needs_approval"), seen = s.seen ?? [];
  const fresh = waiting.filter((j) => !seen.includes(j.id) && now.getTime() - Date.parse(j.updated_at) < FRESH);
  if (fresh.length && now.getTime() - ((await store.state("echo")).at ?? 0) < TALKING) return { again: 60 };
  const ids = waiting.map((j) => j.id);
  if (ids.join() !== seen.join()) await save(store, { ...s, seen: ids });
  if (!fresh.length) return { again: 60 };
  const one = fresh.length === 1 ? fresh[0] : null;
  if (one) await store.saveState("echo", { at: now.getTime(), focus: { kind: one.kind, id: one.id } }); // so "read it" works
  const say = one ? `Zara, ${one.title.replace(/[.\s]+$/, "")} needs your OK. Say "Jarvis, read it" to hear it.` : `Zara, ${fresh.length} jobs need your OK. Say "Jarvis, go through my hub" to hear them.`;
  await store.saveTurn({ device: "echo", said: "(Jarvis spoke first)", answered: say, used: "none" });
  return { say, again: 60 };
}

export async function newsCommand(store: Store, said: string): Promise<string | null> {
  const m = said.replace(/[\s.!?]+$/, "").match(/^(?:(stop|start) (?:speaking up|speaking first|announcing(?: things| jobs)?|(?:the |your )?announcements)|(don't) (?:speak up|speak first)|turn (on|off) (?:the |your |my )?announcements|turn (?:the |your |my )?announcements (on|off))$/i);
  if (!m) return null;
  const off = /^(stop|don't|off)$/i.test(m[1] ?? m[2] ?? m[3] ?? m[4]);
  await save(store, { ...(await load(store)), off });
  return off ? "Okay, I won't speak first. You still get the texts." : "Okay, I'll speak up on the Echo when a job needs your OK, from 8 in the morning to 9 at night.";
}

// Zara's goodnight, in their own words: bed lights off, the TV off if it is on, the fan on.
export const GOODNIGHT: Room = { do: "scene", what: [], off: ["tv", "bed lights"], on: ["fan"], say: "Goodnight, Zara." };
export const isGoodnight = (said: string) => /^(?:good ?night|night night)(?:,? (?:jarvis|everyone|buddy|sir))?[\s.!]*$/i.test(said.trim());
export const sleep = async (store: Store, now: Date) => save(store, { ...(await load(store)), night: now.toISOString() });
