// "Hey Jarvis" can wake the Echo and a laptop together. Both listen, and only one of them answers and acts.
//   1. A device that wakes says so (/wake) while Zara is still talking, so each knows if another one is listening too.
//   2. When Zara stops, each reports how clearly it heard them. Alone, a device answers at once. Otherwise it waits for the other's report.
//   3. The clearest one takes the turn. Taking it can only succeed once, so a command never runs twice.
import { LAPTOPS, needsLaptop, type Store } from "./brain.ts";

export const LISTENERS = ["laptop", "hp", "echo"];
const TOGETHER = 3000; // woke within this many ms of each other: the same "Hey Jarvis"
const WAIT = 2500; // the longest wait for the other one's report
type Report = { at: number; level: number | null; laptop?: boolean };
export type Woke = { ago: number; level: number }; // ms since it woke, and how far the voice stood out from the room, in decibels
export type Clock = { now(): number; sleep(ms: number): Promise<void> };
const real: Clock = { now: Date.now, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

export function readWoke(w: unknown): Woke | null {
  const { ago, level } = (w ?? {}) as Woke;
  return Number.isFinite(ago) && Number.isFinite(level) && ago >= 0 && ago < 120_000 ? { ago, level } : null;
}
export const woke = (store: Store, device: string, clock = real) => store.saveSetting("wake_" + device, JSON.stringify({ at: clock.now(), level: null }));

export async function myTurn(store: Store, device: string, heard: Woke, said: string, clock = real): Promise<boolean> {
  const start = clock.now(), at = start - heard.ago;
  const tilt = device === "echo" ? Number(await store.setting("wake_tilt")) || 0 : 0; // microphones differ: added to the Echo's level
  const mine: Report = { at, level: said.trim() ? heard.level + tilt : -1000, laptop: needsLaptop(said) };
  await store.saveSetting("wake_" + device, JSON.stringify(mine));
  let others: [string, Report][];
  while (true) {
    const found = await Promise.all(LISTENERS.filter((d) => d !== device).map(async (d) => [d, JSON.parse(await store.setting("wake_" + d) ?? "null")] as [string, Report | null]));
    others = found.filter((f): f is [string, Report] => !!f[1] && Math.abs(f[1].at - at) < TOGETHER);
    if (others.every(([, r]) => r.level !== null) || clock.now() - start >= WAIT) break;
    await clock.sleep(250);
  }
  const all = [[device, mine] as [string, Report], ...others.filter(([, r]) => r.level !== null)];
  const forLaptop = all.some(([, r]) => r.laptop); // the Echo can't open apps, so the laptop does that however far away it is
  const rank = ([d, r]: [string, Report]) => (forLaptop && LAPTOPS.includes(d) && r.level! > -1000 ? 10_000 : 0) + r.level!;
  all.sort((a, b) => rank(b) - rank(a) || LISTENERS.indexOf(a[0]) - LISTENERS.indexOf(b[0]));
  const won = all[0][0] === device && await take(store, device, at);
  if (others.length) console.log("Heard by", all.map(([d, r]) => `${d} ${r.level!.toFixed(1)}`).join(", "), "-", device, won ? "answers" : "stays quiet");
  return won;
}

async function take(store: Store, device: string, at: number) {
  for (let tries = 0; tries < 3; tries++) {
    const old = await store.setting("wake_turn"), last = JSON.parse(old ?? "null");
    if (last && last.device !== device && Math.abs(last.at - at) < TOGETHER) return false;
    if (await store.swapSetting("wake_turn", old, JSON.stringify({ device, at }))) return true;
  }
  return false;
}
