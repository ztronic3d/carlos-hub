// Run: deno test -A supabase/functions/jarvis
import { assert, assertEquals, assertMatch } from "jsr:@std/assert@1";
import { Client } from "npm:@modelcontextprotocol/sdk@1/client/index.js";
import { StreamableHTTPClientTransport } from "npm:@modelcontextprotocol/sdk@1/client/streamableHttp.js";
import { bedtime, bigThing, CALLS_A_DAY, mayCallNow } from "./calls.ts";
import { photon, telegram, textZara, twilio } from "./services.ts";
import { type Chat, DAILY_FREE_ANSWERS, type NewTask, readDecision, roomCommand, type Store, type Task, think, type Turn } from "./brain.ts";
import { type Deps, GOOD_VOICE_A_DAY, handle } from "./app.ts";

function fakeStore(tasks: Partial<Task>[] = [], usedToday = 0, paused = false) {
  const added: NewTask[] = [], turns: Turn[] = [], facts: string[] = [], decided: unknown[] = [];
  const store: Store = {
    openTasks: () => Promise.resolve(tasks.map((t, i) => ({ id: i + 2, title: "Job", status: "todo", assigned_to: "Claude", due: null, ...t }))),
    addTask: (t) => Promise.resolve(added.push(t)),
    remember: (f) => { facts.push(f); return Promise.resolve(); },
    memories: () => Promise.resolve(facts),
    recentTurns: () => Promise.resolve(turns.slice(-4)),
    freeAnswersToday: () => Promise.resolve(usedToday),
    callsToday: () => Promise.resolve(turns.filter((t) => t.device === "ringing").length),
    spokenToday: (d) => Promise.resolve(turns.filter((t) => t.device === d).reduce((n, t) => n + t.answered.length, 0)),
    teamPaused: () => Promise.resolve(paused),
    decide: (id, d, w) => { decided.push([id, d, w]); return Promise.resolve(id === 12 ? "OK the calendar" : null); },
    saveTurn: (t) => { turns.push(t); return Promise.resolve(); },
  };
  return { store, added, turns, facts, decided };
}
const noAi: Chat = () => { throw new Error("The AI must not be called here"); };
const KEY = "k".repeat(64), hash = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
async function deps(over: Partial<Deps> = {}, device = "laptop") {
  const h = await hash(KEY);
  return { store: fakeStore().store, chat: null, hear: null, speak: null, text: null, bot: null, messages: null, later: () => {}, phone: null, keyHash: (d: string) => Promise.resolve(d === device ? h : null), ...over } as Deps;
}
const post = (route: string, body: unknown, headers: Record<string, string> = { authorization: "Bearer " + KEY }) =>
  new Request("http://x/functions/v1/jarvis/" + route, { method: "POST", headers, body: JSON.stringify(body) });

Deno.test("simple requests never touch an AI", async () => {
  const f = fakeStore([{ title: "OK the January calendar", status: "needs_approval" }, { title: "Film clip 1", assigned_to: "Zara", due: "2026-12-28" }, { title: "Team job", status: "doing" }]);
  const ask = (s: string) => think(f.store, noAi, "laptop", s);
  assertEquals((await ask("Hey Jarvis, what's next?")).answer, "2 things are waiting on you. 1: Film clip 1, due Monday, December 28. 2: OK the January calendar.");
  assertMatch((await ask("How's my team doing?")).answer, /Working on: Team job\. No jobs are waiting\./);
  await ask("Add a task: buy a tripod."); await ask("put call the library on my list"); await ask("Save this idea: a video about my suit");
  await ask("Give Claude this: build a page for my speaking talks"); await ask("Remember that my talks are 20 minutes long");
  assertEquals(f.added.map((t) => [t.title, t.assigned_to]), [["Buy a tripod", "Zara"], ["Call the library", "Zara"], ["Idea: A video about my suit", "Claude"], ["Build a page for my speaking talks", "Claude"]]);
  assertEquals(f.facts, ["my talks are 20 minutes long"]);
  assertEquals((await ask("open my hub")).open, "hub");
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
  const f = fakeStore(), voices: boolean[] = [];
  let down = false;
  const d = await deps({ store: f.store, speak: (_, plain) => { voices.push(plain); return down && !plain ? Promise.reject(new Error("full")) : Promise.resolve(plain ? "UklGRxxx" : "SUQz"); } }, "echo");
  const call = async (route: string, body: unknown) => await (await handle(post(route, body), d)).json();
  assertEquals((await call("ask", { text: "pause the TV" })).room, { do: "pause", what: ["tv"] });
  const page = await call("ask", { text: "open my hub" });
  assertEquals([page.open, page.answer], [undefined, "I can only open pages on your laptop."]);
  assertEquals(await call("say", { text: "Paused." }), { audio: "SUQz", type: "mp3" });
  down = true;
  assertEquals(await call("say", { text: "Paused." }), { audio: "UklGRxxx", type: "wav" });
  down = false;
  f.turns.push({ device: "echo", said: "x", answered: "y".repeat(GOOD_VOICE_A_DAY), used: "free" });
  assertEquals((await call("say", { text: "Hello" })).type, "wav");
  assertEquals(voices, [false, false, true, true]);
  assertEquals((await handle(post("hear", { audio: "xx" }), d)).status, 409);
  assertEquals(await (await handle(post("hear", { audio: "xx" }), { ...d, hear: () => Promise.resolve("what's next") })).json(), { heard: "what's next" });
  assertEquals((await handle(post("say", { text: " " }), d)).status, 400);
  assertEquals((await handle(post("say", { text: "Hi" }), await deps({ speak: d.speak }))).status, 401); // a laptop's key
});

Deno.test("while the team's runs are off, Jarvis never promises a run", async () => {
  const f = fakeStore([{ title: "Team job" }], 0, true);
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
    assertEquals(sent, [["Added to your list: Test.", "answer-pho_msg_aaaaaaaaaa1"], ["I can only read text messages for now.", "answer-pho_msg_aaaaaaaaaa5"]]);
    assertEquals(f.added.length, 1);

    // news: Messages by day, Telegram at night or when Photon is down, and nothing if a second phone appears
    const tg: string[] = [], news = textZara(messages, (t, silent) => { tg.push(t + (silent ? " quietly" : "")); return Promise.resolve(); })!;
    await news("day"); await news("night", true);
    down = true; await news("down"); down = false;
    phones.push({ handle: "+1777", assignedPhoneNumber: "+1666" });
    await textZara(await photon(db, "photon-key", "https://x"), (t) => { tg.push(t); return Promise.resolve(); })!("two phones");
    assertEquals([sent.slice(2).map(([t]) => t), tg], [["day"], ["night quietly", "down", "two phones"]]);
  } finally { globalThis.fetch = realFetch; }
});

Deno.test("Zara gets one text when a job needs them or is finished, not on every edit", async () => {
  const sent: string[] = [];
  const d = await deps({ text: (t) => { sent.push(t); return Promise.resolve(); } }, "notify");
  const change = (before: string | null, now: string, more = {}) => handle(post("notify", { record: { id: 5, title: "Job", status: now, assigned_to: "Claude", ...more }, old_record: before && { status: before } }), d);
  await change("doing", "needs_approval"); await change("needs_approval", "needs_approval"); await change(null, "blocked"); await change("doing", "done");
  assertEquals(sent.map((s) => s.split(".")[0]), ["Job needs your OK", "Job is stuck", "Job is finished"]);
  // quiet: Zara's own answer, Zara's own task, a small part of a bigger job, a dropped job, work starting
  await change("needs_approval", "done"); await change("todo", "done", { assigned_to: "Zara" }); await change("doing", "done", { details: "Part of: #4" }); await change("doing", "done", { result: "Dropped: duplicate" }); await change("todo", "doing");
  assertEquals(sent.length, 3);
  assertEquals(["2027-01-10T04:00:00Z", "2027-01-10T11:59:00Z", "2027-01-10T12:00:00Z"].map((x) => bedtime(new Date(x))), [true, true, false]);
});

Deno.test("Muse's side works with the official MCP client", async () => {
  const f = fakeStore([{ title: "OK the calendar", status: "needs_approval" }]);
  const d = await deps({ store: f.store }, "muse");
  const server = Deno.serve({ port: 0, onListen() {} }, (req) => handle(req, d));
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://localhost:${server.addr.port}/functions/v1/jarvis/mcp`), { requestInit: { headers: { authorization: "Bearer " + KEY } } }));
  assertEquals((await client.listTools()).tools.length, 7);
  assertMatch(JSON.stringify(await client.callTool({ name: "whats_next", arguments: {} })), /OK the calendar/);
  await client.callTool({ name: "add_task", arguments: { text: "pack for Monday" } });
  assertEquals((await client.callTool({ name: "add_task", arguments: {} })).isError, true);
  assertEquals([f.added.length, f.added[0].created_by], [1, "Muse"]);
  await client.close(); await server.shutdown();
});

Deno.test("Zara's yes, no or change is read strictly and saved", async () => {
  assertEquals(["Yes.", "yeah", "Yes, but not today", "No", "No, make it blue", "I guess so", "yes yes no"].map(readDecision), ["yes", "yes", "change", "no", "change", "change", "change"]);
  const f = fakeStore();
  assertMatch((await think(f.store, noAi, "telegram", "yes 12")).answer, /^Approved: OK the calendar\. Nothing gets sent/);
  assertMatch((await think(f.store, noAi, "telegram", "Change 12: move Monday to Tuesday")).answer, /saved your change/);
  assertMatch((await think(f.store, noAi, "telegram", "change 12 \u2014 move Monday to Tuesday")).answer, /saved your change/);
  assertMatch((await think(f.store, noAi, "telegram", "no 99")).answer, /isn't waiting/);
  assertEquals(f.decided, [[12, "yes", "yes"], [12, "change", "move Monday to Tuesday"], [12, "change", "move Monday to Tuesday"], [99, "no", "no"]]);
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
  const f = fakeStore(), rung: string[] = [], url = "https://p.supabase.co/functions/v1/jarvis/call";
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
  assertMatch(await (await twilioSays("?n=1&job=12", { SpeechResult: "Yes.", Direction: "outbound-api" })).text(), /Approved: OK the calendar.*Anything else\?/);
  assertMatch(await (await twilioSays("?n=2", { SpeechResult: "What's next?" })).text(), /Nothing is waiting on you/);
  assertMatch(await (await twilioSays("?n=3", { SpeechResult: "No thanks." })).text(), /Talk soon/);
  // calling in: a stranger gets nothing, Zara gets called back on their real phone
  await twilioSays("", { Direction: "inbound", From: "+19990000000" });
  assertEquals(rung.length, 0);
  assertMatch(await (await twilioSays("", { Direction: "inbound", From: "+15550000002" })).text(), /<Reject\/>/);
  assertEquals(rung.length, 1);
  assertMatch(rung[0], /it&#39;s Jarvis\. You called me/);
});
