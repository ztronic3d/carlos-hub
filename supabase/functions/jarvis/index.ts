import { createClient } from "npm:@supabase/supabase-js@2";
import { type Deps, handle } from "./app.ts";
import { claudeTask, cloudflare, groqFirst, photon, supabaseStore, telegram, textZara, twilio } from "./services.ts";

const env = (name: string) => Deno.env.get(name)?.trim() || null;
const secret = env("SUPABASE_SECRET_KEYS") ? JSON.parse(env("SUPABASE_SECRET_KEYS")!).default : env("SUPABASE_SERVICE_ROLE_KEY");
const db = createClient(env("SUPABASE_URL")!, secret, { auth: { persistSession: false } });
const ai = env("CLOUDFLARE_ACCOUNT_ID") && env("CLOUDFLARE_AI_TOKEN") ? cloudflare(env("CLOUDFLARE_ACCOUNT_ID")!, env("CLOUDFLARE_AI_TOKEN")!) : null;
const tg = env("TELEGRAM_BOT_TOKEN") ? await telegram(db, env("TELEGRAM_BOT_TOKEN")!, env("SUPABASE_URL")! + "/functions/v1/jarvis/telegram") : null;
const messages = env("PHOTON_API_KEY") ? await photon(db, env("PHOTON_API_KEY")!, env("SUPABASE_URL")! + "/functions/v1/jarvis/imessage") : null;
let company: Deps["startWork"] = null;
try { if (env("COMPANY_START_URL") && env("COMPANY_START_KEY")) company = claudeTask(env("COMPANY_START_URL")!, env("COMPANY_START_KEY")!); } catch (e) { console.error((e as Error).message); } // a wrong address must not stop Jarvis
const deps: Deps = {
  ...supabaseStore(db),
  chat: ai && env("GROQ_API_KEY") ? groqFirst(env("GROQ_API_KEY")!, ai.chat) : ai?.chat ?? null,
  hear: ai?.hear ?? null,
  speak: ai?.speak ?? null,
  sight: ai?.sight ?? null,
  text: textZara(messages, tg?.text ?? null),
  bot: tg?.bot ?? null,
  messages,
  // deno-lint-ignore no-explicit-any
  later: (work) => (globalThis as any).EdgeRuntime.waitUntil(work),
  phone: env("TWILIO_ACCOUNT_SID") && env("TWILIO_AUTH_TOKEN") && env("TWILIO_NUMBER") && env("ZARA_PHONE")
    ? twilio(env("TWILIO_ACCOUNT_SID")!, env("TWILIO_AUTH_TOKEN")!, env("TWILIO_NUMBER")!, env("ZARA_PHONE")!, env("SUPABASE_URL")! + "/functions/v1/jarvis/call")
    : null,
  startWork: company,
};

Deno.serve(async (req) => {
  try { return await handle(req, deps); } catch (e) {
    console.error((e as Error).message);
    return Response.json({ error: "Jarvis hit a problem", answer: "Something went wrong on my side. Try again in a minute." }, { status: 500 });
  }
});
