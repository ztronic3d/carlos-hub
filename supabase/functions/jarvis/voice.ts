// The Echo's voice. Zara picks by ear: "change your voice" moves to the next one, and every one costs the same.
import type { Store } from "./brain.ts";

const VOICES = [["orion", "an American man"], ["arcas", "another American man"], ["angus", "an Irish man"], ["helios", "a British man"], ["athena", "a British woman"], ["asteria", "an American woman"]];
export const echoVoice = async (store: Store) => (await store.setting("voice")) ?? VOICES[0][0];

// How fast the Echo talks: 1 is the voice's own speed, which Zara found too fast.
const SPEED = 0.85, SLOWEST = 0.7, FASTEST = 1.15;
export const echoSpeed = async (store: Store) => +((await store.setting("voice_speed")) ?? SPEED) || SPEED;

// The laptop has its own voices (jarvis.py): the same phrases there change those
export function laptopVoice(said: string): string | null {
  const text = said.trim().replace(/[\s.!?]+$/, "").replace(/^(?:please |can you |could you )/i, "");
  const named = text.match(/^(?:use|switch to|change to|change your voice to) (?:the )?(george|lewis|adam|michael|emma|isabella|bella|sarah)(?:'s)?(?: voice)?$/i)?.[1];
  if (named) return named.toLowerCase();
  return OTHER.test(text) ? "next" : null;
}

// Said all sorts of ways, and often misheard ("in the voice"), so any short ask about changing a voice counts
const OTHER = /^(?!.*\b(?:memo|record|voice ?over|note|message|call)\b)(?=(?:\S+ ?){1,9}$)(?:.*\b(?:change|switch|different|another|new|next)\b.*\bvoice\b.*|(?:in|and|change in) the voice|.*\b(?:don'?t|do not) like (?:your|that|this|the) voice\b.*)$/i;

export async function voiceCommand(store: Store, said: string): Promise<string | null> {
  const text = said.trim().replace(/[\s.!?]+$/, "").replace(/^(?:please |can you |could you )/i, "");
  const pace = text.match(/^(?:(?:talk|speak) (?:a (?:bit|little) )?(?:(slower|more slowly)|(faster|quicker)|(normally|at (?:a )?normal speed))|(slow down|you(?:'re| are) (?:talking )?too fast)|(speed up|you(?:'re| are) (?:talking )?too slow))$/i);
  if (pace) {
    const [, slow, fast, normal, down, up] = pace, now = await echoSpeed(store);
    const next = normal ? SPEED : Math.round(Math.min(FASTEST, Math.max(SLOWEST, now + (slow || down ? -0.08 : fast || up ? 0.08 : 0))) * 100) / 100;
    await store.saveSetting("voice_speed", String(next));
    return "Okay. This is how fast I'll talk now.";
  }
  const named = text.match(/^(?:use|switch to|change to|change your voice to) (?:the )?(\w+)(?: voice)?$/i)?.[1].toLowerCase();
  let i = VOICES.findIndex(([v]) => v === named);
  if (i < 0) {
    if (!OTHER.test(text)) return null;
    const now = await echoVoice(store);
    i = (VOICES.findIndex(([v]) => v === now) + 1) % VOICES.length;
  }
  await store.saveSetting("voice", VOICES[i][0]);
  return `This is voice ${i + 1}, ${VOICES[i][1]}. The quick brown fox jumps over the lazy dog at seven thirty.`;
}
