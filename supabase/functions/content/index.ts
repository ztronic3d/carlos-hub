import { createClient } from "npm:@supabase/supabase-js@2";
import { type Deps, handle, type Platform, type Post } from "./stats.ts";

const env = (name: string) => Deno.env.get(name)?.trim() || null;
const secret = env("SUPABASE_SECRET_KEYS") ? JSON.parse(env("SUPABASE_SECRET_KEYS")!).default : env("SUPABASE_SERVICE_ROLE_KEY");
const db = createClient(env("SUPABASE_URL")!, secret, { auth: { persistSession: false } });
// deno-lint-ignore no-explicit-any
const must = async (q: PromiseLike<any>) => { const r = await q; if (r.error) throw new Error("Database: " + r.error.message); return r.data; };
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });

const deps: Deps = {
  isZara: async (login) => {
    const { data, error } = await db.auth.getUser(login); // Supabase checks the login itself
    const email = data?.user?.email_confirmed_at && data.user.email?.toLowerCase();
    if (error || !email) return false;
    return (await must(db.from("app_owners").select("email"))).some((o: { email: string }) => o.email.toLowerCase() === email); // the same rule as is_owner()
  },
  isDatabase: async (key) => {
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)))].map((b) => b.toString(16).padStart(2, "0")).join("");
    return (await must(db.from("device_keys").select("key_hash").eq("name", "notify").maybeSingle()))?.key_hash === hash;
  },
  key: (name) => must(db.rpc("content_key", { key_name: name })),
  saveKey: async (name, value) => { await must(db.rpc("content_key_save", { key_name: name, key_value: value })); },
  savedPosts: (platform) => must(db.from("content_posts").select("*").eq("platform", platform)),
  save: async (platform: Platform, got) => {
    if (got.posts.length) await must(db.from("content_posts").upsert(got.posts));
    if (got.complete) { // posts deleted from the app leave the hub too
      const keep = new Set(got.posts.map((p) => p.id)), gone = (await must(db.from("content_posts").select("id").eq("platform", platform))).filter((p: Pick<Post, "id">) => !keep.has(p.id)).map((p: Pick<Post, "id">) => p.id);
      if (gone.length) await must(db.from("content_posts").delete().eq("platform", platform).in("id", gone));
    }
    await must(db.from("content_stats").upsert({ platform, day: today(), ...got.totals }));
    await must(db.from("content_accounts").upsert({ platform, username: got.username, synced_at: new Date().toISOString(), problem: "" }));
  },
  problem: async (platform, text) => { await must(db.from("content_accounts").upsert({ platform, problem: text })); },
  fetch,
  now: Date.now,
  callback: env("SUPABASE_URL")! + "/functions/v1/content/tiktok",
  hub: "https://carlos-hub-blond.vercel.app",
  tiktok: env("TIKTOK_CLIENT_KEY") && env("TIKTOK_CLIENT_SECRET") ? { id: env("TIKTOK_CLIENT_KEY")!, secret: env("TIKTOK_CLIENT_SECRET")! } : null,
  instagramToken: env("INSTAGRAM_TOKEN"),
};

Deno.serve(async (req) => {
  try { return await handle(req, deps); } catch (e) {
    console.error((e as Error).message);
    return Response.json({ error: "That didn't work. Try again in a minute." }, { status: 500, headers: { "access-control-allow-origin": "*" } });
  }
});
