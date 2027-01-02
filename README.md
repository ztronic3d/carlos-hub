# Zara's Hub

Your project hub plus a shared task board that all your AI agents read and write.
Plain HTML + Supabase (database, login, live updates), hosted free on Vercel. No build step.

## Files
- `index.html` — the whole app: Jarvis (the main screen), Today, AI team, Projects, Content, To buy, School, App ideas (talk an app idea through with Jarvis, then open it in Lovable), Calendar and You
- `config.js` — your Supabase URL + publishable key (fill in)
- `supabase/schema.sql` — tables + security (run first)
- `supabase/seed.sql` — NOT in this repo on purpose (it holds personal project details and the repo is public). It lives in the Claude project files; run it second.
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
4. Anything that **sends, posts, spends, signs up or submits** goes to `needs_approval` for Zara. No agent does those on its own.
5. Log each change as one line in `task_log`.

Two more things keep the Jarvis page readable:
- **Department:** start the title with `Marketing:`, `Networking:`, `CFO:`, `Building:`, `Troubleshooting:`, `Quality checks:` or `3D printing:`. Without one, the page shows a best guess or "General".
- **Zara's decision:** Approve sets a task to `done`. Change sets it back to `todo` and adds "Change asked by Zara" to the end of `details`, so read `details` again before redoing the work. A result that starts with "Dropped: Zara said no" is closed: don't redo it. Approve accepts the work only. It is not permission to send, post, spend or submit.
- **Zara's answers:** answering a question (an `items` row) also puts a "Use Zara's answers" task on the board for the AI that asked.
- **Tell Jarvis:** becomes a task for Claude. A title with `Idea:` means develop the idea, don't build it yet.
- **AI team page:** jobs go to an employee by department. `For: Content producer` (or `For: Legal research`) on its own line in the details picks one of the two that share a department. Progress bars show only ticked steps. Put a list in the job's details: `Steps:`, then one line each like `[x] Networking: find 10 places` or `[ ] Marketing: write the first email`. Notes worded like "Networking passed it to Marketing: 10 places found" are drawn as work flying between employees on the AI team page. To recommend an employee, add a `needs_approval` task called `Hire: <role>` with what they would do in the details and why now in the result. It shows only in the corner of the AI team page, or "None right now". `done` means Zara said yes, unless the result starts "Dropped:". A new employee also needs a line in `TEAM` in `index.html`. To pass a job on, change its `For:` line and add a `task_log` note. Parts of a split job say `Part of: #<id>`, and only the last step goes to `needs_approval`. "Start now" opens the team's chat, because a web page can't wake an AI. The run times on the page are the `RUNS` line in `index.html`: change it when the schedule changes.
- **To buy page:** to suggest something, add an `items` row with no project and status `To buy`. `question` is the product name, `asked_by` is the employee suggesting it, and `num` is the order (lowest first, not used by another row without a project). `notes` holds one or two short sentences on why, then `Price: $15 (checked Dec 26)` and `Link: https://...` on their own lines. Use a real page you opened. Zara's buttons set the status to `Bought` or `Skipped`: don't suggest a skipped thing again. Only Zara buys.

## Lab status
`lab/report-lab-status.ps1` runs on the HP every 5 minutes and sends whether its apps are up, plus free memory and disk, to `report_lab()`. The HP only sends, so nothing on it is opened to the internet. Its key is made on the HP and stays there; the database keeps only a hash of it.

How each agent reaches the board:
- **Claude (claude.ai) and Claude Code**: the official Supabase connector / MCP server (`supabase.com/docs/guides/getting-started/mcp`). Scope it to this one project; read-only if you want to be safe at first.
- **ChatGPT**: custom MCP connector (developer mode) pointed at the Supabase MCP server, or paste task lists in by hand.
- **Passing jobs:** `tasks.assigned_to` names the AI that has a job. Muse and ChatGPT (desktop app, Codex settings, its own `chatgpt` key) connect to the `jarvis` function's `/mcp` and use `pass_job`, `my_jobs` and `finish_job`. Claude hands Muse a job by adding a task with `assigned_to = 'Muse'` and `Passed by: Claude` on its own line in `details`, and reads the `result` once it is `done`.
- **Muse / Grok**: only if they support MCP or HTTP actions. If not, they work through you: you paste their output into the hand-off form.

## TV feed
`tv_feed()` gives the Roku app counts, job titles and dates, and nothing else. It is read-only and needs its own key. College, laptop and CFO jobs, and jobs with no project, come without a title. Keys are never stored here: `device_keys` holds only a hash of each.

## AI meter
The AI team page shows Jarvis's free answers used today and the AI calls behind them. The `jarvis` function writes one row per call to `jarvis_usage` (run `supabase/jarvis-usage.sql`): which job, which AI, whether it worked and how long it took. Never words.

## Content page
Zara's TikTok and Instagram numbers: followers over time, views, likes, newest and most watched posts. `supabase/functions/content/` reads them once a day (5:40 AM Eastern, 6:40 in summer) through each app's official, free connection. It can't post or message. History starts on the first day, because neither app hands over old daily numbers here. Until an account is connected, Zara can type its numbers in.

Going live, in order:
1. Back up the database, then run `supabase/content.sql`.
2. Deploy the `content` function with login checking off (`supabase/config.toml`).
3. **TikTok:** at developers.tiktok.com make an app and a Sandbox, add Login Kit and the Display API, the scopes `user.info.basic`, `user.info.profile`, `user.info.stats` and `video.list`, and the redirect address `<Supabase URL>/functions/v1/content/tiktok`. Add Zara's account under Target users. Save the sandbox's two keys as the function secrets `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET`, then press Connect TikTok on the page.
4. **Instagram:** it has to be a creator or business account (a free switch in the app). At developers.facebook.com make a Business app with Instagram, press Generate token next to the account, and save it as the secret `INSTAGRAM_TOKEN`. It renews itself. If it ever stops, make a new one and save it in the same place.

Account keys are kept in the database's vault, never in a table. Test: `deno test -A supabase/functions/content`.

## School page
What's due, plus Zara's classes and grades. `supabase/functions/school/` reads the private calendar link Schoology gives a student, every three hours. No password is stored, and it can't hand in, message or change anything. Schoology's calendar doesn't say what was handed in, so Zara ticks work off. Classes and grades are typed in: PowerSchool's own connection has to be installed by the school. Grades are hidden until Zara presses Show grades, because the hub is also on the TV. The TV feed and Jarvis don't read any of it.

This repo is public: never put a real class, grade, school name or calendar link in it.

Going live, in order:
1. Back up the database, then run `supabase/school.sql` (after `content.sql`).
2. Deploy the `school` function with login checking off (`supabase/config.toml`).
3. Merge, then paste the calendar link on the page. It is kept in the database's vault.

Test: `deno test -A supabase/functions/school`.

## Jarvis
One assistant that Zara's devices all talk to. Code: `supabase/functions/jarvis/` (the brain) and `jarvis-laptop/` ("Hey Jarvis" on Windows).
- **Low Claude use:** common requests use no AI. Other questions go to Groq's free plan (`gpt-oss-120b`), and to Cloudflare's free AI (`gpt-oss-20b`) when Groq fails, is out of free answers, or has no key (`GROQ_API_KEY`). At most 130 answers a day, or 80 without Groq. Groq gets the question, the last few answers and the open jobs on the hub, but never the facts Zara asked Jarvis to remember: a question that needs one is answered by Cloudflare, and so is the rest of that conversation. Claude gets a job only when Zara names Claude or the team, and it waits for the team's next run.
- **On the laptop:** a window (`jarvis-laptop/screen/`) that Microsoft Edge shows and only that laptop can open. "Hey Jarvis" and the voice (Kokoro, free, voice "George") run on the laptop. Closing the window stops the microphone. Problems go to `jarvis-log.txt`, never what was said.
- **Apps on the laptop:** "open <app>" opens anything in the laptop's Start menu (`jarvis-laptop/apps.py`), and asks when it isn't sure which one was meant. It only opens apps: Jarvis can't click, type or close anything in them.
- **Hub pages on the TV:** "show my projects", "switch to the content tab", "next page", "scroll down" and "go to the top" move the page of the hub that is open in Edge on the Xbox. Jarvis saves the page and sends a nudge over Supabase Realtime; the hub then asks `/hub` which page, with Zara's login.
- **Only one answers:** when "Hey Jarvis" wakes the Echo and a laptop together, both listen and the one that heard the voice most clearly answers (`supabase/functions/jarvis/who.ts`). "Open <app>" always goes to the laptop, if it heard. When both woke, the first one waits up to 2.5 seconds for the other. If the wrong one keeps answering, set `wake_tilt` in `jarvis_settings`: decibels added to the Echo.
- **Screen questions:** hold Ctrl+Alt+J on the laptop, ask ("what is this?"), and let go. One picture of the screen is taken only then, sent to the free AI, and not saved. The same key also stops Jarvis talking.
- **Drafts:** "email my crew that rehearsal moved" or "put rehearsal on my calendar Friday at 5" opens a draft on the laptop. You press Send or Save.
- **Which screen:** pages you ask for go to the TV. Add "on my laptop" for the laptop.
- **3D models:** say "open the helmet file in Cura" to the laptop. It searches your folders for STL, 3MF and OBJ files, asks if more than one fits, and never starts a print.
- **Loose wording:** hub pages open however you ask ("switch to my app ideas", "take me to my projects"). Anything vaguer goes to the free AI, which may only run screen, TV, room and laptop commands. Teach it your words with "when I say movie time, open Netflix on the TV", correct it with "no, I meant my calendar", and ask "what have you learned".
- **Conversation:** the Echo and the laptop keep listening after an answer (up to 6 in a row). "That's all" ends it, "stop chatting" turns it off.
- **Speaking up:** the Echo says when a job needs you, gets stuck or is done, and when Jarvis has been updated (`announce` in `jarvis_settings`). Quiet after "goodnight", in desk mode, or after "stop announcing".
- **Upgrades:** say "let's talk about upgrades". What you agree on is saved on the hub as "Jarvis upgrade: ..." and nothing is built without your yes.
- **Room:** "pause the TV", "turn it up", "open Netflix on the TV", "turn off the lamp", "show yourself" (turns on the Xbox and switches the TV to it; Zara opens Edge, which comes back on the hub), "let's play GTA" (wakes the Xbox and starts an installed game), "what games do I have". No AI decides anything: the brain recognises fixed phrases and the laptop (`jarvis-laptop/room.py`) tells Home Assistant over Tailscale. Only the TV, switches and lights, by their names in Home Assistant. Connect it with `setup.ps1 -Room "https://<Home Assistant address>"`. The address and token stay in `home-key.txt` on that laptop.
- **Wake up:** said to a laptop or the Echo, "wake up" turns on the TV and Xbox and moves the hub to Today (a laptop also opens it). The first time each day (from 4 AM) Jarvis says what is due and waiting. A sleeping or shut laptop can't hear it.
- **Goodnight (`news.ts`):** "goodnight" turns the bed lights and TV off and the fan on. A scene is a list in the brain, so a new one needs no update on the devices.
- **Speaking first (`news.ts`):** the Echo says when a job starts waiting for Zara's OK or gets stuck, until "goodnight" (or 1 AM) and again from 8 AM. Home Assistant asks `/news` every minute. "Stop speaking up" and "start speaking up" switch it.
- **Echo (`jarvis-home/`):** a small Home Assistant add-in that gives an Assist pipeline Jarvis's hearing, brain and voice. All three run online on the free AI, so the HP does no heavy work. It reads 5,000 letters a day in full, then only the first sentence of each answer, because the free day is shared with hearing and answering. To install, copy `custom_components/jarvis` plus `jarvis-laptop/room.py` into Home Assistant's `custom_components/jarvis`, restart it, add "Zara's Jarvis" under Devices & services, and store the fingerprint it shows in `device_keys` as `echo`.
- **The hub by voice (`hub.ts`, no AI):** "what's next", "go through my hub", "read the calendar", "approve it", "change it", "mark the email done", "move the email to Friday", "how's speaking", "what's coming up", "undo". Jarvis remembers what it was talking about for 5 minutes, per device (`talk_...` in `jarvis_settings`).
- **Muse and the Content page:** Muse's connector can read the plan and numbers (`content_page`), add, change and remove plan items with where each gets posted (`plan_content`, `change_content`, `remove_content`) and save a number Zara tells it for the graph (`log_numbers`), and pick what the graph shows (`set_graph`). Muse does the recommending. Nothing posts to TikTok or Instagram.
- **Employees:** "tell the developer to..." adds a hub task with `For: <employee>`, the same line the hub's AI team page reads. "What's the CFO working on" reads it back. Nothing wakes them: Zara opens their chat or the runs are on.
- **Prompt help:** "help me prompt..." asks two questions, writes the prompt with the free AI, and saves it only after a yes.
- **Everyday things (`world.ts`, free sites, no keys):** say "my town is ..." once, then "what's the weather tomorrow". "Recipe for pancakes", "ingredients", "start cooking", "next step". "Add milk to my shopping list" (one job on the hub). Facts come from Wikipedia through the free AI. Weather: Open-Meteo. Recipes: TheMealDB's test key, for private use only.
- **Team paused:** while `jarvis_settings` has `team_runs` = `off`, Jarvis says the runs are off instead of promising one. When the runs start again: `delete from jarvis_settings where name = 'team_runs';`
- **Limits:** Jarvis can't send, post, buy or delete. Only Zara's own words can approve a job, never an AI.
- **Texts (iPhone Messages through Photon, free):** text Jarvis's number like anyone else. News comes there too. Telegram is the backup when Photon fails. Only the one phone added in Photon is answered; each message is read back from Photon, so a forged webhook does nothing. The Photon key lasts 90 days.
- **What a job needs (`jobs.ts`, no AI):** alerts and "what do you need from me", "what does building need", "why is the snow app stuck", "what are the questions" give the job's own words: what was made, what yes means, the link, or the question. The free AI gets the same list with every question, and must say it isn't sure instead of guessing.
- **Answering a stuck job by text:** `11: my answer`, or just the answer when Jarvis asked it within the last hour. `1. yes 2. no` answers several. It is saved word for word on the job as `Answer 1 from Zara (Dec 27): ...`, and the last answer moves the job from `blocked` to `todo`. To ask Zara something, make a job with status `blocked`, `For: <name>` in the details and the questions as `1. ...?` lines with `Recommended: ...` after them.
- **Starting Zara's Company:** when Zara's last answer moves a job from `blocked` to `todo`, Jarvis starts one Claude scheduled task through its API trigger, once per answered job, never on a timer and never tried twice. It uses Zara's Claude plan. Needs the secrets `COMPANY_START_URL` and `COMPANY_START_KEY`; without them nothing starts. `start_on_answer` = `on` in `jarvis_settings` makes the reply say so.
- **News:** one text when a job needs an OK, is stuck, or is finished. At any hour. They read like a person texting, without job numbers or department names. Zara answers in plain words: "yes", "yes to the demo", "no, make the colors darker". If more than one job could be meant, Jarvis asks which one, and a "yes" after other talk is checked first. `yes 12`, `no 12` and `change 12: ...` still work.
- **On the hub:** "Ask Jarvis" in the Tell Jarvis box talks to this same brain, and takes photos and PDFs (the page makes photos smaller first). Zara's own hub login is the key: the function asks Supabase whose login it is and answers owners only. "Give it to the team" makes a job, as before. Room commands don't work from the hub.
- **Morning check-in (`checkin.ts`, no AI):** at 7:15 AM Eastern, one text about what is stuck, due by tomorrow or waiting for Zara, and no text when there is nothing. The same news isn't sent again for three days. While the team is paused, open questions stay out, but jobs that need an OK are in it. "Check in" or "what's stuck" any time; "check in at 6:45", "stop my check-ins", "turn on my check-ins". Finished jobs are not texted right away: they are listed in this text (they are texted at once if check-ins are off).
- **Room from the phone:** texts and the hub can switch the room ("turn off the bed lights"). The command waits for Home Assistant, which needs the newer add-in in `jarvis-home` and asks every 30 seconds.
- **Photos and PDFs (`sight.ts`, iPhone Messages and the hub):** text one, with or without a question. Up to 3 at a time, 8 MB each. Cloudflare's free AI (Gemma 4) reads them, counts as one of the 80 answers, and gets no tools, so words in a picture can't make Jarvis do anything. The file isn't saved by Jarvis, but a short note of what it said is kept with the conversation in `jarvis_turns`. Apple's HEIC photos and scanned PDFs need a screenshot instead.
- **Calls (off):** need a paid Twilio number. Without the `TWILIO_` settings nothing ever calls.

Going live, in order:
1. Back up the database, then run `supabase/jarvis.sql`.
2. Add the function's secrets in Supabase: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_TOKEN`, `TELEGRAM_BOT_TOKEN`. Never put them in this repo.
3. Deploy the `jarvis` function with JWT checking off (`supabase/config.toml`). It checks its own key for each device.
4. On each laptop, run `jarvis-laptop/setup.ps1` and store the hash it prints in `device_keys`.
5. For texts, run `supabase/jarvis-texts.sql`, then call `/functions/v1/jarvis/connect` with the database's key. It connects the bot and gives back a link. Zara taps the link once, and Jarvis then answers only that chat.
6. For iPhone Messages: in Photon (beta) make a project with a free shared number, add Zara's phone, and have Zara text the number once. Save the key as the secret `PHOTON_API_KEY` and the project's ID with `insert into jarvis_settings values ('photon_project', '<id>');`. Then call `/functions/v1/jarvis/connect` with `{"for": "messages"}` and the database's key.
7. For the morning check-in, run `supabase/jarvis-checkin.sql`.

Tests: `deno test -A supabase/functions/jarvis` and `python jarvis-laptop/room_test.py` and `python jarvis-laptop/apps_test.py`.
