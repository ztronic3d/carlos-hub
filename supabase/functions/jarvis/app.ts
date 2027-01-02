// The web address every device talks to. Each device has its own key; the database keeps only a hash of it.
//   POST /ask       laptops: {"text": "..."} or {"audio": "<base64 wav>"}
//                   and Home Assistant, for the Echo ("echo")
//   POST /wake      a device heard "Hey Jarvis" and is listening. With "woke" in /ask or /hear, only the device that heard Zara best answers (who.ts)
//   POST /hear      the Echo's ears: {"audio": "<base64 wav>"} gives {"heard": "..."}
//   POST /say       the Echo's voice: {"text": "..."} gives {"audio": "<base64>", "type": "mp3" or "wav"}
//   POST /news      Home Assistant asks every minute if the Echo has something to say first: gives {"say": "...", "again": seconds}
//   POST /hub       Zara's Hub, with Zara's own hub login instead of a key: {"text": "...", "files": ["<base64>"]}
//   POST /mcp       Muse or ChatGPT, as a custom connector (MCP, streamable HTTP, no sessions)
//   POST /telegram  texts from Zara
//   POST /imessage  Photon says Zara sent something in iPhone Messages
//   POST /connect   sets up the Telegram bot and gives back the pairing link, or with {"for": "messages"} iPhone Messages (uses the database's key)
//   POST /notify    the database calls this when a job needs Zara or is finished: a text, plus a call for big things
//   POST /checkin   the database asks every 15 minutes if it is time for the morning check-in
//   POST /call      the phone company, during a call
import { alertFor, jobName } from "./jobs.ts";
import { bigThing, callZara, duringCall, mayCallNow } from "./calls.ts";
import { morningCheckIn, saveForMorning } from "./checkin.ts";
import { news as speakFirst } from "./news.ts";
import { textReminders } from "./timers.ts";
import { echoSpeed, echoVoice } from "./voice.ts";
import { type Fetched, seeFiles, seeScreen, type Sight } from "./sight.ts";
import { LISTENERS, myTurn, readWoke, woke } from "./who.ts";
import { FREE_USED_UP, type Chat, MUSE_TOOLS, CHATGPT_TOOLS, runTool, type Store, deskMode, ENDS_DESK, hubPage, isNoise, LAPTOPS, needsLaptop, roomCommand, think } from "./brain.ts";
import { ideaTalk } from "./idea.ts";

export type Deps = {
  store: Store;
  chat: Chat | null;
  hear: ((audio: string) => Promise<string>) | null;
  speak: Speak | null;
  sight: Sight | null; // reads photos and PDFs
  isZara(login: string): Promise<boolean>; // a hub login that belongs to an owner of the hub
  keyHash(device: string): Promise<string | null>;
  text: ((message: string) => Promise<void>) | null;
  bot: Bot | null; // the Telegram bot
  messages: Messages | null; // iPhone Messages, through Photon
  later(work: Promise<unknown>): void; // finish this after answering
  phone: Phone | null;
  startWork: ((jobId: number) => Promise<void>) | null; // wakes Zara's Company. Zara said yes to one start per answered job
};

// Text to base64 sound. It costs about 1,400 of the 10,000 free units a day per 1,000 letters.
export type Speak = (text: string, voice?: string, speed?: number) => Promise<string>;
export const FULL_ANSWERS_A_DAY = 5000; // letters read out in full. After that only the first sentence, so there is something left for hearing and answering

export type Bot = {
  secret: string; // Telegram sends this back with every message, so nobody else can pretend to be Telegram
  pairCode: string; // in the link Zara taps once; the chat it comes from becomes the only one Jarvis talks to
  chatId(): Promise<string | null>;
  pair(chatId: string): Promise<void>;
  connect(): Promise<string>; // points the bot at Jarvis and gives back Zara's pairing link
  say(message: string): Promise<void>;
};

export type Messages = {
  secret: string; // part of the address Photon calls
  claim(id: string): Promise<boolean>; // Photon can tell us twice: true only the first time
  read(id: string): Promise<{ text: string | null; files: string[] } | null>; // null unless it is new and from Zara; files are photos and PDFs
  file(id: string): Promise<Fetched>;
  send(message: string, once?: string): Promise<void>; // the same "once" never sends twice
  connect(): Promise<void>;
};

export type Phone = {
  number: string; // Zara's own phone
  ring(twiml: string): Promise<void>;
  isReal(req: Request, form: URLSearchParams): Promise<boolean>; // signed by the phone company?
  url(query: string): string;
};

const MAX_BODY = 2_500_000; // about 30 seconds of speech, and a picture of the screen
const MAX_HUB_BODY = 9_000_000; // photos the hub made smaller first, or one PDF of about 6 MB
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "POST" }; // the login is in a header, never a cookie, so other sites can't borrow it
const json = (body: unknown, status = 200) => Response.json(body, { status });

export async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function whichDevice(deps: Deps, key: string | null, names: string[]) {
  if (!key || key.length < 32) return null;
  const hash = await sha256(key);
  for (const name of names) if ((await deps.keyHash(name)) === hash) return name;
  return null;
}

async function mcp(deps: Deps, msg: Record<string, any>, by: "Muse" | "ChatGPT"): Promise<Response> {
  const tools = by === "Muse" ? MUSE_TOOLS : CHATGPT_TOOLS;
  if (!msg || Array.isArray(msg) || typeof msg.method !== "string") return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } }, 400);
  if (msg.id === undefined) return new Response(null, { status: 202 });
  const ok = (result: unknown) => json({ jsonrpc: "2.0", id: msg.id, result });
  switch (msg.method) {
    case "initialize": {
      const known = ["2025-03-26", "2025-06-18", "2025-11-25"], asked = msg.params?.protocolVersion;
      return ok({
        protocolVersion: known.includes(asked) ? asked : "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "Zara's Jarvis", version: "1.0.0" },
        instructions: by === "ChatGPT" ? "Zara's shared job board. Check my_jobs for jobs left for you and post results with finish_job. Nothing here sends, posts, buys or deletes." : "Zara's shared task list, ideas and memory. When something about Zara's days changes, update_about_zara keeps Jarvis up to date. give_claude uses a limited plan: call it only when Zara asks for Claude. Other AIs can leave you jobs: check my_jobs, and post results with finish_job. Nothing here sends, posts, buys or deletes.",
      });
    }
    case "ping": return ok({});
    case "tools/list": return ok({ tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.schema })) });
    case "tools/call":
      try {
        return ok({ content: [{ type: "text", text: await runTool(deps.store, String(msg.params?.name), msg.params?.arguments ?? {}, by, tools) }] });
      } catch (e) {
        return ok({ content: [{ type: "text", text: (e as Error).message }], isError: true });
      }
    default: return json({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
  }
}

async function telegram(req: Request, deps: Deps): Promise<Response> {
  const { bot } = deps;
  if (!bot || req.headers.get("x-telegram-bot-api-secret-token") !== bot.secret) return json({ error: "Wrong key" }, 401);
  const raw = await req.text();
  if (raw.length > 100_000) return json({ error: "Too long" }, 413);
  const m = JSON.parse(raw)?.message;
  if (m?.chat?.type !== "private" || typeof m.text !== "string") return json({ ok: true });
  // Anyone can find a bot, so only Zara's own private chat gets an answer. Others get silence.
  const chat = String(m.chat.id), zara = await bot.chatId();
  if (!zara && m.text === `/start ${bot.pairCode}`) await bot.pair(chat);
  else if (chat !== zara) return json({ ok: true });
  const start = /^\/start\b/.test(m.text);
  let answer = "Jarvis here. Text me tasks, ideas or questions.";
  if (!start) {
    // an error page would make Telegram send the same message again and again
    try { answer = (await think(deps.store, deps.chat, "telegram", m.text)).answer; } catch (e) {
      console.error("telegram:", (e as Error).message);
      answer = "Something went wrong on my side. Try again in a minute.";
    }
  }
  await bot.say(answer);
  return json({ ok: true });
}

// What Photon posts is only a hint. The message itself is read back from Photon with our own key, so a forged one gets nowhere.
async function imessage(req: Request, deps: Deps): Promise<Response> {
  const { messages } = deps;
  if (!messages || new URL(req.url).searchParams.get("k") !== messages.secret) return json({ error: "Wrong key" }, 401);
  const raw = await req.text();
  if (raw.length > 200_000) return json({ error: "Too long" }, 413);
  let event;
  try { event = JSON.parse(raw); } catch { return json({ error: "Not JSON" }, 400); }
  const id = event?.data?.object?.id;
  if (event?.type !== "message.received" || typeof id !== "string" || !/^pho_msg_\w{10,60}$/.test(id)) return json({ ok: true });
  deps.later((async () => {
    const message = await messages.read(id);
    if (!message || !(await messages.claim(id))) return;
    let answer = "I can read texts, photos and PDFs, but not that.";
    if (message.text || message.files.length) {
      try {
        answer = message.files.length
          ? await seeFiles(deps.store, deps.sight, "imessage", message.files, messages.file, message.text ?? "")
          : (await think(deps.store, deps.chat, "imessage", message.text!)).answer;
      } catch (e) {
        console.error("imessage:", (e as Error).message);
        answer = "Something went wrong on my side. Try again in a minute.";
      }
    }
    await messages.send(answer, id);
  })().catch((e) => console.error("imessage:", (e as Error).message)));
  return json({ ok: true });
}

// The hub page. Same brain as everywhere else, so it can read, decide and add, but never send, post, buy or delete.
async function hub(req: Request, deps: Deps): Promise<Response> {
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return reply({ error: "POST only" }, 405);
  const login = req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if (!login || !(await deps.isZara(login))) return reply({ error: "Log in to your hub first" }, 401);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_HUB_BODY) return reply({ error: "Too big" }, 413);
  const raw = await req.text();
  if (raw.length > MAX_HUB_BODY) return reply({ error: "Too big" }, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return reply({ error: "Not JSON" }, 400); }
  if (body?.tv) { // the hub on the TV asks which page Zara wants to see, and says so once it has done it
    if (body.did) {
      await deps.store.saveSetting("tv_seen", String(Number(body.did)));
      return reply({});
    }
    const { page, at, to } = JSON.parse((await deps.store.setting("tv_page")) ?? "{}");
    if (!page || Date.now() - at > 120_000) return reply({}); // long enough for the Xbox to wake and Edge to open
    if (!body.v) await deps.store.saveSetting("tv_seen", String(at)); // a copy of the hub from before it could say so
    return reply({ page, at, to });
  }
  if (body?.idea) { // the App ideas page: its own talk, apart from the rest of Jarvis
    try { return reply(await ideaTalk(deps.store, deps.chat, body.idea.talk, !!body.idea.send)); } catch (e) {
      const why = (e as Error).message;
      console.error("idea:", why);
      return reply({ error: why === FREE_USED_UP ? why : "My free brain didn't answer. Try again in a minute." }, 503);
    }
  }
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  const files: string[] = Array.isArray(body?.files) ? body.files.filter((f: unknown) => typeof f === "string") : [];
  if (!text && !files.length) return reply({ error: "Nothing to answer" }, 400);
  try {
    const answer = files.length
      ? await seeFiles(deps.store, deps.sight, "hub", files.map((_, i) => String(i)), (i) => Promise.resolve(decode(files[+i])), text)
      : (await think(deps.store, deps.chat, "hub", text, new Date(), body.call === true)).answer;
    return reply({ answer });
  } catch (e) {
    console.error("hub:", (e as Error).message);
    return reply({ error: "Something went wrong on my side. Try again in a minute." }, 500);
  }
}
const decode = (base64: string) => { try { return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)); } catch { return null; } };

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const route = new URL(req.url).pathname.split("/").pop();
  if (route === "hub") return hub(req, deps);
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (route === "call") {
    const form = new URLSearchParams((await req.text()).slice(0, 20_000));
    if (!deps.phone || !(await deps.phone.isReal(req, form))) return json({ error: "Not allowed" }, 403);
    return new Response(await duringCall(deps, deps.phone, new URL(req.url).searchParams, form), { headers: { "content-type": "text/xml" } });
  }
  if (route === "telegram") return telegram(req, deps);
  if (route === "imessage") return imessage(req, deps);
  const bearer = req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1] ?? null;
  const names = ["ask", "wake"].includes(route ?? "") ? LISTENERS : ["say", "hear", "news"].includes(route ?? "") ? ["echo"] : route === "mcp" ? ["muse", "chatgpt"] : ["notify", "connect", "checkin", "tick"].includes(route ?? "") ? ["notify"] : [];
  const device = await whichDevice(deps, bearer, names);
  if (!device) return json({ error: "Wrong key" }, 401);

  const raw = await req.text();
  if (raw.length > MAX_BODY) return json({ error: "Too long" }, 413);
  let body: any;
  try { body = JSON.parse(raw); } catch { return json({ error: "Not JSON" }, 400); }

  if (route === "mcp") return mcp(deps, body, device === "chatgpt" ? "ChatGPT" : "Muse");

  if (route === "wake") {
    await woke(deps.store, device);
    return json({ ok: true });
  }
  const heardWake = readWoke(body?.woke);

  if (route === "ask") {
    let said = typeof body?.text === "string" ? body.text : "";
    if (!said && typeof body?.audio === "string") {
      if (!deps.hear) return json({ heard: "", answer: "My hearing isn't connected yet. Type to me instead." });
      said = await deps.hear(body.audio);
      if (heardWake && !(await myTurn(deps.store, device, heardWake, said))) return json({ heard: "", answer: "", quiet: true });
      // listening on after an answer, without "Hey Jarvis": a stray sound gets no reply
      if (isNoise(said, device, body.followup === true)) return json({ heard: "", answer: "", quiet: true });
    }
    // Held the hotkey: a normal command still runs; anything else is a question about the screen
    if (typeof body?.screen === "string" && LAPTOPS.includes(device) && said.trim() && !needsLaptop(said) && !hubPage(said) && !roomCommand(said)) {
      const picture = decode(body.screen);
      return json({ heard: said, answer: await seeScreen(deps.store, deps.sight, device, said, picture ?? new Uint8Array()), used: "free" });
    }
    return json({ heard: said, ...(await think(deps.store, deps.chat, device, said)) });
  }

  if (route === "hear") {
    if (!deps.hear) return json({ error: "No hearing connected" }, 409);
    const said = typeof body?.audio === "string" ? await deps.hear(body.audio) : "";
    if (device === "echo" && !ENDS_DESK.test(said) && await deskMode(deps.store)) return json({ heard: "", quiet: true });
    if (device === "echo" && isNoise(said, device)) return json({ heard: "", quiet: true });
    return json(!heardWake || (await myTurn(deps.store, device, heardWake, said)) ? { heard: said } : { heard: "", quiet: true });
  }

  if (route === "say") {
    const text = typeof body?.text === "string" ? body.text.trim().slice(0, 1500) : "";
    if (!text) return json({ error: "Nothing to say" }, 400);
    if (!deps.speak) return json({ error: "No voice connected" }, 409);
    const short = (await deps.store.spokenToday(device)) > FULL_ANSWERS_A_DAY;
    const audio = await deps.speak(short ? text.match(/^.{15,200}?[.!?](?=\s|$)/s)?.[0] ?? text.slice(0, 200) : text, await echoVoice(deps.store), await echoSpeed(deps.store));
    console.log(`Said ${text.length} letters as ${audio.startsWith("UklGR") ? "wav" : "mp3"}`);
    return json({ audio, type: audio.startsWith("UklGR") ? "wav" : "mp3" }); // "RIFF" in base64
  }

  if (route === "news") return json(await speakFirst(deps.store, new Date(), body?.room === true));
  if (route === "tick") { // every minute, from the database: text the reminders that are due
    const send = deps.text;
    if (!send) return json({ sent: 0 });
    return json({ sent: await textReminders(deps.store, async (text) => {
      await send(text);
      await deps.store.saveTurn({ device: "imessage", said: "(Jarvis texted first)", answered: text, used: "none" });
    }) });
  }

  if (route === "checkin") return json({ checkin: deps.text ? await morningCheckIn(deps.store, deps.text) : "not now" });

  if (route === "connect" && body?.for === "messages") {
    if (!deps.messages) return json({ error: "No Photon key yet" }, 409);
    await deps.messages.connect();
    return json({ ok: true });
  }
  if (route === "connect") return deps.bot ? json({ link: await deps.bot.connect() }) : json({ error: "No Telegram bot yet" }, 409);

  // notify: a job newly needs Zara, is newly stuck, or the team just finished it
  const now = body?.record, before = body?.old_record;
  if (typeof now?.title !== "string" || now.status === before?.status || /^hire:/i.test(now.title)) return json({ ok: true });
  if (deps.startWork && now.status === "todo" && before?.status === "blocked" && /^Claude/.test(now.assigned_to ?? "") && now.details !== before.details && /^Answer \d+ from Zara\b/m.test(now.details ?? "")) {
    try { await deps.startWork(now.id); } catch (e) { // never tried twice: every try that lands is a run on Zara's plan
      console.error("start:", (e as Error).message);
      await deps.text?.(`Your answer on "${now.title}" is saved, but I couldn't start your company. Open Zara's Company and type go.`);
    }
    return json({ ok: true });
  }
  const finished = now.status === "done" && now.assigned_to !== "Zara" && before?.status !== "needs_approval" && // not Zara's own answer coming back
    !/^part of: #/im.test(now.details ?? "") && !/^dropped:/i.test(now.result ?? "");
  const news = alertFor({ ...now, details: now.details ?? "", result: now.result ?? "" }, finished);
  if (!news) return json({ ok: true });
  if (finished && await saveForMorning(deps.store, jobName(now))) return json({ ok: true }); // not urgent: one text in the morning
  const sent = await Promise.allSettled([
    (async () => {
      if (!deps.text) return;
      await deps.text(news);
      await deps.store.saveTurn({ device: "imessage", said: "(Jarvis texted first)", answered: news, used: "none" }); // so Jarvis knows what Zara is replying to
    })(),
    (async () => {
      if (!finished && deps.phone && bigThing(now) && (await mayCallNow(deps.store))) await callZara(deps, deps.phone, news.split("\n")[0], now.status === "needs_approval" ? now.id : null);
    })(),
  ]);
  for (const s of sent) if (s.status === "rejected") console.error("notify:", (s.reason as Error).message); // one failing must not stop the other
  return json({ ok: true });
}
