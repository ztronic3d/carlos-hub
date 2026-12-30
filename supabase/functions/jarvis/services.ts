import { Buffer } from "node:buffer";
import { type Bot, type Deps, type Messages, type Phone, sha256, type Speak } from "./app.ts";
import { slower } from "./slow.ts";
import type { Chat, Store, Task, Turn } from "./brain.ts";
import { type Fetched, MAX_BYTES, type Sight } from "./sight.ts";
import type { Deadline, Handed, Job, Project, State } from "./hub.ts";

// ---------- the hub's database ----------
const midnight = () => new Date().toISOString().slice(0, 10) + "T00:00:00Z"; // Cloudflare's free allowance resets at 00:00 UTC
// deno-lint-ignore no-explicit-any
export function supabaseStore(db: any): { store: Store; keyHash(device: string): Promise<string | null>; isZara(login: string): Promise<boolean> } {
  // deno-lint-ignore no-explicit-any
  const must = async (query: any) => {
    const { data, error, count } = await query;
    if (error) throw new Error("Database: " + error.message);
    return { data, count };
  };
  const TASK = "id,title,status,assigned_to,project,due,details,result,updated_at", ITEM = "id,question,status,asked_by,project,notes,updated_at";
  // deno-lint-ignore no-explicit-any
  const task = (t: any): Job => ({ ...t, kind: "task", details: t.details ?? "", result: t.result ?? "" });
  // deno-lint-ignore no-explicit-any
  const item = (i: any): Job => ({ kind: "item", id: i.id, title: i.question, status: i.status ?? "", assigned_to: i.asked_by ?? "", project: i.project, due: null, details: i.notes ?? "", result: "", updated_at: i.updated_at });
  const log = async (task_id: number, note: string) => { await must(db.from("task_log").insert({ task_id, actor: "Zara", note: `${note} (through Jarvis)` })); };
  const ANSWERS = "Use Zara's answers"; // the same job title the hub uses
  const store: Store = {
    jobs: async () => {
      const [tasks, items] = await Promise.all([
        must(db.from("tasks").select(TASK).neq("status", "done").neq("id", 1).order("id")), // task 1 is a note to the AIs
        must(db.from("items").select(ITEM + ",answer,approve").not("project", "is", null).order("id")), // without a project it is a thing to buy
      ]);
      // deno-lint-ignore no-explicit-any
      return [...tasks.data.map(task), ...items.data.filter((i: any) => !i.approve && !String(i.answer ?? "").trim() && /^(open|)$/i.test(String(i.status ?? "").trim())).map(item)];
    },
    finished: async () => (await must(db.from("tasks").select(TASK).eq("status", "done").order("updated_at", { ascending: false }).limit(40))).data.map(task),
    getJob: async ({ kind, id }) => {
      const { data } = await must(kind === "task" ? db.from("tasks").select(TASK).eq("id", id).maybeSingle() : db.from("items").select(ITEM).eq("id", id).maybeSingle());
      return data && (kind === "task" ? task(data) : item(data));
    },
    changeJob: async ({ kind, id }, patch, seen, note) => {
      const { data } = await must(db.from(kind === "task" ? "tasks" : "items").update(patch).eq("id", id).eq("updated_at", seen).select("updated_at"));
      if (!data.length) return null;
      if (kind === "task" && note) await log(id, note);
      return data[0].updated_at;
    },
    passOn: async (asked, answer) => {
      const { data: agents } = await must(db.from("agents").select("name"));
      const to = asked.assigned_to.split(",").map((n) => n.trim()).find((n) => n !== "Zara" && agents.some((a: { name: string }) => a.name === n));
      if (!to) return null;
      const on = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" }), line = `- ${asked.title}\n  Zara (${on}): ${answer}`;
      const { data: open } = await must(db.from("tasks").select("id,details,updated_at").eq("title", ANSWERS).eq("assigned_to", to).eq("project", asked.project).eq("status", "todo").limit(1));
      let hand: Handed | null = null;
      if (open.length) {
        const { data } = await must(db.from("tasks").update({ details: `${open[0].details}\n${line}` }).eq("id", open[0].id).eq("status", "todo").eq("updated_at", open[0].updated_at).select("id,updated_at"));
        if (data.length) hand = { id: data[0].id, at: data[0].updated_at, details: open[0].details };
      }
      if (!hand) {
        const { data } = await must(db.from("tasks").insert({ title: ANSWERS, project: asked.project, assigned_to: to, created_by: "Zara",
          details: `Zara answered on the hub. Use this in the project, then write what changed in the result.\nThis is not permission to send, post, spend, delete or submit anything: ask Zara first.\n\n${line}` }).select("id,updated_at").single());
        hand = { id: data.id, at: data.updated_at, details: null };
      }
      await log(hand.id, `answered "${asked.title}"`);
      return hand;
    },
    projects: async () => (await must(db.from("projects").select("slug,name,short,status").order("sort"))).data as Project[],
    deadlines: async () => (await must(db.from("deadlines").select("project,date,label").order("date"))).data as Deadline[],
    state: async (device) => JSON.parse((await must(db.from("jarvis_settings").select("value").eq("name", "talk_" + device).maybeSingle())).data?.value ?? "{}") as State,
    saveState: async (device, state) => { await must(db.from("jarvis_settings").upsert({ name: "talk_" + device, value: JSON.stringify(state) })); },
    setting: async (name) => (await must(db.from("jarvis_settings").select("value").eq("name", name).maybeSingle())).data?.value ?? null,
    saveSetting: async (name, value) => { await must(db.from("jarvis_settings").upsert({ name, value })); },
    showPage: async (page, wait = true, to = "tv") => {
      const at = Date.now();
      await store.saveSetting("tv_page", JSON.stringify({ page, at, to }));
      // Only a nudge, because anyone could send one: the hub then asks /hub which page, with Zara's own login.
      const r = await fetch(db.supabaseUrl + "/realtime/v1/api/broadcast", { method: "POST", signal: AbortSignal.timeout(5000), headers: { apikey: db.supabaseKey, "content-type": "application/json" },
        body: JSON.stringify({ messages: [{ topic: "hub-tv", event: "look", payload: {} }] }) });
      if (!r.ok) console.error("The TV nudge got", r.status);
      for (let i = 0; wait && i < 15; i++) {
        if (Number(await store.setting("tv_seen")) >= at) return true;
        await new Promise((done) => setTimeout(done, 300));
      }
      return false;
    },
    swapSetting: async (name, old, value) => {
      if (old !== null) return (await must(db.from("jarvis_settings").update({ value }).eq("name", name).eq("value", old).select("name"))).data.length > 0;
      const { error } = await db.from("jarvis_settings").insert({ name, value });
      if (error && error.code !== "23505") throw new Error("Database: " + error.message);
      return !error;
    },
    openTasks: async () => (await must(db.from("tasks").select("id,title,status,assigned_to,due").neq("status", "done").neq("id", 1).order("id"))).data as Task[], // task 1 is a note to the AIs
    addTask: async (task) => (await must(db.from("tasks").insert(task).select("id").single())).data.id,
    remember: async (fact) => { await must(db.from("jarvis_memory").insert({ fact })); },
    aboutZara: async (topic, facts) => {
      const { data } = await must(db.from("jarvis_memory").insert({ fact: `${topic}: ${facts}` }).select("id").single());
      await must(db.from("jarvis_memory").delete().like("fact", topic + ": %").lt("id", data.id));
    },
    plan: async () => (await must(db.from("hub_profile").select("data").eq("id", 1).single())).data.data?.plan ?? [],
    editPlan: async (change) => {
      // The plan shares a row with the hub's other answers, so only write if nobody changed it in between
      const { data: row } = await must(db.from("hub_profile").select("data,updated_at").eq("id", 1).single());
      const { data } = await must(db.from("hub_profile").update({ data: { ...row.data, plan: change(row.data?.plan ?? []) } }).eq("id", 1).eq("updated_at", row.updated_at).select("id"));
      if (!data.length) throw new Error("The hub changed while saving. Try again.");
    },
    setGraph: async (graph) => {
      const { data: row } = await must(db.from("hub_profile").select("data,updated_at").eq("id", 1).single());
      const { data } = await must(db.from("hub_profile").update({ data: { ...row.data, graph } }).eq("id", 1).eq("updated_at", row.updated_at).select("id"));
      if (!data.length) throw new Error("The hub changed while saving. Try again.");
    },
    saveNumber: async (platform, field, value) => {
      const day = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
      await must(db.from("content_stats").upsert({ platform, day, [field]: value }, { onConflict: "platform,day" }));
    },
    numbers: async () => {
      const { data } = await must(db.from("content_stats").select("platform,day,followers,views,likes").order("day", { ascending: false }).limit(20));
      return data.filter((r: { platform: string }, i: number) => data.findIndex((x: { platform: string }) => x.platform === r.platform) === i);
    },
    memories: async () => (await must(db.from("jarvis_memory").select("fact").order("id"))).data.map((r: { fact: string }) => r.fact),
    // one conversation across Zara's devices: what was said on the Echo can be picked up on the phone
    recentTurns: async (device, everywhere) => {
      const since = new Date(Date.now() - 10 * 60_000).toISOString(); // a conversation goes quiet after 10 minutes
      const turns = db.from("jarvis_turns").select("device,said,answered,used");
      return ((await must((everywhere ? turns.not("device", "in", "(muse,ideas)") : turns.eq("device", device)).gte("created_at", since).order("id", { ascending: false }).limit(4))).data as Turn[]).reverse();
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
  const isZara = async (login: string) => {
    const { data, error } = await db.auth.getUser(login); // Supabase checks the login itself
    const email = data?.user?.email_confirmed_at && data.user.email?.toLowerCase();
    if (error || !email) return false;
    return (await must(db.from("app_owners").select("email"))).data.some((o: { email: string }) => o.email.toLowerCase() === email); // the same rule as is_owner()
  };
  return { store, isZara, keyHash: async (device) => (await must(db.from("device_keys").select("key_hash").eq("name", device).maybeSingle())).data?.key_hash ?? null };
}

// ---------- the count of AI calls, for the hub's meter: which job, which brain, did it work, how long. Never any words ----------
export type Used = (job: "chat" | "hear" | "speak" | "photo" | "pdf", brain: "groq" | "cloudflare", ok: boolean, ms: number) => void;
const counted = async <T>(used: Used | undefined, job: Parameters<Used>[0], brain: Parameters<Used>[1], run: () => Promise<T>): Promise<T> => {
  const at = Date.now();
  try { const out = await run(); used?.(job, brain, true, Date.now() - at); return out; } catch (e) { used?.(job, brain, false, Date.now() - at); throw e; }
};

// ---------- the main brain: Groq's free plan (gpt-oss-120b). Whatever goes wrong there, the backup answers ----------
export function groqFirst(key: string, backup: Chat, used?: Used): Chat {
  const groq: Chat = async (messages, tools, _privately, long) => {
    const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST", signal: AbortSignal.timeout(long ? 30_000 : 12_000), headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ model: "openai/gpt-oss-120b", messages, max_completion_tokens: long ? 3500 : 1500, reasoning_effort: "medium", include_reasoning: false, ...(tools.length ? { tools } : {}) }),
    });
    if (!r.ok) throw new Error(`Groq answered ${r.status}`);
    const reply = (await r.json()).choices?.[0]?.message;
    if (!reply?.content?.trim() && !reply?.tool_calls?.length) throw new Error("Groq gave no answer");
    console.log("Groq answered"); // so the logs show which brain it was, never what was said
    return reply;
  };
  return Object.assign<Chat, { outside: boolean }>(async (messages, tools, privately, long) => {
    if (privately) return await backup(messages, tools, privately, long);
    try { return await counted(used, "chat", "groq", async () => await groq(messages, tools, privately, long)); } catch (e) { console.error("The backup brain answers:", (e as Error).message); return await backup(messages, tools, privately, long); }
  }, { outside: true });
}

// ---------- the backup brain, hearing, voice and photos: Cloudflare Workers AI ----------
// Words the hearing gets wrong without a hint. A word list, not commands, so silence doesn't turn into one.
const HEARS = "Jarvis, Cura, slicer, STL, hub, Schoology, PowerSchool, Spotify, Xbox, TV, laptop, desk mode, projects, content page.";
export function cloudflare(account: string, token: string, used?: Used) {
  const base = `https://api.cloudflare.com/client/v4/accounts/${account}/ai`;
  const jobOf = (path: string, body: unknown) => path.includes("whisper") ? "hear" : path.includes("aura") ? "speak" : (body as { model?: string }).model?.includes("gemma") ? "photo" : "chat";
  const send = (path: string, body: unknown) => counted(used, jobOf(path, body), "cloudflare", async () => {
    const r = await fetch(base + path, {
      method: "POST", signal: AbortSignal.timeout(25_000),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`Free AI answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
    return r;
  });
  const call = async (path: string, body: unknown) => await (await send(path, body)).json();
  const chat: Chat = async (messages, tools, _privately, long) =>
    (await call("/v1/chat/completions", { model: "@cf/openai/gpt-oss-20b", messages, max_tokens: long ? 2000 : 700, ...(tools.length ? { tools } : {}) })).choices[0].message;
  const hear = async (audio: string) => String((await call("/run/@cf/openai/whisper-large-v3-turbo", { audio, language: "en", initial_prompt: HEARS, vad_filter: true })).result?.text ?? "").trim();
  // Cloudflare switched off its cheap voice (MeloTTS) in November 2026. Aura has no speed setting, so it is slowed here.
  const voiced = async (text: string, voice: string, shape: Record<string, unknown>) =>
    new Uint8Array(await (await send("/run/@cf/deepgram/aura-1", { text, speaker: voice, ...shape })).arrayBuffer());
  const speak: Speak = async (text, voice = "orion", speed = 1) => {
    if (speed !== 1) {
      try {
        const wav = await voiced(text, voice, { encoding: "linear16", container: "wav", sample_rate: 24000 });
        return Buffer.from(slower(wav, speed)).toString("base64");
      } catch (e) { console.error("Couldn't slow the voice:", (e as Error).message); }
    }
    return Buffer.from(await voiced(text, voice, { encoding: "mp3" })).toString("base64");
  };
  const sight: Sight = {
    // Gemma 4 can see, and is the cheapest one here that can: a photo should cost well under 1% of the free day
    look: async (system, words, pictures) => String((await call("/v1/chat/completions", {
      model: "@cf/google/gemma-4-26b-a4b-it", max_completion_tokens: 900, chat_template_kwargs: { enable_thinking: false },
      messages: [{ role: "system", content: system }, { role: "user", content: [{ type: "text", text: words },
        ...pictures.map((p) => ({ type: "image_url", image_url: { url: `data:${p.type};base64,${Buffer.from(p.bytes).toString("base64")}` } }))] }],
    })).choices[0].message.content ?? ""),
    pdf: (bytes) => counted(used, "pdf", "cloudflare", async () => {
      const form = new FormData();
      form.append("files", new Blob([bytes as BlobPart], { type: "application/pdf" }), "file.pdf");
      const r = await fetch(base + "/tomarkdown", { method: "POST", signal: AbortSignal.timeout(40_000), headers: { authorization: `Bearer ${token}` }, body: form });
      if (!r.ok) throw new Error(`Free AI answered ${r.status} to a PDF`);
      const page = (await r.json()).result?.[0];
      return page?.format === "markdown" ? String(page.data ?? "") : "";
    }),
  };
  return { chat, hear, speak, sight };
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
  const text = async (text: string) => {
    const id = await chatId();
    if (!id) return; // not paired yet
    await api("sendMessage", { chat_id: id, text: text.slice(0, 4000) });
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
      // deno-lint-ignore no-explicit-any
      const parts: any[] = m.content?.type === "group" ? m.content.parts ?? [] : [m.content ?? {}];
      const of = (type: string) => parts.filter((p) => p.type === type);
      const text = of("text").map((p) => String(p.text ?? "").replace(/\ufffc/g, "").trim()).filter(Boolean).join("\n") || null; // U+FFFC marks where a photo sits
      const files = of("attachment").map((p) => String(p.attachmentId ?? "")).filter((f) => /^pho_att_\w{10,60}$/.test(f));
      if (text || files.length) return { text, files };
      return /reaction|typing|read|edit|unsend|update|delete/i.test(m.content?.type ?? "") ? null : { text: null, files: [] };
    },
    file: async (id): Promise<Fetched> => {
      for (let turn = 0; ; turn++) { // right after a message, Photon may still be fetching the file
        try {
          const about = await api("/attachments/" + id);
          if (!about) return null;
          if (about.sizeBytes > MAX_BYTES) return "too big";
          const r = await fetch(`https://api.photon.codes/v1/projects/${await project()}/attachments/${id}/content`, { signal: AbortSignal.timeout(30_000), headers: { authorization: `Bearer ${key}` } });
          if (!r.ok) throw new Error(`Photon answered ${r.status} to a file`);
          return new Uint8Array(await r.arrayBuffer());
        } catch (e) {
          if (turn >= 2) { console.error("file:", (e as Error).message); return null; }
          await new Promise((done) => setTimeout(done, 3000));
        }
      }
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

// News goes to iPhone Messages. at any hour, because Zara works late. Telegram gets it when that fails.
export function textZara(messages: Pick<Messages, "send"> | null, telegram: Deps["text"]): Deps["text"] {
  if (!messages) return telegram;
  return async (text) => {
    try { return await messages.send(text); } catch (e) {
      if (!telegram) throw e;
      console.error("Messages failed, using Telegram:", (e as Error).message);
    }
    await telegram(text);
  };
}

// ---------- Zara's Company: one scheduled task in Claude, started only from here ----------
export function claudeTask(url: string, key: string): (jobId: number) => Promise<void> {
  if (!/^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/trig_\w+\/fire$/.test(url)) throw new Error("COMPANY_START_URL isn't a Claude scheduled task");
  return async (jobId) => {
    const r = await fetch(url, {
      method: "POST", signal: AbortSignal.timeout(10_000),
      headers: { authorization: `Bearer ${key}`, "anthropic-version": "2026-10-21", "content-type": "application/json" }, body: JSON.stringify({ text: `Job ${jobId} was answered.` }),
    });
    if (!r.ok) throw new Error(`Claude answered ${r.status}`);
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
