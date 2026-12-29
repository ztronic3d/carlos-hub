// The Echo's voice. Zara picks by ear: "change your voice" moves to the next one, and every one costs the same.
import type { Store } from "./brain.ts";

const VOICES = [["orion", "an American man"], ["arcas", "another American man"], ["angus", "an Irish man"], ["helios", "a British man"], ["athena", "a British woman"], ["asteria", "an American woman"]];
export const echoVoice = async (store: Store) => (await store.setting("voice")) ?? VOICES[0][0];

export async function voiceCommand(store: Store, said: string): Promise<string | null> {
  const text = said.trim().replace(/[\s.!?]+$/, "").replace(/^(?:please |can you |could you )/i, "");
  const named = text.match(/^(?:use|switch to|change to|change your voice to) (?:the )?(\w+)(?: voice)?$/i)?.[1].toLowerCase();
  let i = VOICES.findIndex(([v]) => v === named);
  if (i < 0) {
    if (!/^(?:(?:change|switch) (?:your |the )?voice|(?:try |use )?(?:another|a different|the next|next) voice)$/i.test(text)) return null;
    const now = await echoVoice(store);
    i = (VOICES.findIndex(([v]) => v === now) + 1) % VOICES.length;
  }
  await store.saveSetting("voice", VOICES[i][0]);
  return `This is voice ${i + 1}, ${VOICES[i][1]}. The quick brown fox jumps over the lazy dog at seven thirty.`;
}
