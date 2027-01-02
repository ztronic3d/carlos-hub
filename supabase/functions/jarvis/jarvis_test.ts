// Run: deno test -A supabase/functions/jarvis
import { slower } from "./slow.ts";
import { draft } from "./drafts.ts";
import { seeScreen } from "./sight.ts";
import { deskCommand } from "./desk.ts";
import { assert, assertRejects, assertThrows, assertEquals, assertMatch, assertStringIncludes } from "jsr:@std/assert@1";
import { Client } from "npm:@modelcontextprotocol/sdk@1/client/index.js";
import { StreamableHTTPClientTransport } from "npm:@modelcontextprotocol/sdk@1/client/streamableHttp.js";
import { bedtime, bigThing, CALLS_A_DAY, mayCallNow } from "./calls.ts";
import { type Clock, myTurn, readWoke, woke } from "./who.ts";
import { cloudflare, groqFirst, photon, supabaseStore, telegram, claudeTask, textZara, twilio } from "./services.ts";
import { type Chat, DAILY_FREE_ANSWERS, type NewTask, readDecision, hubPage, roomCommand, type Store, think, stacked, deskMode, type Turn, needsLaptop, screenCommand, isNoise, MUSE_TOOLS, runTool } from "./brain.ts";
import { type Job, readDay, type State } from "./hub.ts";
import { steps, web } from "./world.ts";
import { fit } from "./idea.ts";
import { news } from "./news.ts";
import { dueTimers, textReminders, timerCommand } from "./timers.ts";
import { kindOf, seeFiles, type Sight } from "./sight.ts";
import { openQuestions, withAnswers } from "./jobs.ts";
import { morningCheckIn, saveForMorning } from "./checkin.ts";
import { type Deps, FULL_ANSWERS_A_DAY, handle } from "./app.ts";

function fakeStore(tasks: Partial<Job>[] = [], usedToday = 0, paused = false) {
  const clips: { id: string; day: string; text: string; state: string; where?: string }[] = [];
  const added: NewTask[] = [], turns: Turn[] = [], facts: string[] = [], decided: unknown[] = [];
  const all = tasks.map((t, i) => ({ kind: "task", id: i + 2, title: "Job", status: "todo", assigned_to: "Claude", project: null, due: null, details: "", result: "", updated_at: "v1", ...t })) as Job[];
  const settings: Record<string, string> = {}, states: Record<string, State> = {}, handed: string[] = [], log: string[] = [];
  let version = 1;
  const same = (r: { kind: string; id: number }) => all.find((j) => j.kind === r.kind && j.id === r.id);
  const answers = new Set<Job>(); // questions Zara already answered
  const store: Store = {
    jobs: () => Promise.resolve(structuredClone(all.filter((j) => !/^done$/i.test(j.status) && !answers.has(j)))),
    finished: () => Promise.resolve(all.filter((j) => j.kind === "task" && j.status === "done")),
    getJob: (r) => Promise.resolve(structuredClone(same(r) ?? null)),
    changeJob: (r, patch, seen, note) => {
      const j = same(r);
      if (!j || j.updated_at !== seen) return Promise.resolve(null);
      if (patch.answer || patch.approve) answers.add(j); else if ("answer" in patch || "approve" in patch) answers.delete(j);
      Object.assign(j, patch, { updated_at: "v" + ++version }); log.push(note);
      return Promise.resolve(j.updated_at);
    },
    passOn: (i, a) => { handed.push(`${i.title} ${a}`); return Promise.resolve(null); },
    projects: () => Promise.resolve([{ slug: "speaking", name: "Speaking business", short: "Speaking", status: "Stays local for now." }, { slug: "snow", name: "Snow app (RallyHands)", short: "Snow app", status: "Demo made." }]),
    deadlines: () => Promise.resolve([{ project: "speaking", date: "2020-01-01", label: "Old one" }, { project: "speaking", date: "2027-01-11", label: "Scholarship" }]),
    state: (d) => Promise.resolve(structuredClone(states[d] ?? {})),
    saveState: (d, s) => { states[d] = structuredClone(s); return Promise.resolve(); },
    setting: (n) => Promise.resolve(settings[n] ?? null),
    saveSetting: (n, v) => { settings[n] = v; return Promise.resolve(); },
    showPage: (p) => { settings.tv_page = p; return Promise.resolve(p !== "cal"); },
    swapSetting: (n, old, v) => { const ok = (settings[n] ?? null) === old; if (ok) settings[n] = v; return Promise.resolve(ok); },
    openTasks: () => Promise.resolve(all.filter((j) => j.kind === "task" && j.status !== "done")),
    addTask: (t) => Promise.resolve(added.push(t)),
    remember: (f) => { facts.push(f); return Promise.resolve(); },
    aboutZara: (t, x) => { facts.splice(0, facts.length, ...facts.filter((f) => !f.startsWith(t + ": ")), `${t}: ${x}`); return Promise.resolve(); },
    memories: () => Promise.resolve(facts),
    plan: () => Promise.resolve(clips),
    editPlan: (change) => { clips.splice(0, clips.length, ...change([...clips])); return Promise.resolve(); },
    saveNumber: () => Promise.resolve(),
    setGraph: () => Promise.resolve(),
    numbers: () => Promise.resolve([]),
    recentTurns: () => Promise.resolve(turns.slice(-4)),
    freeAnswersToday: () => Promise.resolve(usedToday),
    callsToday: () => Promise.resolve(turns.filter((t) => t.device === "ringing").length),
    spokenToday: (d) => Promise.resolve(turns.filter((t) => t.device === d).reduce((n, t) => n + t.answered.length, 0)),
    teamPaused: () => Promise.resolve(paused),
    decide: (id, d, w) => { decided.push([id, d, w]);
      const j = same({ kind: "task", id });
      if (j?.status !== "needs_approval") return Promise.resolve(null);
      Object.assign(j, { status: d === "change" ? "todo" : "done", updated_at: "v" + ++version });
      return Promise.resolve(j.title);
    },
    saveTurn: (t) => { turns.push(t); return Promise.resolve(); },
  };
  return { store, added, turns, facts, decided, all, handed, log };
}
const noAi: Chat = () => { throw new Error("The AI must not be called here"); };
const KEY = "k".repeat(64), hash = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
async function deps(over: Partial<Deps> = {}, device = "laptop") {
  const h = await hash(KEY);
  return { store: fakeStore().store, chat: null, hear: null, speak: null, sight: null, text: null, bot: null, messages: null, later: () => {}, phone: null, startWork: null, isZara: () => Promise.resolve(false), keyHash: (d: string) => Promise.resolve(d === device ? h : null), ...over } as Deps;
}
const post = (route: string, body: unknown, headers: Record<string, string> = { authorization: "Bearer " + KEY }) =>
  new Request("http://x/functions/v1/jarvis/" + route, { method: "POST", headers, body: JSON.stringify(body) });

Deno.test("simple requests never touch an AI", async () => {
  const f = fakeStore([{ title: "OK the January calendar", status: "needs_approval" }, { title: "Film clip 1", assigned_to: "Zara", due: "2026-12-28" }, { title: "Team job", status: "doing" }]);
  const ask = (s: string) => think(f.store, noAi, "laptop", s);
  assertEquals((await ask("Hey Jarvis, what's next?")).answer, "2 things are waiting on you. First: Film clip 1, due Monday, December 28. Second: OK the January calendar, needs your OK.");
  assertMatch((await ask("How's my team doing?")).answer, /Working on: Team job\. No jobs are waiting\./);
  await ask("Add a task: buy a tripod."); await ask("put call the library on my list"); await ask("Save this idea: a video about my suit");
  await ask("Give Claude this: build a page for my speaking talks"); await ask("Remember that my talks are 20 minutes long");
  assertEquals(f.added.map((t) => [t.title, t.assigned_to]), [["Buy a tripod", "Zara"], ["Call the library", "Zara"], ["Idea: A video about my suit", "Claude"], ["Build a page for my speaking talks", "Claude"]]);
  assertEquals(f.facts, ["my talks are 20 minutes long"]);
  assertEquals((await ask("open my hub")).open, "hub");
  assertEquals((await ask("and tell me if it opens. Hey Jarvis, open Spotify.")).open, "spotify");
  assertEquals((await ask("Hey Jarvis.")).answer, "Yes?");
  for (const name of ["Hey Jarvis", "Hey, Jarvis.", "Jarvis?"]) assertEquals((await ask(name)).answer, "Yes?");
  // the way phones type it
  for (const typed of ["What\u2019s next", "whats next", "Hey what\u2019s next?", "WHAT\u2019S UP NEXT", "Ok jarvis, what\u2019s next"]) assertMatch((await ask(typed)).answer, /waiting on you/, typed);
  assertMatch((await ask("How\u2019s the team")).answer, /Working on/);
  assert(f.turns.every((t) => t.used === "none"));
});

Deno.test("room commands need no AI, and nothing else is mistaken for one", async () => {
  const is = (said: string, what: string, ...names: string[]) => {
    const r = roomCommand(said);
    assert(r && typeof r === "object", said);
    assertEquals([r.do, ...r.what, ...(r.steps ? [r.steps] : [])].join(), [what, ...(names.length ? names : ["tv"])].join(), said);
  };
  for (const s of ["Pause the TV.", "pause", "Pause it, please.", "stop the TV", "pause the T.V.", "Can you pause the television?"]) is(s, "pause");
  for (const s of ["play", "resume the TV", "unpause"]) is(s, "play");
  is("mute the TV", "mute"); is("Unmute.", "unmute"); is("go back on the TV", "back"); is("home on the TV", "home");
  for (const s of ["turn it up", "Turn up the volume", "volume up", "louder", "make it louder", "turn the TV up", "raise the volume"]) is(s, "up");
  is("turn it down by 5", "down", "tv", "5"); is("lower the volume", "down"); is("turn down the TV", "down");
  for (const s of ["Open Netflix on the TV", "play Netflix on my TV", "put on Netflix on the TV", "put Netflix on the TV"]) is(s, "app", "netflix");
  is("open the Roku Channel on the TV", "app", "the roku channel"); is("pause the roku", "pause");
  for (const s of ["Turn off the TV.", "turn the TV off", "TV off", "shut off the TV", "power off my tv", "turn off the TV right now"]) is(s, "off");
  is("show yourself", "show"); is("Show yourself on my TV.", "show"); is("get on the TV", "show"); is("turn on my Xbox", "on", "xbox");
  is("Let's play GTA.", "game", "gta"); is("play Minecraft on the Xbox", "game", "minecraft"); is("I wanna play Call of Duty", "game", "call of duty"); is("what games do I have?", "games", "xbox");
  for (const s of ["let's play a game", "let's play twenty questions", "let's play trivia", "I want to play some music"]) assertEquals(roomCommand(s), null, s);
  // what the Lenovo really heard on December 27
  is("Yes, turn off the bed lights.", "off", "bed lights"); is("off the bed lights.", "off", "bed lights"); is("Turn off the bed lights.", "off", "bed lights"); is("are the bed lights on", "status", "bed lights"); is("bed lights off", "off", "bed lights"); is("Okay, and turn on the fan", "on", "fan");
  is("Turn on my lamp", "on", "lamp"); is("turn off the lights in my room", "off", "lights"); is("turn off the lamp and the TV", "off", "lamp", "tv"); is("is the lamp on?", "status", "lamp"); is("what's on TV?", "status");
  for (const s of ["turn off the TV in 20 minutes", "turn on the lamp at 7", "turn the lamp on when I get home", "turn off the TV tonight", "turn it off"]) assertEquals(typeof roomCommand(s), "string", s);
  for (const s of ["stop", "on my way home", "off topic question", "yes", "no", "yes 12", "no, I said the bed", "on the other hand", "leave the lights on", "I had the lights on", "I left my fan on", "get", "show up", "show me my list", "what's next", "what's on my list", "come on", "hold on", "play a trick on my brother", "open the hub", "is it going to rain", "give me an up", "don't turn off the TV", "should I turn off the TV", "home", "back", "put milk on my list"]) assertEquals(roomCommand(s), null, s);

  const f = fakeStore(), ask = (s: string, device = "laptop") => think(f.store, noAi, device, s);
  assertEquals((await ask("Hey Jarvis, open YouTube on the TV")).room, { do: "app", what: ["youtube"] });
  assertEquals([(await ask("open youtube")).open, (await ask("open youtube")).room], ["youtube", undefined]);
  assertEquals((await ask("put call the library on my list")).room, undefined);
  const texted = await ask("pause the TV", "telegram");
  assertEquals([texted.room, texted.answer], [undefined, "I can only control your room from your laptop for now."]);
});

Deno.test("the Echo can use the room, and has its own voice with a daily limit", async () => {
  const f = fakeStore(), voices: string[] = [];
  const d = await deps({ store: f.store, speak: (t) => { voices.push(t); return Promise.resolve("SUQz"); } }, "echo");
  const call = async (route: string, body: unknown) => await (await handle(post(route, body), d)).json();
  assertEquals((await call("ask", { text: "pause the TV" })).room, { do: "pause", what: ["tv"] });
  const page = await call("ask", { text: "open my hub" });
  assertEquals([page.open, page.answer], [undefined, "From the Echo I can show your hub pages and control the TV. To open apps, ask your laptop."]);
  assertEquals(await call("say", { text: "Paused." }), { audio: "SUQz", type: "mp3" });
  f.turns.push({ device: "echo", said: "x", answered: "y".repeat(FULL_ANSWERS_A_DAY), used: "free" });
  await call("say", { text: "Two jobs need you today. The first is the poster." }); // a busy day: short, but never silent
  await call("say", { text: "Done." });
  assertEquals(voices, ["Paused.", "Two jobs need you today.", "Done."]);
  assertEquals((await handle(post("hear", { audio: "xx" }), d)).status, 409);
  assertEquals(await (await handle(post("hear", { audio: "xx" }), { ...d, hear: () => Promise.resolve("what's next") })).json(), { heard: "what's next" });
  assertEquals((await handle(post("say", { text: " " }), d)).status, 400);
  assertEquals((await handle(post("say", { text: "Hi" }), await deps({ speak: d.speak }))).status, 401); // a laptop's key
});

Deno.test("while the team's runs are off, Jarvis never promises a run", async () => {
  const f = fakeStore([{ id: 12, title: "Team job", status: "needs_approval" }], 0, true);
  const said = [];
  for (const s of ["Give Claude this: build a page for my talks", "Save this idea: a video about my suit", "How's the team?", "change 12: make it shorter"]) said.push((await think(f.store, noAi, "laptop", s)).answer);
  for (const answer of said) { assertMatch(answer, /runs are off until you pick projects/); assert(!/next run|starts at|will develop/.test(answer), answer); }
  assertEquals(f.added.length, 2);
});

Deno.test("other questions go to the free AI, with memory and tools", async () => {
  const f = fakeStore(); f.facts.push("my talks are 20 minutes long");
  const seen: any[] = [];
  const chat: Chat = (messages, tools) => {
    seen.push({ messages: structuredClone(messages), tools });
    return Promise.resolve(seen.length === 1 ? { tool_calls: [{ id: "1", function: { name: "add_task", arguments: '{"text":"practice my talk"}' } }] } : { content: "Done, it's on your list." });
  };
  const r = await think(f.store, chat, "laptop", "I should really practice my talk soon, note that for me");
  assertEquals([r.answer, r.used, f.added[0].title], ["Done, it's on your list.", "free", "Practice my talk"]);
  assertMatch(seen[0].messages[0].content, /20 minutes long/);
  assertEquals(seen[1].messages.at(-1), { role: "tool", tool_call_id: "1", content: "Added to your list: Practice my talk." });
});

Deno.test("the free AI can't hand work to Claude unless Zara named Claude", async () => {
  const f = fakeStore();
  let turn = 0;
  const pushy: Chat = (_m, tools) => {
    if (turn === 0) assert(!JSON.stringify(tools).includes("give_claude"));
    return Promise.resolve(turn++ === 0 ? { tool_calls: [{ id: "1", function: { name: "give_claude", arguments: '{"job":"write a whole book"}' } }] } : { content: "Say give Claude, then the job." });
  };
  await think(f.store, pushy, "laptop", "I want a whole book about snow");
  assertEquals(f.added, []);
});

Deno.test("limits: daily cap, no AI, broken tool calls, endless tool calls", async () => {
  assertMatch((await think(fakeStore([], DAILY_FREE_ANSWERS).store, noAi, "laptop", "why is the sky blue")).answer, /today's free answers/);
  assertMatch((await think(fakeStore().store, null, "laptop", "why is the sky blue")).answer, /isn't connected/);
  const loop: Chat = () => Promise.resolve({ tool_calls: [{ id: "1", function: { name: "add_task", arguments: "{bad" } }] });
  const f = fakeStore();
  assertMatch((await think(f.store, loop, "laptop", "hmm why")).answer, /got stuck/);
  assertEquals(f.added, []);
});

Deno.test("a wrong, missing or other device's key gets nothing", async () => {
  const d = await deps();
  assertEquals((await handle(post("ask", { text: "hi" }, {}), d)).status, 401);
  assertEquals((await handle(post("ask", { text: "hi" }, { authorization: "Bearer " + "z".repeat(64) }), d)).status, 401);
  assertEquals((await handle(post("mcp", {}), d)).status, 401); // a laptop key doesn't open Muse's door
  assertEquals((await handle(post("other", {}), d)).status, 401);
  assertEquals((await handle(new Request("http://x/ask"), d)).status, 405);
});

Deno.test("laptop audio is heard, then answered", async () => {
  const f = fakeStore();
  const r = await (await handle(post("ask", { audio: "UklGRg==" }), await deps({ store: f.store, hear: () => Promise.resolve("Add a task: film clip two") }))).json();
  assertEquals([r.heard, r.answer], ["Add a task: film clip two", "Added to your list: Film clip two."]);
});

Deno.test("texts: one tap pairs Zara's chat, and nobody else is answered", async () => {
  const f = fakeStore(), calls: [string, Record<string, unknown>][] = [], realFetch = globalThis.fetch;
  let saved: string | null = null;
  const db = { from: () => ({
    select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: saved && { value: saved }, error: null }) }) }),
    insert: (row: { value: string }) => { saved = row.value; return Promise.resolve({ error: null }); },
  }) };
  globalThis.fetch = ((url: string, init: RequestInit) => {
    calls.push([url.split("/").pop()!, JSON.parse(init.body as string)]);
    return Promise.resolve(Response.json({ ok: true, result: { username: "zara_test_bot" } }));
  }) as typeof fetch;
  try {
    const d = await deps({ store: f.store, ...(await telegram(db, "123:token", "https://x/jarvis/telegram")) }, "notify");
    const { link } = await (await handle(post("connect", {}, { authorization: `Bearer ${KEY}` }), d)).json();
    const code = link.split("?start=")[1], { secret_token } = calls[0][1] as { secret_token: string };
    assertMatch(link, /^https:\/\/t\.me\/zara_test_bot\?start=[0-9a-f]{40}$/);
    assertEquals([calls[0][0], calls[0][1].url, code === secret_token], ["setWebhook", "https://x/jarvis/telegram", false]);
    const from = (id: number, text: string, type = "private", secret = secret_token) =>
      handle(post("telegram", { message: { chat: { id, type }, text } }, { "x-telegram-bot-api-secret-token": secret }), d);
    calls.length = 0;
    assertEquals((await from(42, `/start ${code}`, "private", "wrong")).status, 401);
    await from(7, "/start"); await from(7, "add a task: test"); await from(42, `/start ${code}`, "group");
    assertEquals([calls, saved], [[], null]);
    await from(42, `/start ${code}`);
    await from(7, `/start ${code}`); await from(7, "add a task: test");
    assertEquals([saved, f.added.length], ["42", 0]);
    await from(42, "add a task: test");
    assertEquals(calls.map(([method, b]) => [method, b.chat_id, b.text]), [
      ["sendMessage", "42", "Jarvis here. Text me tasks, ideas or questions."],
      ["sendMessage", "42", "Added to your list: Test."],
    ]);
  } finally { globalThis.fetch = realFetch; }
});

Deno.test("iPhone Messages: only Zara's own new message is answered, once", async () => {
  const f = fakeStore(), sent: [string, string | null][] = [], made: string[] = [], work: Promise<unknown>[] = [], realFetch = globalThis.fetch;
  const settings = new Map([["photon_project", "pho_prj_1"]]);
  const db = { from: () => ({
    select: () => ({ eq: (_: string, name: string) => ({ maybeSingle: () => Promise.resolve({ data: settings.has(name) ? { value: settings.get(name) } : null, error: null }) }) }),
    insert: (r: { name: string; value: string }) => { const again = settings.has(r.name); settings.set(r.name, r.value); return Promise.resolve({ error: again ? { code: "23505", message: "duplicate" } : null }); },
  }) };
  const phones = [{ handle: "+1555", assignedPhoneNumber: "+1666" }], space = { id: "pho_spc_1", kind: "direct", participantIds: ["zara", "jarvis"] };
  const message = (text: string, more = {}) => ({ status: "received", createdAt: new Date().toISOString(), sentBy: { id: "zara" }, space, content: { type: "text", text }, ...more });
  const inbox: Record<string, unknown> = {
    pho_msg_aaaaaaaaaa1: message("add a task: test"), pho_msg_aaaaaaaaaa2: message("add a task: stranger", { sentBy: { id: "other" } }),
    pho_msg_aaaaaaaaaa3: message("add a task: old", { createdAt: "2026-01-01T00:00:00Z" }), pho_msg_aaaaaaaaaa4: message("add a task: own", { status: "delivered" }),
    pho_msg_aaaaaaaaaa5: message("", { content: { type: "attachment" } }), pho_msg_aaaaaaaaaa6: message("", { content: { type: "reaction" } }),
  };
  let down = false;
  globalThis.fetch = ((url: string, init: RequestInit) => {
    const path = url.split("/projects/pho_prj_1")[1], body = init.body ? JSON.parse(init.body as string) : null;
    if (down) return Promise.resolve(new Response("", { status: 500 }));
    if (path === "/messages") { sent.push([body.content.text, new Headers(init.headers).get("idempotency-key")]); assertEquals([body.senderId, body.spaceId], ["jarvis", "pho_spc_1"]); return Promise.resolve(Response.json({}, { status: 202 })); }
    if (path === "/webhooks/destinations") { if (body) made.push(body.url); return Promise.resolve(Response.json({ destinations: made.map((url) => ({ url })) })); }
    const found = path.startsWith("/messages/") ? inbox[path.slice(10)] : { "/platforms/imessage/assignments": { assignments: phones }, "/users": { items: [{ id: "zara", kind: "human", handle: "+1555" }, { id: "jarvis", kind: "agent", handle: "+1666" }] }, "/spaces": { items: [space] } }[path];
    return Promise.resolve(found ? Response.json(found) : new Response("", { status: 404 }));
  }) as typeof fetch;
  try {
    const messages = await photon(db, "photon-key", "https://x/jarvis/imessage");
    const d = await deps({ store: f.store, messages, later: (w) => { work.push(w); } }, "notify");
    for (let i = 0; i < 2; i++) assertEquals((await handle(post("connect", { for: "messages" }), d)).status, 200);
    assertEquals(made, [`https://x/jarvis/imessage?k=${messages.secret}`]); // only one, however often it runs
    const hook = async (id: string, k = messages.secret, type = "message.received") => {
      const r = await handle(post(`imessage?k=${k}`, { type, data: { object: { id, content: { type: "text", text: "add a task: forged" } } } }, {}), d);
      await Promise.all(work); return r.status;
    };
    assertEquals([await hook("pho_msg_aaaaaaaaaa1", "wrong"), await hook("pho_msg_aaaaaaaaaa1", messages.secret, "message.delivered"), await hook("../users")], [401, 200, 200]);
    for (const n of [2, 3, 4, 6, 9]) await hook("pho_msg_aaaaaaaaaa" + n);
    assertEquals([sent, f.added], [[], []]);
    await hook("pho_msg_aaaaaaaaaa1"); await hook("pho_msg_aaaaaaaaaa1"); await hook("pho_msg_aaaaaaaaaa5");
    assertEquals(sent, [["Added to your list: Test.", "answer-pho_msg_aaaaaaaaaa1"], ["I can read texts, photos and PDFs, but not that.", "answer-pho_msg_aaaaaaaaaa5"]]);
    assertEquals(f.added.length, 1);

    // news: Messages, Telegram when Photon is down, and nothing if a second phone appears
    const tg: string[] = [], news = textZara(messages, (t) => { tg.push(t); return Promise.resolve(); })!;
    await news("up");
    down = true; await news("down"); down = false;
    phones.push({ handle: "+1777", assignedPhoneNumber: "+1666" });
    await textZara(await photon(db, "photon-key", "https://x"), (t) => { tg.push(t); return Promise.resolve(); })!("two phones");
    assertEquals([sent.slice(2).map(([t]) => t), tg], [["up"], ["down", "two phones"]]);
  } finally { globalThis.fetch = realFetch; }
});

Deno.test("Zara gets one text when a job needs them or is finished, not on every edit", async () => {
  const sent: string[] = [];
  const d = await deps({ text: (t) => { sent.push(t); return Promise.resolve(); } }, "notify");
  const change = (before: string | null, now: string, more = {}) => handle(post("notify", { record: { id: 5, title: "Job", status: now, assigned_to: "Claude", ...more }, old_record: before && { status: before } }), d);
  await change("doing", "needs_approval"); await change("needs_approval", "needs_approval"); await change(null, "blocked"); await change("doing", "done");
  assertEquals(sent.map((s) => s.split(".")[0]), ["Hey Zara, got a sec? It's about Job", "Hey Zara, Job got stuck"]); // "done" waits for the morning text
  // quiet: Zara's own answer, Zara's own task, a small part of a bigger job, a dropped job, work starting
  await change("needs_approval", "done"); await change("todo", "done", { assigned_to: "Zara" }); await change("doing", "done", { details: "Part of: #4" }); await change("doing", "done", { result: "Dropped: duplicate" }); await change("todo", "doing");
  assertEquals(sent.length, 2);
  assertEquals(["2027-01-10T04:00:00Z", "2027-01-10T11:59:00Z", "2027-01-10T12:00:00Z"].map((x) => bedtime(new Date(x))), [true, true, false]);
});

Deno.test("Muse's side works with the official MCP client", async () => {
  const f = fakeStore([{ title: "OK the calendar", status: "needs_approval" }]);
  const d = await deps({ store: f.store }, "muse");
  const server = Deno.serve({ port: 0, onListen() {} }, (req) => handle(req, d));
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://localhost:${server.addr.port}/functions/v1/jarvis/mcp`), { requestInit: { headers: { authorization: "Bearer " + KEY } } }));
  assertEquals((await client.listTools()).tools.length, 17);
  assertMatch(JSON.stringify(await client.callTool({ name: "whats_next", arguments: {} })), /OK the calendar/);
  await client.callTool({ name: "add_task", arguments: { text: "pack for Monday" } });
  assertEquals((await client.callTool({ name: "add_task", arguments: {} })).isError, true);
  assertEquals([f.added.length, f.added[0].created_by], [1, "Muse"]);
  const about = async (topic: string, facts: string) => !(await client.callTool({ name: "update_about_zara", arguments: { topic, facts } })).isError;
  assertEquals([await about("Food", "Likes soup."), await about("Food", "Likes rice."), await about("Family", "A brother."), await about("Food", "x".repeat(801))], [true, true, false, false]);
  assertEquals(await f.store.memories(), ["Food: Likes rice."]);
  const planned = async (text: string, day: string) => !(await client.callTool({ name: "plan_content", arguments: { text, day, where: "TikTok" } })).isError;
  assertEquals([await planned("Suit video", "2027-01-05"), await planned("Suit video", "2027-01-05"), await planned("Helmet", "2027-02-30"), await planned("Helmet", "soon")], [true, true, false, false]);
  assertMatch(JSON.stringify(await client.callTool({ name: "content_page", arguments: {} })), /2027-01-05: Suit video \(Need to film, post to: TikTok\)/);
  const call = async (name: string, args: Record<string, string>) => !(await client.callTool({ name, arguments: args })).isError;
  const id = (await f.store.plan())[0].id;
  assertEquals([await call("change_content", { id, field: "state", value: "Filmed" }), await call("change_content", { id, field: "where", value: "YouTube" }), (await f.store.plan())[0].state], [true, false, "Filmed"]);
  assertEquals([await call("log_numbers", { platform: "tiktok", field: "followers", value: "280" }), await call("log_numbers", { platform: "tiktok", field: "followers", value: "about 280" })], [true, false]);
  assertEquals([await call("set_graph", { metric: "views", platform: "tiktok" }), await call("set_graph", { metric: "money", platform: "tiktok" })], [true, false]);
  assertEquals([await call("remove_content", { id }), await call("remove_content", { id }), (await f.store.plan()).length], [true, false, 0]);
  await client.close(); await server.shutdown();
});

Deno.test("AIs hand each other jobs, and only the owner of a job can finish it", async () => {
  const f = fakeStore([{ id: 7, title: "Find a song", assigned_to: "Muse", details: "Passed by: Claude" }, { id: 8, title: "Write the script", assigned_to: "Claude" }, { id: 9, title: "Old one", status: "done", assigned_to: "Claude", details: "x\n\nPassed by: Muse", result: "Here it is" }]);
  const run = (name: string, args: Record<string, string> = {}) => runTool(f.store, name, args, "Muse", MUSE_TOOLS);
  assertMatch(await run("my_jobs"), /Job 7 \(todo\): Find a song[\s\S]*Job 9, Claude: Old one\nHere it is/);
  assert(!(await run("my_jobs")).includes("Write the script"));
  await assertRejects(() => run("finish_job", { job_id: "8", result: "mine now" }));
  await assertRejects(() => run("pass_job", { to: "Muse", job: "loop" }));
  await run("finish_job", { job_id: "7", result: "Song picked" });
  assertEquals([f.all[0].status, f.all[0].result], ["done", "Song picked"]);
  await run("pass_job", { to: "chatgpt", job: "Draw a logo" });
  assertEquals([f.added[0].assigned_to, f.added[0].created_by], ["ChatGPT", "Muse"]);
});

Deno.test("ChatGPT gets the job board only, under its own name", async () => {
  const f = fakeStore();
  const d = await deps({ store: f.store }, "chatgpt");
  const rpc = async (method: string, params = {}) => (await (await handle(post("mcp", { jsonrpc: "2.0", id: 1, method, params }), d)).json()).result;
  const names = (await rpc("tools/list")).tools.map((t: { name: string }) => t.name).sort();
  assertEquals(names, ["add_task", "finish_job", "my_jobs", "pass_job", "save_idea", "team_status", "whats_next"]);
  assertEquals((await rpc("tools/call", { name: "recall", arguments: {} })).isError, true);
  await rpc("tools/call", { name: "add_task", arguments: { text: "test" } });
  assertEquals(f.added[0].created_by, "ChatGPT");
});

Deno.test("Zara's yes, no or change is read strictly and saved", async () => {
  assertEquals(["Yes.", "yeah", "Yes, but not today", "No", "No, make it blue", "I guess so", "yes yes no"].map(readDecision), ["yes", "yes", "change", "no", "change", "change", "change"]);
  const f = fakeStore([{ id: 12, title: "OK the calendar", status: "needs_approval" }]), again = () => { f.all[0].status = "needs_approval"; };
  assertMatch((await think(f.store, noAi, "telegram", "yes 12")).answer, /^Okay, OK the calendar is approved\. Nothing gets sent/); again();
  assertMatch((await think(f.store, noAi, "telegram", "Change 12: move Monday to Tuesday")).answer, /saved your change/); again();
  assertMatch((await think(f.store, noAi, "telegram", "change 12 \u2014 move Monday to Tuesday")).answer, /saved your change/);
  assertMatch((await think(f.store, noAi, "telegram", "no 99")).answer, /isn't waiting/);
  assertEquals(f.decided, [[12, "yes", "yes"], [12, "change", "move Monday to Tuesday"], [12, "change", "move Monday to Tuesday"]]);
});

Deno.test("calls: only big things, never at night or in school hours, and a daily limit", async () => {
  const sat = new Date("2027-01-09T17:00:00Z"); // Saturday noon, Eastern
  assertEquals([{ due: "2027-01-10" }, { due: "2027-01-11" }, { due: null }, { details: "Steps\nCall Zara: the slot closes today" }].map((j) => bigThing(j, sat)), [true, false, false, true]);
  const f = fakeStore(), at = (t: string) => mayCallNow(f.store, new Date(t));
  assertEquals([await at("2027-01-09T17:00:00Z"), await at("2027-01-11T17:00:00Z"), await at("2027-01-11T21:00:00Z"), await at("2027-01-12T03:00:00Z")], [true, false, true, false]);
  for (let i = 0; i < CALLS_A_DAY; i++) f.turns.push({ device: "ringing", said: "", answered: "", used: "none" });
  assertEquals(await at("2027-01-09T17:00:00Z"), false);
});

Deno.test("a whole phone call, with real signature checks", async () => {
  const f = fakeStore([{ id: 12, title: "OK the calendar", status: "needs_approval" }]), rung: string[] = [], url = "https://p.supabase.co/functions/v1/jarvis/call";
  const phone = { ...twilio("AC1", "secret", "+15550000001", "+15550000002", url), ring: (x: string) => { rung.push(x); return Promise.resolve(); } };
  const d = await deps({ store: f.store, phone });
  const twilioSays = async (query: string, fields: Record<string, string>, token = "secret") => {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(token), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
    const data = url + query + Object.keys(fields).sort().map((k) => k + fields[k]).join("");
    const sig = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)))));
    return handle(new Request("http://internal/jarvis/call" + query, { method: "POST", headers: { "x-twilio-signature": sig }, body: new URLSearchParams(fields) }), d);
  };
  assertEquals((await twilioSays("?n=1&job=12", { SpeechResult: "Yes." }, "wrong")).status, 403);
  assertEquals(f.decided, []);
  assertMatch(await (await twilioSays("?n=1&job=12", { SpeechResult: "Yes.", Direction: "outbound-api" })).text(), /OK the calendar is approved.*Anything else\?/);
  assertMatch(await (await twilioSays("?n=2", { SpeechResult: "What's next?" })).text(), /Nothing is waiting on you/);
  assertMatch(await (await twilioSays("?n=3", { SpeechResult: "No thanks." })).text(), /Talk soon/);
  // calling in: a stranger gets nothing, Zara gets called back on their real phone
  await twilioSays("", { Direction: "inbound", From: "+19990000000" });
  assertEquals(rung.length, 0);
  assertMatch(await (await twilioSays("", { Direction: "inbound", From: "+15550000002" })).text(), /<Reject\/>/);
  assertEquals(rung.length, 1);
  assertMatch(rung[0], /it&#39;s Jarvis\. You called me/);
});

const DEC27 = new Date("2026-12-28T00:30:00Z"); // Sunday evening, December 27, in New York
const talk = (f: ReturnType<typeof fakeStore>, chat: Chat = noAi, device = "echo") => async (s: string, later = 0) => (await think(f.store, chat, device, s, new Date(DEC27.getTime() + later))).answer;

Deno.test("the hub by voice: hear it, read it, decide, undo, all without AI", async () => {
  const f = fakeStore([
    { id: 3, title: "Turn the post ideas into a 4-week calendar", status: "needs_approval", result: "Week 1: suit clip.\nWeek 2: talk." } as Partial<Job>,
    { id: 5, title: "Networking: draft a first email and one follow-up", status: "needs_approval", due: "2026-12-30" },
    { id: 8, title: "Email the library", assigned_to: "Zara" }, { id: 9, title: "CFO: money plan", project: "speaking" } as Partial<Job>,
    { kind: "item", id: 20, title: "Which platforms do you want to focus on?", status: "Open", project: "content", assigned_to: "Claude" } as Partial<Job>,
  ]);
  const say = talk(f);
  assertEquals(await say("What's next?"), "4 things are waiting on you. First: draft a first email and one follow-up, due Wednesday, December 30, needs your OK. Second: Turn the post ideas into a 4-week calendar, needs your OK. Third: Email the library. Say what else for more.");
  assertEquals(await say("What else?"), "Which platforms do you want to focus on?");
  assertEquals(await say("Read the calendar."), "Turn the post ideas into a 4-week calendar. Week 1: suit clip. Week 2: talk. Do you approve it?");
  assertEquals(await say("No."), "Okay, I left it waiting. Say drop it if you don't want it.");
  assertMatch(await say("Approve it"), /^Okay, Turn the post ideas.* is approved/);
  assertEquals(f.all[0].status, "done");
  assertMatch(await say("Undo that."), /^Undone\. Turn the post ideas/);
  assertEquals(f.all[0].status, "needs_approval");
  assertMatch(await say("undo"), /nothing to undo/);

  // two emails: the one waiting for an OK is meant, and a plain "email" asks which
  assertMatch(await say("approve the email"), /^Okay, draft a first email.* is approved/);
  await say("undo");
  assertMatch(await say("mark the email done"), /^I found 2: .* Which one\?$/);
  assertEquals(await say("the library one"), "Done: Email the library.");
  await say("undo");
  assertEquals(await say("I finished emailing the library"), "Done: Email the library.");

  assertEquals(await say("change the calendar"), "What should change in Turn the post ideas into a 4-week calendar?");
  assertMatch(await say("Make the captions shorter."), /saved your change/);
  assertEquals(f.decided.at(-1), [3, "change", "Make the captions shorter"]);
  assertEquals(await say("move the money plan to next Friday"), "Moved money plan to Friday, January 8.");
  assertEquals(f.all[3].due, "2027-01-08");
  assertMatch(await say("read the platforms question"), /What's your answer\?$/);
  assertMatch(await say("TikTok and Instagram"), /^Saved your answer/);
  assertEquals(f.handed, ["Which platforms do you want to focus on? TikTok and Instagram"]);
  assertMatch(await say("approve the spaceship"), /can't find spaceship/);
  assertMatch(await say("How's the speaking project going?"), /^Speaking: Stays local for now\. Nothing there needs you\. Next date: Scholarship, Monday, January 11\.$/);
  assertEquals(await say("what's coming up"), "Wednesday, December 30: draft a first email and one follow-up. Monday, January 11: Scholarship.");
  assertMatch(await say("brief me"), /^One thing is waiting on you.*Coming up:/);
  assert(f.turns.every((t) => t.used === "none"));
});

Deno.test("the hub: what was said long ago or on another device doesn't count, and everyday talk goes to the AI", async () => {
  const f = fakeStore([{ id: 3, title: "Calendar", status: "needs_approval" }]), chat: Chat = () => Promise.resolve({ content: "AI" });
  const say = talk(f, chat);
  await say("read the calendar");
  assertEquals([await talk(f, chat, "laptop")("yes"), await say("yes", 6 * 60_000), await say("approve it", 7 * 60_000)], ["AI", "AI", "Which one? Ask me what's next to hear them."]);
  assertEquals(f.decided, []);
  for (const s of ["tell me about black holes", "I finished my homework", "start a story", "dinner is done", "move over", "what is the capital of France", "more", "no", "what should I cook tonight"]) assertEquals(await say(s, 20 * 60_000), "AI", s);
  // the room still works in the middle of a question
  await say("read the calendar");
  assertEquals((await think(f.store, chat, "echo", "turn off the fan", DEC27)).room, { do: "off", what: ["fan"] });
  assertMatch(await say("yes"), /^Okay, Calendar is approved/);
});

Deno.test("help me prompt: two questions, one draft, changes, and Claude only gets it after a yes", async () => {
  const f = fakeStore([], 0, true), seen: string[] = [];
  const chat: Chat = (m) => { seen.push(String(m.at(-1)!.content)); return Promise.resolve({ content: "Make a one-page site about my suit" + (seen.length > 1 ? " in blue." : ".") }); };
  const say = talk(f, chat);
  assertEquals(await say("Help me prompt a website about my suit."), "What should it look like when it's done?");
  assertEquals(await say("One page with photos"), "Is there anything it must include or avoid?");
  assertMatch(await say("No."), /^Here's your prompt\. Make a one-page site about my suit\.\nShould I save it for Claude, or what should I change\?$/);
  assertMatch(await say("make it blue"), /in blue\./);
  assertMatch(seen[1], /wants this changed: make it blue/);
  assertEquals(f.added, []);
  assertMatch(await say("Yes"), /^Saved for Claude, but it won't start yet/);
  assertEquals([f.added[0].title, f.added[0].assigned_to], ["A website about my suit", "Claude"]);
  assertMatch(f.added[0].details, /^Make a one-page site about my suit in blue\./);
  // the free AI is down: Zara's own words, in order
  const broken = talk(f, () => Promise.reject(new Error("down")));
  assertEquals(await broken("help me with a prompt"), "What do you want made or done?");
  await broken("a poster"); await broken("it fits on one page");
  assertMatch(await broken("no logos"), /a poster\nDone when: it fits on one page\nInclude or avoid: no logos/);
  assertEquals(await broken("never mind"), "Okay, I threw that prompt away.");
  assertEquals(f.added.length, 1);
});

Deno.test("new tasks can have a project and a day", async () => {
  const f = fakeStore(), say = talk(f);
  assertEquals(await say("Add a task to speaking: call the library by Friday."), "Added to your list: Call the library, due Friday, January 1.");
  assertEquals([f.added[0].project, f.added[0].due], ["speaking", "2027-01-01"]);
  await say("add a task: stand by me");
  assertEquals([f.added[1].title, f.added[1].due], ["Stand by me", undefined]);
  assertEquals(["today", "tomorrow", "sunday", "next monday", "Jan 5th", "december 1", "february 31", "soon"].map((d) => readDay(d, DEC27)), ["2026-12-27", "2026-12-28", "2027-01-03", "2027-01-04", "2027-01-05", "2027-12-01", null, null]);
});

Deno.test("going through the hub one job at a time", async () => {
  const f = fakeStore([
    { id: 3, title: "Calendar", status: "needs_approval", result: "Four weeks." } as Partial<Job>, { id: 4, title: "Email", status: "needs_approval" }, { id: 5, title: "Budget", status: "needs_approval" },
    { id: 6, title: "Film clip 1", assigned_to: "Zara" }, { kind: "item", id: 7, title: "Which platforms?", status: "Open", assigned_to: "Claude" } as Partial<Job>,
  ]), say = talk(f);
  assertEquals(await say("Go through my hub."), "5 to go through. Calendar. Four weeks. Yes, no, change or skip?");
  assertMatch(await say("Yes."), /^Okay, Calendar is approved\. Nothing gets sent, posted or bought from that\. Email\. The job doesn't say what you're deciding, so look at it on your hub first\. Yes, no, change or skip\?$/);
  assertEquals(await say("Skip."), "Skipped. Budget. The job doesn't say what you're deciding, so look at it on your hub first. Yes, no, change or skip?");
  assertEquals(await say("Change it."), "What should change in Budget?");
  assertMatch(await say("Use last month's numbers"), /saved your change.* Film clip 1\. Is it done, or skip\?$/);
  assertEquals(await say("Done."), "Done: Film clip 1. Which platforms? What's your answer, or skip?");
  assertEquals(await say("Never mind."), "Okay, I left it alone.");
  assertEquals(f.all.map((j) => j.status), ["done", "needs_approval", "todo", "done", "Open"]);
  await say("walk me through my hub"); await say("what's coming up");
  assertEquals(f.all[1].status, "needs_approval");
});

Deno.test("employees can be prompted and asked what they're doing", async () => {
  const f = fakeStore([
    { id: 6, title: "CFO: one-page money plan", status: "doing" }, { id: 7, title: "Marketing: captions", details: "For: Content producer" } as Partial<Job>,
    { id: 8, title: "Building: fix the hub", status: "done", result: "Fixed the menu." } as Partial<Job>, { id: 9, title: "Marketing: emails", status: "blocked" },
  ], 0, true), say = talk(f, () => Promise.resolve({ content: "PROMPT" }));
  assertEquals(await say("What's the CFO working on?"), "CFO. Working on: one-page money plan.");
  assertEquals(await say("What is my developer doing?"), "Developer. Nothing right now. The last job finished was: fix the hub. Fixed the menu.");
  assertEquals([await say("How's marketing doing?"), await say("what's the content producer up to")], ["Marketing. Stuck on: emails.", "Content producer. Not started yet: captions."]);
  assertMatch(await say("Tell the developer to make my site faster."), /^Saved for Developer\. Open their chat and type go to start it\.$/);
  assertEquals([f.added[0].title, f.added[0].assigned_to, f.added[0].details.split("\n")[0]], ["Building: Make my site faster", "Claude", "For: Developer"]);
  await say("ask the C.F.O. what the Kindle trial costs"); await say("tell the chief of staff to plan my week");
  assertEquals(f.added.slice(1).map((t) => t.title), ["CFO: What the Kindle trial costs", "Plan my week"]);
  assertEquals(await say("help me prompt the marketing manager"), "What do you want Marketing to do?");
  await say("a poster"); await say("one page"); assertMatch(await say("no"), /save it for Marketing/);
  assertMatch(await say("yes"), /^Saved for Marketing/);
  assertEquals(f.added.at(-1)!.title, "Marketing: A poster");
  for (const s of ["tell me a joke", "what's the weather doing", "ask my mom to call", "get me a snack please"]) assertEquals(await say(s), "PROMPT", s);
});

Deno.test("weather, recipes and the shopping list need no AI", async () => {
  const real = web.get, asked: string[] = [];
  web.get = (url) => {
    asked.push(url);
    if (url.includes("geocoding")) return Promise.resolve(url.includes("Nowhere") ? {} : { results: [{ name: "Springfield", admin1: "Illinois", latitude: 39.8, longitude: -89.6 }] });
    if (url.includes("forecast")) return Promise.resolve({ current: { temperature_2m: 30.4, apparent_temperature: 21, weather_code: 3 }, daily: { time: ["2026-12-27", "2026-12-28"], weather_code: [3, 73], temperature_2m_max: [35.2, 30], temperature_2m_min: [20, 11.6], precipitation_probability_max: [10, 80] } });
    if (url.includes("search.php")) return Promise.resolve({ meals: url.includes("website") ? null : [{ strMeal: "Pancakes", strInstructions: "STEP 1\r\nMix it all.\r\n\r\n2. Fry them.", strIngredient1: "Flour", strMeasure1: "100g ", strIngredient2: "Eggs", strMeasure2: "2", strIngredient3: "" }] });
    if (url.includes("filter.php")) return Promise.resolve({ meals: [{ strMeal: "Pie" }] });
    throw new Error("unexpected " + url);
  };
  try {
    const f = fakeStore([{ title: "Film clip 1", assigned_to: "Zara" }]), now = new Date("2026-12-28T02:00:00Z"); // still December 27 in Zara's evening
    const ask = async (s: string) => { const r = await think(f.store, noAi, "echo", s, now); assertEquals(r.used, "none"); return r.answer; };
    assertMatch(await ask("What's the weather?"), /my town is/);
    assertEquals(await ask("My town is Springfield."), "Got it, Springfield, Illinois. Now you can ask me about the weather.");
    for (const s of ["What's the weather?", "how's the weather today", "weather", "do I need a jacket", "Will it rain today?"]) assertEquals(await ask(s), "It's 30 and cloudy in Springfield, but it feels like 21. Today: high 35, low 20, 10% chance of rain.", s);
    for (const s of ["What's the weather tomorrow?", "Is it going to snow tomorrow?", "what's the weather like on Monday", "forecast for tomorrow", "what's the weather in Boston tomorrow"]) assertEquals(await ask(s), "Monday, December 28 in Springfield: snowy, high 30, low 12, 80% chance of snow.", s);
    assertMatch(asked.at(-2)!, /name=Boston$/);
    assertMatch(await ask("weather in Nowhere"), /can't find a place/);

    assertEquals(await ask("Find me a recipe for pancakes"), "I found Pancakes: 2 ingredients, 2 steps. Do you want the ingredients, or shall we start cooking?");
    assertEquals(await ask("ingredients"), "For Pancakes: 100g Flour, 2 Eggs. Shall we start cooking?");
    assertMatch(await ask("yes"), /^Step 1 of 2\. Mix it all\./);
    assertEquals(await ask("next step"), "Step 2 of 2. Fry them.");
    assertMatch(await ask("repeat that"), /^Step 2/); assertMatch(await ask("go back"), /^Step 1/);
    assertMatch(await ask("what's next"), /Film clip 1/); // still the hub
    assertMatch(await ask("add the ingredients to my shopping list"), /ingredients for Pancakes/);
    assertEquals(f.added.at(-1)!.details, "100g Flour\n2 Eggs");
    await ask("next step"); assertMatch(await ask("next step"), /last step/);
    assertEquals(await ask("what can I make with apples"), 'You could make Pie. Say "recipe for" and the one you want.');

    const g = fakeStore([{ title: "Shopping list", assigned_to: "Zara", details: "Milk" }]);
    assertEquals((await think(g.store, noAi, "echo", "Add bread and milk to my shopping list", now)).answer, "Added bread and milk to your shopping list.");
    assertEquals((await think(g.store, noAi, "echo", "What's on my shopping list?", now)).answer, "On your shopping list: Milk, bread.");
    const ai: Chat = () => Promise.resolve({ content: "Start with a page." });
    assertEquals((await think(g.store, ai, "echo", "how do I make a website", now)).used, "free");
    web.get = () => Promise.reject(new Error("down"));
    assertMatch(await ask("what's the weather"), /can't reach that right now/);
  } finally { web.get = real; }
});

Deno.test("recipe steps are short enough to hear", () => {
  assertEquals(steps("step 1\nHeat to 180.5 degrees.\n\nstep 2\n2 eggs go in."), ["Heat to 180.5 degrees.", "2 eggs go in."]);
  const long = steps("Chop the onions very finely and set them aside for later. ".repeat(12));
  assert(long.length > 2 && long.every((s) => s.length <= 261 && s.endsWith(".")));
});

Deno.test("the morning check-in: on time, once a day, only with news, and no nagging", async () => {
  const jobs = [{ title: "Fix page", status: "blocked", updated_at: "2027-01-08T15:00:00Z" }, { title: "Call library", assigned_to: "Zara", due: "2027-01-11" }, { title: "Later", assigned_to: "Zara", due: "2027-02-01" }, { title: "Calendar", status: "needs_approval" }];
  const f = fakeStore(jobs), sent: string[] = [], at = (t: string) => morningCheckIn(f.store, (m) => { sent.push(m); return Promise.resolve(); }, new Date(t));
  assertEquals([await at("2027-01-11T12:00:00Z"), await at("2027-01-11T12:15:00Z"), await at("2027-01-11T12:30:00Z")], ["not now", "sent", "not now"]); // 7:00, 7:15 and 7:30 Eastern
  assertEquals(sent, ['Good morning, Zara.\nStuck: Fix page (3 days).\nDue: Call library, today.\nWaiting for you: Calendar. You can just say "yes to" and which one, or tell me what to change.']);
  f.all[1].status = "done";
  assertEquals([await at("2027-01-12T12:15:00Z"), await at("2027-01-13T12:15:00Z"), await at("2027-01-14T12:15:00Z"), await at("2027-01-15T12:15:00Z")], ["sent", "quiet", "quiet", "sent"]);
  assertEquals(await at("2027-01-18T15:00:00Z"), "not now"); // 10 AM is too late
  assertEquals(await at("2027-07-12T11:15:00Z"), "sent"); // summer time
  // a text that fails is tried again
  const g = fakeStore(jobs);
  let fail = true;
  const flaky = () => fail ? Promise.reject(new Error("down")) : Promise.resolve();
  await morningCheckIn(g.store, flaky, new Date("2027-01-11T12:15:00Z")).then(() => assert(false), () => {});
  fail = false;
  assertEquals(await morningCheckIn(g.store, flaky, new Date("2027-01-11T12:30:00Z")), "sent");
  // while the team is paused, questions wait, but a job that needs an OK is still in it
  const p = fakeStore([{ title: "Which color?", kind: "item" }, { title: "Team job", due: "2027-01-11" }], 0, true), monday = new Date("2027-01-11T12:15:00Z");
  assertEquals(await morningCheckIn(p.store, () => { throw new Error("must stay quiet"); }, monday), "quiet");
  const q = fakeStore([{ title: "Calendar", status: "needs_approval" }, { title: "Which color?", kind: "item" }], 0, true);
  assertEquals(await morningCheckIn(q.store, (m) => { sent.push(m); return Promise.resolve(); }, monday), "sent");
  assertMatch(sent.at(-1)!, /Waiting for you: Calendar\. You can just say/);
});

Deno.test("Zara can ask for the check-in, move it and switch it off, without AI", async () => {
  const f = fakeStore([{ title: "Fix page", status: "blocked", updated_at: "2027-01-10T15:00:00Z" }]), now = new Date("2027-01-11T17:00:00Z"), ask = async (s: string) => (await think(f.store, noAi, "imessage", s, now)).answer;
  for (const s of ["check in", "Jarvis, give me my check-in", "check in now", "what's stuck?", "What's been sitting too long?"]) assertEquals(await ask(s), "Stuck: Fix page (1 day).");
  assertEquals([await ask("check in at 6:45"), await ask("move my check-in to 7 am")], ["Okay, I'll check in at 6:45 AM, and only when something needs you.", "Okay, I'll check in at 7:00 AM, and only when something needs you."]);
  assertMatch(await ask("check in at 8 pm"), /between 5 and/);
  assertMatch(await ask("turn off my check-ins"), /no more/);
  const run = () => morningCheckIn(f.store, () => Promise.resolve(), new Date("2027-01-12T12:00:00Z"));
  assertEquals(await run(), "not now");
  assertMatch(await ask("turn on my check-ins"), /7:00 AM/);
  assertEquals(await run(), "sent");
  const d = await deps({ store: f.store, text: () => Promise.resolve() }, "notify");
  assertEquals((await handle(post("checkin", {}), d)).status, 200);
  assertEquals((await handle(post("checkin", {}), await deps({}, "laptop"))).status, 401);
});

Deno.test("photos and PDFs are read, without tools, and a follow-up knows what they said", async () => {
  const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  const files: Record<string, Uint8Array | "too big" | null> = { jpg: Uint8Array.from([0xff, 0xd8, 1]), pdf: bytes("%PDF-1.7"), heic: bytes("\0\0\0\x18ftypheic"), big: "too big", gone: null, video: bytes("\0\0\0\x18ftypqt  ") };
  assertEquals(["jpg", "pdf", "heic", "video"].map((k) => kindOf(files[k] as Uint8Array)), ["image/jpeg", "application/pdf", "image/heic", null]);
  const asked: { words: string; n: number }[] = [];
  let pdf = "The science fair is on March 3 at 6 PM in the main gym. Bring your board.";
  const sight: Sight = { look: (_s, words, p) => { asked.push({ words, n: p.length }); return Promise.resolve("It's a flyer for March 3.\nNOTES:\nScience fair, March 3, 6 PM"); }, pdf: () => Promise.resolve(pdf) };
  const f = fakeStore(), see = (ids: string[], caption = "", s: Sight | null = sight, store = f.store) => seeFiles(store, s, "imessage", ids, (id) => Promise.resolve(files[id]), caption);
  assertEquals(await see(["jpg"], "when is it?"), "It's a flyer for March 3."); // the notes aren't sent
  assertMatch(f.turns[0].said, /^when is it\?[^]*Science fair, March 3, 6 PM\)$/);
  await think(f.store, (m) => { assertMatch(JSON.stringify(m), /Science fair, March 3, 6 PM/); return Promise.resolve({ content: "6 PM." }); }, "imessage", "and the time?");
  await see(["pdf"]);
  assertEquals([asked[0].n, asked[1].n], [1, 0]);
  assertMatch(asked[1].words, /main gym/);
  pdf = "";
  assertMatch(await see(["pdf"]), /probably a scan/); assertMatch(await see(["heic"]), /Screenshot it/); assertMatch(await see(["big"]), /too big/); assertMatch(await see(["gone"]), /send it again/); assertMatch(await see(["video"]), /only read photos/);
  assertEquals(asked.length, 2);
  assertMatch(await see(["jpg"], "", null), /isn't connected/); assertMatch(await see(["jpg"], "", sight, fakeStore([], DAILY_FREE_ANSWERS).store), /used today's free/);
});

Deno.test("a photo from Zara goes from Photon to the free AI and back", async () => {
  const f = fakeStore(), sent: string[] = [], work: Promise<unknown>[] = [], realFetch = globalThis.fetch, settings = new Map([["photon_project", "pho_prj_1"]]);
  const db = { from: () => ({ select: () => ({ eq: (_: string, n: string) => ({ maybeSingle: () => Promise.resolve({ data: settings.has(n) ? { value: settings.get(n) } : null, error: null }) }) }), insert: (r: { name: string; value: string }) => { settings.set(r.name, r.value); return Promise.resolve({ error: null }); } }) };
  const space = { id: "s", kind: "direct", participantIds: ["zara", "jarvis"] }, jpg = Uint8Array.from([0xff, 0xd8, 7]), att = "pho_att_aaaaaaaaaaaa";
  let ai: any;
  globalThis.fetch = ((url: string, init: RequestInit = {}) => {
    if (url.includes("cloudflare")) { ai = JSON.parse(init.body as string); return Promise.resolve(Response.json({ choices: [{ message: { content: "A cat.\nNOTES: cat" } }] })); }
    const path = url.split("/projects/pho_prj_1")[1];
    if (path === "/messages") { sent.push(JSON.parse(init.body as string).content.text); return Promise.resolve(Response.json({})); }
    if (path === `/attachments/${att}/content`) return Promise.resolve(new Response(jpg));
    const found = { "/messages/pho_msg_aaaaaaaaaa1": { status: "received", createdAt: new Date().toISOString(), sentBy: { id: "zara" }, space, content: { type: "group", parts: [{ type: "attachment", attachmentId: att }, { type: "text", text: "what is this?" }] } },
      [`/attachments/${att}`]: { sizeBytes: 3, contentType: "image/jpeg" }, "/platforms/imessage/assignments": { assignments: [{ handle: "+1", assignedPhoneNumber: "+2" }] },
      "/users": { items: [{ id: "zara", kind: "human", handle: "+1" }, { id: "jarvis", kind: "agent", handle: "+2" }] }, "/spaces": { items: [space] } }[path];
    return Promise.resolve(found ? Response.json(found) : new Response("", { status: 404 }));
  }) as typeof fetch;
  try {
    const messages = await photon(db, "k", "https://x"), d = await deps({ store: f.store, messages, sight: cloudflare("a", "t").sight, later: (w) => { work.push(w); } });
    await handle(post(`imessage?k=${messages.secret}`, { type: "message.received", data: { object: { id: "pho_msg_aaaaaaaaaa1" } } }, {}), d);
    await Promise.all(work);
    assertEquals(sent, ["A cat."]);
    assertEquals(ai.messages[1].content[1].image_url.url, "data:image/jpeg;base64,/9gH");
    assertMatch(ai.messages[1].content[0].text, /what is this/);
    assertEquals(ai.tools, undefined);
  } finally { globalThis.fetch = realFetch; }
});

Deno.test("the hub page: only Zara's own login gets answers, also about photos", async () => {
  const f = fakeStore([{ title: "Fix page", status: "blocked" }]), seen: number[] = [];
  const d = await deps({ store: f.store, isZara: (l) => Promise.resolve(l === "zara-login"), sight: { look: (_s, _w, p) => { seen.push(p[0].bytes.length); return Promise.resolve("A cat.\nNOTES: cat"); }, pdf: () => Promise.resolve("") } });
  const ask = (body: unknown, login = "zara-login") => handle(post("hub", body, { authorization: "Bearer " + login }), d);
  assertEquals([(await ask({ text: "hi" }, "someone")).status, (await ask({ text: "hi" }, KEY)).status, (await handle(post("hub", { text: "hi" }, {}), d)).status, (await ask({})).status], [401, 401, 401, 400]);
  const r = await ask({ text: "what's stuck?" });
  assertMatch((await r.json()).answer, /^Stuck: Fix page/);
  assertEquals(r.headers.get("access-control-allow-origin"), "*");
  assertEquals((await (await ask({ text: "what is this?", files: ["/9gH"] })).json()).answer, "A cat.");
  assertEquals(seen, [3]);
  assertMatch((await (await ask({ files: ["not base64!"] })).json()).answer, /send it again/);
  assertEquals((await handle(new Request("http://x/functions/v1/jarvis/hub", { method: "OPTIONS" }), d)).status, 204);

  const owners = { from: () => ({ select: () => Promise.resolve({ data: [{ email: "Zara@x.com" }], error: null }) }) };
  const zara = (user: unknown) => supabaseStore({ ...owners, auth: { getUser: () => Promise.resolve({ data: { user }, error: user ? null : { message: "bad" } }) } }).isZara("login");
  assertEquals([await zara({ email: "zara@x.com", email_confirmed_at: "2026" }), await zara({ email: "zara@x.com" }), await zara({ email: "other@x.com", email_confirmed_at: "2026" }), await zara(null)], [true, false, false, false]);
});

Deno.test("goodnight sets the room and keeps the Echo quiet, and otherwise it speaks up once per job, also late", async () => {
  const noon = new Date("2026-12-28T17:00:00Z"), at = (minutes: number) => new Date(noon.getTime() + minutes * 60_000), job = (title: string, when: Date) => ({ title, status: "needs_approval", updated_at: when.toISOString() });
  const f = fakeStore([job("Old one", at(-300)), job("The poster", at(-1))]);
  assertEquals(await news(f.store, noon), { say: 'Zara, The poster needs your OK. Say "Jarvis, read it" to hear it.', again: 60 });
  assertMatch((await think(f.store, noAi, "echo", "read it", at(1))).answer, /The poster/);
  assertEquals(await news(f.store, at(5)), { again: 60 });
  f.all.push({ ...f.all[1], id: 50, title: "A", updated_at: at(5).toISOString() }, { ...f.all[1], id: 51, title: "B", updated_at: at(5).toISOString() });
  await think(f.store, noAi, "echo", "what's next", at(6));
  assertEquals(await news(f.store, at(7)), { again: 60 }); // Zara is talking to it, so it waits
  assertMatch((await news(f.store, at(9))).say!, /2 jobs need your OK/);
  assertEquals((await news(f.store, at(10))).say, undefined);

  f.all.push({ ...f.all[1], id: 52, title: "C", updated_at: at(11).toISOString() });
  for (const s of ["Goodnight.", "Good night, Jarvis!", "Jarvis, goodnight"]) {
    const r = await think(f.store, noAi, "echo", s, at(12));
    assertEquals([r.used, r.room], ["none", { do: "scene", what: [], off: ["tv", "bed lights"], on: ["fan"], say: "Goodnight, Zara." }], s);
  }
  assertEquals((await think(f.store, noAi, "imessage", "goodnight", at(12))).room, undefined);
  assertEquals(await news(f.store, at(13)), { again: 60 });
  const g = fakeStore([job("Late", new Date("2026-12-29T03:00:00Z"))]);
  assertMatch((await news(g.store, new Date("2026-12-29T03:01:00Z"))).say!, /Late needs your OK/); // 10:01 PM: Zara works late
  g.all.push({ ...g.all[0], id: 60, title: "Stuck one", status: "blocked", updated_at: "2026-12-29T05:30:00Z" });
  assertMatch((await news(g.store, new Date("2026-12-29T05:31:00Z"))).say!, /Stuck one is stuck/); // 12:31 AM
  assertMatch((await think(g.store, noAi, "echo", "read it", new Date("2026-12-29T05:32:00Z"))).answer, /Stuck one/);
  g.all.push({ ...g.all[0], id: 62, title: "Night", updated_at: "2026-12-29T05:40:00Z" });
  assertEquals(await news(g.store, new Date("2026-12-29T06:01:00Z")), { again: 60 }); // 1:01 AM, without a goodnight
  await think(g.store, noAi, "echo", "goodnight", new Date("2026-12-29T07:03:00Z"));
  g.all.push({ ...g.all[0], id: 61, title: "Early", updated_at: "2026-12-29T12:30:00Z" });
  assertEquals(await news(g.store, new Date("2026-12-29T12:31:00Z")), { again: 60 }); // 7:31 AM, still asleep
  assertMatch((await news(g.store, new Date("2026-12-29T13:01:00Z"))).say!, /Early/); // 8:01 AM, the next morning
  const h = fakeStore([job("X", noon)]);
  assertMatch((await think(h.store, noAi, "echo", "stop speaking up", noon)).answer, /won't speak first/);
  assertEquals(await news(h.store, at(1)), { again: 60 });
  await think(h.store, noAi, "echo", "turn on announcements", at(1));
  assertMatch((await news(h.store, at(4))).say!, /X needs/);
  assertEquals((await handle(post("news", {}), await deps({ store: h.store }, "laptop"))).status, 401); // only the Echo's own key
});

const STUCK = "For: Checker\nAnswer in the company chat.\n1. Who drives us there?\n2. Bring two helpers? Recommended: yes.\n3. Start in spring? Recommended: yes.";
const fair = (updated_at: string) => fakeStore([
  { id: 8, title: "Quality checks: Fair app questions for an expert", status: "needs_approval", result: "The questions are ready to read.", details: "Doc: https://example.com/doc", updated_at },
  { id: 9, title: "Building: Fair app demo fixes", status: "needs_approval", result: "The new demo passed testing.", details: "For: Developer\n1. Buttons fixed.\nDraft: https://example.com/demo\nYes means: the draft becomes the demo.", updated_at },
  { id: 11, title: "Quality checks: Fair app needs answers", status: "blocked", details: STUCK, updated_at }], 0, true);

Deno.test("asking what a job needs gives its own words, never a guess", async () => {
  const now = new Date("2026-12-28T03:55:00Z"), f = fair("2026-12-28T03:45:00Z"), ask = async (s: string, d = "imessage") => (await think(f.store, noAi, d, s, now)).answer;
  for (const s of ["What are the questions u have", "what are the quality check questions?", "What questions do you have for me"]) {
    const a = await ask(s);
    assert(["Who drives us there?", "Bring two helpers? I'd say yes.", "Start in spring?"].every((q) => a.includes(q)) && !a.includes("expert"), s + a);
  }
  assertEquals(await ask("What does building need"), "Fair app demo fixes.\nThe new demo passed testing.\nIf you say yes, the draft becomes the demo.\nHere it is: https://example.com/demo\nDo you approve it?");
  const stuck = await ask("Why is fair app stuck");
  assertMatch(stuck, /needs answers\.\nWho drives us there\?\n\(2 more after that\.\)/);
  assert(!/demo|expert/.test(stuck));
  const all = await ask("What do you need from me");
  assert(["3 jobs need you", 'like "yes to Fair app questions for an expert"', "Who drives us there?"].every((w) => all.includes(w)) && !/Building|Quality|\b(8|9|11)\b/.test(all), all);
  assertMatch(await ask("Why is building stuck"), /^Nothing there is stuck\. Fair app demo fixes/);
  const heard = await ask("what does building need", "echo");
  assert(!/http|\n/.test(heard), heard);
  assertMatch(await ask("what has the developer been doing"), /^Developer\. Waiting for your OK: Fair app demo fixes\./);
  // not about a job: the AI answers, with the real jobs in front of it
  let system = "";
  const ai: Chat = (m) => { system = String(m[0].content); return Promise.resolve({ content: "Water and light." }); };
  assertEquals((await think(f.store, ai, "telegram", "what does a plant need", now)).answer, "Water and light.");
  assert(["Fair app demo fixes", "waits for Zara's yes or no", "Who drives us there?", "Never guess about a job"].every((w) => system.includes(w)));
});

Deno.test("Zara's texted answers are saved word for word, and the last one unsticks the job", async () => {
  const now = new Date("2026-12-28T03:55:00Z"), at = (min: number) => new Date(now.getTime() + min * 60_000), fresh = "2026-12-28T03:45:00Z";
  let f = fair(fresh);
  const ask = async (s: string, min = 0, d = "imessage") => (await think(f.store, noAi, d, s, at(min))).answer, job = () => f.all.find((j) => j.id === 11)!;
  assertMatch(await ask("11: my teacher, Ms. Lee"), /^Got it: "my teacher, Ms\. Lee"\.\nBring two helpers\? I'd say yes\.\n\(1 more after that\.\)$/);
  assertEquals([job().status, job().details], ["blocked", STUCK + "\nAnswer 1 from Zara (Dec 27): my teacher, Ms. Lee"]);
  assertMatch(await ask("yes 9", 1), /^Okay, Fair app demo fixes is approved/); // another job in between
  assertMatch(await ask("what are the questions", 2), /2\. Bring two helpers\?[^]*3\. Start in spring\?/);
  assertMatch(await ask("yes", 20), /^Got it: "yes"\.\nStart in spring/); // much later, a plain text still answers it
  assertMatch(await ask("only if it's warm", 21), /isn't stuck any more\. It won't start by itself: open Zara's Company and type go to Checker\.$/);
  assertEquals(job().status, "todo");
  assertMatch(job().details, /Answer 3 from Zara \(Dec 27\): only if it's warm$/);
  assertMatch(await ask("undo", 22), /^Undone/);
  assertEquals(job().status, "blocked");

  f = fair(fresh);
  await ask("what are the questions");
  assertMatch(await ask("1. my teacher 2. yes 3. no, summer"), /^Got it, I saved all 3 answers\.\n.*isn't stuck any more/);
  // right after the alerts: a bare yes could mean three jobs, so nothing is decided
  f = fair(fresh);
  assertMatch(await ask("yes"), /^Which one\? 3 jobs need you/);
  assertEquals([f.decided, job().status, job().details], [[], "blocked", STUCK]);
  f = fair(fresh);
  assertMatch(await ask("My teacher"), /^Got it: "My teacher"/); // only one job asked a question
  // questions, commands and small talk are never saved as an answer
  f = fair(fresh);
  const ai: Chat = () => Promise.resolve({ content: "Sure." });
  for (const s of ["thanks", "what do you mean?", "is that a lot?", "tell me a joke", "add a task: buy glue", "drop fair app needs answers"]) await think(f.store, ai, "imessage", s, now);
  assertEquals(job().details, STUCK);
  // an old alert, a job without questions, and new questions after old answers
  f = fair("2026-12-27T03:45:00Z");
  await think(f.store, ai, "imessage", "my teacher", now);
  assertEquals(job().details, STUCK);
  const g = fakeStore([{ id: 5, title: "Page", status: "blocked", result: "The login expired." }], 0, true);
  assertMatch((await think(g.store, noAi, "imessage", "why is the page stuck", now)).answer, /It's stuck: The login expired\./);
  assertMatch((await think(g.store, noAi, "imessage", "5: I signed in again", now)).answer, /isn't stuck any more/);
  const round = { id: 1, title: "x", status: "blocked", result: "", details: "1. Red?\nAnswer 1 from Zara (Dec 1): yes\n1. Big?" };
  assertEquals(openQuestions(round).map((q) => q.text), ["Big?"]);
  assertEquals(openQuestions({ ...round, details: "Make a page.", result: "Which color?" }).length, 1);
  const { patch, left } = withAnswers({ ...round, details: "Make a page.", result: "Which color?" }, [{ n: 1, words: "red" }], "Dec 1");
  assertEquals([patch, left], [{ details: "Make a page.\nWhich color?\nAnswer 1 from Zara (Dec 1): red", result: "", status: "todo" }, []]);
});

Deno.test("an alert says what to decide and how to reply, and Jarvis remembers sending it", async () => {
  const f = fair(""), sent: string[] = [], d = await deps({ store: f.store, text: (t) => { sent.push(t); return Promise.resolve(); } }, "notify");
  for (const record of f.all) await handle(post("notify", { record, old_record: null }), d);
  assertEquals(sent[1], "Hey Zara, got a sec? It's about Fair app demo fixes.\nThe new demo passed testing.\nIf you say yes, the draft becomes the demo.\nHere it is: https://example.com/demo\nIs that a yes, or should something change?");
  assertEquals(sent[2], "Hey Zara, quick question about Fair app needs answers.\nWho drives us there?\n(2 more after that.)");
  assertEquals(f.turns.map((t) => [t.device, t.answered]), sent.map((t) => ["imessage", t]));
});

Deno.test("the last answer starts Zara's Company once, and nothing else does", async () => {
  const started: number[] = [], sent: string[] = [];
  let fails = false;
  const d = await deps({ text: (t) => { sent.push(t); return Promise.resolve(); }, startWork: (id) => { started.push(id); return fails ? Promise.reject(new Error("401")) : Promise.resolve(); } }, "notify");
  const change = (before: Record<string, unknown> | null, now: Record<string, unknown>) => handle(post("notify", { record: { id: 11, title: "Job", assigned_to: "Claude", details: STUCK, ...now }, old_record: before && { details: STUCK, ...before } }), d);
  const answered = STUCK + "\nAnswer 3 from Zara (Dec 27): yes";
  await change({ status: "blocked" }, { status: "todo", details: answered });
  assertEquals([started, sent], [[11], []]);
  await change({ status: "blocked" }, { status: "blocked", details: answered }); // more questions to go
  await change({ status: "blocked" }, { status: "todo" }); // unstuck by someone else
  await change({ status: "blocked", details: answered }, { status: "todo", details: answered });
  await change({ status: "needs_approval" }, { status: "todo", details: answered });
  await change(null, { status: "todo", details: answered });
  await change({ status: "blocked" }, { status: "todo", details: answered, assigned_to: "Zara" });
  assertEquals(started, [11]);
  fails = true;
  await change({ status: "blocked" }, { status: "todo", details: answered });
  assertEquals([started.length, sent.length], [2, 1]);
  assertMatch(sent[0], /is saved, but I couldn't start your company/);
  let bad = ""; try { claudeTask("https://evil.example/fire", "k"); } catch (e) { bad = (e as Error).message; }
  assertMatch(bad, /isn't a Claude scheduled task/);
});

Deno.test("Zara answers alerts in plain words, and an unclear yes is never guessed", async () => {
  const now = new Date("2026-12-28T03:55:00Z"), updated_at = "2026-12-28T03:45:00Z", alert = { device: "imessage", said: "(Jarvis texted first)", answered: "Hey Zara", used: "none" as const };
  const make = (...titles: string[]) => { const f = fakeStore(titles.map((title, i) => ({ id: i + 8, title, status: "needs_approval", updated_at }))); f.turns.push(alert); return f; };
  const ask = async (f: ReturnType<typeof make>, s: string) => (await think(f.store, () => Promise.resolve({ content: "(ai)" }), "imessage", s, now)).answer;
  const two = () => make("Quality checks: Fair app questions for an expert", "Building: Fair app demo fixes (draft copy)");
  for (const s of ["yes to the demo", "Yes, the demo", "yeah the demo one", "approve the demo", "yes 9"]) { const f = two(); assertMatch(await ask(f, s), /^Okay, Fair app demo fixes is approved/, s); assertEquals(f.decided.length, 1); }
  for (const s of ["no to the demo", "no, the demo"]) assertMatch(await ask(two(), s), /^Okay, I dropped Fair app demo fixes/, s);
  // which one?
  let f = two();
  assertMatch(await ask(f, "yes"), /^Which one\?/);
  assertEquals(f.decided, []);
  assertMatch(await ask(f, "the demo"), /demo fixes is approved/);
  f = two();
  assertMatch(await ask(f, "no, make the colors darker"), /^Which one should change: Fair app questions for an expert; and Fair app demo fixes\?/);
  assertMatch(await ask(f, "the demo one"), /I saved your change on Fair app demo fixes/);
  assertEquals(f.decided, [[9, "change", "make the colors darker"]]);
  // one job: no name needed
  for (const s of ["no, change the colors", "change the colors", "yes but make it blue"]) { f = make("Building: Poster"); assertMatch(await ask(f, s), /I saved your change on Poster/, s); }
  assertMatch(await ask(make("Building: Poster"), "Yes"), /^Okay, Poster is approved/);
  assertMatch(await ask(make("Building: Poster"), "no"), /^Okay, I dropped Poster/);
  // a yes to something else the two were talking about is checked first
  f = make("Building: Poster");
  assertEquals(await ask(f, "tell me a joke"), "(ai)");
  assertMatch(await ask(f, "yes"), /^Just checking, is that a yes to Poster\?/);
  assertEquals(f.decided, []);
  assertMatch(await ask(f, "yes"), /^Okay, Poster is approved/);
});

Deno.test("Groq answers first, never sees Zara's saved facts, and the backup steps in", async () => {
  const real = globalThis.fetch, now = new Date("2026-12-28T17:00:00Z"), sent: string[] = [], private_: string[] = [];
  let groq: () => Response = () => Response.json({ choices: [{ message: { content: "From Groq." } }] });
  globalThis.fetch = (url, init) => { assert(String(url).startsWith("https://api.groq.com/")); sent.push(String(init?.body)); return Promise.resolve(groq()); };
  try {
    const f = fakeStore(), chat = groqFirst("key", (m) => { private_.push(JSON.stringify(m)); return Promise.resolve({ content: "From the backup." }); });
    const ask = async (s: string, min = 0) => (await think(f.store, chat, "imessage", s, new Date(now.getTime() + min * 60_000))).answer;
    f.facts.push("My sister is called Robin");
    assertEquals(await ask("why is the sky blue"), "From Groq.");
    assert(sent[0].includes("openai/gpt-oss-120b") && sent[0].includes("saved_facts") && !sent[0].includes("Robin"));
    groq = () => Response.json({ choices: [{ message: { content: null, tool_calls: [{ id: "1", type: "function", function: { name: "saved_facts", arguments: "{}" } }] } }] });
    assertEquals(await ask("what would my sister like for a present"), "From the backup.");
    assert(private_[0].includes("Robin"));
    groq = () => Response.json({ choices: [{ message: { content: "From Groq." } }] });
    assertEquals(await ask("tell me more about that", 5), "From the backup."); // the last answer may hold a fact
    assertEquals(sent.length, 2);
    assertEquals(await ask("and more", 14), "From the backup."); // each such answer starts the ten minutes again
    f.turns.length = 0; // the store only gives back the last ten minutes
    assertEquals(await ask("why is grass green", 25), "From Groq.");
    await ask("remember that my locker is blue", 26);
    assertEquals(await ask("why is snow white", 27), "From the backup.");
    f.turns.length = 0;
    for (const bad of [() => new Response("", { status: 429 }), () => new Response("", { status: 401 }), () => Response.json({ choices: [{ message: { content: "" } }] })]) { groq = bad; assertEquals(await ask("why is the sea salty", 60), "From the backup."); }
    assert(sent.every((s) => !/Robin|locker/.test(s)));
  } finally { globalThis.fetch = real; }
});

Deno.test("the Echo and the laptop both listen, and exactly one answers", async () => {
  // a pretend clock that lets both devices run side by side
  const world = () => {
    let t = 1_000_000; const sleepers: [number, () => void][] = [];
    const clock: Clock = { now: () => t, sleep: (ms) => new Promise((r) => { sleepers.push([t + ms, () => r()]); }) };
    const until = async <T>(work: Promise<T>) => {
      let over = false; work.finally(() => over = true);
      while (!over) {
        await new Promise((r) => setTimeout(r, 0));
        if (!over && sleepers.length) { sleepers.sort((a, b) => a[0] - b[0]); const [at, go] = sleepers.shift()!; t = Math.max(t, at); go(); }
      }
      return await work;
    };
    return { clock, until, store: fakeStore().store, now: () => t, go: (ms: number) => t += ms };
  };
  // each: [when it stops listening, how clearly it heard, what it heard]
  const race = async (laptop: [number, number, string], echo: [number, number, string], w = world()) => {
    await woke(w.store, "laptop", w.clock); w.go(400); await woke(w.store, "echo", w.clock);
    const start = w.now();
    const one = async (d: string, [after, level, said]: [number, number, string], since: number) => { await w.clock.sleep(after); return await myTurn(w.store, d, { ago: w.clock.now() - since, level }, said, w.clock); };
    return await w.until(Promise.all([one("laptop", laptop, start - 400), one("echo", echo, start)]));
  };
  assertEquals(await race([3000, 30, "what's next"], [2500, 20, "what's next"]), [true, false]);
  assertEquals(await race([3000, 20, "what's next"], [2500, 30, "what's next"]), [false, true]);
  assertEquals(await race([3000, 25, "what's next"], [3000, 25, "what's next"]), [true, false]); // a tie
  assertEquals(await race([3000, 10, "open Spotify"], [2500, 30, "Open Spotify."]), [true, false]); // only the laptop has apps
  assertEquals(await race([3000, 10, "open Netflix on the TV"], [2500, 30, "open Netflix on the TV"]), [false, true]);
  assertEquals(await race([3000, 40, ""], [2500, 20, "turn off the lamp"]), [false, true]); // heard only noise
  assertEquals(await race([9000, 40, "turn off the lamp"], [2500, 20, "turn off the lamp"]), [false, true]); // too late: the Echo already did it
  const w = world(); // the Echo leans on its tilt
  await w.store.saveSetting("wake_tilt", "15");
  assertEquals(await race([3000, 30, "what's next"], [2500, 20, "what's next"], w), [false, true]);
  w.go(20_000); // later, alone: no waiting
  await woke(w.store, "laptop", w.clock); w.go(3000);
  const before = w.now();
  assertEquals([await myTurn(w.store, "laptop", { ago: 3000, level: 5 }, "what's next", w.clock), w.now()], [true, before]);
  assertEquals([readWoke(undefined), readWoke({ ago: "1", level: 2 }), readWoke({ ago: 5, level: 2 })], [null, null, { ago: 5, level: 2 }]);
});

Deno.test("the quiet one hears nothing and does nothing", async () => {
  const f = fakeStore(), d = await deps({ store: f.store, hear: () => Promise.resolve("add a task: film clip two") });
  assertEquals((await handle(post("wake", {}), d)).status, 200);
  await f.store.saveSetting("wake_echo", JSON.stringify({ at: Date.now(), level: 50 }));
  const said = () => handle(post("ask", { audio: "UklGRg==", woke: { ago: 0, level: 20 } }), d).then((r) => r.json());
  assertEquals(await said(), { heard: "", answer: "", quiet: true });
  assertEquals([f.added.length, f.turns.length], [0, 0]);
  await f.store.saveSetting("wake_echo", JSON.stringify({ at: Date.now(), level: 10 }));
  assertEquals((await said()).answer, "Added to your list: Film clip two.");
});

Deno.test("hub pages on the TV by voice", async () => {
  for (const [said, page] of Object.entries({ "show my projects": "projects", "Switch to the content tab.": "content", "open my projects on the TV": "projects", "go to the calendar page in my hub": "cal", "show me today on my T.V.": "today",
    "pull up the AI team": "ai", "switch tabs to content": "content", "next tab": "next", "go to the previous page on my hub": "back", "show the Jarvis page": "jarvis", "open the to buy page": "buy", "show my school page": "school",
    "They're my projects.": "projects", "My calendar": "cal",
    "scroll down": "down", "Scroll down a little more, please.": "down", "keep scrolling": "down", "page up": "up", "scroll back up on the TV": "up", "go to the top": "top", "scroll all the way to the bottom of the page": "bottom" })) assertEquals(hubPage(said)?.page, page, said);
  for (const s of ["open Google Calendar", "show me my list", "show yourself", "show me Jarvis", "open Netflix on the TV", "open Spotify", "next", "go home", "what's next", "show me a recipe", "open my hub", "show my shopping list", "my shopping list", "what are my projects", "they're my friends", "my projects are late", "turn it down", "turn the volume up", "volume down", "go up to bed", "go down the list"]) assertEquals(hubPage(s), null, s);
  const f = fakeStore(), ask = async (s: string, d = "echo") => (await think(f.store, noAi, d, s)).answer;
  assertEquals([await ask("show my content"), await ask("show my calendar")], ["Here's Content.", 'I couldn\'t find your hub open on a screen. Open it, or say "show yourself" to put it on the TV.']);
  // the hub itself asks which page, with Zara's login
  const d = await deps({ store: f.store, isZara: (l) => Promise.resolve(l === "zara") }), tv = async (login: string, did?: number, v: number | undefined = 2) => { const r = await handle(new Request("https://x/jarvis/hub", { method: "POST", headers: { authorization: "Bearer " + login }, body: JSON.stringify({ tv: true, did, v }) }), d); return [r.status, await r.json()]; };
  const at = Date.now(); await f.store.saveSetting("tv_page", JSON.stringify({ page: "content", at }));
  assertEquals([(await tv("someone"))[0], await tv("zara"), await f.store.setting("tv_seen")], [401, [200, { page: "content", at }], null]); // asking isn't doing
  await tv("someone", at); assertEquals(await f.store.setting("tv_seen"), null);
  await tv("zara", at); assertEquals(await f.store.setting("tv_seen"), String(at));
  await f.store.saveSetting("tv_page", JSON.stringify({ page: "content", at: at - 180_000 }));
  assertEquals((await tv("zara"))[1], {}); // an old wish
});

Deno.test("a sound test is said once, at any hour", async () => {
  const f = fakeStore(), night = new Date("2026-12-28T08:00:00Z");
  await f.store.saveSetting("say_once", "Testing.");
  assertEquals([await news(f.store, night), await news(f.store, night)], [{ say: "Testing.", again: 60 }, { again: 60 }]);
});

Deno.test("wake up: the room, the Today page, and the day's jobs only once", async () => {
  const f = fakeStore([{ id: 1, title: "Check the calendar", status: "needs_approval" }]);
  const at = (d: string, time: string) => think(f.store, noAi, d, "Hey Jarvis, wake up.", new Date(`2026-12-29T${time}Z`));
  const first = await at("laptop", "14:00:00");
  assertEquals([first.open, first.room?.do, first.room?.on], ["hub", "scene", ["tv", "xbox"]]);
  assert(first.answer.includes("waiting on you"), first.answer);
  const again = await at("echo", "22:00:00");
  assertEquals([again.answer, again.open, again.room?.say], ["I'm up, Zara.", undefined, "I'm up, Zara."]);
  const late = await think(f.store, noAi, "laptop", "wake up", new Date("2026-12-30T08:00:00Z"));
  assertEquals(late.answer, "I'm up, Zara."); // 3 AM is still the night before
  assertEquals([needsLaptop("wake up"), needsLaptop("wake up at 7")], [true, false]);
});

Deno.test("a reminder is texted on time, and said by the Echo once Zara is up", async () => {
  const { store } = fakeStore(), night = new Date("2027-01-05T08:00:00Z"), later = (min: number) => new Date(night.getTime() + min * 60_000), sent: string[] = [];
  assertMatch((await think(store, null, "echo", "Remind me to check the print in 20 minutes.", night)).answer, /3:20/);
  assertEquals(await textReminders(store, async (t) => sent.push(t), later(21)), 1);
  assertEquals(await textReminders(store, async (t) => sent.push(t), later(22)), 0);
  assertEquals(sent, ["Reminder: check the print."]);
  assertEquals((await news(store, later(23))).say, undefined); // quiet hours
  assertEquals((await news(store, later(6 * 60))).say, "Zara, reminder: check the print.");
  assertEquals((await news(store, later(6 * 60 + 2))).say, undefined);
});

Deno.test("tonight, at 3 and repeating reminders are understood", async () => {
  const { store } = fakeStore(), noon = new Date("2027-01-05T17:00:00Z"); // Tuesday
  const ask = async (said: string) => (await timerCommand(store, said, noon)) ?? "";
  assertMatch(await ask("Remind me skincare tonight"), /at 8:00 PM/);
  assertMatch(await ask("remind me about practice at 3"), /at 3:00 PM/);
  assertMatch(await ask("remind me to stretch every night at 9"), /every day at 9:00 PM/);
  assertMatch(await ask("remind me every Monday and Wednesday at 4:30 to practice"), /every Monday and Wednesday at 4:30 PM/);
  assertMatch(await ask("remind me tomorrow to call mom"), /tomorrow at 9:00 AM/);
  assertEquals(await ask("remind me to buy milk"), "");
  assertEquals(await ask("remind me to pay the fee on Friday"), "");
  assertMatch(await ask("cancel my stretch reminder"), /Cancelled it/);
  await textReminders(store, async () => {}, new Date("2027-01-07T01:00:00Z"));
  await dueTimers(store, new Date("2027-01-07T01:00:00Z"), false);
  assertMatch(await ask("what reminders are set"), /practice every Monday and Wednesday at 4:30 PM/);
});

Deno.test("ending a chat needs no AI", async () => {
  const { store } = fakeStore();
  assertEquals((await think(store, null, "echo", "Never mind.")).answer, "Okay.");
  assertEquals((await think(store, null, "imessage", "bye Jarvis")).answer, "Bye, Zara.");
});

Deno.test("the Echo can open hub pages by name", () => {
  for (const [said, page] of [["Open today.", "today"], ["Open AI team.", "ai"], ["Open today on MyHub.", "today"], ["Show my projects. Show my projects.", "projects"]]) assertEquals(hubPage(said)?.page, page, said);
  assertEquals(hubPage("open calendar")?.page, "cal");
  assertEquals(hubPage("open Google Calendar"), null);
  assertEquals(hubPage("open Spotify"), null);
});

Deno.test("asking an employee what to approve reads it back, and a plain yes approves only that", async () => {
  const { store } = fakeStore([{ title: "Quality checks: lawyer questions", details: "For: Checker", status: "needs_approval", result: "The questions are ready." }]);
  const read = (await think(store, null, "echo", "What does my checker have me to approve?")).answer;
  assertMatch(read, /lawyer questions.*The questions are ready.*Do you approve it\?/s);
  assertMatch((await think(store, null, "echo", "yes")).answer, /is approved/);
});

Deno.test("the Echo's voice can be changed by ear", async () => {
  const { store } = fakeStore();
  assertMatch((await think(store, null, "echo", "Change your voice.")).answer, /voice 2/);
  assertMatch((await think(store, null, "echo", "use helios")).answer, /British man/);
  assertEquals(await store.setting("voice"), "helios");
});

Deno.test("slowed speech lasts longer at the same pitch", () => {
  const rate = 24000, n = rate, wav = new Uint8Array(44 + n * 2), view = new DataView(wav.buffer);
  const word = (p: number, s: string) => { for (let i = 0; i < 4; i++) wav[p + i] = s.charCodeAt(i); };
  word(0, "RIFF"); word(8, "WAVE"); word(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint16(34, 16, true); word(36, "data"); view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) view.setInt16(44 + i * 2, Math.round(8000 * Math.sin((2 * Math.PI * 200 * i) / rate)), true);
  const out = slower(wav, 0.85), o = new DataView(out.buffer), samples = (out.length - 44) / 2;
  assert(Math.abs(samples / n - 1 / 0.85) < 0.05);
  let crossings = 0;
  for (let i = 1; i < samples; i++) if (o.getInt16(44 + (i - 1) * 2, true) < 0 && o.getInt16(44 + i * 2, true) >= 0) crossings++;
  assert(Math.abs(crossings / (samples / rate) - 200) < 4, `pitch ${crossings / (samples / rate)}`);
});

Deno.test("several commands in one breath, laptop controls and staying in the chat", async () => {
  const { store } = fakeStore();
  const two = await think(store, null, "echo", "Turn off the lamp and pause the TV.");
  assertEquals(two.room?.do, "all");
  assertEquals(two.room?.each?.map((r) => r.do), ["off", "pause"]);
  assertEquals(two.listen, true);
  assertEquals(stacked("remind me to call mom and dad"), null);
  assertEquals(stacked("turn off the lamp and the fan"), null);
  assertEquals((await think(store, null, "laptop", "Close this window.")).desk?.do, "close_window");
  assertEquals((await think(store, null, "laptop", "type turn off the lamp and pause the TV")).desk, { do: "type", text: "turn off the lamp and pause the TV" });
  assertEquals((await think(store, null, "echo", "scroll down on my laptop")).desk, undefined);
  assertEquals((await think(store, null, "laptop", "pause")).room?.do, "pause");
  assertEquals((await think(store, null, "echo", "That's all.")).listen, false);
  await think(store, null, "echo", "stop chatting");
  assertEquals((await think(store, null, "echo", "turn off the lamp")).listen, false);
  await think(store, null, "echo", "talk slower");
  assertEquals(await store.setting("voice_speed"), "0.77");
});

Deno.test("app ideas: its own talk, the first dump always stays, and a send off asks for the long plan", async () => {
  const f = fakeStore([]), asked: { n: number; system: string; long?: boolean }[] = [];
  const chat = (m: { role: string; content: string | null }[], _t: unknown[], _p?: boolean, long?: boolean) => { asked.push({ n: m.length, system: m[0].content!, long }); return Promise.resolve({ content: "Who is it for?" }); };
  const d = await deps({ store: f.store, chat, isZara: (l) => Promise.resolve(l === "zara") });
  const ask = async (idea: unknown, login = "zara") => { const r = await handle(post("hub", { idea }, { authorization: "Bearer " + login }), d); return [r.status, await r.json()]; };
  assertEquals((await ask({ talk: [{ me: true, text: "a suit tracker" }] }, "someone"))[0], 401);
  assertEquals(await ask({ talk: [{ me: true, text: "a suit tracker" }] }), [200, { answer: "Who is it for?" }]);
  await ask({ talk: [{ me: true, text: "a suit tracker" }], send: true });
  assertEquals(asked.map((a) => [a.n, a.long]), [[2, false], [2, true]]);
  assertMatch(asked[1].system, /^Write the prompt an AI app builder/);
  const long = [{ me: true, text: "the dump" }, ...Array.from({ length: 30 }, (_, i) => ({ me: i % 2 === 0, text: String(i).repeat(400) }))];
  assertEquals([fit(long)[0].text, fit(long).at(-1), fit(long).length < long.length], ["the dump", long.at(-1), true]);
  assertEquals((await handle(post("hub", { idea: { talk: [{ me: true, text: "x" }] } }, { authorization: "Bearer zara" }), await deps({ store: f.store, isZara: () => Promise.resolve(true) }))).status, 503);
});

Deno.test("typing into a named app", async () => {
  const { store } = fakeStore();
  assertEquals((await think(store, null, "laptop", "Open Notepad and type hello there")).desk, { do: "type", app: "Notepad", text: "hello there" });
  assertEquals((await think(store, null, "laptop", "type see you in class")).desk, { do: "type", text: "see you in class" });
  assertEquals((await think(store, null, "laptop", "type buy milk into Notepad.")).desk, { do: "type", app: "Notepad", text: "buy milk" });
});

Deno.test("desk mode, the Echo stopping its chat by the laptop, and the laptop's voices", async () => {
  const { store } = fakeStore();
  assertEquals((await think(store, null, "laptop", "Change your voice.")).desk, undefined);
  assertMatch((await think(store, null, "echo", "change your voice")).answer, /This is voice/);
  await think(store, null, "laptop", "desk mode");
  assertEquals(await deskMode(store), true);
  await think(store, null, "echo", "desk mode off");
  assertEquals(await deskMode(store), false);
  await store.saveSetting("wake_laptop", JSON.stringify({ at: Date.now(), level: null }));
  assertEquals((await think(store, null, "echo", "turn off the lamp")).listen, false);
});

Deno.test("what Zara said on Dec 29: refresh, and a misheard change of voice", async () => {
  const { store } = fakeStore();
  assertEquals(hubPage("Refresh my Microsoft Edge tab.")?.page, "reload");
  assertEquals(hubPage("Refresh Microsoft Edge.")?.page, "reload");
  assertEquals((await think(store, null, "laptop", "refresh this page")).desk?.do, "refresh");
  for (const said of ["in the voice", "Can you change your voice", "change the Jarvis voice", "I don't like your voice."]) assertMatch((await think(store, null, "echo", said)).answer, /This is voice/, said);
  assertEquals((await think(store, null, "echo", "record a new voice memo")).answer.includes("This is voice"), false);
});

Deno.test("loose ways of asking for a hub page, and words that aren't asking for one", () => {
  for (const [said, page] of Object.entries({ "Switch to my app ideas.": "apps", "Switch to MyAppIdeas tab in MyHub.": "apps", "Open my app ideas.": "apps", "Open App Ideas on the Hub.": "apps",
    "bring up my app ideas page": "apps", "open iron man": "suit", "show my suit": "suit", "pull up the iron man page": "suit", "suit up": null, "app ideas": "apps", "can you pull up the app ideas thing": null, "take me to my projects": "projects", "I want to see my school work": "school",
    "let me check my grades": "school", "could you put my calendar up on the TV": "cal", "go over to the AI team tab": "ai", "lemme look at things to buy": "buy" })) assertEquals(hubPage(said)?.page ?? null, page, said);
  for (const s of ["change the calendar", "what's on my calendar", "add a task to check my grades", "show yourself", "show me Jarvis", "open Spotify", "I have an app idea", "my projects are late", "did you open my projects", "open notepad"]) assertEquals(hubPage(s), null, s);
  assert(screenCommand("turn off the lamp", "echo") && screenCommand("open spotify", "laptop") && screenCommand("show app ideas", "hub"));
  for (const s of ["approve the calendar", "yes", "goodnight", "type hello", "add a task buy milk", "drop the email"]) assert(!screenCommand(s, "laptop"), s);
  assert(isNoise("Oh", "echo") && isNoise("What? What? What? What?", "echo") && isNoise("Jervis.", "laptop", true) && isNoise("", "laptop", true));
  for (const s of ["What?", "Yes", "next", "open Spotify", "refresh my hub"]) assert(!isNoise(s, "laptop", true), s);
});

Deno.test("Jarvis learns Zara's words, and the free AI turns vague asks into screen commands", async () => {
  const f = fakeStore(), store = f.store;
  const say = async (text: string, device = "laptop", chat: Chat | null = null) => await think(store, chat, device, text);
  assertEquals((await say("When I say movie time, open Netflix on the TV")).answer, "Got it. When you say movie time, I'll open netflix on the tv.");
  assertEquals((await say("Movie time.")).room, { do: "app", what: ["netflix"] });
  assertMatch((await say("when I say banana, approve the calendar")).answer, /only learn/);
  assertMatch((await say("forget when I say movie time")).answer, /Forgotten/);
  assertEquals(await store.setting("learned"), "{}");
  const calls = (command: string): Chat => () => Promise.resolve({ tool_calls: [{ id: "1", function: { name: "do_command", arguments: JSON.stringify({ command }) } }] });
  assertEquals((await say("it's way too bright in here", "laptop", calls("turn off the bed lights"))).room, { do: "off", what: ["bed lights"] });
  assertEquals((await say("where's that idea thing", "laptop", calls("show app ideas"))).answer, "Here's App ideas.");
  let n = 0;
  const bad: Chat = () => Promise.resolve(n++ ? { content: "I can't do that one." } : { tool_calls: [{ id: "1", function: { name: "do_command", arguments: '{"command":"approve the calendar"}' } }] });
  assertEquals((await say("sort that out for me", "laptop", bad)).answer, "I can't do that one.");
});

Deno.test("the Echo announces finished work and updates, but not in quiet time", async () => {
  const noon = new Date("2026-12-29T17:00:00Z"), at = noon.toISOString();
  const f = fakeStore([{ id: 7, title: "Building: The poster", status: "done", updated_at: at }, { id: 8, title: "Old one", status: "done", updated_at: "2026-12-20T00:00:00Z" }, { id: 9, title: "Mine", status: "done", assigned_to: "Zara", updated_at: at }]);
  await f.store.saveSetting("announce", "Zara, I've been updated.");
  await f.store.saveSetting("desk_until", new Date(noon.getTime() + 60_000).toISOString());
  assertEquals(await news(f.store, noon), { again: 60 });
  await f.store.saveSetting("desk_until", "");
  assertEquals((await news(f.store, noon)).say, "Zara, I've been updated.");
  assertEquals((await news(f.store, new Date(noon.getTime() + 180_000))).say, "Zara, The poster is done.");
  assertEquals((await news(f.store, new Date(noon.getTime() + 360_000))).say, undefined);
});

Deno.test("each AI call is counted with no words in it", async () => {
  const real = globalThis.fetch, seen: unknown[][] = [];
  const used = (...row: unknown[]) => void seen.push(row);
  globalThis.fetch = ((url: string) => Promise.resolve(String(url).includes("groq") ? new Response("", { status: 429 })
    : Response.json({ choices: [{ message: { content: "hi" } }], result: { text: "hello" } }))) as typeof fetch;
  try {
    const ai = cloudflare("a", "t", used);
    await groqFirst("k", ai.chat, used)([{ role: "user", content: "secret words" }], [], false);
    await ai.hear("audio");
    assertEquals(seen.map((r) => r.slice(0, 3)), [["chat", "groq", false], ["chat", "cloudflare", true], ["hear", "cloudflare", true]]);
    assert(seen.every((r) => r.length === 4 && typeof r[3] === "number"));
  } finally { globalThis.fetch = real; }
});

Deno.test("opening a model in Cura is a laptop command", () => {
  for (const [said, name] of Object.entries({ "Open the helmet file in Cura.": "helmet", "Can you open up my arc reactor in Cura so I can print it": "arc reactor", "load the left gauntlet STL": "left gauntlet" })) assertEquals(deskCommand(said)?.desk, { do: "cura", text: name }, said);
  assertEquals(deskCommand("open Cura"), null);
  assert(screenCommand("open helmet in cura", "laptop") && !screenCommand("open helmet in cura", "echo"));
});

Deno.test("pages go to the TV; the laptop only when asked, or when no TV answers", async () => {
  const f = fakeStore(), say = (t: string, d = "laptop") => think(f.store, null, d, t);
  const a = await say("show my projects");
  assertEquals([a.answer, a.open, a.page], ["Here's your projects.", undefined, undefined]);
  const b = await say("show my projects on my laptop");
  assertEquals([b.answer, b.open, b.page], ["Here's your projects.", "hub", "projects"]);
  const c = await say("open my calendar"); // the fake TV never answers for the calendar
  assertEquals([c.open, c.page], ["hub", "cal"]);
  assert(c.answer.startsWith("Your TV's hub didn't answer"));
  assertEquals((await say("show my projects", "echo")).open, undefined);
});

Deno.test("Cura is understood however the hearing writes it", () => {
  for (const said of ["Open up my nightstand holder in Kira.", "Open my nightstand holder and cure up for me.", "open up my nightstand holder and my slicer."]) assertEquals(deskCommand(said)?.desk, { do: "cura", text: "nightstand holder" }, said);
});

Deno.test("email and calendar are drafts only, on a fixed address", () => {
  const mail = draft("draft_email", { to: "not an address", subject: "Rehearsal", body: "It moved & so did we" });
  assert(mail.link.startsWith("https://mail.google.com/mail/?") && !mail.link.includes("to=") && mail.link.includes("su=Rehearsal"));
  const event = draft("draft_event", { title: "Rehearsal", start: "2027-01-08T17:30", minutes: 90 });
  assert(event.link.includes("dates=20270108T173000%2F20270108T190000"));
  assertThrows(() => draft("draft_event", { title: "x", start: "Friday" }));
});

Deno.test("a screen question is answered from the picture and only the words are kept", async () => {
  const f = fakeStore(), seen: string[] = [];
  const sight = { look: (_: string, words: string) => { seen.push(words); return Promise.resolve("It's a missing bracket."); }, pdf: () => Promise.resolve("") };
  assertEquals(await seeScreen(f.store, sight, "laptop", "what is this", new Uint8Array([0xff, 0xd8, 0xff])), "It's a missing bracket.");
  assertEquals(seen, ["what is this"]);
  assert((await seeScreen(f.store, sight, "laptop", "what is this", new Uint8Array())).startsWith("I couldn't get"));
});

Deno.test("phone room commands wait for Home Assistant, and only when it can run them", async () => {
  const f = fakeStore(), now = new Date("2026-12-31T17:00:00Z"), say = (t: string) => think(f.store, null, "imessage", t, now);
  assertEquals((await say("turn off the bed lights")).answer, "I can only control your room from your laptop for now."); // an old add-in never asked
  await news(f.store, now, true);
  assertEquals((await say("turn off the bed lights")).answer, "Sent to your room. Give it up to a minute.");
  assertEquals((await news(f.store, new Date(now.getTime() + 20_000), true)).room, { do: "off", what: ["bed lights"] });
  assertEquals((await news(f.store, new Date(now.getTime() + 40_000), true)).room, undefined);
  await say("turn on the fan");
  assertEquals((await news(f.store, new Date(now.getTime() + 10 * 60_000), true)).room, undefined); // too old to run
});

Deno.test("finished jobs wait for one morning text", async () => {
  const f = fakeStore(), sent: string[] = [], at = new Date("2026-12-31T12:20:00Z");
  await saveForMorning(f.store, "The poster");
  assertEquals(await morningCheckIn(f.store, async (t) => { sent.push(t); }, at), "sent");
  assertStringIncludes(sent[0], "Done: The poster.");
  assertEquals(await morningCheckIn(f.store, async (t) => { sent.push(t); }, new Date(at.getTime() + 86_400_000)), "quiet");
});
