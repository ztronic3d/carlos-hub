// What a job really says, in plain words. Alerts, "what does the poster need", "why is it stuck" and the free AI all use this,
// so nobody has to guess. No AI is used here.
import type { Job } from "./hub.ts";

type Told = Pick<Job, "id" | "title" | "status" | "details" | "result">;
const LINK = /https:\/\/[^\s<>()"']+/g;
const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);
const cut = (s: string, max: number) => s.length <= max ? s : s.slice(0, max).replace(/\s+\S*$/, "") + "...";
const end = (s: string) => /[.?!:]$/.test(s) ? s : s + ".";
// "Building: Snow app demo (draft copy)" is said as "Snow app demo". The department is for the hub.
export const plainTitle = (title: string) => title.replace(/^(?:marketing|networking|cfo|building|troubleshooting|quality checks|3d printing):\s+(?=\S)/i, "").replace(/\s*\([^()]*\)\s*$/, "").replace(/[.\s]+$/, "") || title;
export const jobName = (j: Pick<Job, "title">) => plainTitle(j.title);
const suggested = (q: string) => q.replace(/\s*\bRecommended:\s*(\S)/i, (_, c) => ` I'd say ${/[A-Z]/.test(c) ? c.toLowerCase() : c}`);
export const onZara = (j: Pick<Job, "kind" | "status">) => j.kind === "task" && (j.status === "needs_approval" || j.status === "blocked");

// The questions a stuck job asks Zara, and which are answered. Each answer is a line "Answer 2 from Zara (Dec 27): ..." under them.
// New questions written below old answers start a new round, so an old answer never counts for a new question.
export type Question = { n: number; text: string; answered: boolean };
const ANSWER = /^Answer (\d+) from Zara\b/;
export function questions(j: Told): Question[] {
  let numbered: Question[] = [], plain: Question[] = [], done = new Set<number>();
  for (const l of lines(`${j.details}\n${j.result}`)) {
    const answer = l.match(ANSWER), n = l.match(/^(\d+)[.)]\s+(.+)$/);
    if (answer) { done.add(+answer[1]); continue; }
    if (!n && !l.endsWith("?")) continue;
    if (done.size) { numbered = []; plain = []; done = new Set(); }
    if (n) numbered.push({ n: +n[1], text: n[2], answered: false });
    else plain.push({ n: plain.length + 1, text: l, answered: false });
  }
  return (numbered.some((q) => q.text.includes("?")) ? numbered : plain).map((q) => ({ ...q, answered: done.has(q.n) }));
}
export const openQuestions = (j: Told) => j.status === "blocked" ? questions(j).filter((q) => !q.answered) : [];
export const asksZara = (j: Pick<Job, "kind"> & Told) => j.kind === "task" && openQuestions(j).length > 0;

// Zara's words, saved on the job. When nothing is left to answer, the job isn't stuck any more.
export function withAnswers(j: Told, answers: { n: number; words: string }[], on: string): { patch: Record<string, string>; left: Question[] } {
  const fromResult = questions({ ...j, result: "" }).filter((q) => !q.answered).length === 0 && openQuestions(j).length > 0; // keep the questions above their answers
  const details = [j.details, ...(fromResult ? [j.result] : []), ...answers.map((a) => `Answer ${a.n} from Zara (${on}): ${a.words.replace(/\s+/g, " ").trim().slice(0, 1000)}`)].filter(Boolean).join("\n");
  const left = openQuestions({ ...j, details, result: fromResult ? "" : j.result });
  return { patch: { details, ...(fromResult ? { result: "" } : {}), ...(left.length ? {} : { status: "todo" }) }, left };
}

export function askNext(j: Told, screen: boolean): string {
  const all = questions(j), next = openQuestions(j)[0];
  if (!next) return `It's stuck${j.result.trim() ? ": " + end(cut(j.result.trim(), 400)) : ", but the job doesn't say why. Your hub has all its notes."}`;
  const more = all.filter((q) => !q.answered).length - 1;
  return `${end(cut(suggested(next.text), 400))}${more ? `${screen ? "\n" : " "}(${more} more after that.)` : ""}`;
}

// What Zara has to decide. "screen" keeps links and line breaks. "all" gives every open question, not only the next one.
export function decision(j: Told, screen: boolean, all = false): string {
  const out: string[] = [];
  if (j.status === "blocked") {
    const open = openQuestions(j);
    if (all && open.length > 1) out.push(...open.map((q) => `${q.n}. ${end(cut(suggested(q.text), 300))}`));
    else out.push(askNext(j, screen));
  } else {
    const yes = lines(j.details).findLast((l) => /^yes means\b/i.test(l)), links = `${j.details}\n${j.result}`.match(LINK);
    const about = j.result.trim() || lines(j.details).filter((l) => !/^(for|steps|yes means|doc|draft):?\b|^\[/i.test(l)).join("\n").replace(LINK, "").trim();
    out.push(about ? end(cut(about, 400)) : "The job doesn't say what you're deciding, so look at it on your hub first.");
    if (yes) out.push(cut(yes.replace(/^yes means:?\s*/i, "If you say yes, "), 250));
    if (links && screen) out.push(`Here it is: ${links.at(-1)!.replace(/[.,;:]+$/, "")}`);
  }
  return screen ? out.join("\n") : out.map(end).join(" ").replace(LINK, "a link on your hub").replace(/[#*_`>]+/g, "").replace(/\s+/g, " ");
}

// The text Zara gets when a job changes. Null: nothing worth a text.
export function alertFor(j: Told, finished: boolean): string | null {
  if (j.status === "needs_approval") return `Hey Zara, got a sec? It's about ${jobName(j)}.\n${decision(j, true)}\nIs that a yes, or should something change?`;
  if (j.status === "blocked") return openQuestions(j).length ? `Hey Zara, quick question about ${jobName(j)}.\n${decision(j, true)}` : `Hey Zara, ${jobName(j)} got stuck.\n${decision(j, true)}\nTell me what to do about it and I'll pass it on.`;
  return finished ? `Good news, ${jobName(j)} is done.${j.result.trim() ? "\n" + end(cut(j.result.trim(), 300)) : ""}` : null;
}

const MEANS: Record<string, string> = { needs_approval: "the work is finished and waits for Zara's yes or no", blocked: "stuck", doing: "being worked on", todo: "not started" };
// The hub as the free AI sees it with every question.
export function hubNotes(jobs: Job[]): string {
  const need = jobs.filter(onZara).slice(0, 8), rest = jobs.filter((j) => j.kind === "task" && !onZara(j)).slice(0, 12), asked = jobs.filter((j) => j.kind === "item").slice(0, 8);
  const all = [...need.map((j) => `- "${jobName(j)}": ${MEANS[j.status]}. ${decision(j, false, true)} Zara answers with: ${j.status === "blocked" ? `answer ${jobName(j)}: their answer` : `yes to ${jobName(j)}, no to ${jobName(j)}, or change ${jobName(j)}: what to change`}`),
    ...rest.map((j) => `- "${jobName(j)}": ${MEANS[j.status] ?? j.status}, for ${j.assigned_to}${j.due ? `, due ${j.due}` : ""}.`),
    ...asked.map((j) => `- A question waiting for Zara: ${jobName(j)}`)];
  return all.join("\n") || "- Nothing is open.";
}

// Zara asking about a job. "about" is empty for "what do you need?".
export function askedAbout(said: string): { about: string; kind: "stuck" | "questions" | "need" } | null {
  const t = said.toLowerCase().replace(/[?!.,]+/g, " ").replace(/\bu\b/g, "you").replace(/\bur\b/g, "your").replace(/\b(?:whats|wats)\b/g, "what's").replace(/\s+/g, " ").trim(), it = "(.{1,60}?)";
  let m;
  // "What does my checker have me to approve": everyone when it is the company or the team
  const someone = (who: string) => ({ about: /^(?:ai )?(?:company|team|employees)$/.test(who) ? "" : who, kind: "need" as const });
  if ((m = t.match(new RegExp(`^what (?:does |do |has |is )?(?:the |my )?${it} (?:has|have|needs?|wants?|got|(?:is )?waiting (?:for|on))(?: got)?(?: for)?(?: me)?(?: to)? (?:approve|ok|okay|sign off on)$`)) ??
    t.match(new RegExp(`^what (?:do|am) i (?:need to |have to )?(?:approve|approving) from (?:the |my )?${it}$`)))) return someone(m[1]);
  if (/^(?:what|which)(?:'s| is| are)? (?:the |your |my |those |these |all the )?questions?(?: (?:do |that )?(?:you|they|it) (?:have|has|need|got)(?: answered)?)?(?: (?:for|from) me)?$/.test(t)) return { about: "", kind: "questions" };
  if ((m = t.match(new RegExp(`^what(?:'s| is| are) (?:the |your |my )?${it} questions?(?: for me)?$`)) ?? t.match(new RegExp(`^what questions (?:does|do) ${it} have(?: for me)?$`)))) return { about: m[1], kind: "questions" };
  if (/^what do (?:you|they) (?:need|want)(?: from me| me to do| me for)?$|^what (?:do|am) i (?:need to |have to |supposed to )?(?:decide|deciding|answer|approving|approve)$/.test(t)) return { about: "", kind: "need" };
  if ((m = t.match(new RegExp(`^(?:why(?:'s| is| are)|what(?:'s| is)) (?:the |my )?${it} (?:stuck|blocked|stalled)(?: on| for)?$`)) ?? t.match(new RegExp(`^what(?:'s| is) (?:blocking|wrong with|holding up) (?:the |my )?${it}$`)))) return { about: m[1], kind: "stuck" };
  if ((m = t.match(new RegExp(`^what (?:does|do|did) (?:the |my )?${it} (?:need|want)(?: from me| me to do| me for)?$`)) ?? t.match(new RegExp(`^(?:why|what)(?:'s| is) (?:the |my )?${it} waiting(?: for| on)?(?: me)?$`)) ??
    t.match(new RegExp(`^what (?:do|am) i (?:need to |have to )?(?:decide|deciding|approving|answer)(?: on| for| about| in| with)? (?:the |my )?${it}$`)))) return { about: m[1], kind: "need" };
  return null;
}
