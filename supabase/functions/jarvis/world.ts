// Everyday things from free public sources: weather (Open-Meteo), recipes read one step at a time (TheMealDB),
// facts (Wikipedia, only through the free AI), and a shopping list on the hub. The fixed phrases use no AI.
// These sites only get a town, a dish or a topic, never anything about Zara.
import { day, type Store, type Tool } from "./brain.ts";
import { readDay } from "./hub.ts";

export type Place = { name: string; lat: number; lon: number };
export type Cooking = { title: string; ingredients: string[]; steps: string[]; at: number }; // at: 0 before the first step

export const web = { // one place, so the tests can stand in for the internet
  // deno-lint-ignore no-explicit-any
  get: async (url: string): Promise<any> => {
    const r = await fetch(url, { signal: AbortSignal.timeout(8_000), headers: { "user-agent": "HomeAssistantJarvis/1.0" } });
    if (!r.ok) { await r.body?.cancel(); throw new Error(`${new URL(url).hostname} answered ${r.status}`); }
    return await r.json();
  },
};
const HOME = "home", KITCHEN = "cook"; // saved next to what each device is talking about, but shared by all of them
const COOKING = 4 * 3600_000;

// ---------- weather ----------
const SKY: [number, string][] = [[0, "clear"], [2, "partly cloudy"], [3, "cloudy"], [48, "foggy"], [57, "drizzly"], [67, "rainy"], [77, "snowy"], [82, "showery"], [86, "snowy"], [99, "stormy"]];
const sky = (code: number) => SKY.find(([most]) => code <= most)?.[1] ?? "unclear";

async function findPlace(said: string): Promise<Place | null> {
  const { results } = await web.get(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&name=${encodeURIComponent(said)}`);
  const p = results?.[0];
  return p ? { name: p.admin1 && p.admin1 !== p.name ? `${p.name}, ${p.admin1}` : p.name, lat: p.latitude, lon: p.longitude } : null;
}
export async function weather(store: Store, where: string, when: string, now: Date): Promise<string> {
  const place = where ? await findPlace(where) : (await store.state(HOME)).place;
  if (!place) return where ? `I can't find a place called ${where}.` : 'I don\'t know your town yet. Tell me once, like "my town is Boston".';
  const date = readDay(when || "today", now);
  if (!date) return "I can do today, tomorrow, or a day this week.";
  const w = await web.get(`https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&current=temperature_2m,apparent_temperature,weather_code` +
    "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&temperature_unit=fahrenheit&timezone=auto&forecast_days=8");
  const i = w.daily.time.indexOf(date), town = place.name.split(",")[0], n = Math.round;
  if (i < 0) return "I can only see about a week ahead.";
  const wet = w.daily.precipitation_probability_max[i] ?? 0, code = w.daily.weather_code[i], snow = (code >= 71 && code <= 77) || code === 85 || code === 86;
  const rest = `high ${n(w.daily.temperature_2m_max[i])}, low ${n(w.daily.temperature_2m_min[i])}, ${wet}% chance of ${snow ? "snow" : "rain"}.`;
  if (when && when !== "today") return `${day(date)} in ${town}: ${sky(code)}, ${rest}`;
  const t = n(w.current.temperature_2m), feels = n(w.current.apparent_temperature);
  return `It's ${t} and ${sky(w.current.weather_code)} in ${town}${Math.abs(t - feels) > 4 ? `, but it feels like ${feels}` : ""}. Today: ${rest}`;
}

// ---------- facts ----------
export async function lookUp(topic: string): Promise<string> {
  const r = await web.get("https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&generator=search&gsrlimit=2&prop=extracts&exintro=1&explaintext=1&exlimit=2&gsrsearch=" + encodeURIComponent(topic.slice(0, 200)));
  const pages = (r.query?.pages ?? []).sort((a: { index: number }, b: { index: number }) => a.index - b.index);
  return pages.map((p: { title: string; extract?: string }) => `${p.title}: ${(p.extract ?? "").slice(0, 900)}`).join("\n\n") || "Wikipedia has nothing on that.";
}

// ---------- recipes ----------
const MEALS = "https://www.themealdb.com/api/json/v1/1/"; // "1" is the public test key: fine for private use, not for an app store
const sentences = (s: string) => s.match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+(?:[.!?]+(?=\S)[^.!?]*)*$/g)?.map((x) => x.trim()).filter(Boolean) ?? [s];
export function steps(text: string): string[] {
  const lines = text.split(/\s*\n+\s*/).map((l) => l.replace(/^(?:step \d{1,2}[.):]?|\d{1,2}[.):])\s+/i, "").trim()).filter((l) => l && !/^(?:step )?\d{1,2}[.):]?$/i.test(l));
  const out: string[] = [];
  for (const l of lines) {
    let part = "";
    for (const s of l.length > 260 ? sentences(l) : [l]) {
      if (part && (part + s).length > 260) { out.push(part); part = ""; }
      part += (part ? " " : "") + s;
    }
    if (part) out.push(part);
  }
  return out;
}
// deno-lint-ignore no-explicit-any
function toCook(m: any): Cooking {
  const ingredients = [];
  for (let i = 1; i <= 20; i++) {
    const what = m["strIngredient" + i]?.trim(), much = m["strMeasure" + i]?.trim();
    if (what) ingredients.push(much ? `${much} ${what}` : what);
  }
  return { title: m.strMeal, ingredients, steps: steps(m.strInstructions ?? ""), at: 0 };
}
async function chooseRecipe(store: Store, c: Cooking, now: Date): Promise<string> {
  await store.saveState(KITCHEN, { at: now.getTime(), cook: c });
  return `I found ${c.title}: ${c.ingredients.length} ingredients, ${c.steps.length} steps. Do you want the ingredients, or shall we start cooking?`;
}
export async function findRecipe(store: Store, dish: string, now: Date): Promise<string | null> {
  const words = dish.replace(/^(a|an|some|the) /i, "").trim();
  const { meals } = await web.get(`${MEALS}search.php?s=${encodeURIComponent(words)}`);
  return Array.isArray(meals) && meals.length ? await chooseRecipe(store, toCook(meals[0]), now) : null;
}
async function cookWith(food: string): Promise<string> {
  const { meals } = await web.get(`${MEALS}filter.php?i=${encodeURIComponent(food.trim().replace(/\s+/g, "_"))}`);
  if (!Array.isArray(meals) || !meals.length) return `I have no recipes with ${food}. Try one main ingredient, like chicken.`;
  const from = Math.floor(Math.random() * Math.max(1, meals.length - 2)), some = meals.slice(from, from + 3).map((m: { strMeal: string }) => m.strMeal);
  return `You could make ${some.length > 1 ? some.slice(0, -1).join(", ") + " or " + some.at(-1) : some[0]}. Say "recipe for" and the one you want.`;
}

// ---------- the shopping list: one job on the hub, one thing per line ----------
const LIST = "Shopping list";
const openList = async (store: Store) => (await store.jobs()).find((j) => j.kind === "task" && j.title === LIST && j.assigned_to === "Zara");
async function shop(store: Store, things: string[], said: string): Promise<string> {
  const list = await openList(store), had = (list?.details ?? "").split("\n").filter(Boolean);
  const more = things.map((t) => t.trim()).filter((t) => t && !had.some((h) => h.toLowerCase() === t.toLowerCase()));
  if (!more.length) return "That's already on your shopping list.";
  const details = [...had, ...more].join("\n");
  if (!list) await store.addTask({ title: LIST, details, assigned_to: "Zara", created_by: "Zara" });
  else if (!(await store.changeJob(list, { details }, list.updated_at, ""))) return "Your list changed a moment ago. Say that again.";
  return `Added ${said} to your shopping list.`;
}

// ---------- understanding ----------
const WHEN = "(today|tonight|tomorrow|(?:on |this )?(?:mon|tues|wednes|thurs|fri|satur|sun)day)";
// "early": before the hub. The rest are short words like "next", which mean the hub first.
export async function worldCommand(store: Store, said: string, now: Date, early: boolean): Promise<string | null> {
  const text = said.trim().replace(/[\s.!?]+$/, "");
  try { return early ? await clear(store, text, now) : await short(store, text, now); } catch (e) {
    console.error("Outside source failed:", (e as Error).message);
    return "I can't reach that right now. Try again in a minute.";
  }
}
async function clear(store: Store, text: string, now: Date): Promise<string | null> {
  let m;
  if ((m = text.match(/^(?:my (?:home ?)?town is|my city is|i live in|set my town to) (.{2,60})$/i))) {
    const place = await findPlace(m[1]);
    if (!place) return `I can't find a place called ${m[1]}.`;
    await store.saveState(HOME, { place });
    return `Got it, ${place.name}. Now you can ask me about the weather.`;
  }
  const ask = new RegExp(`^(?:(?:what(?:'s|s| is| will)|how(?:'s|s| is)|give me|check|tell me) )?(?:the |my )?(?:weather|forecast)(?: (?:be )?(?:like|looking|going to be))?(?: (?:for )?${WHEN})?(?: (?:in|for|at) (?!today|tonight|tomorrow)(.{2,60}?))?(?: ${WHEN})?$`, "i");
  if ((m = text.match(ask)) || (m = text.match(new RegExp(`^(?:will it|is it going to|is it gonna) (?:rain|snow|be (?:hot|cold|warm|nice|sunny))(?: ${WHEN})?(?: in (.{2,60}?))?(?: ${WHEN})?$`, "i"))) ||
    (m = text.match(new RegExp(`^(?:do|will|should) i (?:need|wear|bring|take) (?:a |an |my )?(?:coat|jacket|umbrella|hoodie)(?: ${WHEN})?()$`, "i"))))
    return await weather(store, m[2] ?? "", (m[1] ?? m[3] ?? "").toLowerCase().replace(/^(on|this) /, "").replace("tonight", "today"), now);

  if ((m = text.match(/^(?:add|put) (.{2,200}?) (?:to|on|in) (?:my |the )?(?:shopping|grocery|groceries) list$/i)) && !/^(?:(?:the|those|these|all the) )?(?:ingredients|them|that|it|those)$/i.test(m[1])) return await shop(store, m[1].split(/,? and |, /i), m[1]);
  if (/^(?:what(?:'s|s| is)|read(?: me)?)(?: on)? (?:my |the )?(?:shopping|grocery) list$/i.test(text)) {
    const things = (await openList(store))?.details.split("\n").filter(Boolean);
    return things?.length ? `On your shopping list: ${things.join(", ")}.` : "Your shopping list is empty.";
  }

  if ((m = text.match(/^(?:(?:find|get|give|show|read|look up)(?: me)? |i want |what's )?(?:a |the |any )?recipes? (?:for|of) (.{2,60})$/i))) return await findRecipe(store, m[1], now) ?? `I don't have a recipe for ${m[1]}. Try a simpler name, like "chicken curry".`;
  if ((m = text.match(/^how (?:do i|do you|to|can i) (?:make|cook|bake) (.{2,60})$/i))) return await findRecipe(store, m[1], now); // not a dish? The AI answers
  if ((m = text.match(/^what (?:can|could|should) i (?:make|cook|bake)(?: for dinner)? with (.{2,40})$/i))) return await cookWith(m[1].replace(/^(some|my|the) /i, ""));
  if (/^(?:(?:give me |find me |pick )?a random recipe|surprise me with (?:a recipe|dinner)|what should i (?:cook|make|have)(?: for (?:dinner|lunch))?)$/i.test(text)) return await chooseRecipe(store, toCook((await web.get(MEALS + "random.php")).meals[0]), now);

  const cook = await cooking(store, now);
  if (!cook) return null;
  if (/^(?:(?:what are|what's in|read|tell me|give me|i want)(?: me)? )?(?:the )?ingredients(?: again)?$/i.test(text)) return `For ${cook.title}: ${cook.ingredients.join(", ")}. Shall we start cooking?`;
  if (/^(?:add|put) (?:(?:the|those|these|all the) )?(?:ingredients|them|those)(?: (?:to|on) (?:my |the )?(?:shopping |grocery )?list)?$/i.test(text)) return await shop(store, cook.ingredients, `the ingredients for ${cook.title}`);
  if (/^(?:let's |we can |shall we )?start(?: cooking| the recipe)$|^let's cook$/i.test(text)) return await toStep(store, cook, 1, now);
  if (/^(?:(?:what's |read |go to )?(?:the )?next step)$/i.test(text)) return await toStep(store, cook, cook.at + 1, now);
  if (/^(?:(?:what was |repeat |read )?(?:the |that )?(?:last |this )?step(?: again)?)$/i.test(text)) return await toStep(store, cook, cook.at || 1, now);
  if (/^(?:the )?previous step$/i.test(text)) return await toStep(store, cook, cook.at - 1, now);
  if ((m = text.match(/^(?:read |go to )?step (\d{1,2})$/i))) return await toStep(store, cook, +m[1], now);
  if (/^(?:stop|i'?m done|done) cooking$/i.test(text)) { await store.saveState(KITCHEN, {}); return "Enjoy it."; }
  return null;
}
async function short(store: Store, text: string, now: Date): Promise<string | null> {
  if (!/^(next|next one|okay next|start|yes|yeah|yep|sure|ready|repeat|repeat that|say that again|go back|back)$/i.test(text)) return null;
  const cook = await cooking(store, now);
  if (!cook) return null;
  if (/^(yes|yeah|yep|sure|ready|start)$/i.test(text)) return cook.at ? null : await toStep(store, cook, 1, now);
  return await toStep(store, cook, /next/i.test(text) ? cook.at + 1 : /back/i.test(text) ? cook.at - 1 : cook.at || 1, now);
}
async function cooking(store: Store, now: Date): Promise<Cooking | null> {
  const s = await store.state(KITCHEN);
  return s.cook && now.getTime() - (s.at ?? 0) < COOKING ? s.cook : null;
}
async function toStep(store: Store, c: Cooking, n: number, now: Date): Promise<string> {
  if (n > c.steps.length) { await store.saveState(KITCHEN, {}); return `That was the last step. Enjoy your ${c.title}.`; }
  const at = Math.max(1, n);
  await store.saveState(KITCHEN, { at: now.getTime(), cook: { ...c, at } });
  return `Step ${at} of ${c.steps.length}. ${c.steps[at - 1]}${at === 1 ? ' Say "next step" when you\'re ready.' : ""}`;
}

// The same, for when Zara words it differently.
const text = (properties: Record<string, string>) => ({
  type: "object", properties: Object.fromEntries(Object.entries(properties).map(([k, description]) => [k, { type: "string", description }])), required: Object.keys(properties), additionalProperties: false,
});
export const WORLD_TOOLS: Tool[] = [
  { name: "weather", description: "Weather now, or for a day up to a week ahead.", schema: text({ place: "A town, or home for where Zara lives", day: "today, tomorrow, or a weekday" }), run: (s, a) => weather(s, /^home$/i.test(a.place) ? "" : a.place, a.day.toLowerCase(), new Date()) },
  { name: "look_up", description: "Read about a person, place, thing or event on Wikipedia. Use it for facts you aren't sure of.", schema: text({ topic: "Only the topic, nothing about Zara" }), run: (_s, a) => lookUp(a.topic) },
  { name: "find_recipe", description: "Find a recipe for a dish, to read out step by step.", schema: text({ dish: "The dish, one to three words" }), run: async (s, a) => await findRecipe(s, a.dish, new Date()) ?? "No recipe with that name." },
];
