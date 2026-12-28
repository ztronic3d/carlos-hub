// Run: deno test -A supabase/functions/school   (or: node --experimental-strip-types --test supabase/functions/school/work_test.ts)
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Deps, handle, readCalendar, schoologyLink, type Work } from "./work.ts";

const NOW = Date.UTC(2027, 0, 4, 15), LINK = "https://app.schoology.com/calendar/feed/ical/1/abc";
const cal = (...events: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...events.flatMap((e) => ["BEGIN:VEVENT", ...e.split("\n"), "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
const ESSAY = "UID:1\nSUMMARY:Essay\\, draft 2\nDTSTART:20270106T045900Z\nURL:https://app.schoology.com/assignment/1";
function fake(reply: (url: string) => Response, link: string | null = LINK) {
  const got = { link, work: null as Work[] | null, problem: "", asked: [] as string[] };
  const d: Deps = {
    isZara: (l) => Promise.resolve(l === "zara"), isDatabase: (k) => Promise.resolve(k === "db"), link: () => Promise.resolve(got.link),
    saveLink: (l) => { got.link = l; return Promise.resolve(); }, save: (w) => { got.work = w; got.problem = ""; return Promise.resolve(); }, problem: (t) => { got.problem = t; return Promise.resolve(); },
    fetch: ((u: string) => { got.asked.push(u); return Promise.resolve(reply(u)); }) as typeof fetch, now: () => NOW,
  };
  return { d, got };
}
const post = (path: string, body: unknown = {}, key = "zara") => new Request("https://x.co/functions/v1/school/" + path, { method: "POST", headers: { authorization: "Bearer " + key }, body: JSON.stringify(body) });

test("a time in UTC becomes the Eastern day it is due", () => {
  assert.deepEqual(readCalendar(cal(ESSAY), NOW), [{ id: "1", title: "Essay, draft 2", due: "2027-01-05", due_time: "23:59:00", url: "https://app.schoology.com/assignment/1" }]);
});
test("all-day, named zones, summer time, folded lines and alarms", () => {
  const w = readCalendar(cal("UID:a\nSUMMARY:Pro\n ject\nDTSTART;VALUE=DATE:20270108", 'UID:b\nDTSTART;TZID="America/Chicago":20270615T220000\nSUMMARY:B\nBEGIN:VALARM\nUID:wrong\nEND:VALARM', "UID:c\nSUMMARY:C\nDTSTART:20270615T080000"), NOW);
  assert.deepEqual(w.map((x) => [x.id, x.title, x.due, x.due_time]), [["a", "Project", "2027-01-08", null], ["b", "B", "2027-06-15", "23:00:00"], ["c", "C", "2027-06-15", "08:00:00"]]);
});
test("old, cancelled and dateless events are left out, and other sites' links are dropped", () => {
  const w = readCalendar(cal("UID:o\nDTSTART:20261001", "UID:x\nSTATUS:CANCELLED\nDTSTART:20270110", "UID:n\nSUMMARY:No date", "UID:k\nDTSTART:20270110\nDESCRIPTION:See https://evil.example/schoology.com"), NOW);
  assert.deepEqual(w, [{ id: "k", title: "No title", due: "2027-01-10", due_time: null, url: "" }]);
  assert.deepEqual(readCalendar(cal(), NOW), []);
});
test("only Schoology's addresses are accepted", () => {
  assert.equal(schoologyLink(" webcal://app.schoology.com/x "), "https://app.schoology.com/x");
  for (const bad of ["", "hello", "http://app.schoology.com/x", "https://schoology.com.evil.co/x", "https://notschoology.com/x", "https://a@app.schoology.com/x", "https://app.schoology.com:8080/x", "file:///etc/passwd"]) assert.throws(() => schoologyLink(bad), /isn't a Schoology/);
});
test("a link is kept only once it works, and only for Zara", async () => {
  const good = fake(() => new Response(cal(ESSAY)), null);
  assert.equal((await handle(post("link", { link: LINK }, "stranger"), good.d)).status, 401);
  assert.equal(good.got.asked.length, 0);
  assert.deepEqual(await (await handle(post("link", { link: LINK }), good.d)).json(), { found: 1 });
  assert.equal(good.got.link, LINK);
  const page = fake(() => new Response("<html>Log in</html>"), null);
  const r = await handle(post("link", { link: LINK }), page.d);
  assert.equal(r.status, 400); assert.equal(page.got.link, null); assert.equal(page.got.work, null);
});
test("a redirect may not leave Schoology", async () => {
  const f = fake(() => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } }));
  await handle(post("update"), f.d);
  assert.deepEqual(f.got.asked, [LINK]); assert.equal(f.got.work, null);
});
test("a failed update keeps the old work and says why", async () => {
  const f = fake(() => new Response("", { status: 503 }));
  assert.equal((await handle(post("daily", {}, "zara"), f.d)).status, 401);
  assert.match((await (await handle(post("daily", {}, "db"), f.d)).json()).problem, /didn't answer/);
  assert.equal(f.got.work, null); assert.match(f.got.problem, /didn't answer/);
  const gone = fake(() => new Response("", { status: 404 }));
  assert.match((await (await handle(post("update"), gone.d)).json()).problem, /Copy a new one/);
  const none = fake(() => new Response(""), null);
  assert.deepEqual(await (await handle(post("daily", {}, "db"), none.d)).json(), { problem: "" }); assert.equal(none.got.asked.length, 0);
});
