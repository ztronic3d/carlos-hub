// Run: deno test -A supabase/functions/content   (or: node --experimental-strip-types --test supabase/functions/content/stats_test.ts)
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Deps, handle, type Post, type Pulled, pullInstagram, pullTiktok, sum, update } from "./stats.ts";

const NOW = Date.UTC(2026, 11, 28, 12);
type Reply = (url: URL, init: RequestInit) => unknown;
function fake(reply: Reply, more: Partial<Deps> = {}) {
  const keys = new Map<string, string>(), saved = new Map<string, Pulled>(), problems = new Map<string, string>(), asked: string[] = [];
  const d: Deps = {
    isZara: (l) => Promise.resolve(l === "zara"), isDatabase: (k) => Promise.resolve(k === "db"),
    key: (n) => Promise.resolve(keys.get(n) ?? null), saveKey: (n, v) => { keys.set(n, v); return Promise.resolve(); },
    savedPosts: () => Promise.resolve([]), save: (p, g) => { saved.set(p, g); return Promise.resolve(); }, problem: (p, t) => { problems.set(p, t); return Promise.resolve(); },
    fetch: ((u: string, init: RequestInit = {}) => { asked.push(u); const r = reply(new URL(u), init); return Promise.resolve(r instanceof Response ? r : Response.json(r)); }) as typeof fetch,
    now: () => NOW, callback: "https://x.co/functions/v1/content/tiktok", hub: "https://hub", tiktok: { id: "id", secret: "shh" }, instagramToken: null, ...more,
  };
  return { d, keys, saved, problems, asked };
}
const tiktok: Reply = (u, init) => {
  if (u.pathname.endsWith("/token/")) return { access_token: "a", refresh_token: "r2" };
  if (u.pathname.endsWith("/user/info/")) return { data: { user: { username: "z", follower_count: 269, likes_count: 50, video_count: 2 } }, error: { code: "ok" } };
  const page = JSON.parse(String(init.body)).cursor;
  return { data: { videos: [page ? { id: 2, view_count: 5, like_count: 1 } : { id: 1, view_count: 100, create_time: 1700000000, title: "Suit" }], has_more: !page, cursor: 9 }, error: { code: "ok" } };
};
const post = (path: string, key = "zara") => new Request("https://x.co/functions/v1/content/" + path, { method: "POST", headers: { authorization: "Bearer " + key } });

test("unknown is not zero", () => { assert.equal(sum([null, null]), null); assert.equal(sum([null, 3]), 3); assert.equal(sum([]), 0); });

test("TikTok: reads every page and keeps the newest key", async () => {
  const { d, keys } = fake(tiktok); keys.set("tiktok_refresh", "r1");
  const got = (await pullTiktok(d))!;
  assert.deepEqual(got.totals, { followers: 269, likes: 50, posts: 2, views: 105 });
  assert.equal(got.posts.length, 2); assert.equal(got.posts[1].comments, null); assert.equal(got.complete, true); assert.equal(keys.get("tiktok_refresh"), "r2");
});

test("TikTok: connecting works once, only with Zara's link, and only for ten minutes", async () => {
  const t = fake(tiktok);
  assert.equal((await handle(post("connect", "stranger"), t.d)).status, 401);
  const link = async () => new URL((await (await handle(post("connect"), t.d)).json()).url).searchParams.get("state");
  const visit = async (q: string, d = t.d) => (await handle(new Request("https://x.co/functions/v1/content/tiktok?" + q), d)).headers.get("location");
  assert.equal(await visit("code=c&state="), "https://hub/?content=expired");
  const state = await link();
  assert.equal(await visit("code=c&state=wrong"), "https://hub/?content=expired");
  assert.equal(await visit(`code=c&state=${state}`, { ...t.d, now: () => NOW + 11 * 6e4 }), "https://hub/?content=expired");
  assert.equal(t.asked.length, 0);
  assert.equal(await visit(`code=c&state=${state}`), "https://hub/?content=connected");
  assert.equal(t.saved.get("tiktok")!.totals.followers, 269);
  assert.equal(await visit(`code=c&state=${state}`), "https://hub/?content=expired");
  assert.equal(await visit("state=used"), "https://hub/?content=expired");
  assert.equal(await visit(`error=access_denied&state=${await link()}`), "https://hub/?content=cancelled");
});

const instagram: Reply = (u) => {
  if (u.pathname.endsWith("/refresh_access_token")) return { access_token: "renewed" };
  if (u.pathname.endsWith("/me")) return { username: "3", followers_count: 10, media_count: 2 };
  if (u.pathname.endsWith("/media")) return { data: [{ id: "a", caption: "Hi", like_count: 4, comments_count: 1, timestamp: "2026-12-01T10:00:00+0000" }, { id: "b", like_count: 2 }] };
  return u.pathname.includes("/a/") ? { data: [{ name: "views", values: [{ value: 70 }] }, { name: "saved", values: [{ value: 3 }] }] } : Response.json({ error: { code: 100 } }, { status: 400 });
};
test("Instagram: a post without views keeps its old ones, and the key is renewed weekly", async () => {
  const old = { platform: "instagram", id: "b", views: 8 } as Post;
  const t = fake(instagram, { instagramToken: "first", savedPosts: () => Promise.resolve([old]) });
  const got = (await pullInstagram(t.d))!;
  assert.deepEqual(got.totals, { followers: 10, likes: 6, posts: 2, views: 78 }); assert.equal(got.posts[0].saves, 3);
  assert.ok(!t.asked.some((u) => u.includes("refresh")));
  await pullInstagram({ ...t.d, now: () => NOW + 8 * 864e5 });
  assert.equal(JSON.parse(t.keys.get("instagram")!).token, "renewed");
  await pullInstagram({ ...t.d, instagramToken: "second" });
  assert.equal(JSON.parse(t.keys.get("instagram")!).token, "second");
});

test("one account failing doesn't stop the other, and says why", async () => {
  const t = fake((u, i) => u.hostname.includes("tiktok") ? Response.json({ error: "invalid_grant" }, { status: 400 }) : instagram(u, i), { instagramToken: "first" });
  t.keys.set("tiktok_refresh", "dead");
  assert.deepEqual((await update(t.d)).updated, ["instagram"]);
  assert.equal(t.problems.get("tiktok"), "TikTok needs you to connect it again.");
});

test("nothing connected: nothing is asked and nothing is a problem", async () => {
  const t = fake(() => { throw new Error("no"); });
  assert.deepEqual(await update(t.d), { updated: [], problems: [] });
});

test("only the database can start the daily update, and only Zara the others", async () => {
  const { d } = fake(tiktok);
  assert.equal((await handle(post("daily", "zara"), d)).status, 401); assert.equal((await handle(post("daily", "db"), d)).status, 200);
  assert.equal((await handle(post("update", "db"), d)).status, 401); assert.equal((await handle(post("update"), d)).status, 200);
  assert.equal((await handle(post("connect"), { ...d, tiktok: null })).status, 409);
});
