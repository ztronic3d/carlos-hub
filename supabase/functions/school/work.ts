// What's due, from the private calendar link Schoology gives each student. It only reads that calendar: no password, no grades, nothing sent back.
export type Work = { id: string; title: string; due: string; due_time: string | null; url: string };
export type Deps = {
  isZara(login: string): Promise<boolean>;
  isDatabase(key: string): Promise<boolean>; // the regular update
  link(): Promise<string | null>; // the vault
  saveLink(link: string): Promise<void>;
  save(work: Work[]): Promise<void>;
  problem(text: string): Promise<void>;
  fetch: typeof fetch;
  now(): number;
};

/** A problem in words Zara can act on. Never put the link in an error: whoever has it can read the calendar. */
export class Plain extends Error {}
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "POST" }; // the login is in a header, never a cookie
const DAY = 864e5, ZONE = "America/New_York", MAX_BYTES = 5e6;
const NOT_A_LINK = "That isn't a Schoology calendar link. It starts with webcal:// or https:// and has schoology.com in it.";
const DEAD = "That link doesn't open the calendar. Copy a new one from Schoology.";

/** Only Schoology's own addresses, so this can't be used to reach anything else. */
export function schoologyLink(text: string): string {
  let u: URL;
  try { u = new URL(text.trim().replace(/^webcals?:/i, "https:")); } catch { throw new Plain(NOT_A_LINK); }
  if (u.protocol !== "https:" || !/(^|\.)schoology\.com$/.test(u.hostname) || u.port || u.username || u.password) throw new Plain(NOT_A_LINK);
  return u.href;
}

const eastern = (ms: number) => new Date(ms).toLocaleString("sv-SE", { timeZone: ZONE }).split(" "); // ["2027-01-05", "23:59:00"]
/** What the clock in a zone says at a moment, as if it were UTC. */
const wall = (ms: number, zone: string) => Date.parse(new Date(ms).toLocaleString("sv-SE", { timeZone: zone }).replace(" ", "T") + "Z");
/** 20270105 is all day. A Z at the end is UTC. Otherwise it is the clock of the named zone, or Eastern. */
function when(value: string, zone = ZONE): Pick<Work, "due" | "due_time"> | null {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z?))?$/.exec(value);
  if (!m) return null;
  if (!m[4]) return { due: `${m[1]}-${m[2]}-${m[3]}`, due_time: null };
  let ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  if (!m[7]) { try { ms -= wall(ms, zone) - ms; } catch { ms -= wall(ms, ZONE) - ms; } }
  const [due, due_time] = eastern(ms);
  return { due, due_time };
}
const words = (s: string) => s.replace(/\\([\\;,nN])/g, (_, c) => /n/i.test(c) ? " " : c).replace(/\s+/g, " ").trim();

/** Reads the standard calendar format. A repeating event shows once, on its first day. */
export function readCalendar(text: string, now: number): Work[] {
  if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text)) throw new Plain("Schoology didn't send a calendar. Copy the link from Schoology again.");
  const from = eastern(now - 30 * DAY)[0], to = eastern(now + 400 * DAY)[0], work = new Map<string, Work>();
  let event: Record<string, { value: string; zone?: string }> | null = null, inside = 0;
  for (const line of text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) { // long lines are folded onto the next one
    const m = /^([A-Z-]+)((?:;[^:;"]*(?:"[^"]*")?[^:;"]*)*):(.*)$/i.exec(line);
    if (!m) continue;
    const name = m[1].toUpperCase(), value = m[3];
    if (name === "BEGIN") { if (value.toUpperCase() === "VEVENT") { event = {}; inside = 0; } else if (event) inside++; continue; } // an alarm inside an event has its own lines
    if (name !== "END") { if (event && !inside) event[name] ??= { value, zone: /TZID="?([^";:]+)/i.exec(m[2])?.[1] }; continue; }
    if (inside) { inside--; continue; }
    if (!event || value.toUpperCase() !== "VEVENT") continue;
    const e = event, at = e.DTSTART && when(e.DTSTART.value.trim(), e.DTSTART.zone);
    event = null;
    if (!at || at.due < from || at.due > to || e.STATUS?.value.toUpperCase() === "CANCELLED") continue;
    const title = words(e.SUMMARY?.value ?? "").slice(0, 300) || "No title";
    const id = (e.UID?.value.trim() || `${at.due} ${title}`).slice(0, 300);
    const link = [e.URL?.value, ...(words(e.DESCRIPTION?.value ?? "").match(/https:\/\/[^\s<>"']+/g) ?? [])].find((u) => { try { return !!u && !!schoologyLink(u); } catch { return false; } });
    work.set(id, { id, title, ...at, url: link ? schoologyLink(link) : "" });
  }
  return [...work.values()];
}

async function pull(d: Deps, link: string): Promise<Work[]> {
  for (let hop = 0, url = link; hop < 4; hop++) {
    const r = await d.fetch(url, { redirect: "manual", signal: AbortSignal.timeout(20000) });
    const next = r.status >= 300 && r.status < 400 && r.headers.get("location");
    if (next) {
      await r.body?.cancel();
      try { url = schoologyLink(new URL(next, url).href); } catch { throw new Plain(DEAD); } // usually the school's sign-in page
      continue;
    }
    if (r.status >= 400 && r.status < 500 && r.status !== 429) throw new Plain(DEAD);
    if (!r.ok) throw new Error(`Schoology answered ${r.status}`);
    const text = await r.text();
    if (text.length > MAX_BYTES) throw new Error("The calendar is too big");
    return readCalendar(text, d.now());
  }
  throw new Error("Schoology kept sending us somewhere else");
}

/** If Schoology fails, what it said last time stays on the page. */
async function update(d: Deps): Promise<{ problem: string }> {
  const link = await d.link();
  if (!link) return { problem: "" };
  try { await d.save(await pull(d, link)); return { problem: "" }; } catch (e) {
    console.error(e instanceof Plain ? e.message : (e as Error).name);
    const text = e instanceof Plain ? e.message : "Schoology didn't answer. It tries again in a few hours.";
    await d.problem(text);
    return { problem: text };
  }
}

export async function handle(req: Request, d: Deps): Promise<Response> {
  const path = new URL(req.url).pathname.replace(/\/+$/, "").split("/").pop();
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return reply({ error: "POST only" }, 405);
  const key = req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if (path === "daily") return key && await d.isDatabase(key) ? reply(await update(d)) : reply({ error: "Wrong key" }, 401);
  if (!key || !(await d.isZara(key))) return reply({ error: "Log in to your hub first." }, 401);
  if (path === "update") return reply(await update(d));
  if (path === "link") {
    try {
      const link = schoologyLink(String((await req.json().catch(() => ({})))?.link ?? "")), work = await pull(d, link); // it has to work before it is kept
      await d.saveLink(link);
      await d.save(work);
      return reply({ found: work.length });
    } catch (e) { if (e instanceof Plain) return reply({ error: e.message }, 400); throw e; }
  }
  return reply({ error: "Not found" }, 404);
}
