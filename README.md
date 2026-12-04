# Telegram photo scheduler

A Cloudflare Worker copies photos from a Telegram backup channel into a dedicated group topic. It sends up to two separate messages at **09:00, 15:00 and 20:00 Europe/Chisinau**, including daylight-saving changes. Copies appear without a forwarded-from label. The computer used for setup can be turned off afterward.

Forward new photos into the backup channel and they join the end of the queue. An optional existing archive goes first. Cloudflare D1 stores message IDs and posting progress. The images stay on Telegram. Send the bot a private message such as `/start` or `/next` for the countdown.

## 1. Prepare Telegram

Create a dedicated bot with [BotFather](https://t.me/BotFather) and save its token privately. Add the bot as an administrator in the backup channel. Enable topics in your destination group, create a photos topic, and give the bot permission to post photos there.

For private chats, use Telegram's **Copy Message Link** on a post in each location. A backup link shaped like `https://t.me/c/1111111111/42` gives source chat ID `-1001111111111`. A group link shaped like `https://t.me/c/2222222222/17/65` gives destination chat ID `-1002222222222` and topic ID `17`. Replace the examples throughout with your own IDs. Choose a dedicated topic with ID greater than 1.

## 2. Install and configure

Install [Node.js](https://nodejs.org/) (22.13 or newer, with npm) and [Git](https://git-scm.com/downloads). Have your [Cloudflare account](https://dash.cloudflare.com/) and the two Telegram message links ready. On Windows, open PowerShell and run:

```powershell
git clone https://github.com/magwaer-dev/telegram-photo-scheduler.git
cd telegram-photo-scheduler
npm.cmd ci
npm.cmd test
npx.cmd wrangler login
npx.cmd wrangler d1 create telegram-photo-scheduler
npm.cmd run configure
```

On macOS or Linux, use the same commands with `npm` and `npx` in place of `npm.cmd` and `npx.cmd`.

The configuration wizard asks for the database ID from the create command and the two Telegram links. It creates private local files named `wrangler.json` and `setup.sql`. It starts with an empty queue. For an existing archive, see the optional instructions below.

<details>
<summary>Manual configuration or existing archive</summary>

Copy `wrangler.example.json` to `wrangler.json`, paste in your database ID and leave `ENABLED` set to the string `"false"`. These instructions use the database name `telegram-photo-scheduler`. If you choose another name, update the config and commands. Use a fresh Worker and database for each independent installation.

Create `setup.sql` with your own IDs, or edit the file the wizard created:

```sql
INSERT INTO binding(id,source,chat,topic) VALUES(1,'-1001111111111','-1002222222222',17);
INSERT INTO progress(id,next_message,last_message) VALUES(1,1,0);
```

The pair `1,0` starts with an empty queue and accepts new channel photos after the webhook is connected. To start with an existing archive, replace it with the first and last **message IDs** of a verified consecutive run of photos in the backup channel. Every ID in that range must identify a copyable photo in the desired order. For a mixed or gapped history, use the empty queue and forward the desired photos into Backup after setup.

</details>

Initialize your fresh database and deploy the Worker:

```powershell
npx.cmd wrangler d1 execute telegram-photo-scheduler --remote --file schema.sql
npx.cmd wrangler d1 execute telegram-photo-scheduler --remote --file setup.sql
npm.cmd run deploy
npx.cmd wrangler secret put BOT_TOKEN
```

Enter your BotFather token at the secret prompt. Save the HTTPS Worker address printed by the deployment. If Cloudflare prompts you to register a workers.dev subdomain, finish that step first.

## 3. Connect Telegram and turn on posting

Create a private local `.env` file with these two lines, filled in with your own values. The repository ignores this file.

```dotenv
BOT_TOKEN=your_botfather_token
WORKER_URL=https://your-worker.your-subdomain.workers.dev
```

```powershell
npm.cmd run setup:webhook
```

Change `ENABLED` to the string `"true"` in `wrangler.json`, then run `npm.cmd run deploy` again. Forward a photo to the backup channel and send `/next` in a private chat with the bot. Check the destination topic at the next posting time. Telegram can deliver an album as individual photo updates, which the scheduler queues separately. Text, videos and photos sent as documents are ignored.

## Operation and troubleshooting

The hourly Cloudflare trigger checks Moldova local time. The bot waits through an empty queue and resumes at the next scheduled slot with photos available. Keep source photos accessible until they are posted. The worker skips missed time slots. To pause scheduled deliveries intentionally, set `ENABLED` to `"false"` and redeploy.

Inspect the live cursor with:

```powershell
npx.cmd wrangler d1 execute telegram-photo-scheduler --remote --command "SELECT * FROM progress"
```

A rejected copy or unknown delivery outcome blocks the queue to prevent duplicates. If posting pauses, inspect the destination topic and compare it with `next_message` in Backup. Check the bot's permissions, the source post, and the topic. Reconcile the specific message before resetting or advancing progress. Re-running the initialization is not a recovery procedure.

The local tests use an in-memory SQLite database and simulated Telegram calls. They cover the daily slots, concurrent triggers, replay protection, queue ordering, countdowns and daylight-saving changes.

