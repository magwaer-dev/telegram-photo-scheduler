const local = new Intl.DateTimeFormat("en-GB", {
  timeZone:"Europe/Chisinau",year:"numeric",month:"2-digit",day:"2-digit",
  hour:"2-digit",minute:"2-digit",hourCycle:"h23"
});
export function slotAt(scheduled, now) {
  if(now < scheduled || now-scheduled >= 5*60_000) return;
  const p=Object.fromEntries(local.formatToParts(scheduled).map(({type,value})=>[type,value]));
  if(p.minute==="00" && ["09","15","20"].includes(p.hour))
    return p.year+"-"+p.month+"-"+p.day+"/"+p.hour;
}
export async function runSlot(env,scheduled,now=Date.now,request=fetch) {
  const slot=slotAt(scheduled,now());
  if(!slot || env.ENABLED !== "true") return;
  const db=env.DB;
  const target=await db.prepare("SELECT source,chat,topic FROM binding WHERE id=1").first();
  if(!target || target.topic<=1 || !env.BOT_TOKEN) throw Error("Missing destination or bot secret");
  for(let position=0;position<2;position++){
    if(!slotAt(scheduled,now())) return;
    // Reserve the next message before contacting Telegram. A lost response leaves it blocked.
    const claim=await db.prepare(`UPDATE progress SET state='sending',slot=?,
      next_message=CASE WHEN next_message<=last_message THEN next_message
        ELSE (SELECT MIN(message) FROM extra_photos WHERE sent=0) END,
      sent_in_slot=CASE WHEN slot=? THEN sent_in_slot ELSE 0 END
      WHERE id=1 AND state='ready' AND (next_message<=last_message OR EXISTS(SELECT 1 FROM extra_photos WHERE sent=0))
      AND (slot<? OR (slot=? AND sent_in_slot<2)) RETURNING next_message`)
      .bind(slot,slot,slot,slot).first();
    if(!claim) return;
    const message=claim.next_message;
    let result;
    try {
      const response=await request("https://api.telegram.org/bot"+env.BOT_TOKEN+"/copyMessage",{
        method:"POST",redirect:"manual",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({chat_id:target.chat,message_thread_id:target.topic,from_chat_id:target.source,
          message_id:message,disable_notification:true,allow_paid_broadcast:false})
      });
      result=await response.json();
      if(!response.ok || !result.ok || !(result.result?.message_id>0)){
        const state=response.status>=400 && response.status<500 && result.ok===false?"rejected":"uncertain";
        await db.prepare("UPDATE progress SET state=? WHERE id=1 AND next_message=? AND state='sending'").bind(state,message).run();
        throw Error("Delivery requires review");
      }
    }catch{
      await db.prepare("UPDATE progress SET state='uncertain' WHERE id=1 AND next_message=? AND state='sending'").bind(message).run();
      throw Error("Inspect destination topic before retrying source message "+message);
    }
    await db.prepare("UPDATE progress SET state='ready',last_copy=?,next_message=next_message+1,sent_in_slot=sent_in_slot+1 WHERE id=1 AND next_message=? AND state='sending'").bind(result.result.message_id,message).run();
  }
}
export function countdown(now) {
  const hour = 3600000;
  let next = now - now % hour + hour;
  while (!slotAt(next, next)) next += hour;
  const seconds = Math.ceil((next - now) / 1000);
  const duration = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return "Next scheduled photos: " + local.format(next) + " (Moldova time).\nTime left: " +
    duration[0] + "h " + duration[1] + "m " + duration[2] + "s.";
}

export async function webhookSecret(token) {
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", bytes.encode(token), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", key, bytes.encode("vk-albums/countdown-webhook/v1"));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,"0")).join("");
}

export async function handleMessage(request, env) {
  if (new URL(request.url).pathname !== "/telegram" || request.method !== "POST")
    return new Response(null, {status:404});
  const secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
  if (!secret || !env.BOT_TOKEN || secret !== await webhookSecret(env.BOT_TOKEN))
    return new Response(null, {status:403});
  const {message,channel_post:post} = await request.json();
  if (post) {
    if (post.chat?.type === "channel" && post.photo?.length && Number.isSafeInteger(post.message_id)) {
      await env.DB.prepare(`INSERT OR IGNORE INTO extra_photos(message)
        SELECT ? FROM binding JOIN progress USING(id)
        WHERE binding.id=1 AND source=? AND ?>last_message`)
        .bind(post.message_id,String(post.chat.id),post.message_id).run();
    }
    return new Response(null);
  }
  if (message?.chat?.type !== "private" || message.from?.is_bot) return new Response(null);
  const progress = await env.DB.prepare("SELECT next_message,last_message,state,EXISTS(SELECT 1 FROM extra_photos WHERE sent=0) AS queued FROM progress WHERE id=1").first();
  let text;
  if (progress && progress.next_message > progress.last_message && !progress.queued) text = "The queue is empty. Waiting for new photos in Backup.";
  else if (env.ENABLED !== "true" || !progress || ["uncertain","rejected"].includes(progress.state)) text = "Photo posting is paused.";
  else text = countdown(Date.now());
  return Response.json({method:"sendMessage",chat_id:message.chat.id,text});
}

export default {fetch:handleMessage,async scheduled(event,env){event.noRetry();await runSlot(env,event.scheduledTime);}};

