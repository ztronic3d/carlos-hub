// Runs the packed app in a Roku simulator (brs-node) and saves pictures of the screen.
//   node test/run.js <app folder> <picture.png> [seconds]
// Needs: npm install brs-node@2.7.3 (nothing here goes to the TV)
process.env.TZ = "America/New_York";
const brs = require("brs-node");
const { createCanvas } = require("module").createRequire(require.resolve("brs-node"))("canvas");
const fs = require("fs");
const [root, picture, seconds = "4"] = process.argv.slice(2);
let frame, frames = 0, bad = false;
brs.subscribeHost("test", (event, data) => {
  if (event === "frame") { frame = data; frames++; }
  if (event === "stderr" || event === "error" || event === "warning" || (event === "message" && /^(error|warning|print),/.test(String(data)))) {
    console.log(event, String(data).trim()); if (/error/.test(event + data)) bad = true;
  }
});
(async () => {
  const device = { displayMode: "1080p", deviceModel: "8000X", timeZone: "America/New_York", locale: "en_US", clockFormat: "12h", autoPlayEnabled: false, maxFps: 10, assets: new Uint8Array(fs.readFileSync(require("path").join(require.resolve("brs-node"), "../../assets/common.zip"))).buffer };
  const payload = await brs.createPayloadFromFiles([], device, undefined, root);
  payload.extensions = [brs.SupportedExtension.SceneGraph];
  payload.device.extensions = new Map([[brs.SupportedExtension.SceneGraph, "brs-sg.node.js"]]);
  brs.executeApp(payload).then(r => console.log("exit:", r.exitReason));
  setTimeout(() => {
    if (!frame) { console.log("no picture was drawn"); process.exit(1); }
    const canvas = createCanvas(frame.width, frame.height);
    canvas.getContext("2d").putImageData(frame, 0, 0);
    fs.writeFileSync(picture, canvas.toBuffer("image/png"));
    console.log(`${frame.width}x${frame.height}, ${frames} frames`);
    process.exit(bad ? 1 : 0);
  }, seconds * 1000);
})();
