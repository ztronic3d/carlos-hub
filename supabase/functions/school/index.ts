import { createClient } from "npm:@supabase/supabase-js@2";
import { type Deps, handle } from "./work.ts";

const env = (name: string) => Deno.env.get(name)?.trim() || null;
const secret = env("SUPABASE_SECRET_KEYS") ? JSON.parse(env("SUPABASE_SECRET_KEYS")!).default : env("SUPABASE_SERVICE_ROLE_KEY");
const db = createClient(env("SUPABASE_URL")!, secret, { auth: { persistSession: false } });
// deno-lint-ignore no-explicit-any
const must = async (q: PromiseLike<any>) => { const r = await q; if (r.error) throw new Error("Database: " + r.error.message); return r.data; };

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
  link: () => must(db.rpc("content_key", { key_name: "schoology" })), // the vault helpers from content.sql
  saveLink: async (link) => { await must(db.rpc("content_key_save", { key_name: "schoology", key_value: link })); },
  save: async (work) => { await must(db.rpc("school_save", { work })); },
  problem: async (text) => { await must(db.from("school_settings").update({ problem: text }).eq("id", 1)); },
  fetch,
  now: Date.now,
};

Deno.serve(async (req) => {
  try { return await handle(req, deps); } catch (e) {
    console.error((e as Error).name); // the message could hold the private link
    return Response.json({ error: "That didn't work. Try again in a minute." }, { status: 500, headers: { "access-control-allow-origin": "*" } });
  }
});
