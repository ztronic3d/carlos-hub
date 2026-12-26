import { createClient } from "npm:@supabase/supabase-js@2";
import { type Deps, handle } from "./app.ts";
import { cloudflare, supabaseStore, telegram, twilio } from "./services.ts";

const env = (name: string) => Deno.env.get(name) || null;
const secret = env("SUPABASE_SECRET_KEYS") ? JSON.parse(env("SUPABASE_SECRET_KEYS")!).default : env("SUPABASE_SERVICE_ROLE_KEY");
const db = createClient(env("SUPABASE_URL")!, secret, { auth: { persistSession: false } });
const ai = env("CLOUDFLARE_ACCOUNT_ID") && env("CLOUDFLARE_AI_TOKEN") ? cloudflare(env("CLOUDFLARE_ACCOUNT_ID")!, env("CLOUDFLARE_AI_TOKEN")!) : null;
const chatId = env("TELEGRAM_CHAT_ID");
const deps: Deps = {
  ...supabaseStore(db),
  chat: ai?.chat ?? null,
  hear: ai?.hear ?? null,
  text: env("TELEGRAM_BOT_TOKEN") && chatId ? telegram(env("TELEGRAM_BOT_TOKEN")!, chatId) : null,
  chatId,
  phone: env("TWILIO_ACCOUNT_SID") && env("TWILIO_AUTH_TOKEN") && env("TWILIO_NUMBER") && env("ZARA_PHONE")
    ? twilio(env("TWILIO_ACCOUNT_SID")!, env("TWILIO_AUTH_TOKEN")!, env("TWILIO_NUMBER")!, env("ZARA_PHONE")!, env("SUPABASE_URL")! + "/functions/v1/jarvis/call")
    : null,
};

Deno.serve(async (req) => {
  try { return await handle(req, deps); } catch (e) {
    console.error((e as Error).message);
    return Response.json({ error: "Jarvis hit a problem", answer: "Something went wrong on my side. Try again in a minute." }, { status: 500 });
  }
});
