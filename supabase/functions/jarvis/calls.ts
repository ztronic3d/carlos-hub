// Phone calls. Jarvis calls for big things and texts for the rest. No Claude is used on a call.
import type { Deps, Phone } from "./app.ts";
import { answerJob, type Store, think } from "./brain.ts";

export const CALLS_A_DAY = 3;
const MAX_TURNS = 8;

const eastern = (now: Date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", weekday: "short", hour: "2-digit", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now).map((x) => [x.type, x.value]));
  return { hour: +p.hour, weekend: /Sat|Sun/.test(p.weekday), date: `${p.year}-${p.month}-${p.day}` };
};

// Big = due today or tomorrow, or the team wrote a "Call Zara" line in the job's details.
export function bigThing(job: { details?: string | null; due?: string | null }, now = new Date()): boolean {
  const tomorrow = eastern(new Date(now.getTime() + 24 * 3600_000)).date;
  return /^call zara\b/im.test(job.details ?? "") || (!!job.due && job.due <= tomorrow);
}
// Texts from 10 PM to 7 AM arrive without a sound, so they wait for the morning.
export const bedtime = (now = new Date()) => { const { hour } = eastern(now); return hour >= 22 || hour < 7; };
// Never at night, in school hours, or more than a few times a day. Zara still gets the text.
export async function mayCallNow(store: Store, now = new Date()): Promise<boolean> {
  const { hour, weekend } = eastern(now);
  return hour >= (weekend ? 10 : 15) && hour < 21 && (await store.callsToday()) < CALLS_A_DAY;
}

const xml = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "");
const say = (s: string) => `<Say voice="Polly.Brian">${xml(s)}</Say>`;
const wrap = (s: string) => `<?xml version="1.0" encoding="UTF-8"?><Response>${s}</Response>`;
const sayAndListen = (phone: Phone, words: string, query: string) =>
  wrap(`<Gather input="speech" speechTimeout="auto" timeout="6" language="en-US" method="POST" action="${xml(phone.url(query))}">${say(words)}</Gather>${say("I didn't hear anything, so I'll leave it there. Bye.")}`);

export async function callZara(deps: Deps, phone: Phone, news: string, job: number | null) {
  await deps.store.saveTurn({ device: "ringing", said: news, answered: "", used: "none" }); // counted first, so a fault can't cause endless calls
  const ask = job ? " Say yes, no, or what you'd change." : " Is there anything you want me to do?";
  await phone.ring(sayAndListen(phone, `Hi Zara, it's Jarvis. ${news}${ask}`, `n=1${job ? `&job=${job}` : ""}`));
}

export async function duringCall(deps: Deps, phone: Phone, query: URLSearchParams, form: URLSearchParams): Promise<string> {
  // Zara called in. A caller's number can be faked, so Jarvis hangs up and calls Zara's real phone back.
  if (form.get("Direction") === "inbound") {
    if (form.get("From") === phone.number && (await deps.store.callsToday()) < CALLS_A_DAY) await callZara(deps, phone, "You called me.", null);
    return wrap("<Reject/>");
  }
  const words = (form.get("SpeechResult") ?? "").trim(), turn = Number(query.get("n")) || 1, job = Number(query.get("job")) || null;
  if (!words) return wrap(say("I didn't catch that. I'll leave it in your hub. Bye."));
  if (job) return sayAndListen(phone, `${await answerJob(deps.store, job, words)} Anything else?`, "n=2");
  if (turn >= MAX_TURNS || /^(no|nope|nah|bye|goodbye|that's (it|all)|no,? (thanks|thank you|that's (it|all)|bye|i'm good))\W*$/i.test(words)) return wrap(say("Okay. Talk soon."));
  return sayAndListen(phone, (await think(deps.store, deps.chat, "phone", words)).answer, `n=${turn + 1}`);
}
