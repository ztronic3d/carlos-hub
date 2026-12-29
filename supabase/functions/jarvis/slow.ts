// Slows speech down without making it deeper: overlapping 40 ms pieces are laid down further apart, each one
// nudged to the spot where it lines up best with the one before (WSOLA). Takes and gives 16-bit mono WAV.
const FRAME = 960, HOP = FRAME / 2, SEEK = 240;

export function slower(wav: Uint8Array, speed: number): Uint8Array {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  let at = 12, rate = 24000, start = 0, length = 0;
  while (at + 8 <= wav.length) {
    const id = String.fromCharCode(...wav.subarray(at, at + 4)), size = view.getUint32(at + 4, true);
    if (id === "fmt ") {
      rate = view.getUint32(at + 12, true);
      if (view.getUint16(at + 10, true) !== 1 || view.getUint16(at + 22, true) !== 16) return wav; // not the shape expected: leave it alone
    }
    if (id === "data") { start = at + 8; length = Math.min(size, wav.length - start); break; }
    at += 8 + size + (size & 1);
  }
  const input = new Int16Array(length >> 1);
  for (let i = 0; i < input.length; i++) input[i] = view.getInt16(start + i * 2, true);
  if (!input.length || speed === 1 || input.length < FRAME * 2) return wav;

  const out = new Float32Array(Math.ceil(input.length / speed) + FRAME), window = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME);
  let last = 0, end = 0;
  for (let k = 0;; k++) {
    const ideal = Math.round(k * HOP * speed);
    if (ideal + FRAME + SEEK >= input.length) break;
    let from = ideal;
    if (k) {
      const natural = last + HOP; // what would have come next
      let best = -Infinity;
      for (let d = Math.max(-SEEK, -ideal); d <= SEEK; d += 2) {
        let same = 0, power = 1;
        for (let i = 0; i < HOP; i += 4) { const x = input[ideal + d + i]; same += x * input[natural + i]; power += x * x; }
        const score = same / Math.sqrt(power);
        if (score > best) { best = score; from = ideal + d; }
      }
    }
    for (let i = 0; i < FRAME; i++) out[k * HOP + i] += input[from + i] * (k === 0 && i < HOP ? 1 : window[i]);
    last = from;
    end = k * HOP + FRAME;
  }

  const made = new Uint8Array(44 + end * 2), head = new DataView(made.buffer);
  const word = (p: number, s: string) => { for (let i = 0; i < 4; i++) made[p + i] = s.charCodeAt(i); };
  word(0, "RIFF"); head.setUint32(4, 36 + end * 2, true); word(8, "WAVE"); word(12, "fmt ");
  head.setUint32(16, 16, true); head.setUint16(20, 1, true); head.setUint16(22, 1, true);
  head.setUint32(24, rate, true); head.setUint32(28, rate * 2, true); head.setUint16(32, 2, true); head.setUint16(34, 16, true);
  word(36, "data"); head.setUint32(40, end * 2, true);
  for (let i = 0; i < end; i++) head.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round(out[i]))), true);
  return made;
}
