// The web address every device talks to. Each device has its own key; the database keeps only a hash of it.
//   POST /ask       laptops: {"text": "..."} or {"audio": "<base64 wav>"}
//   POST /mcp       Muse, as a custom connector (MCP, streamable HTTP, no sessions)
//   POST /telegram  texts from Zara
//   POST /notify    the database calls this when a job needs Zara or is finished: a text, plus a call for big things
//   POST /call      the phone company, during a call
import { bigThing, bedtime, callZara, duringCall, mayCallNow } from "./calls.ts";
import { type Chat, runTool, type Store, think, TOOLS } from "./brain.ts";

export type Deps = {
  store: Store;
  chat: Chat | null;
  hear: ((audio: string) => Promise<string>) | null;
  keyHash(device: string): Promise<string | null>;
  text: ((message: string, silent?: boolean) => Promise<void>) | null;
  chatId: string | null; // Zara's own Telegram chat
  phone: Phone | null;
};

export type Phone = {
  number: string; // Zara's own phone
  ring(twiml: string): Promise<void>;
  isReal(req: Request, form: URLSearchParams): Promise<boolean>; // signed by the phone company?
  url(query: string): string;
};

const MAX_BODY = 1_500_000; // about 30 seconds of speech
const json = (body: unknown, status = 200) => Response.json(body, { status });

async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function whichDevice(deps: Deps, key: string | null, names: string[]) {
  if (!key || key.length < 32) return null;
  const hash = await sha256(key);
  for (const name of names) if ((await deps.keyHash(name)) === hash) return name;
  return null;
}

async function mcp(deps: Deps, msg: Record<string, any>): Promise<Response> {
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
        instructions: "Zara's shared task list, ideas and memory. give_claude uses a limited plan: call it only when Zara asks for Claude. Nothing here sends, posts, buys or deletes.",
      });
    }
    case "ping": return ok({});
    case "tools/list": return ok({ tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.schema })) });
    case "tools/call":
      try {
        return ok({ content: [{ type: "text", text: await runTool(deps.store, String(msg.params?.name), msg.params?.arguments ?? {}, "Muse") }] });
      } catch (e) {
        return ok({ content: [{ type: "text", text: (e as Error).message }], isError: true });
      }
    default: return json({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
  }
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const route = new URL(req.url).pathname.split("/").pop();
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (route === "call") {
    const form = new URLSearchParams((await req.text()).slice(0, 20_000));
    if (!deps.phone || !(await deps.phone.isReal(req, form))) return json({ error: "Not allowed" }, 403);
    return new Response(await duringCall(deps, deps.phone, new URL(req.url).searchParams, form), { headers: { "content-type": "text/xml" } });
  }
  const bearer = req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1] ?? null;
  const names = route === "ask" ? ["laptop", "hp"] : route === "mcp" ? ["muse"] : route === "telegram" ? ["telegram"] : route === "notify" ? ["notify"] : [];
  const device = await whichDevice(deps, route === "telegram" ? req.headers.get("x-telegram-bot-api-secret-token") : bearer, names);
  if (!device) return json({ error: "Wrong key" }, 401);

  const raw = await req.text();
  if (raw.length > MAX_BODY) return json({ error: "Too long" }, 413);
  let body: any;
  try { body = JSON.parse(raw); } catch { return json({ error: "Not JSON" }, 400); }

  if (route === "mcp") return mcp(deps, body);

  if (route === "ask") {
    let said = typeof body?.text === "string" ? body.text : "";
    if (!said && typeof body?.audio === "string") {
      if (!deps.hear) return json({ heard: "", answer: "My hearing isn't connected yet. Type to me instead." });
      said = await deps.hear(body.audio);
    }
    return json({ heard: said, ...(await think(deps.store, deps.chat, device, said)) });
  }

  if (route === "telegram") {
    // Anyone can find a bot, so only Zara's own private chat gets an answer. Others get silence.
    const m = body?.message;
    if (deps.text && deps.chatId && String(m?.chat?.id) === deps.chatId && m.chat.type === "private" && typeof m.text === "string") {
      const start = /^\/start\b/.test(m.text);
      await deps.text(start ? "Jarvis here. Text me tasks, ideas or questions." : (await think(deps.store, deps.chat, "telegram", m.text)).answer);
    }
    return json({ ok: true });
  }

  // notify: a job newly needs Zara, is newly stuck, or the team just finished it
  const now = body?.record, before = body?.old_record;
  if (typeof now?.title !== "string" || now.status === before?.status || /^hire:/i.test(now.title)) return json({ ok: true });
  const finished = now.status === "done" && now.assigned_to !== "Zara" && before?.status !== "needs_approval" && // not Zara's own answer coming back
    !/^part of: #/im.test(now.details ?? "") && !/^dropped:/i.test(now.result ?? "");
  const word = now.status === "needs_approval" ? "needs your OK" : now.status === "blocked" ? "is stuck" : finished ? "is finished" : null;
  if (!word) return json({ ok: true });
  const news = `${now.title} ${word}.`;
  const how = now.status === "needs_approval" ? `\nReply "yes ${now.id}", "no ${now.id}" or "change ${now.id}: what to change".` : now.status === "blocked" ? "\nOpen your hub to see why." : "";
  const sent = await Promise.allSettled([
    deps.text?.(news + how, bedtime()),
    (async () => {
      if (!finished && deps.phone && bigThing(now) && (await mayCallNow(deps.store))) await callZara(deps, deps.phone, news, now.status === "needs_approval" ? now.id : null);
    })(),
  ]);
  for (const s of sent) if (s.status === "rejected") console.error("notify:", (s.reason as Error).message); // one failing must not stop the other
  return json({ ok: true });
}
