// A stand-in for the hub. node test/hub.js <port> <plan>, for example: node test/hub.js 9001 200,500
// Each request gets the next answer in the plan; the last one repeats.
const fs = require("fs"), [port, plan, file] = process.argv.slice(2), steps = plan.split(",");
const feed = JSON.parse(fs.readFileSync(file || __dirname + "/../sample.json"));
if (feed.lab) feed.lab.reported_at = new Date(Date.now() - (steps[0] === "old" ? 36e5 : 6e4)).toISOString().replace("Z", "000+00:00");
const empty = { needs_you: 0, projects: feed.projects.map(p => ({ name: p.name, needs: 0, working: 0, stuck: 0, queued: 0 })), working: [], next: [], deadlines: [], lab: null };
let n = 0;
require("http").createServer((req, res) => {
  let body = ""; req.on("data", d => body += d).on("end", () => {
    const step = steps[Math.min(n++, steps.length - 1)], code = +step || 200;
    console.log(req.method, req.url, "apikey:" + !!req.headers.apikey, req.headers["content-type"], body, "->", step);
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(code !== 200 ? '{"message":"no"}' : step === "junk" ? "<html>" : JSON.stringify(step === "empty" ? empty : feed));
  });
}).listen(+port, "127.0.0.1");
