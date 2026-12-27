// Jarvis's brain. It answers in this order, cheapest first:
//   1. fixed commands: no AI at all
//   2. everyday questions: a free AI, with a daily cap
//   3. big jobs: a task on the hub for Claude, and only when Zara names Claude or the team
// Zara's yes, no or change is saved on the job for the team's next run. Only Zara's own words can do that, never an AI.
// Nothing here can send, post, buy or delete.

export type Task = { id: number; title: string; status: string; assigned_to: string; due: string | null };
export type NewTask = { title: string; details: string; assigned_to: string; created_by: string };
export type Turn = { device: string; said: string; answered: string; used: "none" | "free" };

export interface Store {
  openTasks(): Promise<Task[]>;
  addTask(task: NewTask): Promise<number>;
  remember(fact: string): Promise<void>;
  memories(): Promise<string[]>;
  recentTurns(device: string): Promise<Turn[]>;
  freeAnswersToday(): Promise<number>;
  saveTurn(turn: Turn): Promise<void>;
  callsToday(): Promise<number>;
  spokenToday(device: string): Promise<number>; // characters answered to this device since the free allowance reset
  teamPaused(): Promise<boolean>; // the team's runs are switched off until Zara picks projects
  // Records Zara's answer on a job, only if it is still waiting for them. False if it isn't.
  decide(id: number, decision: "yes" | "no" | "change", words: string): Promise<string | null>;
}

export type Message = Record<string, unknown>;
export type Reply = { content?: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] };
export type Chat = (messages: Message[], tools: unknown[]) => Promise<Reply>;
export type Answer = { answer: string; used: "none" | "free"; open?: string; room?: Room };
// Something to do in Zara's room. The brain can't reach Home Assistant, so the laptop, or Home Assistant itself for the Echo, does it.
export type Room = { do: "on" | "off" | "pause" | "play" | "mute" | "unmute" | "up" | "down" | "app" | "home" | "back" | "status" | "show"; what: string[]; steps?: number };

export const DAILY_FREE_ANSWERS = 80;
const LAPTOPS = ["laptop", "hp"], IN_THE_ROOM = [...LAPTOPS, "echo"];
const NAMES_CLAUDE = /\b(claude|cloud|the team|my team|ai team)\b/i; // speech-to-text often hears "cloud"

const day = (d: string) =>
  new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const needsZara = (t: Task) => t.status === "needs_approval" || (t.assigned_to === "Zara" && t.status !== "done");
const line = (t: Task) => t.title + (t.due ? `, due ${day(t.due)}` : "");
const byDue = (a: Task, b: Task) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.id - b.id;

export async function whatsNext(store: Store): Promise<string> {
  const mine = (await store.openTasks()).filter(needsZara).sort(byDue);
  if (!mine.length) return "Nothing is waiting on you right now.";
  const top = mine.slice(0, 3).map((t, i) => `${i + 1}: ${line(t)}.`).join(" ");
  return `${mine.length === 1 ? "One thing is" : `${mine.length} things are`} waiting on you. ${top}`;
}

const PAUSED = "The team's runs are off until you pick projects.";

export async function teamStatus(store: Store): Promise<string> {
  const jobs = (await store.openTasks()).filter((t) => !needsZara(t)).sort(byDue);
  const doing = jobs.filter((t) => t.status === "doing"), stuck = jobs.filter((t) => t.status === "blocked");
  const queued = jobs.length - doing.length - stuck.length;
  const parts = [];
  if (doing.length) parts.push(`Working on: ${doing.slice(0, 3).map((t) => t.title).join("; ")}.`);
  if (stuck.length) parts.push(`Stuck: ${stuck.slice(0, 3).map((t) => t.title).join("; ")}.`);
  const paused = await store.teamPaused();
  parts.push(queued ? `${queued} ${queued === 1 ? "job is" : "jobs are"} waiting${paused ? "" : " for the next run"}.` : "No jobs are waiting.");
  if (paused) parts.push(PAUSED);
  return parts.join(" ");
}

const title = (s: string) => {
  const t = s.trim().replace(/[.\s]+$/, "");
  const cut = t.length > 110 ? t.slice(0, 107).replace(/\s+\S*$/, "") + "..." : t;
  return cut.charAt(0).toUpperCase() + cut.slice(1);
};

export async function addTask(store: Store, text: string, by: string): Promise<string> {
  await store.addTask({ title: title(text), details: text.length > 110 ? text : "", assigned_to: "Zara", created_by: by });
  return `Added to your list: ${title(text)}.`;
}
const FOR_THE_TEAM = "\n\nFinish in needs_approval. Prepare anything that sends, posts, spends, deletes or submits, but don't do it.";
export async function saveIdea(store: Store, text: string, by: string): Promise<string> {
  await store.addTask({ title: "Idea: " + title(text), details: `${text}\n\nDevelop the idea, don't build it yet.${FOR_THE_TEAM}`, assigned_to: "Claude", created_by: by });
  return await store.teamPaused() ? `Idea saved. ${PAUSED}` : "Idea saved. The team will develop it, not build it.";
}
export async function giveClaude(store: Store, text: string, by: string): Promise<string> {
  await store.addTask({ title: title(text), details: text + FOR_THE_TEAM, assigned_to: "Claude", created_by: by });
  return await store.teamPaused() ? `Saved for Claude, but it won't start yet. ${PAUSED}` : "Handed to Claude. It starts at the team's next run.";
}

// A plain yes or no counts as one. "Yes, but not today" is a change, and the whole sentence is kept.
export function readDecision(words: string): "yes" | "no" | "change" {
  const w = words.trim().toLowerCase().replace(/[^a-z' ]+/g, " ").replace(/\b(jarvis|please|thanks|thank you)\b/g, "").replace(/\s+/g, " ").trim();
  if (/^(yes|yeah|yep|yup|ok|okay|sure|approved?|go ahead|looks good|do it|yes (approve|approved|go ahead|do it|looks good))$/.test(w)) return "yes";
  if (/^(no|nope|nah|drop it|cancel it|no (drop it|cancel it|don't do it))$/.test(w)) return "no";
  return "change";
}
export async function answerJob(store: Store, id: number, words: string, decision = readDecision(words)): Promise<string> {
  const job = await store.decide(id, decision, words.trim().slice(0, 1000));
  if (!job) return "That job isn't waiting on you any more.";
  if (decision === "yes") return `Approved: ${job}. Nothing gets sent, posted or bought from that.`;
  if (decision === "no") return `Dropped: ${job}.`;
  return `Got it. I saved your change on ${job}` + (await store.teamPaused() ? `. ${PAUSED}` : " for the team's next run.");
}

// The same abilities, for the free AI and for Muse.
const one = (name: string, description: string) => ({
  type: "object", properties: { [name]: { type: "string", description } }, required: [name], additionalProperties: false,
});
const none = { type: "object", properties: {}, additionalProperties: false };
export type Tool = { name: string; description: string; schema: unknown; run: (store: Store, a: Record<string, string>, by: string) => Promise<string> };
export const TOOLS: Tool[] = [
  { name: "whats_next", description: "What is waiting on Zara: decisions and their own tasks.", schema: none, run: (s) => whatsNext(s) },
  { name: "team_status", description: "What Zara's AI team is working on, stuck on, or has queued.", schema: none, run: (s) => teamStatus(s) },
  { name: "add_task", description: "Add something to Zara's own to-do list. It does not set an alarm.", schema: one("text", "The task in Zara's words"), run: (s, a, by) => addTask(s, a.text, by) },
  { name: "save_idea", description: "Save an idea for the AI team to develop.", schema: one("text", "The idea in Zara's words"), run: (s, a, by) => saveIdea(s, a.text, by) },
  { name: "remember", description: "Remember a lasting fact Zara asked to be remembered. Never passwords, health or money details.", schema: one("fact", "One short fact"), run: async (s, a) => { await s.remember(a.fact); return "I'll remember that."; } },
  { name: "recall", description: "Read the facts Zara asked Jarvis to remember.", schema: none, run: async (s) => (await s.memories()).join("\n") || "Nothing saved yet." },
  { name: "give_claude", description: "Hand a big job (building, deep research, long writing) to Claude. It uses Zara's limited Claude plan, so call it only when Zara clearly asks for Claude or the team.", schema: one("job", "The whole job in Zara's words"), run: (s, a, by) => giveClaude(s, a.job, by) },
];

export async function runTool(store: Store, name: string, args: Record<string, unknown>, by: string): Promise<string> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`No tool called ${name}`);
  const clean: Record<string, string> = {};
  for (const key of (tool.schema as { required?: string[] }).required ?? []) {
    const v = args[key];
    if (typeof v !== "string" || !v.trim()) throw new Error(`${name} needs ${key}`);
    clean[key] = v.trim().slice(0, 4000);
  }
  return await tool.run(store, clean, by);
}

const TV = "tv";
const LATER = /\b(at (\d|noon|midnight)|in (a|an|half|\d+|one|two|three|five|ten|fifteen|twenty|thirty) ?|after|until|when|if|tomorrow|tonight|later|every|for (a|an|\d+))\b/;

// "Turn off the TV", "pause it", "open Netflix on the TV". A string is an answer for Zara, null means it isn't about the room.
export function roomCommand(said: string): Room | string | null {
  const t = said.toLowerCase().replace(/\bt\.\s?v\b\.?|\btelevision\b|\broku\b(?! channel)/g, TV).replace(/[.!?,]+/g, " ").replace(/\s+/g, " ").trim()
    .replace(/^(?:(?:yes|yeah|yep|no|ok|okay|and|um|uh|so|now|then|just|jarvis) )+(?=\w+ \w)/, "").replace(/^(?:please|can you|could you|would you) /, "").replace(/ (?:please|for me|right now|now|thanks|thank you)$/g, "").trim();
  const tv = (what: Room["do"], more: Partial<Room> = {}): Room => ({ do: what, what: [TV], ...more });
  const theTv = "(?: (?:it|this|that|(?:the |my )?tv))?";
  let m;
  if (new RegExp(`^(?:pause|stop)${theTv}$`).test(t) && t !== "stop") return tv("pause");
  if (new RegExp(`^(?:unpause|resume|play)${theTv}$`).test(t)) return tv("play");
  if (new RegExp(`^(mute|unmute)${theTv}$`).test(t)) return tv(t.startsWith("un") ? "unmute" : "mute");
  const steps = (n?: string) => n ? { steps: Math.min(20, Math.max(1, +n)) } : {};
  if ((m = t.match(/^(?:turn |make )?(?:it |(?:the |my )?tv |(?:the )?(?:tv )?volume )?(up|down|louder|quieter)(?: (?:the )?(?:tv|volume|tv volume))?(?: (?:by )?(\d{1,2}))?$/)) && t !== "up" && t !== "down") return tv(/up|louder/.test(m[1]) ? "up" : "down", steps(m[2]));
  if ((m = t.match(/^(raise|lower) (?:the )?(?:tv )?volume(?: by (\d{1,2}))?$/))) return tv(m[1] === "raise" ? "up" : "down", steps(m[2]));
  if (/^what(?:'s| is) (?:playing|on)(?: on)? (?:the |my )?tv$|^what(?:'s| is) playing$/.test(t)) return tv("status");
  if ((m = t.match(/^(?:is|are) (?:the |my )?(.{2,40}?) (?:on|off)$/))) return { do: "status", what: [m[1]] };
  if (/^(?:tv home|(?:go )?home on (?:the |my )?tv|(?:tv )?home ?screen)$/.test(t)) return tv("home");
  if (/^(?:show (?:me )?(?:yourself|jarvis)(?: on (?:the |my )?tv)?|(?:show up|come up|get|appear) on (?:the |my )?tv)$/.test(t)) return tv("show"); // Jarvis's page, in Edge on the Xbox
  if (/^(?:tv back|(?:go )?back on (?:the |my )?tv)$/.test(t)) return tv("back");
  if ((m = t.match(/^(?:open|play|put|start|launch|watch|turn on|go to)(?: on)?(?: up)? (.{2,40}?) on (?:the |my )?tv$/))) return { do: "app", what: [m[1]] };

  const verb = "(?:turn|switch|shut|power)";
  let on: string, what: string;
  if ((m = t.match(new RegExp(`^${verb} (on|off) (.+)$`)))) [, on, what] = m;
  else if ((m = t.match(new RegExp(`^${verb} (.+?) (on|off)( .+)?$`)))) { on = m[2]; what = m[1] + (m[3] ?? ""); }
  else if ((m = t.match(/^((?:the |my )?(?!(?:is|are|was|were|why|who|leave|left|keep|kept|with|not|never|had|have|i|we) )(?:\w+ ){0,2}(?:tv|lamp|lights?|plug|fan|heater|xbox)) (on|off)$/))) [, what, on] = m;
  // the microphone sometimes misses the first word: "off the bed lights"
  else if ((m = t.match(/^(on|off) ((?:the |my )?(?:\w+ ){0,2}(?:tv|lamp|lights?|plug|fan|heater|xbox))$/))) [, on, what] = m;
  else return null;
  if (LATER.test(what)) return "I can only switch things right now, not later. Ask Alexa for a timer, or tell me when it's time.";
  const names = what.replace(/ in (?:my|the) (?:bed)?room$/, "").split(/,| and /).map((w) => w.trim().replace(/^(?:the|my|both|all) /g, "").replace(/^(?:the|my) /, "")).filter(Boolean).slice(0, 5);
  if (!names.length || names.some((n) => /^(?:it|this|that|them|everything|all)$/.test(n))) return `Tell me what to turn ${on}, like "turn ${on} the TV".`;
  return { do: on as "on" | "off", what: names };
}

async function fixedCommand(store: Store, said: string): Promise<Answer | null> {
  const text = said.trim().replace(/^(hey,? |ok,? |okay,? )?jarvis\b[\s,.!?]*/i, "").replace(/^(hey|hi|hello|yo|ok|okay|so)\b[\s,.!]*/i, "").replace(/^(please|can you|could you)\s+/i, "");
  const free = (answer: string, open?: string): Answer => ({ answer, used: "none", open });
  let m;
  if (!text) return free("Yes?"); // only the name: the laptop hears the question mark and keeps listening
  if (/^(what'?s|what is|show me what'?s) (next|up next|waiting( on me)?|on my (list|plate))\b|^what needs me\b|^what do i (need|have) to (do|approve)( next| today)?\W*$/i.test(text)) return free(await whatsNext(store));
  if (/^(what'?s|what is|how'?s|how is) (the|my) (ai )?team\b/i.test(text)) return free(await teamStatus(store));
  if ((m = text.match(/^(?:give|tell|ask|have) (?:claude|cloud|the team|my team)(?: this| to)?[\s:,]+(.{8,})$/is))) return free(await giveClaude(store, m[1], "Zara"));
  if ((m = text.match(/^(?:add|put)(?: a)?(?: new)? (?:task|to-?do)(?: to)?[\s:,]+(.{3,})$/is) ?? text.match(/^(?:add|put) (.{3,}?) (?:to|on) my (?:to-?do )?list\W*$/is))) return free(await addTask(store, m[1], "Zara"));
  if ((m = text.match(/^(?:save (?:an|this) idea|(?:i have an|new) idea)[\s:,.]+(.{5,})$/is))) return free(await saveIdea(store, m[1], "Zara"));
  if ((m = text.match(/^remember(?: that)?[\s:,]+(.{5,})$/is))) { await store.remember(m[1].trim().slice(0, 500)); return free("I'll remember that."); }
  if ((m = text.match(/^(yes|no|approve|drop)(?: (?:number|job|#))? ?#?(\d+)\W*$/i))) return free(await answerJob(store, +m[2], /^(yes|approve)$/i.test(m[1]) ? "yes" : "no"));
  if ((m = text.match(/^change(?: (?:number|job))? ?#?(\d+)[\s:,\u2013\u2014-]+(.{3,})$/is))) return free(await answerJob(store, +m[1], m[2], "change"));
  const room = roomCommand(text); // before "open", because "open Netflix on the TV" is about the TV
  if (typeof room === "string") return free(room);
  if (room) return { ...free("Update Jarvis here, and then I can control your room."), room }; // a device that knows how says its own words instead
  if ((m = text.match(/^open (?:up )?(?:my |the )?([\w .'-]{2,40}?)\W*$/i))) return free(`Opening ${m[1]}.`, m[1].toLowerCase());
  return null;
}

const RULES = `You are Jarvis, Zara's personal assistant. Zara uses they/them. Your answers are read aloud: use one to three short plain sentences, no lists, no markdown, no links.
Be honest and direct. If an idea is weak, say so and why. If you don't know something or it could have changed since you were trained, say so; you can't search the web.
Use your tools for Zara's tasks, team and memory, and never invent tasks, dates or results. Never say you did something unless a tool did it.
You can't set alarms or timers (Alexa does that), send messages, post, buy or delete. For building, deep research or long writing, tell Zara they can say "give Claude" and then the job.
You didn't understand a room command if you see one, and nothing moved: tell Zara to say it like "turn off the lamp", "pause the TV" or "open Netflix on the TV".`;

export async function think(store: Store, chat: Chat | null, device: string, said: string, now = new Date()): Promise<Answer> {
  said = said.replace(/[\u2018\u2019\u02bc]/g, "'").replace(/[\u201c\u201d]/g, '"').trim().slice(0, 4000); // phones type curly quotes
  if (!said) return { answer: "I didn't catch that.", used: "none" };
  let result = await fixedCommand(store, said);
  if (result?.room && !IN_THE_ROOM.includes(device)) result = { answer: "I can only control your room from your laptop for now.", used: "none" };
  if (result?.open && !LAPTOPS.includes(device)) result = { answer: "I can only open pages on your laptop.", used: "none" };
  if (!result && !chat) result = { answer: "My free AI isn't connected yet, so I can only handle tasks, ideas and what's next.", used: "none" };
  if (!result && (await store.freeAnswersToday()) >= DAILY_FREE_ANSWERS) result = { answer: "I've used today's free answers. Tasks, ideas and what's next still work.", used: "none" };
  if (!result) result = await askFreeAi(store, chat!, device, said, now);
  await store.saveTurn({ device, said, answered: result.room ? "(done in the room)" : result.answer, used: result.used });
  return result;
}

async function askFreeAi(store: Store, chat: Chat, device: string, said: string, now: Date): Promise<Answer> {
  const date = now.toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "full", timeStyle: "short" });
  const facts = (await store.memories()).slice(-40).map((f) => "- " + f).join("\n");
  const messages: Message[] = [{ role: "system", content: `${RULES}\nNow: ${date}, Eastern.${facts ? `\nThings Zara asked you to remember:\n${facts}` : ""}` }];
  for (const t of await store.recentTurns(device)) messages.push({ role: "user", content: t.said }, { role: "assistant", content: t.answered });
  messages.push({ role: "user", content: said });
  // The free AI can't spend Zara's Claude plan on its own idea: it only sees that tool when Zara named Claude or the team.
  const allowed = TOOLS.filter((t) => t.name !== "recall" && (t.name !== "give_claude" || NAMES_CLAUDE.test(said)));
  const tools = allowed.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.schema } }));
  for (let step = 0; step < 4; step++) {
    const reply = await chat(messages, step < 3 ? tools : []);
    if (!reply.tool_calls?.length) return { answer: reply.content?.trim() || "I don't have an answer for that.", used: "free" };
    messages.push({ role: "assistant", content: reply.content ?? "", tool_calls: reply.tool_calls });
    for (const call of reply.tool_calls) {
      let content: string;
      try {
        if (!allowed.some((t) => t.name === call.function.name)) throw new Error("That tool isn't available");
        content = await runTool(store, call.function.name, JSON.parse(call.function.arguments || "{}"), "Zara");
      } catch (e) { content = "Failed: " + (e as Error).message; }
      messages.push({ role: "tool", tool_call_id: call.id, content });
    }
  }
  return { answer: "I got stuck on that one. Try asking it a simpler way.", used: "free" };
}
