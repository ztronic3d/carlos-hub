// Controlling the Lenovo's desktop in fixed phrases. desktop.py on the laptop does the pressing.
// Anything that could be about the TV has to say "laptop" or "computer".
export type Desk = { do: string; text?: string; app?: string };
const HERE = "(?: (?:on|of) (?:my|the|this) (?:laptop|computer|lenovo|pc))";
const THIS = "(?: (?:this|the|that|my))?";
const KEYS: [string, RegExp, string][] = [
  ["refresh", new RegExp(`^(?:refresh|reload)(?: (?:this|the|my))?(?: (?:(?:microsoft )?edge|browser))?(?: (?:page|tab))?${HERE}?$`), "Refreshed."],
  ["minimize_all", new RegExp(`^(?:minimi[sz]e (?:everything|all(?: (?:the |my )?windows)?)|show (?:me )?(?:my |the )?desktop)${HERE}?$`), "Showing your desktop."],
  ["minimize", new RegExp(`^minimi[sz]e(?:${THIS} (?:window|app))?${HERE}?$`), "Minimized."],
  ["maximize", new RegExp(`^(?:maximi[sz]e|full ?screen)(?:${THIS} (?:window|app))?${HERE}?$`), "Maximized."],
  ["close_tab", new RegExp(`^close${THIS} tab${HERE}?$`), "Closed the tab."],
  ["close_window", new RegExp(`^close${THIS} (?:window|app|program)${HERE}?$`), "Closing it."],
  ["new_tab", new RegExp(`^(?:open )?(?:a )?new tab${HERE}?$`), "New tab."],
  ["switch_window", new RegExp(`^(?:switch|change|next)(?: the)? (?:windows?|apps?)${HERE}?$`), "Switched."],
  ["scroll_down", new RegExp(`^scroll down${HERE}$`), "Going down."],
  ["scroll_up", new RegExp(`^scroll up${HERE}$`), "Going up."],
  ["volume_up", new RegExp(`^(?:(?:turn )?(?:the )?volume up|turn up(?: the)?(?: volume)?|louder)${HERE}$`), "Louder."],
  ["volume_down", new RegExp(`^(?:(?:turn )?(?:the )?volume down|turn down(?: the)?(?: volume)?|quieter)${HERE}$`), "Quieter."],
  ["mute", new RegExp(`^(?:un)?mute(?: (?:my|the) (?:laptop|computer|lenovo|pc)|(?: the sound| it)?${HERE})$`), "I pressed mute."],
  ["play_pause", new RegExp(`^(?:pause|play|resume)(?: the| my)? (?:music|song|video)(?:${HERE})?$|^(?:pause|play)${HERE}$`), "Okay."],
  ["next_track", new RegExp(`^(?:next|skip(?: this| the)?) (?:song|track)${HERE}?$`), "Next one."],
  ["previous_track", new RegExp(`^(?:previous|last) (?:song|track)${HERE}?$`), "Going back."],
  ["lock", /^lock (?:my|the|this) (?:laptop|computer|lenovo|pc|screen)$/, "Locking it."],
  ["screenshot", new RegExp(`^(?:take|grab) (?:a )?screen ?shot${HERE}?$`), "Screenshot saved in your Pictures."],
  ["copy", new RegExp(`^copy (?:that|this)${HERE}?$`), "Copied."],
  ["paste", new RegExp(`^paste(?: that| this| it)?${HERE}?$`), "Pasted."],
];

// "Open the helmet file in Cura": the laptop looks for the model and opens it. It never starts a print.
// The hearing writes "Cura" many ways: Kira, "cure up", or Zara just says "my slicer"
const SLICER = "(?:ultimaker )?(?:cur[aeo]|kira|keira|kura|curra|cure ?a|cure up|cura slicer|slicer(?: (?:app|program))?)";
const CURA = new RegExp("^(?:please |can you |could you )?(?:open|load|pull up|bring up|put)(?: up)? (?:my |the )?(.{2,80}?)(?: (?:stl|3mf|obj|model|file)(?: file)?)? (?:in|into|with|on|and|using|to) (?:my |the )?" + SLICER + "(?: (?:so|to|for) .{0,40})?[.!?]*$", "i");
const MODEL = /^(?:please |can you |could you )?(?:open|load|pull up|bring up)(?: up)? (?:my |the )?(.{2,80}?) (?:stl|3mf|3d model|print)(?: file)?[.!?]*$/i;

export function deskCommand(said: string): { desk: Desk; say: string } | null {
  const model = said.match(CURA) ?? said.match(MODEL);
  if (model) return { desk: { do: "cura", text: model[1].trim() }, say: "Opening it in Cura." };
  // "open Notepad and type hello", or "type hello into Notepad": the app first, then the words
  const first = said.match(/^(?:please |can you |could you )?open (?:up )?(?:my |the )?([\w .'-]{2,40}?),? and (?:then )?type[\s:,]+(.{1,500})$/is);
  const after = said.match(/^(?:please )?type[\s:,]+(.{1,500}) into (?:my |the )?([\w .'-]{2,40}?)[.!?]*$/is);
  if (first || after) {
    const [app, text] = first ? [first[1], first[2]] : [after![2], after![1]];
    return { desk: { do: "type", app: app.trim(), text }, say: `Typed it in ${app.trim()}.` };
  }
  const typed = said.match(/^(?:please )?type(?: this| out)?[\s:,]+(.{1,500})$/is); // typed only, never sent: no Enter
  if (typed) return { desk: { do: "type", text: typed[1] }, say: "Typed it." };
  const t = said.toLowerCase().replace(/[.!?,]+/g, " ").replace(/\s+/g, " ").trim().replace(/^(?:please|can you|could you) /, "").replace(/ (?:please|for me)$/, "");
  const found = KEYS.find(([, pattern]) => pattern.test(t));
  return found ? { desk: { do: found[0] }, say: found[2] } : null;
}
