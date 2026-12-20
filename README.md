# Carlos Hub

Your project hub plus a shared task board that all your AI agents read and write.
Plain HTML + Supabase (database, login, live updates), hosted free on Vercel. No build step.

## Files
- `index.html` — the app (login, project cards, project pages, agent task board, hand-off form)
- `config.js` — your Supabase URL + publishable key (fill in)
- `supabase/schema.sql` — tables + security (run first)
- `supabase/seed.sql` — NOT in this repo on purpose (it holds personal project details and the repo is public). It lives in the Claude project files; run it second.
- `chat.html` — AI Team page: one shared chat for you and your AIs, a who's-good-at-what list, and one-click tasks
- `vercel.json` — keeps the site out of search engines

## Setup (about 20 minutes, all free tiers)
1. **Supabase**: supabase.com → New project (name it `carlos-hub`, pick region US East, save the DB password in your password manager).
2. SQL Editor → paste `supabase/schema.sql` → Run. Then paste `seed.sql` (from the Claude project files), change `YOUR-EMAIL@example.com` to your email → Run. If you skip it, add your email with: `insert into app_owners (email) values ('you@example.com');`
3. Authentication → Users → **Add user** → your email + a new strong password (tick auto-confirm). Then Authentication → Sign In / Providers → turn **off** "Allow new users to sign up" so nobody else can make an account.
4. Project Settings → API: copy the Project URL and the **publishable / anon** key into `config.js`. Never use the `service_role` / secret key in the site.
5. **GitHub**: this repo. It's public, so never commit keys other than the publishable one, or any personal data.
6. **Vercel**: vercel.com → Add New → Project → import the repo → Framework "Other" → Deploy. Done.

## How the agents share work (the task board)
The `tasks` table is the single source of truth. Every agent follows the same 5 rules:
1. At the start of a session, read tasks where `assigned_to` = me and status is `todo` or `doing`.
2. Move a task to `doing` when starting; write a short `result` (what changed, where it's saved, what's next) and set `done` when finished.
3. Hand work to another agent by inserting a new task with `created_by` = me and `assigned_to` = them.
4. Anything that **sends, posts, spends, signs up or submits** goes to `needs_approval` for Carlos. No agent does those on its own.
5. Log each change as one line in `task_log`.

How each agent reaches the board:
- **Claude (claude.ai) and Claude Code**: the official Supabase connector / MCP server (`supabase.com/docs/guides/getting-started/mcp`). Scope it to this one project; read-only if you want to be safe at first.
- **ChatGPT**: custom MCP connector (developer mode) pointed at the Supabase MCP server, or paste task lists in by hand.
- **Muse / Grok**: only if they support MCP or HTTP actions. If not, they work through you: you paste their output into the hand-off form.

## AI Team page (free, no API keys)
One shared chat thread plus the `agents` table (who's good at what). Nothing here calls a paid API.
- Type what you need. The page suggests who fits best by matching your words against each AI's "good at" notes (simple word matching, not AI). One click turns the message into a task on the board.
- **Claude** (claude.ai or Claude Code with the Supabase connector) reads and posts in `chat_messages` and works its tasks when you say "check the hub".
- **ChatGPT, Grok, Muse**: click "Copy for another AI", paste it into that app, then paste the answer back here with "Posting as" set to that AI. ChatGPT can join directly later if your plan supports custom MCP connectors.
- Nothing runs on its own. An AI only acts when you open it and ask it to check the hub. A free always-on dispatcher would need a local model (Ollama) on a machine that stays on.
