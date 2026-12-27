import { Buffer } from "node:buffer";
import { type Bot, type Deps, type Messages, type Phone, sha256, type Speak } from "./app.ts";
import type { Chat, Store, Task, Turn } from "./brain.ts";

// ---------- the hub's database ----------
const midnight = () => new Date().toISOString().slice(0, 10) + "T00:00:00Z"; // Cloudflare's free allowance resets at 00:00 UTC
// deno-lint-ignore no-explicit-any
export function supabaseStore(db: any): { store: Store; keyHash(device: string): Promise<string | null> } {
  // deno-lint-ignore no-explicit-any
  const must = async (query: any) => {
    const { data, error, count } = await query;
    if (error) throw new Error("Database: " + error.message);
    return { data, count };
  };
  const store: Store = {
    openTasks: async () => (await must(db.from("tasks").select("id,title,status,assigned_to,due").neq("status", "done").neq("id", 1).order("id"))).data as Task[], // task 1 is a note to the AIs
    addTask: async (task) => (await must(db.from("tasks").insert(task).select("id").single())).data.id,
    remember: async (fact) => { await must(db.from("jarvis_memory").insert({ fact })); },
    memories: async () => (await must(db.from("jarvis_memory").select("fact").order("id"))).data.map((r: { fact: string }) => r.fact),
    recentTurns: async (device) => {
      const since = new Date(Date.now() - 10 * 60_000).toISOString(); // a conversation goes quiet after 10 minutes
      return ((await must(db.from("jarvis_turns").select("device,said,answered,used").eq("device", device).gte("created_at", since).order("id", { ascending: false }).limit(4))).data as Turn[]).reverse();
    },
    freeAnswersToday: async () =>
      (await must(db.from("jarvis_turns").select("id", { count: "exact", head: true }).eq("used", "free").gte("created_at", midnight()))).count ?? 0,
    spokenToday: async (device) =>
      (await must(db.from("jarvis_turns").select("answered").eq("device", device).gte("created_at", midnight()))).data.reduce((n: number, t: { answered: string }) => n + t.answered.length, 0),
    callsToday: async () => {
      const dayAgo = new Date(Date.now() - 24 * 3600_000).toISOString();
      return (await must(db.from("jarvis_turns").select("id", { count: "exact", head: true }).eq("device", "ringing").gte("created_at", dayAgo))).count ?? 0;
    },
    teamPaused: async () => (await must(db.from("jarvis_settings").select("value").eq("name", "team_runs").maybeSingle())).data?.value === "off",
    decide: async (id, decision, words) => {
      const { data: t } = await must(db.from("tasks").select("title,details,result").eq("id", id).eq("status", "needs_approval").maybeSingle());
      if (!t) return null;
      const on = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
      // the same wording the hub's own buttons use, because the AI team reads it
      const patch = decision === "yes" ? { status: "done" }
        : decision === "no" ? { status: "done", result: `Dropped: Zara said no (${on}).${t.result ? "\n" + t.result : ""}` }
        : { status: "todo", details: `${t.details ? t.details + "\n\n" : ""}Change asked by Zara (${on}): ${words}` };
      const { data: changed } = await must(db.from("tasks").update(patch).eq("id", id).eq("status", "needs_approval").select("id"));
      if (!changed.length) return null;
      const note = decision === "yes" ? "approved" : decision === "no" ? "said no to" : "asked for a change to";
      await must(db.from("task_log").insert({ task_id: id, actor: "Zara", note: `${note} "${t.title}"${decision === "change" ? ": " + words : ""} (through Jarvis)` }));
      return t.title;
    },
    saveTurn: async (turn) => { await must(db.from("jarvis_turns").insert(turn)); },
  };
  return { store, keyHash: async (device) => (await must(db.from("device_keys").select("key_hash").eq("name", device).maybeSingle())).data?.key_hash ?? null };
}

// ---------- the free AI: Cloudflare Workers AI ----------
export function cloudflare(account: string, token: string) {
  const base = `https://api.cloudflare.com/client/v4/accounts/${account}/ai`;
  const send = async (path: string, body: unknown) => {
    const r = await fetch(base + path, {
      method: "POST", signal: AbortSignal.timeout(25_000),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`Free AI answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
    return r;
  };
  const call = async (path: string, body: unknown) => await (await send(path, body)).json();
  const chat: Chat = async (messages, tools) =>
    (await call("/v1/chat/completions", { model: "@cf/openai/gpt-oss-20b", messages, max_tokens: 700, ...(tools.length ? { tools } : {}) })).choices[0].message;
  const hear = async (audio: string) => String((await call("/run/@cf/openai/whisper-large-v3-turbo", { audio, language: "en" })).result?.text ?? "").trim();
  const speak: Speak = async (text, plain) => {
    if (plain) return (await call("/run/@cf/myshell-ai/melotts", { prompt: text, lang: "en" })).result.audio;
    return Buffer.from(await (await send("/run/@cf/deepgram/aura-1", { text, speaker: "helios", encoding: "mp3" })).arrayBuffer()).toString("base64"); // helios: a British man
  };
  return { chat, hear, speak };
}

// ---------- texts: a Telegram bot ----------
// deno-lint-ignore no-explicit-any
export async function telegram(db: any, token: string, webhook: string): Promise<{ bot: Bot; text: NonNullable<Deps["text"]> }> {
  const api = async (method: string, body: unknown) => {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST", signal: AbortSignal.timeout(10_000), headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`Telegram answered ${r.status} to ${method}`);
    return (await r.json()).result;
  };
  // Both come from the bot's own token, so there is nothing more to store. A new token changes them.
  const derive = async (use: string) => (await sha256(`${use}:${token}`)).slice(0, 40);
  const secret = await derive("webhook"), pairCode = await derive("pair");
  const chatId = async () => {
    const { data, error } = await db.from("jarvis_settings").select("value").eq("name", "telegram_chat").maybeSingle();
    if (error) throw new Error("Database: " + error.message);
    return data?.value ?? null;
  };
  const text = async (text: string, silent = false) => {
    const id = await chatId();
    if (!id) return; // not paired yet
    await api("sendMessage", { chat_id: id, text: text.slice(0, 4000), disable_notification: silent });
  };
  return {
    bot: {
      say: text,
      secret, pairCode, chatId,
      pair: async (id) => {
        const { error } = await db.from("jarvis_settings").insert({ name: "telegram_chat", value: id }); // insert, so a second pairing fails
        if (error) throw new Error("Database: " + error.message);
      },
      connect: async () => {
        await api("setWebhook", { url: webhook, secret_token: secret, allowed_updates: ["message"], drop_pending_updates: true });
        return `https://t.me/${(await api("getMe", {})).username}?start=${pairCode}`;
      },
    },
    text,
  };
}

// ---------- texts: iPhone Messages, through Photon's free shared number ----------
// The only person Jarvis talks to is the one phone Zara added in Photon. A second phone there switches this off.
// deno-lint-ignore no-explicit-any
export async function photon(db: any, key: string, webhook: string): Promise<Messages> {
  const secret = (await sha256("imessage:" + key)).slice(0, 40); // from the key, so there is nothing more to store
  const project = async () => {
    const { data, error } = await db.from("jarvis_settings").select("value").eq("name", "photon_project").maybeSingle();
    if (error) throw new Error("Database: " + error.message);
    if (!data) throw new Error("jarvis_settings has no photon_project");
    return data.value as string;
  };
  // deno-lint-ignore no-explicit-any
  const api = async (path: string, body?: unknown, once?: string): Promise<any> => {
    const r = await fetch(`https://api.photon.codes/v1/projects/${await project()}${path}`, {
      method: body ? "POST" : "GET", signal: AbortSignal.timeout(15_000), body: body ? JSON.stringify(body) : undefined,
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", ...(once ? { "idempotency-key": once } : {}) },
    });
    if (r.status === 404) { await r.body?.cancel(); return null; }
    if (!r.ok) throw new Error(`Photon answered ${r.status} to ${path.split("/")[1]}`);
    return await r.json();
  };
  let found: Promise<{ zara: string; jarvis: string; space: string }> | null = null;
  const find = async () => {
    const [{ assignments }, users, spaces] = await Promise.all([api("/platforms/imessage/assignments"), api("/users"), api("/spaces")]);
    if (assignments.length !== 1) throw new Error("Photon must have exactly one phone, Zara's");
    // deno-lint-ignore no-explicit-any
    const user = (kind: string, handle: string) => users.items.find((u: any) => u.kind === kind && u.handle === handle)?.id;
    const zara = user("human", assignments[0].handle), jarvis = user("agent", assignments[0].assignedPhoneNumber);
    // deno-lint-ignore no-explicit-any
    const space = spaces.items.find((s: any) => s.kind === "direct" && s.participantIds.includes(zara) && s.participantIds.includes(jarvis))?.id;
    if (!zara || !jarvis || !space) throw new Error("Zara hasn't texted Jarvis's number yet");
    return { zara, jarvis, space };
  };
  const people = () => found ??= find().catch((e) => { found = null; throw e; });
  return {
    secret,
    claim: async (id) => {
      const { error } = await db.from("jarvis_settings").insert({ name: "photon_seen_" + id, value: "" });
      if (error && error.code !== "23505") throw new Error("Database: " + error.message);
      return !error;
    },
    read: async (id) => {
      const [m, { zara, space }] = await Promise.all([api("/messages/" + id), people()]);
      if (m?.status !== "received" || m.sentBy?.id !== zara || m.space?.id !== space || Date.now() - Date.parse(m.createdAt) > 10 * 60_000) return null;
      if (m.content?.type === "text") return { text: String(m.content.text ?? "").trim() || null };
      return /reaction|typing|read|edit|unsend/i.test(m.content?.type ?? "") ? null : { text: null };
    },
    send: async (message, once) => {
      const { jarvis, space } = await people();
      if (!(await api("/messages", { content: { type: "text", format: "plain", text: message.slice(0, 4000) }, senderId: jarvis, spaceId: space }, once && "answer-" + once))) throw new Error("Photon answered 404 to messages");
    },
    connect: async () => {
      const url = `${webhook}?k=${secret}`;
      // deno-lint-ignore no-explicit-any
      if ((await api("/webhooks/destinations")).destinations.some((d: any) => d.url === url)) return;
      await api("/webhooks/destinations", { name: "Jarvis", url, apiVersion: "2026-07-01", enabledEvents: ["message.received"] });
    },
  };
}

// News goes to iPhone Messages. Telegram gets it when that fails, and at night, because only Telegram can arrive without a sound.
export function textZara(messages: Pick<Messages, "send"> | null, telegram: Deps["text"]): Deps["text"] {
  if (!messages) return telegram;
  return async (text, silent = false) => {
    if (!silent || !telegram) {
      try { return await messages.send(text); } catch (e) {
        if (!telegram) throw e;
        console.error("Messages failed, using Telegram:", (e as Error).message);
      }
    }
    await telegram!(text, silent);
  };
}

// ---------- calls: Twilio ----------
export function twilio(sid: string, token: string, from: string, zara: string, callUrl: string): Phone {
  return {
    number: zara,
    url: (query) => callUrl + (query ? "?" + query : ""),
    ring: async (twiml) => {
      const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Calls.json`, {
        method: "POST", signal: AbortSignal.timeout(10_000),
        headers: { authorization: "Basic " + btoa(`${sid}:${token}`) },
        body: new URLSearchParams({ To: zara, From: from, Twiml: twiml, Timeout: "25", TimeLimit: "300" }), // 5 minutes at most
      });
      if (!r.ok) throw new Error(`Twilio answered ${r.status}`);
    },
    // Twilio signs the exact address it called plus every form field, sorted by name
    isReal: async (req, form) => {
      const signed = callUrl + new URL(req.url).search + [...form.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => k + v).join("");
      const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(token), { name: "HMAC", hash: "SHA-1" }, false, ["verify"]);
      try {
        const given = Uint8Array.from(atob(req.headers.get("x-twilio-signature") ?? ""), (c) => c.charCodeAt(0));
        return await crypto.subtle.verify("HMAC", key, given, new TextEncoder().encode(signed));
      } catch { return false; }
    },
  };
}
