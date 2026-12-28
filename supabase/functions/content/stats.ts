// Zara's own TikTok and Instagram numbers, through each app's official connection. It only reads: it can't post, message or change anything.
export type Platform = "tiktok" | "instagram";
export type Post = { platform: Platform; id: string; title: string; url: string; posted_at: string | null; views: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null };
export type Totals = { followers: number | null; likes: number | null; views: number | null; posts: number | null };
export type Pulled = { username: string; totals: Totals; posts: Post[]; complete: boolean }; // complete = this is every post on the account
export type Deps = {
  isZara(login: string): Promise<boolean>;
  isDatabase(key: string): Promise<boolean>; // the daily update
  key(name: string): Promise<string | null>; // the vault
  saveKey(name: string, value: string): Promise<void>;
  savedPosts(platform: Platform): Promise<Post[]>;
  save(platform: Platform, pulled: Pulled): Promise<void>;
  problem(platform: Platform, text: string): Promise<void>;
  fetch: typeof fetch;
  now(): number;
  callback: string; // this function's own address, registered at TikTok
  hub: string;
  tiktok: { id: string; secret: string } | null;
  instagramToken: string | null; // the first key, made in Meta's dashboard
};

/** A problem in words Zara can act on. Anything else that goes wrong is logged and shown as a plain "try again". */
export class Plain extends Error {}
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "POST" }; // the login is in a header, never a cookie
const DAY = 864e5, TIKTOK = "https://open.tiktokapis.com/v2", INSTAGRAM = "https://graph.instagram.com";
const MAX_PAGES = 10, NEWEST = 60; // Instagram gives views one post at a time, so only the newest posts are asked about again
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
/** Adds up what is known. Nothing known means unknown, not zero. */
export const sum = (list: (number | null)[]) => { const known = list.filter((n) => n !== null); return known.length || !list.length ? known.reduce((a, b) => a + b, 0) : null; };

// deno-lint-ignore no-explicit-any
async function call(d: Deps, url: string, init: RequestInit = {}): Promise<{ ok: boolean; body: any }> {
  const r = await d.fetch(url, { ...init, signal: AbortSignal.timeout(20000) });
  return { ok: r.ok, body: await r.json().catch(() => ({})) };
}

/* ---- TikTok ---- */
const TIKTOK_AGAIN = "TikTok needs you to connect it again.";
async function tiktokKeys(d: Deps, form: Record<string, string>): Promise<string> {
  const { ok, body } = await call(d, `${TIKTOK}/oauth/token/`, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_key: d.tiktok!.id, client_secret: d.tiktok!.secret, ...form }),
  });
  if (!ok || !body.access_token || !body.refresh_token) {
    if (body.error === "invalid_grant") throw new Plain(TIKTOK_AGAIN);
    throw new Error(`TikTok keys: ${body.error ?? "no answer"}`);
  }
  await d.saveKey("tiktok_refresh", body.refresh_token); // TikTok may hand out a new one each time; the old one then stops working
  return body.access_token;
}
export async function pullTiktok(d: Deps, access?: string): Promise<Pulled | null> {
  if (!access) {
    const refresh = await d.key("tiktok_refresh");
    if (!refresh) return null;
    if (!d.tiktok) throw new Error("TikTok app keys are missing");
    access = await tiktokKeys(d, { grant_type: "refresh_token", refresh_token: refresh });
  }
  const headers = { authorization: `Bearer ${access}`, "content-type": "application/json" };
  const ask = async (path: string, init: RequestInit = {}) => {
    const { ok, body } = await call(d, `${TIKTOK}${path}`, { ...init, headers });
    const code = body.error?.code;
    if (code === "scope_not_authorized") throw new Plain("TikTok didn't share everything. Connect it again and leave every switch on.");
    if (!ok || (code && code !== "ok")) throw new Error(`TikTok ${path.split("?")[0]}: ${code ?? "no answer"}`);
    return body.data ?? {};
  };
  const user = (await ask("/user/info/?fields=username,display_name,follower_count,likes_count,video_count")).user ?? {};
  const posts: Post[] = [];
  let cursor: number | undefined, more = true;
  for (let page = 0; more && page < MAX_PAGES; page++) {
    const got = await ask("/video/list/?fields=id,create_time,title,video_description,share_url,view_count,like_count,comment_count,share_count",
      { method: "POST", body: JSON.stringify({ max_count: 20, ...(cursor ? { cursor } : {}) }) });
    for (const v of got.videos ?? []) {
      posts.push({ platform: "tiktok", id: String(v.id), title: (v.title || v.video_description || "").slice(0, 200), url: v.share_url ?? "",
        posted_at: v.create_time ? new Date(v.create_time * 1000).toISOString() : null, views: num(v.view_count), likes: num(v.like_count), comments: num(v.comment_count), shares: num(v.share_count), saves: null });
    }
    more = !!got.has_more; cursor = got.cursor;
  }
  return { username: user.username || user.display_name || "", posts, complete: !more,
    totals: { followers: num(user.follower_count), likes: num(user.likes_count), posts: num(user.video_count), views: more ? null : sum(posts.map((p) => p.views)) } };
}

/* ---- Instagram ---- */
async function instagramKey(d: Deps): Promise<string | null> {
  const first = d.instagramToken, saved = JSON.parse(await d.key("instagram") ?? "null") as { token: string; first: string; at: number } | null;
  if (!saved && !first) return null;
  // A new key put in by hand always wins over the saved one
  const now = saved && (!first || saved.first === first) ? saved : { token: first!, first: first!, at: d.now() };
  if (now !== saved) await d.saveKey("instagram", JSON.stringify(now));
  if (d.now() - now.at < 7 * DAY) return now.token;
  // Keys last 60 days and can be renewed for another 60, so once a week is plenty
  const { ok, body } = await call(d, `${INSTAGRAM}/refresh_access_token?${new URLSearchParams({ grant_type: "ig_refresh_token", access_token: now.token })}`);
  if (!ok || !body.access_token) { console.error("Instagram renewal:", body.error?.code ?? "no answer"); return now.token; } // the old one may still work
  await d.saveKey("instagram", JSON.stringify({ ...now, token: body.access_token, at: d.now() }));
  return body.access_token;
}
export async function pullInstagram(d: Deps): Promise<Pulled | null> {
  const token = await instagramKey(d);
  if (!token) return null;
  const ask = async (path: string, query: Record<string, string>) => {
    const { ok, body } = await call(d, `${INSTAGRAM}/v26.0/${path}?${new URLSearchParams(query)}`, { headers: { authorization: `Bearer ${token}` } });
    if (body.error?.code === 190) throw new Plain("Instagram needs a new key. Ask Claude to help you make one.");
    if (!ok || body.error) throw new Error(`Instagram ${path}: ${body.error?.code ?? "no answer"}`);
    return body;
  };
  const me = await ask("me", { fields: "user_id,username,followers_count,media_count" });
  const old = new Map((await d.savedPosts("instagram")).map((p) => [p.id, p]));
  const posts: Post[] = [];
  let after = "", more = true;
  for (let page = 0; more && page < MAX_PAGES; page++) {
    const got = await ask("me/media", { fields: "id,caption,permalink,timestamp,like_count,comments_count", limit: "50", ...(after ? { after } : {}) });
    for (const m of got.data ?? []) {
      const was = old.get(String(m.id));
      posts.push({ platform: "instagram", id: String(m.id), title: (m.caption ?? "").slice(0, 200), url: m.permalink ?? "", posted_at: m.timestamp ? new Date(m.timestamp).toISOString() : null,
        likes: num(m.like_count), comments: num(m.comments_count), views: was?.views ?? null, shares: was?.shares ?? null, saves: was?.saves ?? null });
    }
    more = !!got.paging?.next; after = got.paging?.cursors?.after ?? "";
    if (more && !after) break;
  }
  const fresh = posts.slice(0, NEWEST);
  for (let i = 0; i < fresh.length; i += 10) {
    await Promise.all(fresh.slice(i, i + 10).map(async (p) => {
      try {
        // deno-lint-ignore no-explicit-any
        const got = new Map(((await ask(`${p.id}/insights`, { metric: "views,shares,saved" })).data ?? []).map((m: any) => [m.name, num(m.values?.[0]?.value ?? m.total_value?.value)]));
        p.views = got.get("views") as number ?? p.views; p.shares = got.get("shares") as number ?? p.shares; p.saves = got.get("saved") as number ?? p.saves;
      } catch (e) { if (e instanceof Plain) throw e; console.error((e as Error).message); } // some posts, like very old ones, have no views to give
    }));
  }
  return { username: me.username ?? "", posts, complete: !more,
    totals: { followers: num(me.followers_count), posts: num(me.media_count), likes: more ? null : sum(posts.map((p) => p.likes)), views: more ? null : sum(posts.map((p) => p.views)) } };
}

/* ---- both ---- */
/** One account failing never stops the other, and yesterday's numbers stay on the page. */
export async function update(d: Deps): Promise<{ updated: Platform[]; problems: string[] }> {
  const updated: Platform[] = [], problems: string[] = [];
  for (const [platform, pull] of [["tiktok", pullTiktok], ["instagram", pullInstagram]] as const) {
    try {
      const got = await pull(d);
      if (got) { await d.save(platform, got); updated.push(platform); }
    } catch (e) {
      console.error((e as Error).message);
      const text = e instanceof Plain ? e.message : `${platform === "tiktok" ? "TikTok" : "Instagram"} didn't answer. It tries again tomorrow morning.`;
      problems.push(text);
      await d.problem(platform, text);
    }
  }
  return { updated, problems };
}

const back = (d: Deps, how: string) => new Response(null, { status: 302, headers: { location: `${d.hub}/?content=${how}`, "referrer-policy": "no-referrer" } });
async function fromTiktok(url: URL, d: Deps): Promise<Response> {
  const [state, until] = (await d.key("tiktok_state") ?? "").split("|");
  if (!state || url.searchParams.get("state") !== state || !(d.now() <= +until) || !d.tiktok) return back(d, "expired");
  await d.saveKey("tiktok_state", "used"); // each link works once
  const code = url.searchParams.get("code");
  if (!code) return back(d, "cancelled");
  try {
    const access = await tiktokKeys(d, { grant_type: "authorization_code", code, redirect_uri: d.callback });
    await d.save("tiktok", (await pullTiktok(d, access))!);
    return back(d, "connected");
  } catch (e) {
    console.error((e as Error).message);
    await d.problem("tiktok", e instanceof Plain ? e.message : "TikTok connected, but the numbers didn't come through. Press Update now.");
    return back(d, "problem");
  }
}

export async function handle(req: Request, d: Deps): Promise<Response> {
  const url = new URL(req.url), path = url.pathname.replace(/\/+$/, "").split("/").pop();
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (path === "tiktok" && req.method === "GET") return await fromTiktok(url, d);
  if (req.method !== "POST") return reply({ error: "POST only" }, 405);
  const key = req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if (path === "daily") return key && await d.isDatabase(key) ? reply(await update(d)) : reply({ error: "Wrong key" }, 401);
  if (!key || !(await d.isZara(key))) return reply({ error: "Log in to your hub first." }, 401);
  if (path === "update") return reply(await update(d));
  if (path === "connect") {
    if (!d.tiktok) return reply({ error: "TikTok isn't set up for this yet. Ask Claude to finish it with you." }, 409);
    const state = crypto.randomUUID();
    await d.saveKey("tiktok_state", `${state}|${d.now() + 10 * 6e4}`);
    return reply({ url: "https://www.tiktok.com/v2/auth/authorize/?" + new URLSearchParams({ client_key: d.tiktok.id, response_type: "code", scope: "user.info.basic,user.info.profile,user.info.stats,video.list", redirect_uri: d.callback, state }) });
  }
  return reply({ error: "Not found" }, 404);
}
