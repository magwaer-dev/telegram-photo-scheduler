import {webhookSecret} from "./worker.mjs";

const token = process.env.BOT_TOKEN;
if (!token || !process.env.WORKER_URL) throw Error("Set BOT_TOKEN and WORKER_URL in .env.");
const endpoint = new URL("/telegram", process.env.WORKER_URL);
if (endpoint.protocol !== "https:" || !endpoint.hostname.endsWith(".workers.dev") || endpoint.username || endpoint.password)
  throw Error("Use the HTTPS workers.dev address printed by Wrangler.");

async function telegram(method, body = {}) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method:"POST", redirect:"manual", headers:{"content-type":"application/json"}, body:JSON.stringify(body)
  });
  const result = await response.json();
  if (!result.ok) throw Error(method + " failed: " + result.description);
  return result.result;
}
const existing = await telegram("getWebhookInfo");
if (existing.url && existing.url !== endpoint.href) throw Error("This bot already uses another webhook. Use a dedicated bot.");
const secret = await webhookSecret(token);
const probe = await fetch(endpoint,{method:"POST",redirect:"manual",headers:{
  "content-type":"application/json","X-Telegram-Bot-Api-Secret-Token":secret
},body:"{}"});
if (!probe.ok) throw Error("Worker verification failed. Check the deployed URL and BOT_TOKEN secret.");
await telegram("setWebhook",{url:endpoint.href,secret_token:secret,allowed_updates:["message","channel_post"]});
const info=await telegram("getWebhookInfo");
if(info.url!==endpoint.href || !["message","channel_post"].every(type=>info.allowed_updates?.includes(type))) throw Error("Webhook registration could not be verified.");
console.log("Telegram webhook connected. Send /next to the bot in private chat.");

